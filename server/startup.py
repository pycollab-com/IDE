import asyncio
import time
import os
import logging
from typing import List, Optional

from sqlalchemy import Integer, text, func

from . import analytics, auth, database, models
from .accounts import _normalize_username
from .block_schema import (
    BLOCK_SCHEMA_MIGRATIONS,
    BLOCK_SCHEMA_MIGRATION_COMPONENT,
    BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
    BLOCK_SCHEMA_MIGRATION_TABLE_NAMES,
)
from .blocks import BLOCK_PUBLICATION_RETRY_SECONDS, _drain_project_block_operation_publications
from .clock import utcnow
from .database import Base, engine, DATABASE_URL, is_transient_db_startup_error
from .messaging import _broadcast_presence_update, _set_presence_row
from .realtime import message_presence, presence
from .schema_migrations import (
    run_core_schema_migrations,
    run_schema_migrations,
    run_user_identity_schema_migrations,
)
from .settings import (
    COEP_VALUE,
    COOP_VALUE,
    _cross_origin_isolation_enabled,
    _runtime_pyodide_config,
)

logger = logging.getLogger("pycollab.runtime")


PRESENCE_CHECK_INTERVAL_SECONDS = 10
ANALYTICS_PURGE_INTERVAL_SECONDS = 24 * 60 * 60
DB_STARTUP_MAX_ATTEMPTS = 8
DB_STARTUP_RETRY_SECONDS = 2.0


def _run_db_startup_step(step_name: str, operation) -> None:
    last_error: Optional[Exception] = None
    for attempt in range(1, DB_STARTUP_MAX_ATTEMPTS + 1):
        try:
            operation()
            if attempt > 1:
                logger.info(
                    "Database startup step '%s' succeeded on attempt %s/%s",
                    step_name,
                    attempt,
                    DB_STARTUP_MAX_ATTEMPTS,
                )
            return
        except Exception as exc:
            last_error = exc
            if not is_transient_db_startup_error(exc) or attempt == DB_STARTUP_MAX_ATTEMPTS:
                raise
            logger.warning(
                "Database startup step '%s' failed on attempt %s/%s: %s. Retrying in %.1fs.",
                step_name,
                attempt,
                DB_STARTUP_MAX_ATTEMPTS,
                exc,
                DB_STARTUP_RETRY_SECONDS,
            )
            time.sleep(DB_STARTUP_RETRY_SECONDS)

    if last_error is not None:
        raise last_error


def _run_block_schema_migrations() -> list[int]:
    return run_schema_migrations(
        engine,
        component=BLOCK_SCHEMA_MIGRATION_COMPONENT,
        lock_key=BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
        migrations=BLOCK_SCHEMA_MIGRATIONS,
    )


def _base_schema_tables():
    return tuple(
        table
        for table in Base.metadata.sorted_tables
        if table.name not in BLOCK_SCHEMA_MIGRATION_TABLE_NAMES
    )


def _sync_postgres_id_sequences() -> None:
    """Realign serial sequences that fell behind MAX(id) (e.g. after imports)."""
    tables = [
        table.name
        for table in Base.metadata.sorted_tables
        if "id" in table.c and table.c.id.primary_key and isinstance(table.c.id.type, Integer)
    ]
    with engine.begin() as conn:
        for table_name in tables:
            sequence = conn.execute(
                text(f"SELECT pg_get_serial_sequence('{table_name}', 'id')")
            ).scalar()
            if sequence is None:
                continue
            # Hold off writers (an instance still serving during a deploy) while
            # comparing, and only ever move a sequence forward: moving it back
            # would hand out ids that are taken or were deleted.
            conn.execute(text(f"LOCK TABLE {table_name} IN EXCLUSIVE MODE"))
            max_id = conn.execute(text(f"SELECT MAX(id) FROM {table_name}")).scalar()
            last_value = conn.execute(text(f"SELECT last_value FROM {sequence}")).scalar()
            if max_id is not None and max_id > last_value:
                conn.execute(text("SELECT setval(:sequence, :max_id, true)"), {"sequence": sequence, "max_id": max_id})


def _bootstrap_admin_account() -> None:
    """Create (or optionally promote) the admin named by ADMIN_BOOTSTRAP_* env vars."""
    username = _normalize_username(os.getenv("ADMIN_BOOTSTRAP_USERNAME", ""))
    password = os.getenv("ADMIN_BOOTSTRAP_PASSWORD", "")
    promote = os.getenv("ADMIN_BOOTSTRAP_PROMOTE", "false").strip().lower() in {"1", "true", "yes", "on"}
    if not username or not password:
        return
    db = database.SessionLocal()
    try:
        user = db.query(models.User).filter(func.lower(models.User.username) == username).first()
        if user is None:
            password_error = auth.password_policy_error(password)
            if password_error:
                logger.error("ADMIN_BOOTSTRAP_PASSWORD rejected: %s", password_error)
                return
            db.add(
                models.User(
                    username=username,
                    password_hash=auth.get_password_hash(password),
                    display_name=username,
                    is_admin=True,
                )
            )
            db.commit()
            logger.info("Created bootstrap admin account %s", username)
        elif promote and not user.is_admin:
            user.is_admin = True
            db.commit()
            logger.info("Promoted bootstrap admin account %s", username)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def startup_db_client():
    isolation_enabled = _cross_origin_isolation_enabled()
    logger.info(
        "Cross-origin isolation headers enabled=%s COOP=%s COEP=%s",
        isolation_enabled,
        COOP_VALUE if isolation_enabled else "disabled",
        COEP_VALUE if isolation_enabled else "disabled",
    )
    logger.info("Pyodide runtime config loaded: %s", _runtime_pyodide_config())

    def _initialize_database() -> None:
        Base.metadata.create_all(bind=engine, tables=_base_schema_tables())
        run_user_identity_schema_migrations(engine)
        run_core_schema_migrations(engine)
        _run_block_schema_migrations()
        if DATABASE_URL.startswith("postgresql"):
            _sync_postgres_id_sequences()
        _bootstrap_admin_account()
        db = database.SessionLocal()
        try:
            analytics.ensure_collection_started(db)
        finally:
            db.close()

    _run_db_startup_step("database initialization", _initialize_database)


def _projects_with_pending_block_publications() -> List[int]:
    db = database.SessionLocal()
    try:
        return [
            project_id
            for (project_id,) in (
                db.query(models.ProjectBlockDocument.project_id)
                .join(
                    models.ProjectBlockOperationPublication,
                    models.ProjectBlockOperationPublication.document_id
                    == models.ProjectBlockDocument.id,
                )
                .distinct()
                .all()
            )
        ]
    finally:
        db.close()


def _mark_users_offline(user_ids: List[int], now) -> None:
    db = database.SessionLocal()
    try:
        for user_id in user_ids:
            _set_presence_row(db, user_id, "offline", now)
        db.commit()
    finally:
        db.close()


def start_background_tasks() -> List[asyncio.Task]:
    # Database work runs in threads: a blocked event loop can't finish the
    # requests holding pool connections, so waiting on the pool there deadlocks.
    async def _block_publication_reaper():
        while True:
            await asyncio.sleep(BLOCK_PUBLICATION_RETRY_SECONDS)
            try:
                project_ids = await asyncio.to_thread(_projects_with_pending_block_publications)
                for project_id in project_ids:
                    await _drain_project_block_operation_publications(project_id)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Failed to retry pending block publications")

    async def _presence_reaper():
        while True:
            await asyncio.sleep(PRESENCE_CHECK_INTERVAL_SECONDS)
            now = utcnow()
            stale_users = message_presence.reap_stale(now)
            analytics.record_concurrency(
                online_users=sum(1 for entry in message_presence.state.values() if entry["status"] == "online"),
                editing_users=len({info["user_id"] for room in presence.values() for info in room.values()}),
                open_projects=len(presence),
            )
            if not stale_users:
                continue
            await asyncio.to_thread(_mark_users_offline, stale_users, now)
            for user_id in stale_users:
                await _broadcast_presence_update(user_id)

    async def _analytics_retention():
        while True:
            try:
                db = database.SessionLocal()
                try:
                    analytics.purge_expired(db)
                finally:
                    db.close()
            except Exception:
                logger.exception("Failed to purge expired analytics")
            await asyncio.sleep(ANALYTICS_PURGE_INTERVAL_SECONDS)

    return [
        asyncio.create_task(_presence_reaper()),
        asyncio.create_task(_block_publication_reaper()),
        asyncio.create_task(_analytics_retention()),
    ]
