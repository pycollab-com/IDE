import hashlib
import threading
import uuid
from unittest.mock import MagicMock

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError, OperationalError

from server.database import is_transient_db_startup_error
import server.startup as startup_module
from server.database import Base
from server.schema_migrations import (
    MIGRATION_TABLE_NAME,
    SchemaMigration,
    _align_legacy_schema,
    _drop_ai_assistant_tables,
    _begin_locked_migration_transaction,
    run_schema_migrations,
    run_user_identity_schema_migrations,
)


LOCK_KEY = 0x5059434F4C4C4142


def _checksum(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _migration(version, name, apply):
    return SchemaMigration(
        version=version,
        name=name,
        checksum=_checksum(f"{version}:{name}"),
        apply=apply,
    )


def test_schema_migration_records_first_run_and_skips_idempotent_rerun(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'versioned-migrations.db'}",
        future=True,
    )
    apply_count = 0

    def apply(conn):
        nonlocal apply_count
        apply_count += 1
        conn.execute(text("CREATE TABLE migrated_values (value INTEGER NOT NULL)"))
        conn.execute(text("INSERT INTO migrated_values (value) VALUES (7)"))

    migration = _migration(1, "create-migrated-values", apply)

    assert run_schema_migrations(
        migration_engine,
        component="test-component",
        lock_key=LOCK_KEY,
        migrations=(migration,),
    ) == [1]
    assert run_schema_migrations(
        migration_engine,
        component="test-component",
        lock_key=LOCK_KEY,
        migrations=(migration,),
    ) == [1]

    with migration_engine.connect() as conn:
        row = conn.execute(
            text(
                f"SELECT version, name, checksum FROM {MIGRATION_TABLE_NAME} "
                "WHERE component = 'test-component'"
            )
        ).one()
        value = conn.execute(text("SELECT value FROM migrated_values")).scalar_one()

    assert apply_count == 1
    assert row == (1, migration.name, migration.checksum)
    assert value == 7
    migration_engine.dispose()


def test_schema_migration_failure_rolls_back_schema_data_and_ledger(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'failed-migration.db'}",
        future=True,
    )

    def fail_after_writes(conn):
        conn.execute(text("CREATE TABLE partial_migration (value INTEGER NOT NULL)"))
        conn.execute(text("INSERT INTO partial_migration (value) VALUES (1)"))
        raise RuntimeError("injected migration failure")

    with pytest.raises(RuntimeError, match="injected migration failure"):
        run_schema_migrations(
            migration_engine,
            component="failing-component",
            lock_key=LOCK_KEY,
            migrations=(_migration(1, "fail-after-writes", fail_after_writes),),
        )

    with migration_engine.connect() as conn:
        tables = set(inspect(conn).get_table_names())

    assert "partial_migration" not in tables
    assert MIGRATION_TABLE_NAME not in tables
    migration_engine.dispose()


def test_schema_migration_rejects_incompatible_ledger(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'bad-migration-ledger.db'}",
        future=True,
    )
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE TABLE {MIGRATION_TABLE_NAME} ("
                "component VARCHAR(64) NOT NULL, "
                "version INTEGER NOT NULL, "
                "unexpected TEXT NOT NULL, "
                "PRIMARY KEY (component, version))"
            )
        )

    with pytest.raises(RuntimeError, match=f"Incompatible {MIGRATION_TABLE_NAME} schema"):
        run_schema_migrations(
            migration_engine,
            component="test-component",
            lock_key=LOCK_KEY,
            migrations=(_migration(1, "never-runs", lambda conn: None),),
        )

    migration_engine.dispose()


def test_schema_migration_rejects_unknown_or_changed_applied_version(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'unknown-migration.db'}",
        future=True,
    )
    migration = _migration(1, "known", lambda conn: None)
    run_schema_migrations(
        migration_engine,
        component="test-component",
        lock_key=LOCK_KEY,
        migrations=(migration,),
    )

    changed = SchemaMigration(
        version=1,
        name="known",
        checksum=_checksum("changed"),
        apply=lambda conn: None,
    )
    with pytest.raises(RuntimeError, match="does not match this application"):
        run_schema_migrations(
            migration_engine,
            component="test-component",
            lock_key=LOCK_KEY,
            migrations=(changed,),
        )

    with migration_engine.begin() as conn:
        conn.execute(
            text(
                f"INSERT INTO {MIGRATION_TABLE_NAME} "
                "(component, version, name, checksum) "
                "VALUES ('future-component', 2, 'future', :checksum)"
            ),
            {"checksum": _checksum("future")},
        )
    with pytest.raises(RuntimeError, match="unknown future-component migration version 2"):
        run_schema_migrations(
            migration_engine,
            component="future-component",
            lock_key=LOCK_KEY,
            migrations=(_migration(1, "known", lambda conn: None),),
        )

    migration_engine.dispose()


def test_schema_migration_rejects_non_prefix_ledger_without_backfill(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'non-prefix-migration-ledger.db'}",
        future=True,
    )
    applied_callbacks = []

    def apply_one(conn):
        applied_callbacks.append(1)
        conn.execute(text("CREATE TABLE migration_one (value INTEGER NOT NULL)"))

    def apply_two(conn):
        applied_callbacks.append(2)
        conn.execute(text("CREATE TABLE migration_two (value INTEGER NOT NULL)"))

    migration_one = _migration(1, "migration-one", apply_one)
    migration_two = _migration(2, "migration-two", apply_two)
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE TABLE {MIGRATION_TABLE_NAME} ("
                "component VARCHAR(64) NOT NULL, "
                "version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, "
                "checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {MIGRATION_TABLE_NAME} "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": "test-component",
                "version": migration_two.version,
                "name": migration_two.name,
                "checksum": migration_two.checksum,
            },
        )

    with pytest.raises(RuntimeError, match="ledger must be a contiguous prefix"):
        run_schema_migrations(
            migration_engine,
            component="test-component",
            lock_key=LOCK_KEY,
            migrations=(migration_one, migration_two),
        )

    with migration_engine.connect() as conn:
        tables = set(inspect(conn).get_table_names())
        recorded_versions = conn.execute(
            text(
                f"SELECT version FROM {MIGRATION_TABLE_NAME} "
                "WHERE component = 'test-component' ORDER BY version"
            )
        ).scalars().all()

    assert applied_callbacks == []
    assert "migration_one" not in tables
    assert "migration_two" not in tables
    assert recorded_versions == [2]
    migration_engine.dispose()


def test_schema_migration_rejects_gapped_configured_versions_before_writes(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'gapped-configured-migrations.db'}",
        future=True,
    )
    applied_callbacks = []

    with pytest.raises(
        ValueError,
        match="versions must be contiguous starting at 1",
    ):
        run_schema_migrations(
            migration_engine,
            component="test-component",
            lock_key=LOCK_KEY,
            migrations=(
                _migration(1, "migration-one", lambda conn: applied_callbacks.append(1)),
                _migration(3, "migration-three", lambda conn: applied_callbacks.append(3)),
            ),
        )

    with migration_engine.connect() as conn:
        assert MIGRATION_TABLE_NAME not in inspect(conn).get_table_names()
    assert applied_callbacks == []
    migration_engine.dispose()


def test_schema_migration_rejects_fractional_sqlite_ledger_version(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'fractional-migration-ledger.db'}",
        future=True,
    )
    migration_one = _migration(1, "migration-one", lambda conn: None)
    migration_two_calls = []
    migration_two = _migration(
        2,
        "migration-two",
        lambda conn: migration_two_calls.append(2),
    )
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE TABLE {MIGRATION_TABLE_NAME} ("
                "component VARCHAR(64) NOT NULL, "
                "version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, "
                "checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {MIGRATION_TABLE_NAME} "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": "test-component",
                "version": 1.5,
                "name": migration_one.name,
                "checksum": migration_one.checksum,
            },
        )

    with pytest.raises(RuntimeError, match="version must be an exact integer"):
        run_schema_migrations(
            migration_engine,
            component="test-component",
            lock_key=LOCK_KEY,
            migrations=(migration_one, migration_two),
        )

    with migration_engine.connect() as conn:
        recorded_versions = conn.execute(
            text(
                f"SELECT version FROM {MIGRATION_TABLE_NAME} "
                "WHERE component = 'test-component' ORDER BY version"
            )
        ).scalars().all()

    assert recorded_versions == [1.5]
    assert migration_two_calls == []
    migration_engine.dispose()


def test_sqlite_migration_lock_serializes_concurrent_startup(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'concurrent-migrations.db'}",
        connect_args={"check_same_thread": False, "timeout": 2},
        future=True,
    )
    entered = threading.Event()
    release = threading.Event()
    second_finished = threading.Event()
    apply_count = 0
    apply_count_lock = threading.Lock()
    errors = []

    def apply(conn):
        nonlocal apply_count
        with apply_count_lock:
            apply_count += 1
        conn.execute(text("CREATE TABLE migration_lock_result (value INTEGER NOT NULL)"))
        entered.set()
        if not release.wait(timeout=2):
            raise RuntimeError("timed out waiting to release migration")

    migration = _migration(1, "serialized", apply)

    def run(is_second=False):
        try:
            run_schema_migrations(
                migration_engine,
                component="concurrent-component",
                lock_key=LOCK_KEY,
                migrations=(migration,),
            )
        except Exception as exc:  # pragma: no cover - asserted through errors
            errors.append(exc)
        finally:
            if is_second:
                second_finished.set()

    first_thread = threading.Thread(target=run)
    second_thread = threading.Thread(target=run, kwargs={"is_second": True})
    first_thread.start()
    assert entered.wait(timeout=1)
    second_thread.start()
    assert not second_finished.wait(timeout=0.1)
    release.set()
    first_thread.join(timeout=2)
    second_thread.join(timeout=2)

    assert not first_thread.is_alive()
    assert not second_thread.is_alive()
    assert errors == []
    assert apply_count == 1
    migration_engine.dispose()


def test_sqlite_migration_lock_timeout_is_transient(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'migration-timeout.db'}",
        connect_args={"timeout": 0.05},
        future=True,
    )
    lock_holder = migration_engine.connect()
    lock_holder.exec_driver_sql("BEGIN IMMEDIATE")
    try:
        with pytest.raises(OperationalError) as exc_info:
            run_schema_migrations(
                migration_engine,
                component="timeout-component",
                lock_key=LOCK_KEY,
                migrations=(_migration(1, "blocked", lambda conn: None),),
            )

        assert is_transient_db_startup_error(exc_info.value)
        assert "locked" in str(exc_info.value).lower()
    finally:
        lock_holder.rollback()
        lock_holder.close()
        migration_engine.dispose()


def test_postgresql_migration_lock_uses_transaction_advisory_lock():
    conn = MagicMock()
    conn.dialect.name = "postgresql"

    _begin_locked_migration_transaction(conn, LOCK_KEY)

    conn.begin.assert_called_once_with()
    statement, parameters = conn.execute.call_args.args
    assert str(statement) == "SELECT pg_advisory_xact_lock(:lock_key)"
    assert parameters == {"lock_key": LOCK_KEY}


def _assert_canonical_uuid(value: str) -> None:
    assert str(uuid.UUID(value)) == value


def test_user_identity_migration_adds_and_backfills_missing_column(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'user-identity-missing-column.db'}",
        future=True,
    )
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id INTEGER PRIMARY KEY, username VARCHAR NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (id, username) VALUES "
                "(1, 'first'), (2, 'second')"
            )
        )

    assert run_user_identity_schema_migrations(migration_engine) == [1, 2]
    assert run_user_identity_schema_migrations(migration_engine) == [1, 2]

    with migration_engine.connect() as conn:
        columns = {column["name"] for column in inspect(conn).get_columns("users")}
        identities = conn.execute(
            text("SELECT account_incarnation FROM users ORDER BY id")
        ).scalars().all()
        indexes = {
            index["name"]: index
            for index in inspect(conn).get_indexes("users")
        }

    assert "account_incarnation" in columns
    assert len(set(identities)) == 2
    for identity in identities:
        _assert_canonical_uuid(identity)
    assert indexes["ix_users_account_incarnation"]["unique"]
    migration_engine.dispose()


def test_user_identity_migration_preserves_valid_and_repairs_invalid_values(
    tmp_path,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'user-identity-repair.db'}",
        future=True,
    )
    preserved = str(uuid.uuid4())
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id INTEGER PRIMARY KEY, "
                "account_incarnation VARCHAR(36), "
                "username VARCHAR NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (id, account_incarnation, username) VALUES "
                "(1, :preserved, 'first'), "
                "(2, :preserved, 'duplicate'), "
                "(3, 'not-a-uuid', 'malformed'), "
                "(4, NULL, 'missing')"
            ),
            {"preserved": preserved},
        )

    run_user_identity_schema_migrations(migration_engine)

    with migration_engine.connect() as conn:
        identities = conn.execute(
            text("SELECT id, account_incarnation FROM users ORDER BY id")
        ).fetchall()

    assert identities[0] == (1, preserved)
    assert len({identity for _, identity in identities}) == len(identities)
    for _, identity in identities:
        _assert_canonical_uuid(identity)
    migration_engine.dispose()


def test_user_identity_migration_repairs_same_name_non_unique_index(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'user-identity-index-repair.db'}",
        future=True,
    )
    first_identity = str(uuid.uuid4())
    second_identity = str(uuid.uuid4())
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id INTEGER PRIMARY KEY, "
                "account_incarnation VARCHAR(36), "
                "username VARCHAR NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (id, account_incarnation, username) VALUES "
                "(1, :first_identity, 'first'), "
                "(2, :second_identity, 'second')"
            ),
            {
                "first_identity": first_identity,
                "second_identity": second_identity,
            },
        )
        conn.execute(
            text(
                "CREATE INDEX ix_users_account_incarnation "
                "ON users (account_incarnation)"
            )
        )

    with migration_engine.connect() as conn:
        original_index = {
            index["name"]: index
            for index in inspect(conn).get_indexes("users")
        }["ix_users_account_incarnation"]
    assert not original_index["unique"]

    assert run_user_identity_schema_migrations(migration_engine) == [1, 2]

    with migration_engine.connect() as conn:
        repaired_index = {
            index["name"]: index
            for index in inspect(conn).get_indexes("users")
        }["ix_users_account_incarnation"]
    assert repaired_index["unique"]
    assert repaired_index["column_names"] == ["account_incarnation"]

    with pytest.raises(IntegrityError):
        with migration_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO users "
                    "(id, account_incarnation, username) "
                    "VALUES (3, :identity, 'duplicate')"
                ),
                {"identity": first_identity},
            )
    migration_engine.dispose()


def test_user_identity_migration_guards_direct_sql_identity_writes(tmp_path):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'user-identity-guards.db'}",
        future=True,
    )
    original = str(uuid.uuid4())
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id INTEGER PRIMARY KEY, "
                "account_incarnation VARCHAR(36), "
                "username VARCHAR NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (id, account_incarnation, username) "
                "VALUES (1, :identity, 'first')"
            ),
            {"identity": original},
        )

    run_user_identity_schema_migrations(migration_engine)

    with pytest.raises(IntegrityError, match="must be a canonical UUID"):
        with migration_engine.begin() as conn:
            conn.execute(
                text("INSERT INTO users (id, username) VALUES (2, 'missing')")
            )
    with pytest.raises(IntegrityError, match="must be a canonical UUID"):
        with migration_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO users (id, account_incarnation, username) "
                    "VALUES (2, :identity, 'malformed')"
                ),
                {"identity": "00000000-0000-0000-0000-00000000000Z"},
            )
    with pytest.raises(IntegrityError, match="immutable"):
        with migration_engine.begin() as conn:
            conn.execute(
                text(
                    "UPDATE users SET account_incarnation = :identity WHERE id = 1"
                ),
                {"identity": str(uuid.uuid4())},
            )

    with migration_engine.connect() as conn:
        stored = conn.execute(
            text("SELECT account_incarnation FROM users WHERE id = 1")
        ).scalar_one()
    assert stored == original
    migration_engine.dispose()


def _indexed_column_sets(conn):
    """Every index, unique constraint and primary key, keyed by table and columns."""
    inspector = inspect(conn)
    indexed = {}
    for table in inspector.get_table_names():
        entries = [("primary key", tuple(inspector.get_pk_constraint(table)["constrained_columns"]))]
        entries += [(index["name"], tuple(index["column_names"])) for index in inspector.get_indexes(table)]
        entries += [
            (constraint["name"], tuple(constraint["column_names"]))
            for constraint in inspector.get_unique_constraints(table)
        ]
        for name, columns in entries:
            indexed.setdefault((table, columns), []).append(name)
    return indexed


def _duplicate_indexes(engine):
    with engine.connect() as conn:
        return {key: names for key, names in _indexed_column_sets(conn).items() if len(names) > 1}


def test_models_and_startup_schema_have_no_duplicate_indexes(tmp_path, monkeypatch):
    models_engine = create_engine(f"sqlite:///{tmp_path / 'models.db'}", future=True)
    Base.metadata.create_all(bind=models_engine)
    assert _duplicate_indexes(models_engine) == {}
    models_engine.dispose()

    startup_engine = create_engine(f"sqlite:///{tmp_path / 'startup.db'}", future=True)
    monkeypatch.setattr(startup_module, "engine", startup_engine)
    startup_module.startup_db_client()
    assert _duplicate_indexes(startup_engine) == {}
    startup_engine.dispose()


def test_align_legacy_schema_keeps_one_index_under_the_model_name(tmp_path, monkeypatch):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}", future=True)
    monkeypatch.setattr(startup_module, "engine", migration_engine)
    startup_module.startup_db_client()
    with migration_engine.begin() as conn:
        # How production looked: public_id unique only under the legacy name,
        # email unique twice, and a plain index repeating the primary key.
        conn.execute(text("DROP INDEX ix_projects_public_id"))
        conn.execute(text("CREATE UNIQUE INDEX uq_projects_public_id ON projects (public_id)"))
        conn.execute(text("CREATE UNIQUE INDEX uq_users_email ON users (email)"))
        conn.execute(text("CREATE INDEX ix_users_id ON users (id)"))
        # An old SQLite-only duplicate: an index named after a unique constraint.
        conn.execute(
            text("CREATE UNIQUE INDEX uq_project_folder_path ON project_folders (project_id, path)")
        )

    with migration_engine.begin() as conn:
        _align_legacy_schema(conn)
    with migration_engine.connect() as conn:
        indexed = _indexed_column_sets(conn)
        unique_indexes = {
            index["name"]
            for table in ("projects", "users")
            for index in inspect(conn).get_indexes(table)
            if index["unique"]
        }
    migration_engine.dispose()

    assert indexed[("projects", ("public_id",))] == ["ix_projects_public_id"]
    assert indexed[("users", ("email",))] == ["ix_users_email"]
    assert indexed[("users", ("id",))] == ["primary key"]
    assert indexed[("project_folders", ("project_id", "path"))] == ["uq_project_folder_path"]
    assert {"ix_projects_public_id", "ix_users_email"} <= unique_indexes


def test_drop_ai_assistant_tables_removes_tables_and_credits_column(tmp_path, monkeypatch):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'ai.db'}", future=True)
    monkeypatch.setattr(startup_module, "engine", migration_engine)
    startup_module.startup_db_client()
    with migration_engine.begin() as conn:
        conn.execute(text("CREATE TABLE ai_threads (id VARCHAR PRIMARY KEY, user_id INTEGER REFERENCES users (id))"))
        conn.execute(text("CREATE TABLE ai_messages (id VARCHAR PRIMARY KEY, thread_id VARCHAR REFERENCES ai_threads (id))"))
        conn.execute(text("ALTER TABLE users ADD COLUMN ai_credits INTEGER NOT NULL DEFAULT 2000"))

    with migration_engine.begin() as conn:
        _drop_ai_assistant_tables(conn)
    with migration_engine.connect() as conn:
        inspector = inspect(conn)
        tables = set(inspector.get_table_names())
        user_columns = {column["name"] for column in inspector.get_columns("users")}
    migration_engine.dispose()

    assert not {"ai_threads", "ai_messages"} & tables
    assert "ai_credits" not in user_columns
