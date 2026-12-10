import asyncio
import io
import json
import os
import re
import sqlite3
import threading
import uuid
import zipfile
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

os.environ["DATABASE_URL"] = f"sqlite:////tmp/test_block_documents_{uuid.uuid4().hex}.db"

import server.main as main_module  # noqa: E402
import server.access as access_module  # noqa: E402
import server.accounts as accounts_module  # noqa: E402
import server.admin as admin_module  # noqa: E402
import server.block_schema as block_schema_module  # noqa: E402
import server.blocks as blocks_module  # noqa: E402
import server.database as database_module  # noqa: E402
import server.project_sockets as project_sockets_module  # noqa: E402
import server.project_tree as project_tree_module  # noqa: E402
import server.projects as projects_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402
import server.startup as startup_module  # noqa: E402
from server.schema_migrations import run_schema_migrations  # noqa: E402
from server.database import Base, engine, SessionLocal  # noqa: E402
from server import models  # noqa: E402
from auth_helpers import authenticated_user  # noqa: E402

app = main_module.app

Base.metadata.drop_all(bind=engine)
Base.metadata.create_all(bind=engine)

_user_counter = 0


def _register_user(client: TestClient):
    global _user_counter
    _user_counter += 1
    response = client.post(
        "/auth/register",
        json={
            "username": f"blockuser{_user_counter}",
            "password": "testpass123",
            "display_name": f"Block User {_user_counter}",
        },
    )
    assert response.status_code == 200
    payload = response.json()
    return {"Authorization": f"Bearer {payload['access_token']}"}, payload["user"]


def _clear_block_state():
    realtime_module._block_states.clear()
    realtime_module._block_locks.clear()
    realtime_module._block_publication_locks.clear()
    realtime_module._block_publication_project_locks.clear()
    realtime_module._sid_info.clear()
    realtime_module.presence.clear()



def _account_incarnation(user_id):
    db = SessionLocal()
    try:
        return db.get(models.User, user_id).account_incarnation
    finally:
        db.close()

def test_sqlite_connections_enforce_foreign_keys():
    with engine.connect() as conn:
        assert conn.execute(text("PRAGMA foreign_keys")).scalar_one() == 1


def test_startup_migration_propagates_sqlite_lock_for_retry(tmp_path, monkeypatch):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / 'locked-startup-migration.db'}",
        connect_args={"timeout": 0.05},
        future=True,
    )
    with migration_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE users ("
                "id INTEGER NOT NULL PRIMARY KEY, "
                "username VARCHAR NOT NULL, password_hash VARCHAR NOT NULL)"
            )
        )

    monkeypatch.setattr(startup_module, "engine", migration_engine)
    monkeypatch.setattr(
        Base.metadata,
        "create_all",
        lambda **_kwargs: None,
    )
    monkeypatch.setattr(startup_module, "DB_STARTUP_MAX_ATTEMPTS", 1)

    lock_holder = migration_engine.connect()
    lock_holder.exec_driver_sql("BEGIN IMMEDIATE")
    try:
        with pytest.raises(OperationalError, match="locked"):
            startup_module.startup_db_client()
    finally:
        lock_holder.rollback()
        lock_holder.close()
        migration_engine.dispose()


def test_block_collaboration_tables_are_created_only_by_locked_migrations(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'locked-block-schema.db'}", future=True)

    Base.metadata.create_all(
        bind=migration_engine,
        tables=startup_module._base_schema_tables(),
    )
    with migration_engine.connect() as conn:
        tables_before_migration = set(inspect(conn).get_table_names())

    assert "project_block_documents" in tables_before_migration
    assert block_schema_module.BLOCK_SCHEMA_MIGRATION_TABLE_NAMES.isdisjoint(
        tables_before_migration
    )

    applied = run_schema_migrations(
        migration_engine,
        component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
        lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
        migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
    )
    with migration_engine.connect() as conn:
        tables_after_migration = set(inspect(conn).get_table_names())

    assert applied == [1, 2, 3]
    assert block_schema_module.BLOCK_SCHEMA_MIGRATION_TABLE_NAMES.issubset(
        tables_after_migration
    )
    migration_engine.dispose()


def test_block_schema_validation_migration_rechecks_recorded_v1_schema(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'recorded-v1-schema.db'}", future=True)
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]

    with migration_engine.begin() as conn:
        conn.execute(text("DROP TABLE project_block_operations"))
        conn.execute(
            text(
                "CREATE TABLE project_block_operations ("
                "id BIGINT NOT NULL PRIMARY KEY, "
                "document_id INTEGER NOT NULL, epoch VARCHAR(36) NOT NULL, "
                "revision INTEGER NOT NULL, user_id INTEGER NOT NULL, "
                "op_id VARCHAR(128) NOT NULL, events_json TEXT NOT NULL, "
                "result_workspace_json TEXT NOT NULL, base_hash VARCHAR(64) NOT NULL, "
                "result_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                "UNIQUE(document_id, epoch, user_id, op_id))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    try:
        run_schema_migrations(
            migration_engine,
            component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
            lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
            migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
        )
    except RuntimeError as exc:
        message = str(exc)
    else:
        raise AssertionError("Validation migration accepted the malformed recorded v1 schema")

    with migration_engine.connect() as conn:
        applied_versions = conn.execute(
            text(
                "SELECT version FROM pycollab_schema_migrations "
                "WHERE component = :component ORDER BY version"
            ),
            {"component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT},
        ).scalars().all()

    assert "Incompatible project_block_operations schema" in message
    assert "id primary key must generate values" in message
    assert applied_versions == [1]
    migration_engine.dispose()


@pytest.mark.parametrize(
    "table_name",
    [
        "project_block_operations",
        "project_block_operation_tombstones",
        "project_block_operation_publications",
    ],
)
@pytest.mark.parametrize(
    ("index_suffix", "expected_error"),
    [
        ("", r"unexpected unique keys \(revision\)"),
        (
            " WHERE revision > 0",
            r"unexpected partial unique indexes \(revision\)",
        ),
    ],
)
def test_block_schema_validation_rejects_unexpected_unique_indexes(
    tmp_path,
    table_name,
    index_suffix,
    expected_error,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / f'unexpected-unique-{table_name}.db'}",
        future=True,
    )
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]
    index_name = f"uq_unexpected_{table_name}_revision"

    with migration_engine.begin() as conn:
        conn.execute(
            text(
                f"CREATE UNIQUE INDEX {index_name} "
                f"ON {table_name} (revision){index_suffix}"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    with pytest.raises(RuntimeError, match=expected_error):
        run_schema_migrations(
            migration_engine,
            component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
            lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
            migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
        )

    with migration_engine.connect() as conn:
        applied_versions = conn.execute(
            text(
                "SELECT version FROM pycollab_schema_migrations "
                "WHERE component = :component ORDER BY version"
            ),
            {"component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT},
        ).scalars().all()

    assert applied_versions == [1]
    migration_engine.dispose()


@pytest.mark.parametrize(
    "table_name",
    [
        "project_block_operations",
        "project_block_operation_tombstones",
        "project_block_operation_publications",
    ],
)
@pytest.mark.parametrize(
    ("constraint_sql", "expected_error", "constraint_kind"),
    [
        (
            "FOREIGN KEY(epoch) REFERENCES users(username)",
            "foreign keys must be exactly",
            "foreign_key",
        ),
        (
            "CHECK (revision > 100)",
            "unexpected CHECK constraints",
            "check",
        ),
        (
            "CHECK (\nrevision > 100\n)",
            "unexpected CHECK constraints",
            "check_multiline",
        ),
    ],
)
def test_block_schema_validation_rejects_unexpected_constraints(
    tmp_path,
    table_name,
    constraint_sql,
    expected_error,
    constraint_kind,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / f'unexpected-constraint-{constraint_kind}-{table_name}.db'}",
        future=True,
    )
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]

    with migration_engine.begin() as conn:
        table_sql = conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'table' AND name = :table_name"
            ),
            {"table_name": table_name},
        ).scalar_one().rstrip()
        assert table_sql.endswith(")")
        conn.exec_driver_sql(f'DROP TABLE "{table_name}"')
        conn.exec_driver_sql(f"{table_sql[:-1]}, {constraint_sql})")
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    with pytest.raises(RuntimeError, match=expected_error):
        run_schema_migrations(
            migration_engine,
            component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
            lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
            migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
        )

    with migration_engine.connect() as conn:
        inspector = inspect(conn)
        applied_versions = conn.execute(
            text(
                "SELECT version FROM pycollab_schema_migrations "
                "WHERE component = :component ORDER BY version"
            ),
            {"component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT},
        ).scalars().all()
        if constraint_kind == "foreign_key":
            assert len(inspector.get_foreign_keys(table_name)) == 2
        elif constraint_kind == "check":
            assert len(inspector.get_check_constraints(table_name)) == 1
        else:
            table_sql = conn.execute(
                text(
                    "SELECT sql FROM sqlite_master "
                    "WHERE type = 'table' AND name = :table_name"
                ),
                {"table_name": table_name},
            ).scalar_one()
            assert "CHECK (\nrevision > 100\n)" in table_sql

    assert applied_versions == [1]
    migration_engine.dispose()


@pytest.mark.parametrize(
    ("validation_rows", "expected"),
    [([True], True), ([False], False), ([], False), ([True, True], False)],
)
def test_block_schema_validation_requires_validated_postgresql_foreign_key(
    validation_rows,
    expected,
):
    conn = MagicMock()
    conn.dialect.name = "postgresql"
    conn.execute.return_value.scalars.return_value.all.return_value = validation_rows
    inspector = MagicMock()
    inspector.default_schema_name = "public"
    inspector.get_foreign_keys.return_value = [
        {
            "constrained_columns": ["document_id"],
            "referred_schema": None,
            "referred_table": "project_block_documents",
            "referred_columns": ["id"],
            "options": {"ondelete": "CASCADE"},
        }
    ]

    assert block_schema_module._schema_has_exact_document_foreign_key(
        conn,
        inspector,
        "project_block_operations",
    ) is expected
    statement = conn.execute.call_args.args[0]
    assert "convalidated" in str(statement)


@pytest.mark.parametrize(
    "table_name",
    [
        "project_block_operations",
        "project_block_operation_tombstones",
        "project_block_operation_publications",
    ],
)
def test_block_schema_validation_accepts_multiline_sqlite_foreign_key(
    tmp_path,
    table_name,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / f'multiline-foreign-key-{table_name}.db'}",
        future=True,
    )
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]
    foreign_key_pattern = re.compile(
        r"FOREIGN\s+KEY\s*\(\s*document_id\s*\)\s*"
        r"REFERENCES\s+project_block_documents\s*\(\s*id\s*\)\s*"
        r"ON\s+DELETE\s+CASCADE",
        re.IGNORECASE,
    )

    with migration_engine.begin() as conn:
        table_sql = conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'table' AND name = :table_name"
            ),
            {"table_name": table_name},
        ).scalar_one()
        replacement = (
            "FOREIGN KEY (\n  document_id\n) REFERENCES "
            "project_block_documents (\n  id\n) ON DELETE\n  CASCADE"
        )
        rewritten_sql, replacement_count = foreign_key_pattern.subn(
            replacement,
            table_sql,
            count=1,
        )
        assert replacement_count == 1
        conn.exec_driver_sql(f'DROP TABLE "{table_name}"')
        conn.exec_driver_sql(rewritten_sql)
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    applied_versions = run_schema_migrations(
        migration_engine,
        component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
        lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
        migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
    )

    with migration_engine.connect() as conn:
        foreign_keys = conn.exec_driver_sql(
            f'PRAGMA foreign_key_list("{table_name}")'
        ).mappings().all()
    assert applied_versions == [1, 2, 3]
    assert len(foreign_keys) == 1
    assert foreign_keys[0]["on_delete"] == "CASCADE"
    migration_engine.dispose()


@pytest.mark.parametrize(
    "table_name",
    [
        "project_block_operations",
        "project_block_operation_tombstones",
        "project_block_operation_publications",
    ],
)
def test_block_schema_validation_rejects_commented_sqlite_foreign_key_spoof(
    tmp_path,
    table_name,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / f'commented-foreign-key-{table_name}.db'}",
        future=True,
    )
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]
    foreign_key_pattern = re.compile(
        r"FOREIGN\s+KEY\s*\(\s*document_id\s*\)\s*"
        r"REFERENCES\s+project_block_documents\s*\(\s*id\s*\)\s*"
        r"ON\s+DELETE\s+CASCADE",
        re.IGNORECASE,
    )

    with migration_engine.begin() as conn:
        table_sql = conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'table' AND name = :table_name"
            ),
            {"table_name": table_name},
        ).scalar_one()
        replacement = (
            "-- FOREIGN KEY(document_id) REFERENCES "
            "project_block_documents(id) ON DELETE CASCADE\n"
            "FOREIGN KEY(document_id) REFERENCES "
            "project_block_documents(id) ON DELETE RESTRICT"
        )
        rewritten_sql, replacement_count = foreign_key_pattern.subn(
            replacement,
            table_sql,
            count=1,
        )
        assert replacement_count == 1
        conn.exec_driver_sql(f'DROP TABLE "{table_name}"')
        conn.exec_driver_sql(rewritten_sql)
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    with pytest.raises(RuntimeError, match="foreign keys must be exactly"):
        run_schema_migrations(
            migration_engine,
            component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
            lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
            migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
        )

    with migration_engine.connect() as conn:
        foreign_keys = conn.exec_driver_sql(
            f'PRAGMA foreign_key_list("{table_name}")'
        ).mappings().all()
        applied_versions = conn.execute(
            text(
                "SELECT version FROM pycollab_schema_migrations "
                "WHERE component = :component ORDER BY version"
            ),
            {"component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT},
        ).scalars().all()
    assert len(foreign_keys) == 1
    assert foreign_keys[0]["on_delete"] == "RESTRICT"
    assert applied_versions == [1]
    migration_engine.dispose()


@pytest.mark.parametrize(
    ("id_declaration", "table_suffix", "database_name"),
    [
        (
            "id INTEGER NOT NULL PRIMARY KEY, ",
            " WITHOUT ROWID",
            "without-rowid-schema.db",
        ),
        (
            "id INTEGER NOT NULL PRIMARY KEY DESC, ",
            "",
            "descending-primary-key-schema.db",
        ),
    ],
)
def test_block_schema_validation_rejects_non_generating_sqlite_primary_key(
    tmp_path,
    id_declaration,
    table_suffix,
    database_name,
):
    migration_engine = create_engine(
        f"sqlite:///{tmp_path / database_name}",
        future=True,
    )
    Base.metadata.create_all(bind=migration_engine)
    version_one = block_schema_module.BLOCK_SCHEMA_MIGRATIONS[0]

    with migration_engine.begin() as conn:
        conn.execute(text("DROP TABLE project_block_operations"))
        conn.execute(
            text(
                "CREATE TABLE project_block_operations ("
                f"{id_declaration}"
                "document_id INTEGER NOT NULL, epoch VARCHAR(36) NOT NULL, "
                "revision INTEGER NOT NULL, user_id INTEGER NOT NULL, "
                "op_id VARCHAR(128) NOT NULL, events_json TEXT NOT NULL, "
                "result_workspace_json TEXT NOT NULL, base_hash VARCHAR(64) NOT NULL, "
                "result_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                f"UNIQUE(document_id, epoch, user_id, op_id)){table_suffix}"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE pycollab_schema_migrations ("
                "component VARCHAR(64) NOT NULL, version INTEGER NOT NULL, "
                "name VARCHAR(128) NOT NULL, checksum VARCHAR(64) NOT NULL, "
                "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "PRIMARY KEY (component, version))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO pycollab_schema_migrations "
                "(component, version, name, checksum) "
                "VALUES (:component, :version, :name, :checksum)"
            ),
            {
                "component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
                "version": version_one.version,
                "name": version_one.name,
                "checksum": version_one.checksum,
            },
        )

    with pytest.raises(
        RuntimeError,
        match="id primary key must generate values",
    ):
        run_schema_migrations(
            migration_engine,
            component=block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT,
            lock_key=block_schema_module.BLOCK_SCHEMA_MIGRATION_LOCK_KEY,
            migrations=block_schema_module.BLOCK_SCHEMA_MIGRATIONS,
        )

    with migration_engine.connect() as conn:
        applied_versions = conn.execute(
            text(
                "SELECT version FROM pycollab_schema_migrations "
                "WHERE component = :component ORDER BY version"
            ),
            {"component": block_schema_module.BLOCK_SCHEMA_MIGRATION_COMPONENT},
        ).scalars().all()

    assert applied_versions == [1]
    migration_engine.dispose()


def test_block_document_migration_rotates_corrupt_lineage(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'corrupt-block-documents.db'}", future=True)
    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[{"id":"current"}]}}'
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL, workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', epoch VARCHAR(36), "
                "revision INTEGER NOT NULL DEFAULT 0, base_revision INTEGER NOT NULL DEFAULT 0, "
                "workspace_hash VARCHAR(64), protocol_version INTEGER NOT NULL DEFAULT 1, "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operations ("
                "id INTEGER NOT NULL PRIMARY KEY, document_id INTEGER NOT NULL, "
                "epoch VARCHAR(36) NOT NULL, revision INTEGER NOT NULL, "
                "user_id INTEGER NOT NULL, op_id VARCHAR(128) NOT NULL, "
                "events_json TEXT NOT NULL, result_workspace_json TEXT NOT NULL, "
                "base_hash VARCHAR(64) NOT NULL, result_hash VARCHAR(64) NOT NULL, "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                "UNIQUE(document_id, epoch, user_id, op_id))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO project_block_documents "
                "(id, project_id, name, workspace_json, epoch, revision, base_revision, workspace_hash) "
                "VALUES (1, 1, 'Blocks', :workspace_json, 'old-epoch', 4, 2, :workspace_hash)"
            ),
            {"workspace_json": workspace_json, "workspace_hash": "0" * 64},
        )
        conn.execute(
            text(
                "INSERT INTO project_block_operations "
                "(document_id, epoch, revision, user_id, op_id, events_json, "
                "result_workspace_json, base_hash, result_hash) "
                "VALUES (1, 'old-epoch', 4, 1, 'old-op', '[]', :workspace_json, :base_hash, :result_hash)"
            ),
            {"workspace_json": workspace_json, "base_hash": "1" * 64, "result_hash": "2" * 64},
        )
        conn.commit()

        block_schema_module._migrate_project_block_documents(conn)
        repaired = conn.execute(
            text(
                "SELECT epoch, revision, base_revision, workspace_hash "
                "FROM project_block_documents WHERE id = 1"
            )
        ).one()
        operation_count = conn.execute(
            text("SELECT COUNT(*) FROM project_block_operations WHERE document_id = 1")
        ).scalar_one()
        tombstone_count = conn.execute(
            text("SELECT COUNT(*) FROM project_block_operation_tombstones WHERE document_id = 1")
        ).scalar_one()

    assert repaired[0] != "old-epoch"
    assert repaired[1] == 0
    assert repaired[2] == 0
    assert repaired[3] == blocks_module._block_workspace_hash(workspace_json)
    assert operation_count == 0
    assert tombstone_count == 0
    migration_engine.dispose()


def test_block_document_migration_backfills_old_sqlite_schema_idempotently(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'old-block-documents.db'}", future=True)
    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[{"id":"legacy"}]}}'
    with migration_engine.connect() as conn:
        conn.execute(
            text(
                "CREATE TABLE projects ("
                "id INTEGER PRIMARY KEY, entry_block_document_id INTEGER"
                ")"
            )
        )
        conn.execute(text("INSERT INTO projects (id, entry_block_document_id) VALUES (1, NULL)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, "
                "project_id INTEGER NOT NULL, "
                "name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL DEFAULT '{}', "
                "workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP"
                ")"
            )
        )
        conn.execute(
            text(
                "INSERT INTO project_block_documents "
                "(id, project_id, name, workspace_json) "
                "VALUES (1, 1, 'Blocks', :workspace_json)"
            ),
            {"workspace_json": workspace_json},
        )
        conn.commit()

        block_schema_module._migrate_project_block_documents(conn)
        first = conn.execute(
            text(
                "SELECT epoch, revision, base_revision, workspace_hash, protocol_version "
                "FROM project_block_documents WHERE id = 1"
            )
        ).one()
        conn.commit()
        block_schema_module._migrate_project_block_documents(conn)
        second = conn.execute(
            text(
                "SELECT epoch, revision, base_revision, workspace_hash, protocol_version "
                "FROM project_block_documents WHERE id = 1"
            )
        ).one()

    assert first == second
    assert first[0]
    assert first[1] == 0
    assert first[2] == 0
    assert first[3] == blocks_module._block_workspace_hash(workspace_json)
    assert first[4] == realtime_module.BLOCK_COLLABORATION_PROTOCOL_VERSION
    migration_engine.dispose()


def test_block_operation_migration_rejects_non_generating_existing_schema(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'bad-block-operations.db'}", future=True)
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL DEFAULT '{}', workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operations ("
                "id BIGINT NOT NULL PRIMARY KEY, "
                "document_id INTEGER NOT NULL, epoch VARCHAR(36) NOT NULL, "
                "revision INTEGER NOT NULL, user_id INTEGER NOT NULL, "
                "op_id VARCHAR(128) NOT NULL, events_json TEXT NOT NULL, "
                "result_workspace_json TEXT NOT NULL, base_hash VARCHAR(64) NOT NULL, "
                "result_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                "UNIQUE(document_id, epoch, user_id, op_id))"
            )
        )
        conn.commit()

        try:
            block_schema_module._migrate_project_block_documents(conn)
        except RuntimeError as exc:
            message = str(exc)
        else:
            raise AssertionError("Migration accepted a non-generating operation ID")

    assert "Incompatible project_block_operations schema" in message
    assert "id primary key must generate values" in message
    migration_engine.dispose()


def test_block_operation_tombstone_migration_rejects_incompatible_existing_schema(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'bad-block-tombstones.db'}", future=True)
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL DEFAULT '{}', workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operation_tombstones ("
                "id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL, op_id VARCHAR(128) NOT NULL)"
            )
        )
        conn.commit()

        try:
            block_schema_module._migrate_project_block_documents(conn)
        except RuntimeError as exc:
            message = str(exc)
        else:
            raise AssertionError("Migration accepted an incompatible tombstone table")

    assert "Incompatible project_block_operation_tombstones schema" in message
    assert "payload_hash" in message
    assert "missing unique keys" in message
    migration_engine.dispose()


def test_block_operation_tombstone_migration_rejects_wrong_types_and_partial_unique_indexes(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'partial-block-tombstones.db'}", future=True)
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL DEFAULT '{}', workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operation_tombstones ("
                "id INTEGER PRIMARY KEY, "
                "document_id INTEGER NOT NULL, epoch VARCHAR(36) NOT NULL, "
                "revision INTEGER NOT NULL, base_revision INTEGER NOT NULL, "
                "user_id INTEGER NOT NULL, op_id VARCHAR(128) NOT NULL, "
                "payload_hash INTEGER NOT NULL, base_hash VARCHAR(64) NOT NULL, "
                "result_hash VARCHAR(64) NOT NULL, protocol_version INTEGER NOT NULL DEFAULT 1, "
                "created_at DATETIME NOT NULL, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE)"
            )
        )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX uq_partial_revision "
                "ON project_block_operation_tombstones (document_id, epoch, revision) "
                "WHERE revision > 0"
            )
        )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX uq_partial_op "
                "ON project_block_operation_tombstones (document_id, epoch, user_id, op_id) "
                "WHERE op_id <> ''"
            )
        )
        conn.commit()

        try:
            block_schema_module._migrate_project_block_documents(conn)
        except RuntimeError as exc:
            message = str(exc)
        else:
            raise AssertionError("Migration accepted invalid types and partial unique indexes")

    assert "payload_hash has type INTEGER" in message
    assert "missing unique keys" in message
    migration_engine.dispose()


def test_block_operation_tombstone_migration_rejects_non_generating_id_and_extra_columns(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'invalid-block-tombstone-id.db'}", future=True)
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL DEFAULT '{}', workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operation_tombstones ("
                "id BIGINT NOT NULL PRIMARY KEY, "
                "document_id INTEGER NOT NULL, epoch VARCHAR(36) NOT NULL, "
                "revision INTEGER NOT NULL, base_revision INTEGER NOT NULL, "
                "user_id INTEGER NOT NULL, op_id VARCHAR(128) NOT NULL, "
                "payload_hash VARCHAR(64) NOT NULL, base_hash VARCHAR(64) NOT NULL, "
                "result_hash VARCHAR(64) NOT NULL, protocol_version INTEGER NOT NULL DEFAULT 1, "
                "created_at DATETIME NOT NULL, required_extra TEXT NOT NULL, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                "UNIQUE(document_id, epoch, user_id, op_id))"
            )
        )
        conn.commit()

        try:
            block_schema_module._migrate_project_block_documents(conn)
        except RuntimeError as exc:
            message = str(exc)
        else:
            raise AssertionError("Migration accepted a non-generating ID and extra required column")

    assert "id primary key must generate values" in message
    assert "unexpected columns required_extra" in message
    migration_engine.dispose()


def test_block_operation_tombstone_migration_backfills_replay_rows_idempotently(tmp_path):
    migration_engine = create_engine(f"sqlite:///{tmp_path / 'block-tombstones.db'}", future=True)
    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[{"id":"accepted"}]}}'
    base_hash = blocks_module._block_workspace_hash("{}")
    result_hash = blocks_module._block_workspace_hash(workspace_json)
    events_json = '[{"blockId":"accepted","type":"create"}]'
    with migration_engine.connect() as conn:
        conn.execute(text("CREATE TABLE projects (id INTEGER PRIMARY KEY, entry_block_document_id INTEGER)"))
        conn.execute(
            text(
                "CREATE TABLE project_block_documents ("
                "id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name VARCHAR NOT NULL, "
                "workspace_json TEXT NOT NULL, workspace_version INTEGER NOT NULL DEFAULT 1, "
                "generated_entry_module VARCHAR NOT NULL DEFAULT 'main.py', epoch VARCHAR(36), "
                "revision INTEGER NOT NULL DEFAULT 0, base_revision INTEGER NOT NULL DEFAULT 0, "
                "workspace_hash VARCHAR(64), protocol_version INTEGER NOT NULL DEFAULT 1, "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE project_block_operations ("
                "id INTEGER NOT NULL PRIMARY KEY, document_id INTEGER NOT NULL, "
                "epoch VARCHAR(36) NOT NULL, revision INTEGER NOT NULL, "
                "user_id INTEGER NOT NULL, op_id VARCHAR(128) NOT NULL, "
                "events_json TEXT NOT NULL, result_workspace_json TEXT NOT NULL, "
                "base_hash VARCHAR(64) NOT NULL, result_hash VARCHAR(64) NOT NULL, "
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                "FOREIGN KEY(document_id) REFERENCES project_block_documents(id) ON DELETE CASCADE, "
                "UNIQUE(document_id, epoch, revision), "
                "UNIQUE(document_id, epoch, user_id, op_id))"
            )
        )
        conn.execute(
            text(
                "INSERT INTO project_block_documents "
                "(id, project_id, name, workspace_json, epoch, revision, base_revision, "
                "workspace_hash, protocol_version) "
                "VALUES (1, 1, 'Blocks', :workspace_json, 'epoch-1', 1, 0, :workspace_hash, 1)"
            ),
            {"workspace_json": workspace_json, "workspace_hash": result_hash},
        )
        conn.execute(
            text(
                "INSERT INTO project_block_operations "
                "(document_id, epoch, revision, user_id, op_id, events_json, "
                "result_workspace_json, base_hash, result_hash) "
                "VALUES (1, 'epoch-1', 1, 7, 'migrated-op', :events_json, "
                ":workspace_json, :base_hash, :result_hash)"
            ),
            {
                "events_json": events_json,
                "workspace_json": workspace_json,
                "base_hash": base_hash,
                "result_hash": result_hash,
            },
        )
        conn.commit()

        block_schema_module._migrate_project_block_documents(conn)
        first = conn.execute(
            text(
                "SELECT epoch, revision, base_revision, user_id, op_id, payload_hash, "
                "base_hash, result_hash, protocol_version "
                "FROM project_block_operation_tombstones WHERE document_id = 1"
            )
        ).one()
        conn.commit()
        block_schema_module._migrate_project_block_documents(conn)
        count = conn.execute(
            text("SELECT COUNT(*) FROM project_block_operation_tombstones WHERE document_id = 1")
        ).scalar_one()

    expected_payload_hash = blocks_module._block_operation_payload_hash(
        protocol_version=realtime_module.BLOCK_COLLABORATION_PROTOCOL_VERSION,
        epoch="epoch-1",
        base_revision=0,
        base_hash=base_hash,
        events=json.loads(events_json),
        workspace_json=workspace_json,
    )
    assert first == (
        "epoch-1",
        1,
        0,
        7,
        "migrated-op",
        expected_payload_hash,
        base_hash,
        result_hash,
        realtime_module.BLOCK_COLLABORATION_PROTOCOL_VERSION,
    )
    assert count == 1
    migration_engine.dispose()


def test_pybricks_project_creates_default_block_document():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "Blocks Lab", "project_type": "pybricks"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()

    assert project["editor_mode"] == "text"
    assert len(project["block_documents"]) == 1
    assert project["entry_block_document_id"] == project["block_documents"][0]["id"]
    assert project["block_documents"][0]["generated_entry_module"] == "main.py"
    assert "blockGlobalStart" in project["block_documents"][0]["workspace_json"]

    client.close()
    _clear_block_state()


def test_spike_project_creates_spike_block_document_and_defaults_to_blocks():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "SPIKE Lab", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()

    assert project["project_type"] == "spike"
    assert project["editor_mode"] == "blocks"
    assert len(project["block_documents"]) == 1
    assert project["entry_block_document_id"] == project["block_documents"][0]["id"]
    assert project["block_documents"][0]["generated_entry_module"] == "main.py"
    assert "spike_when_started" in project["block_documents"][0]["workspace_json"]
    assert "blockGlobalStart" not in project["block_documents"][0]["workspace_json"]

    client.close()
    _clear_block_state()


def test_duplicate_project_copies_durable_block_documents():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "Blocks Source", "project_type": "pybricks"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    source_document = project["block_documents"][0]
    durable_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "pybricks_motor_run", "id": "durable"}],
            }
        }
    )
    persisted = client.patch(
        f"/projects/{project['id']}/block-documents/{source_document['id']}",
        json={"workspace_json": durable_workspace},
        headers=headers,
    )
    assert persisted.status_code == 200
    persisted_document = persisted.json()

    stale_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "pybricks_motor_run", "id": "stale-cache"}],
            }
        }
    )
    realtime_module._block_states[source_document["id"]] = realtime_module._BlockSyncState(
        project_id=project["id"],
        workspace_json=stale_workspace,
        epoch=persisted_document["epoch"],
        workspace_hash=blocks_module._block_workspace_hash(stale_workspace),
        rev=2,
        base_rev=1,
    )

    duplicate = client.post(f"/projects/{project['id']}/duplicate", headers=headers)
    assert duplicate.status_code == 200
    duplicated_project = duplicate.json()

    assert duplicated_project["editor_mode"] == "text"
    assert len(duplicated_project["block_documents"]) == 1
    assert (
        duplicated_project["block_documents"][0]["workspace_json"]
        == durable_workspace
    )
    assert duplicated_project["entry_block_document_id"] == duplicated_project["block_documents"][0]["id"]

    client.close()
    _clear_block_state()


def test_spike_snapshot_restores_and_exports_live_block_workspace():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    project_response = client.post(
        "/projects",
        json={"name": "SPIKE Checkpoint", "project_type": "spike"},
        headers=headers,
    )
    assert project_response.status_code == 200
    project = project_response.json()
    document = project["block_documents"][0]
    baseline_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "spike_when_started", "id": "baseline"}],
            },
            "pycollabSpike": {"extensions": []},
        }
    )
    changed_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "spike_motor_start", "id": "changed"}],
            },
            "pycollabSpike": {"extensions": []},
        }
    )

    update = client.patch(
        f"/projects/{project['id']}/block-documents/{document['id']}",
        json={"workspace_json": baseline_workspace},
        headers=headers,
    )
    assert update.status_code == 200
    snapshot_response = client.post(
        f"/projects/{project['id']}/snapshots",
        json={"name": "Blocks baseline"},
        headers=headers,
    )
    assert snapshot_response.status_code == 200
    snapshot = snapshot_response.json()
    assert snapshot["block_document_count"] == 1

    update = client.patch(
        f"/projects/{project['id']}/block-documents/{document['id']}",
        json={"workspace_json": changed_workspace},
        headers=headers,
    )
    assert update.status_code == 200

    inspect = client.get(
        f"/projects/{project['id']}/snapshots/{snapshot['id']}/inspect",
        headers=headers,
    )
    assert inspect.status_code == 200
    assert inspect.json()["changed_block_document_count"] == 1
    assert inspect.json()["block_documents"][0]["status"] == "modified"

    restore = client.post(
        f"/projects/{project['id']}/snapshots/{snapshot['id']}/restore",
        json={"create_safety_snapshot": False},
        headers=headers,
    )
    assert restore.status_code == 200
    assert restore.json()["updated_block_documents"] == 1
    restored_project = client.get(f"/projects/{project['id']}", headers=headers).json()
    assert restored_project["block_documents"][0]["workspace_json"] == baseline_workspace

    export = client.get(
        f"/projects/{project['id']}/snapshots/{snapshot['id']}/export",
        headers=headers,
    )
    assert export.status_code == 200
    archive = zipfile.ZipFile(io.BytesIO(export.content))
    block_path = next(name for name in archive.namelist() if name.endswith(".blocks.json"))
    exported_workspace = json.loads(archive.read(block_path))["workspace"]
    assert exported_workspace["blocks"]["blocks"][0]["id"] == "baseline"
    archive.close()

    stale_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "spike_motor_start", "id": "stale-export"}],
            },
            "pycollabSpike": {"extensions": []},
        }
    )
    restored_document = restored_project["block_documents"][0]
    realtime_module._block_states[document["id"]] = realtime_module._BlockSyncState(
        project_id=project["id"],
        workspace_json=stale_workspace,
        epoch=restored_document["epoch"],
        workspace_hash=blocks_module._block_workspace_hash(stale_workspace),
        rev=8,
        base_rev=8,
    )

    project_export = client.get(f"/projects/{project['id']}/export", headers=headers)
    assert project_export.status_code == 200
    project_archive = zipfile.ZipFile(io.BytesIO(project_export.content))
    assert any(name.endswith("/pycollab-project.json") for name in project_archive.namelist())
    project_block_path = next(
        name for name in project_archive.namelist() if name.endswith(".blocks.json")
    )
    exported_project_workspace = json.loads(
        project_archive.read(project_block_path)
    )["workspace"]
    assert exported_project_workspace["blocks"]["blocks"][0]["id"] == "baseline"
    project_archive.close()

    client.close()
    _clear_block_state()


def test_full_snapshot_restore_reconciles_empty_block_document_set():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)

    created = client.post(
        "/projects",
        json={"name": "Empty Blocks Snapshot", "project_type": "spike"},
        headers=headers,
    )
    assert created.status_code == 200
    project = created.json()
    original_document = project["block_documents"][0]

    deleted = client.delete(
        f"/projects/{project['id']}/block-documents/{original_document['id']}",
        headers=headers,
    )
    assert deleted.status_code == 200

    snapshot_response = client.post(
        f"/projects/{project['id']}/snapshots",
        json={"name": "No block documents"},
        headers=headers,
    )
    assert snapshot_response.status_code == 200
    snapshot = snapshot_response.json()
    assert snapshot["block_document_count"] == 0

    added = client.post(
        f"/projects/{project['id']}/block-documents",
        json={"name": "Added later"},
        headers=headers,
    )
    assert added.status_code == 200
    added_document = added.json()

    fixture_db = SessionLocal()
    try:
        fixture_db.add_all(
            [
                models.ProjectBlockOperation(
                    document_id=added_document["id"],
                    epoch=added_document["epoch"],
                    revision=1,
                    user_id=user["id"],
                    op_id="empty-restore-operation",
                    events_json="[{}]",
                    result_workspace_json=added_document["workspace_json"],
                    base_hash=added_document["workspace_hash"],
                    result_hash=added_document["workspace_hash"],
                ),
                models.ProjectBlockOperationTombstone(
                    document_id=added_document["id"],
                    epoch=added_document["epoch"],
                    revision=1,
                    base_revision=0,
                    user_id=user["id"],
                    op_id="empty-restore-operation",
                    payload_hash="a" * 64,
                    base_hash=added_document["workspace_hash"],
                    result_hash=added_document["workspace_hash"],
                    protocol_version=added_document["protocol_version"],
                ),
                models.ProjectBlockOperationPublication(
                    document_id=added_document["id"],
                    epoch=added_document["epoch"],
                    revision=1,
                    payload_json=json.dumps(
                        {
                            "projectId": project["id"],
                            "documentId": added_document["id"],
                            "epoch": added_document["epoch"],
                            "rev": 1,
                        }
                    ),
                ),
            ]
        )
        fixture_db.commit()
    finally:
        fixture_db.close()

    restored = client.post(
        f"/projects/{project['id']}/snapshots/{snapshot['id']}/restore",
        json={"create_safety_snapshot": False},
        headers=headers,
    )
    assert restored.status_code == 200
    assert restored.json()["updated_block_documents"] == 1

    restored_project = client.get(
        f"/projects/{project['id']}",
        headers=headers,
    ).json()
    assert restored_project["block_documents"] == []
    assert restored_project["entry_block_document_id"] is None
    assert added_document["id"] not in realtime_module._block_states
    assert added_document["id"] not in realtime_module._block_locks
    assert added_document["id"] not in realtime_module._block_publication_locks

    verification_db = SessionLocal()
    try:
        assert verification_db.query(models.ProjectBlockDocument).filter(
            models.ProjectBlockDocument.id == added_document["id"]
        ).count() == 0
        assert verification_db.query(models.ProjectBlockOperation).filter(
            models.ProjectBlockOperation.document_id == added_document["id"]
        ).count() == 0
        assert verification_db.query(models.ProjectBlockOperationTombstone).filter(
            models.ProjectBlockOperationTombstone.document_id == added_document["id"]
        ).count() == 0
        assert verification_db.query(models.ProjectBlockOperationPublication).filter(
            models.ProjectBlockOperationPublication.document_id
            == added_document["id"]
        ).count() == 0
    finally:
        verification_db.close()

    client.close()
    _clear_block_state()


def test_block_document_crud_routes():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "Blocks CRUD", "project_type": "pybricks"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    default_document = project["block_documents"][0]

    created = client.post(
        f"/projects/{project['id']}/block-documents",
        json={"name": "Drive Base"},
        headers=headers,
    )
    assert created.status_code == 200
    created_document = created.json()
    assert created_document["name"] == "Drive Base"
    assert created_document["generated_entry_module"] == "drive_base.py"

    renamed = client.patch(
        f"/projects/{project['id']}/block-documents/{created_document['id']}",
        json={"name": "Sensors"},
        headers=headers,
    )
    assert renamed.status_code == 200
    renamed_document = renamed.json()
    assert renamed_document["name"] == "Sensors"
    assert renamed_document["generated_entry_module"] == "sensors.py"

    deleted = client.delete(
        f"/projects/{project['id']}/block-documents/{default_document['id']}",
        headers=headers,
    )
    assert deleted.status_code == 200

    refreshed = client.get(f"/projects/{project['id']}", headers=headers)
    assert refreshed.status_code == 200
    refreshed_project = refreshed.json()
    assert len(refreshed_project["block_documents"]) == 1
    assert refreshed_project["block_documents"][0]["id"] == created_document["id"]
    assert refreshed_project["entry_block_document_id"] == created_document["id"]

    client.close()
    _clear_block_state()


def test_block_document_crud_keeps_live_state_and_tree_broadcasts_in_sync():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Live Block CRUD", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        initial_workspace = '{"blocks":{"languageVersion":0,"blocks":[]}}'
        created = client.post(
            f"/projects/{project['id']}/block-documents",
            json={"name": "Live State", "workspace_json": initial_workspace},
            headers=headers,
        )
        assert created.status_code == 200
        document = created.json()
        state = realtime_module._block_states[document["id"]]
        assert (state.workspace_json, state.rev) == (initial_workspace, 0)

        updated_workspace = '{"blocks":{"languageVersion":0,"blocks":[{"type":"spike_when_started","id":"start"}]}}'
        updated = client.patch(
            f"/projects/{project['id']}/block-documents/{document['id']}",
            json={"workspace_json": updated_workspace},
            headers=headers,
        )
        assert updated.status_code == 200
        assert updated.json()["workspace_json"] == updated_workspace
        assert updated.json()["rev"] == 0
        assert updated.json()["epoch"] != document["epoch"]
        assert updated.json()["workspace_hash"] == blocks_module._block_workspace_hash(updated_workspace)
        replacement_state = realtime_module._block_states[document["id"]]
        assert replacement_state is not state
        assert (state.workspace_json, state.rev) == (initial_workspace, 0)
        state = replacement_state
        assert (state.workspace_json, state.rev, state.base_rev, state.ops) == (updated_workspace, 0, 0, [])

        tree_updates = [payload for event, payload, *_ in emitted if event == "project_tree_updated"]
        updated_tree_document = next(
            item for item in tree_updates[-1]["blockDocuments"] if item["id"] == document["id"]
        )
        assert updated_tree_document["workspace_json"] == updated_workspace
        assert updated_tree_document["rev"] == 0
        assert updated_tree_document["epoch"] == updated.json()["epoch"]

        deleted = client.delete(
            f"/projects/{project['id']}/block-documents/{document['id']}",
            headers=headers,
        )
        assert deleted.status_code == 200
        assert document["id"] not in realtime_module._block_states
        assert document["id"] not in realtime_module._block_locks
        tree_updates = [payload for event, payload, *_ in emitted if event == "project_tree_updated"]
        assert all(item["id"] != document["id"] for item in tree_updates[-1]["blockDocuments"])
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_normal_projects_hide_and_reject_block_documents():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "Plain Python", "project_type": "normal"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    assert project["block_documents"] == []

    db = SessionLocal()
    try:
        db.add(
            models.ProjectBlockDocument(
                project_id=project["id"],
                name="Leaked Blocks",
                workspace_json="{}",
                workspace_version=1,
                generated_entry_module="leaked_blocks.py",
            )
        )
        db.commit()
    finally:
        db.close()

    refreshed = client.get(f"/projects/{project['id']}", headers=headers)
    assert refreshed.status_code == 200
    assert refreshed.json()["block_documents"] == []

    created = client.post(
        f"/projects/{project['id']}/block-documents",
        json={"name": "Should Fail"},
        headers=headers,
    )
    assert created.status_code == 400
    assert created.json()["detail"] == "Block files are only supported for robotics projects"

    client.close()
    _clear_block_state()


def test_pybricks_host_page_is_served_directly():
    client = TestClient(app)

    response = client.get("/pybricks-blocks-host.html")

    assert response.status_code == 200
    assert "Pybricks Blocks Host" in response.text
    assert "<script type=\"module\" src=\"/pybricks-blocks-host.js\"></script>" in response.text

    client.close()


def test_pybricks_host_page_bypasses_spa_html_fallback():
    client = TestClient(app)

    response = client.get(
        "/pybricks-blocks-host.html",
        headers={"Accept": "text/html"},
    )

    assert response.status_code == 200
    assert "Pybricks Blocks Host" in response.text
    assert "Did you forget a semicolon somewhere" not in response.text

    client.close()


def test_blocks_op_and_snapshot_roundtrip():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)

    response = client.post(
        "/projects",
        json={"name": "Realtime Blocks", "project_type": "pybricks"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]

    realtime_module._sid_info["sid-1"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }

    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        workspace_json = '{"languageVersion":0,"blocks":{"blocks":[]}}'
        transaction = [
            {"type": "create", "blockId": "child"},
            {"type": "move", "blockId": "child", "newParentId": "parent"},
            {"type": "change", "blockId": "child", "name": "FIELD", "newValue": "10"},
        ]
        asyncio.run(
            blocks_module.blocks_op(
                "sid-1",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "op-1",
                    "events": transaction,
                    "workspaceJson": workspace_json,
                },
            )
        )

        assert any(event == "blocks_op_ack" for event, *_ in emitted)
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert len(broadcasts) == 1
        assert broadcasts[0]["events"] == transaction
        assert broadcasts[0]["event"] == transaction[-1]
        state = realtime_module._block_states[document["id"]]
        assert state.rev == 1
        assert state.workspace_json == workspace_json
        assert state.ops[0].events == transaction

        emitted.clear()
        asyncio.run(
            blocks_module.blocks_sync_request(
                "sid-1",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "fromRev": 0,
                },
            )
        )
        sync_batches = [payload for event, payload, *_ in emitted if event == "blocks_ops"]
        assert len(sync_batches) == 1
        assert sync_batches[0]["ops"][0]["events"] == transaction
        assert sync_batches[0]["ops"][0]["event"] == transaction[-1]

        # A replay too large to send op by op falls back to one snapshot.
        emitted.clear()
        original_budget = blocks_module.MAX_BLOCK_REPLAY_BYTES
        blocks_module.MAX_BLOCK_REPLAY_BYTES = 10
        try:
            asyncio.run(
                blocks_module.blocks_sync_request(
                    "sid-1",
                    {"projectId": project["id"], "documentId": document["id"], "fromRev": 0},
                )
            )
        finally:
            blocks_module.MAX_BLOCK_REPLAY_BYTES = original_budget
        assert [event for event, *_ in emitted] == ["blocks_snapshot"]

        db = SessionLocal()
        try:
            persisted = (
                db.query(models.ProjectBlockDocument)
                .filter(models.ProjectBlockDocument.id == document["id"])
                .first()
            )
            assert persisted is not None
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_write_rejects_non_integer_base_revision_values():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Strict Block Revision", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-strict-revision"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        for base_revision in (False, 0.9, "0"):
            asyncio.run(
                blocks_module.blocks_op(
                    "sid-strict-revision",
                    {
                        "projectId": project["id"],
                        "documentId": document["id"],
                        "baseRev": base_revision,
                        "epoch": document["epoch"],
                        "baseHash": document["workspace_hash"],
                        "opId": f"invalid-revision-{base_revision!r}",
                        "event": {"type": "create", "blockId": "invalid"},
                        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
                    },
                )
            )

        assert emitted == []
        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 0
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_blocks_op_revalidates_database_edit_permission():
    _clear_block_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)
    _, collaborator = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Revoked Block Editor", "project_type": "spike"},
        headers=owner_headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]

    db = SessionLocal()
    try:
        db.add(
            models.ProjectCollaborator(
                project_id=project["id"],
                user_id=collaborator["id"],
                role="editor",
            )
        )
        db.commit()
    finally:
        db.close()

    realtime_module._sid_info["sid-revoked-editor"] = {
        "user_id": collaborator["id"],
        "account_incarnation": _account_incarnation(collaborator["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": collaborator["display_name"],
    }

    db = SessionLocal()
    try:
        db.query(models.ProjectCollaborator).filter(
            models.ProjectCollaborator.project_id == project["id"],
            models.ProjectCollaborator.user_id == collaborator["id"],
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()

    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-revoked-editor",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "revoked-editor-op",
                    "event": {"type": "create", "blockId": "unauthorized"},
                    "workspaceJson": (
                        '{"blocks":{"languageVersion":0,"blocks":'
                        '[{"id":"unauthorized"}]}}'
                    ),
                },
            )
        )

        assert emitted == []
        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 0
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_deleting_collaboration_actor_preserves_pending_publication():
    _clear_block_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)
    _, collaborator = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Retired Collaboration Actor", "project_type": "spike"},
        headers=owner_headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    db = SessionLocal()
    try:
        db.add(
            models.ProjectCollaborator(
                project_id=project["id"],
                user_id=collaborator["id"],
                role="editor",
            )
        )
        db.commit()
    finally:
        db.close()
    realtime_module._sid_info["sid-retired-actor"] = {
        "user_id": collaborator["id"],
        "account_incarnation": _account_incarnation(collaborator["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": collaborator["display_name"],
    }
    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[{"id":"retained"}]}}'
    emitted = []
    fail_publication = True

    async def fake_emit(event, payload, room=None, skip_sid=None):
        nonlocal fail_publication
        if event == "blocks_op" and fail_publication:
            raise RuntimeError("simulated publication failure")
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-retired-actor",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "retired-actor-op",
                    "event": {"type": "create", "blockId": "retained"},
                    "workspaceJson": workspace_json,
                },
            )
        )

        assert [
            payload["rev"]
            for event, payload, *_ in emitted
            if event == "blocks_op_ack"
        ] == [1]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 1
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 1

            collaborator_row = db.query(models.User).filter(
                models.User.id == collaborator["id"]
            ).one()
            cleanup = accounts_module._delete_user_account(db, collaborator_row)
            db.commit()
            realtime_module._clear_user_block_cleanup_caches(cleanup)

            refreshed = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert refreshed.workspace_json == workspace_json
            assert refreshed.epoch == document["epoch"]
            assert refreshed.revision == 1
            assert refreshed.base_revision == 1
            assert refreshed.workspace_hash == blocks_module._block_workspace_hash(
                workspace_json
            )
            assert cleanup.deleted_document_ids == []
            assert document["id"] in cleanup.retired_document_ids
            assert document["id"] not in realtime_module._block_publication_locks
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 1
        finally:
            db.close()

        fail_publication = False
        emitted.clear()
        published = asyncio.run(
            blocks_module._drain_block_operation_publications(
                project["id"],
                document["id"],
            )
        )
        assert published == 1
        publications = [
            (payload, room)
            for event, payload, room, _ in emitted
            if event == "blocks_op"
        ]
        assert len(publications) == 1
        assert publications[0][0]["rev"] == 1
        assert publications[0][0]["workspaceJson"] == workspace_json
        assert publications[0][1] == f"project_{project['id']}"

        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_actor_deletion_waits_for_first_inflight_operation(
    tmp_path,
    monkeypatch,
):
    _clear_block_state()
    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / 'actor-lifecycle.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    lifecycle_session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )
    setup_db = lifecycle_session_factory()
    try:
        owner = models.User(
            username="lifecycle-owner",
            password_hash="unused",
            display_name="Lifecycle Owner",
        )
        actor = models.User(
            username="lifecycle-actor",
            password_hash="unused",
            display_name="Lifecycle Actor",
        )
        setup_db.add_all([owner, actor])
        setup_db.flush()
        project = models.Project(
            name="Lifecycle Project",
            owner_id=owner.id,
            project_type="spike",
        )
        setup_db.add(project)
        setup_db.flush()
        initial_workspace = '{"blocks":{"languageVersion":0,"blocks":[]}}'
        document = models.ProjectBlockDocument(
            project_id=project.id,
            name="Blocks",
            workspace_json=initial_workspace,
            epoch=str(uuid.uuid4()),
            revision=0,
            base_revision=0,
            workspace_hash=blocks_module._block_workspace_hash(initial_workspace),
        )
        setup_db.add(document)
        setup_db.add(
            models.ProjectCollaborator(
                project_id=project.id,
                user_id=actor.id,
                role="editor",
            )
        )
        setup_db.commit()
        owner_id = owner.id
        actor_id = actor.id
        actor_incarnation = actor.account_incarnation
        project_id = project.id
        document_id = document.id
        document_epoch = document.epoch
        initial_hash = document.workspace_hash
    finally:
        setup_db.close()

    realtime_module._sid_info["sid-first-operation"] = {
        "user_id": actor_id,
        "account_incarnation": actor_incarnation,
        "is_admin": False,
        "project_id": project_id,
        "can_edit": True,
        "name": "Lifecycle Actor",
    }
    operation_fenced = threading.Event()
    release_operation = threading.Event()
    deletion_started = threading.Event()
    deletion_finished = threading.Event()
    thread_errors = []
    deletion_cleanup = []
    post_commit_sql = []
    post_commit_guard = threading.local()
    original_socket_lifecycle_fence = (
        access_module._fence_socket_session_lifecycle
    )

    def record_post_commit_sql(
        _conn,
        _cursor,
        statement,
        _parameters,
        _context,
        _executemany,
    ):
        if getattr(post_commit_guard, "active", False):
            post_commit_sql.append(statement)

    event.listen(
        lifecycle_engine,
        "before_cursor_execute",
        record_post_commit_sql,
    )

    def operation_session_factory():
        db = lifecycle_session_factory()
        real_commit = db.commit

        def commit_then_wait_for_deletion():
            real_commit()
            if not deletion_finished.wait(timeout=3):
                raise RuntimeError("timed out waiting for post-commit deletion")
            post_commit_guard.active = True

        db.commit = commit_then_wait_for_deletion
        return db

    def pause_after_operation_fence(db, session):
        allowed = original_socket_lifecycle_fence(db, session)
        if allowed and session.get("user_id") == actor_id:
            operation_fenced.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing fenced operation")
        return allowed

    async def fake_emit(*_args, **_kwargs):
        return None

    async def skip_publication_drain(*_args, **_kwargs):
        return 0

    monkeypatch.setattr(database_module, "SessionLocal", operation_session_factory)
    monkeypatch.setattr(
        blocks_module,
        "_fence_socket_session_lifecycle",
        pause_after_operation_fence,
    )
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    monkeypatch.setattr(
        blocks_module,
        "_drain_block_operation_publications",
        skip_publication_drain,
    )

    committed_workspace = (
        '{"blocks":{"languageVersion":0,"blocks":[{"id":"first-write"}]}}'
    )

    def run_operation():
        try:
            asyncio.run(
                blocks_module.blocks_op(
                    "sid-first-operation",
                    {
                        "projectId": project_id,
                        "documentId": document_id,
                        "baseRev": 0,
                        "epoch": document_epoch,
                        "baseHash": initial_hash,
                        "opId": "first-inflight-operation",
                        "event": {"type": "create", "blockId": "first-write"},
                        "workspaceJson": committed_workspace,
                    },
                )
            )
        except Exception as exc:  # pragma: no cover - asserted below
            thread_errors.append(exc)

    def delete_actor():
        db = lifecycle_session_factory()
        deletion_started.set()
        try:
            locked_actor = access_module._fence_user_for_deletion(db, actor_id)
            if locked_actor is None:
                raise RuntimeError("actor disappeared before deletion fence")
            access_module._revoke_user_socket_sessions(
                actor_id,
                locked_actor.account_incarnation,
            )
            cleanup = accounts_module._delete_user_account(db, locked_actor)
            db.commit()
            realtime_module._clear_user_block_cleanup_caches(cleanup)
            deletion_cleanup.append(cleanup)
        except Exception as exc:  # pragma: no cover - asserted below
            db.rollback()
            thread_errors.append(exc)
        finally:
            db.close()
            deletion_finished.set()

    operation_thread = threading.Thread(target=run_operation)
    deletion_thread = threading.Thread(target=delete_actor)
    operation_thread.start()
    assert operation_fenced.wait(timeout=2)
    deletion_thread.start()
    assert deletion_started.wait(timeout=1)
    assert not deletion_finished.wait(timeout=0.1)
    release_operation.set()
    operation_thread.join(timeout=5)
    deletion_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert not deletion_thread.is_alive()
        assert thread_errors == []
        assert post_commit_sql == []
        assert len(deletion_cleanup) == 1
        assert document_id in deletion_cleanup[0].retired_document_ids

        verify_db = lifecycle_session_factory()
        try:
            persisted = verify_db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document_id
            ).one()
            assert persisted.revision == 1
            assert persisted.base_revision == 1
            assert persisted.workspace_json == committed_workspace
            assert verify_db.get(models.User, actor_id) is None
            assert verify_db.get(models.User, owner_id) is not None
            assert verify_db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document_id
            ).count() == 0
            assert verify_db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document_id
            ).count() == 0
            assert verify_db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document_id
            ).count() == 1
        finally:
            verify_db.close()
    finally:
        event.remove(
            lifecycle_engine,
            "before_cursor_execute",
            record_post_commit_sql,
        )
        lifecycle_engine.dispose()
        _clear_block_state()


def test_deletion_first_revokes_stale_session_across_user_id_reuse(
    tmp_path,
    monkeypatch,
):
    _clear_block_state()
    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / 'actor-id-reuse.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    lifecycle_session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )
    setup_db = lifecycle_session_factory()
    try:
        admin = models.User(
            username="lifecycle-admin",
            password_hash="unused",
            display_name="Lifecycle Admin",
            is_admin=True,
        )
        actor = models.User(
            username="deleted-lifecycle-actor",
            password_hash="unused",
            display_name="Deleted Lifecycle Actor",
        )
        setup_db.add_all([admin, actor])
        setup_db.flush()
        project = models.Project(
            name="ID Reuse Project",
            owner_id=admin.id,
            project_type="spike",
        )
        setup_db.add(project)
        setup_db.flush()
        initial_workspace = '{"blocks":{"languageVersion":0,"blocks":[]}}'
        document = models.ProjectBlockDocument(
            project_id=project.id,
            name="Blocks",
            workspace_json=initial_workspace,
            epoch=str(uuid.uuid4()),
            revision=0,
            base_revision=0,
            workspace_hash=blocks_module._block_workspace_hash(initial_workspace),
        )
        setup_db.add(document)
        setup_db.add(
            models.ProjectCollaborator(
                project_id=project.id,
                user_id=actor.id,
                role="editor",
            )
        )
        setup_db.commit()
        admin_id = admin.id
        actor_id = actor.id
        actor_incarnation = actor.account_incarnation
        project_id = project.id
        document_id = document.id
        document_epoch = document.epoch
        initial_hash = document.workspace_hash
    finally:
        setup_db.close()

    stale_session = {
        "user_id": actor_id,
        "account_incarnation": actor_incarnation,
        "is_admin": False,
        "project_id": project_id,
        "can_edit": True,
        "name": "Deleted Lifecycle Actor",
    }
    realtime_module._sid_info["sid-deleted-actor"] = stale_session
    disconnected = []
    emitted = []

    async def fake_disconnect(sid, namespace=None):
        disconnected.append((sid, namespace))

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    def simulate_other_worker_revocation(_user_id, _account_incarnation=None):
        return [], []

    operation_entered = threading.Event()
    release_operation = threading.Event()
    operation_errors = []
    original_socket_lifecycle_fence = (
        access_module._fence_socket_session_lifecycle
    )

    def pause_before_actor_fence(db, session):
        if session.get("user_id") == actor_id:
            operation_entered.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing deletion-first operation")
        return original_socket_lifecycle_fence(db, session)

    attempted_workspace = (
        '{"blocks":{"languageVersion":0,"blocks":'
        '[{"id":"must-not-commit"}]}}'
    )

    def run_stale_operation():
        try:
            asyncio.run(
                blocks_module.blocks_op(
                    "sid-deleted-actor",
                    {
                        "projectId": project_id,
                        "documentId": document_id,
                        "baseRev": 0,
                        "epoch": document_epoch,
                        "baseHash": initial_hash,
                        "opId": "stale-session-after-id-reuse",
                        "event": {
                            "type": "create",
                            "blockId": "must-not-commit",
                        },
                        "workspaceJson": attempted_workspace,
                    },
                )
            )
        except Exception as exc:  # pragma: no cover - asserted below
            operation_errors.append(exc)

    monkeypatch.setattr(database_module, "SessionLocal", lifecycle_session_factory)
    monkeypatch.setattr(realtime_module.sio, "disconnect", fake_disconnect)
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    monkeypatch.setattr(
        accounts_module,
        "_revoke_user_socket_sessions",
        simulate_other_worker_revocation,
    )
    monkeypatch.setattr(
        blocks_module,
        "_fence_socket_session_lifecycle",
        pause_before_actor_fence,
    )

    operation_thread = threading.Thread(target=run_stale_operation)
    operation_thread.start()
    assert operation_entered.wait(timeout=2)

    delete_db = lifecycle_session_factory()
    try:
        current_admin = authenticated_user(delete_db, admin_id)
        result = asyncio.run(
            admin_module.admin_delete_user(
                actor_id,
                current_user=current_admin,
                db=delete_db,
            )
        )
        assert result == {"status": "deleted"}
    finally:
        delete_db.close()

    assert stale_session["can_edit"] is True
    assert "is_banned" not in stale_session
    assert disconnected == []

    replacement_db = lifecycle_session_factory()
    try:
        replacement = models.User(
            id=actor_id,
            username="replacement-lifecycle-actor",
            password_hash="unused",
            display_name="Replacement Lifecycle Actor",
        )
        replacement_db.add(replacement)
        replacement_db.flush()
        replacement_incarnation = replacement.account_incarnation
        replacement_db.add(
            models.ProjectCollaborator(
                project_id=project_id,
                user_id=actor_id,
                role="editor",
            )
        )
        replacement_db.commit()
    finally:
        replacement_db.close()

    assert replacement_incarnation != actor_incarnation
    assert realtime_module._sid_info["sid-deleted-actor"] is stale_session
    release_operation.set()
    operation_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert operation_errors == []
        assert emitted == []
        verify_db = lifecycle_session_factory()
        try:
            persisted = verify_db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document_id
            ).one()
            assert persisted.revision == 0
            assert verify_db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document_id
            ).count() == 0
            assert verify_db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document_id
            ).count() == 0
        finally:
            verify_db.close()
    finally:
        lifecycle_engine.dispose()
        _clear_block_state()


def test_actor_retirement_rejects_stale_survivor_write(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    owner_headers, owner = _register_user(client)
    _, collaborator = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Actor Retirement Race", "project_type": "spike"},
        headers=owner_headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    document_id = document["id"]
    project_id = project["id"]

    db = SessionLocal()
    try:
        db.add(
            models.ProjectCollaborator(
                project_id=project_id,
                user_id=collaborator["id"],
                role="editor",
            )
        )
        db.commit()
    finally:
        db.close()

    realtime_module._sid_info["sid-retiring-actor"] = {
        "user_id": collaborator["id"],
        "account_incarnation": _account_incarnation(collaborator["id"]),
        "is_admin": False,
        "project_id": project_id,
        "can_edit": True,
        "name": collaborator["display_name"],
    }
    realtime_module._sid_info["sid-survivor"] = {
        "user_id": owner["id"],
        "account_incarnation": _account_incarnation(owner["id"]),
        "is_admin": False,
        "project_id": project_id,
        "can_edit": True,
        "name": owner["display_name"],
    }

    revision_one_workspace = (
        '{"blocks":{"languageVersion":0,"blocks":[{"id":"revision-one"}]}}'
    )
    revision_two_workspace = (
        '{"blocks":{"languageVersion":0,"blocks":[{"id":"revision-two"}]}}'
    )
    revision_one_hash = blocks_module._block_workspace_hash(revision_one_workspace)
    emitted = []
    fail_publication = True

    async def fake_emit(event, payload, room=None, skip_sid=None):
        nonlocal fail_publication
        if event == "blocks_op" and fail_publication:
            raise RuntimeError("simulated publication failure")
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-retiring-actor",
                {
                    "projectId": project_id,
                    "documentId": document_id,
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "retiring-actor-op",
                    "event": {"type": "create", "blockId": "revision-one"},
                    "workspaceJson": revision_one_workspace,
                },
            )
        )
        stale_state = realtime_module._block_states[document_id]
        assert stale_state.rev == 1
        assert stale_state.base_rev == 0

        db = SessionLocal()
        try:
            collaborator_row = db.query(models.User).filter(
                models.User.id == collaborator["id"]
            ).one()
            cleanup = accounts_module._delete_user_account(db, collaborator_row)
            db.commit()
            realtime_module._clear_user_block_cleanup_caches(cleanup)
        finally:
            db.close()

        assert document_id not in realtime_module._block_states
        assert document_id not in realtime_module._block_publication_locks

        original_ensure_block_state = blocks_module._ensure_block_state
        ensure_calls = 0

        def stale_then_canonical_state(
            db,
            requested_project_id,
            requested_document_id,
            *,
            commit_repairs=True,
        ):
            nonlocal ensure_calls
            ensure_calls += 1
            if ensure_calls == 1:
                return stale_state
            return original_ensure_block_state(
                db,
                requested_project_id,
                requested_document_id,
                commit_repairs=commit_repairs,
            )

        monkeypatch.setattr(
            blocks_module,
            "_ensure_block_state",
            stale_then_canonical_state,
        )
        emitted.clear()
        survivor_operation = {
            "projectId": project_id,
            "documentId": document_id,
            "baseRev": 1,
            "epoch": document["epoch"],
            "baseHash": revision_one_hash,
            "opId": "stale-survivor-op",
            "event": {"type": "create", "blockId": "revision-two"},
            "workspaceJson": revision_two_workspace,
        }
        asyncio.run(
            blocks_module.blocks_op(
                "sid-survivor",
                survivor_operation,
            )
        )

        assert ensure_calls == 2
        snapshots = [
            payload
            for event, payload, *_ in emitted
            if event == "blocks_snapshot"
        ]
        assert len(snapshots) == 1
        assert snapshots[0]["opId"] == "stale-survivor-op"
        assert snapshots[0]["rev"] == 1
        assert snapshots[0]["baseRev"] == 1
        assert snapshots[0]["workspaceJson"] == revision_one_workspace
        assert not [
            payload
            for event, payload, *_ in emitted
            if event == "blocks_op_ack"
        ]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document_id
            ).one()
            assert persisted.revision == 1
            assert persisted.base_revision == 1
            assert persisted.workspace_json == revision_one_workspace
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document_id
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document_id
            ).count() == 0
            publications = db.query(
                models.ProjectBlockOperationPublication
            ).filter(
                models.ProjectBlockOperationPublication.document_id == document_id
            ).all()
            assert [publication.revision for publication in publications] == [1]
        finally:
            db.close()

        monkeypatch.setattr(
            blocks_module,
            "_ensure_block_state",
            original_ensure_block_state,
        )
        emitted.clear()
        asyncio.run(
            blocks_module.blocks_op(
                "sid-survivor",
                survivor_operation,
            )
        )
        acknowledgements = [
            payload
            for event, payload, *_ in emitted
            if event == "blocks_op_ack"
        ]
        assert len(acknowledgements) == 1
        assert acknowledgements[0]["opId"] == "stale-survivor-op"
        assert acknowledgements[0]["rev"] == 2
        assert acknowledgements[0]["baseRev"] == 1

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document_id
            ).one()
            assert persisted.revision == 2
            assert persisted.base_revision == 1
            assert persisted.workspace_json == revision_two_workspace
            assert [
                operation.revision
                for operation in db.query(models.ProjectBlockOperation).filter(
                    models.ProjectBlockOperation.document_id == document_id
                ).all()
            ] == [2]
            tombstones = db.query(
                models.ProjectBlockOperationTombstone
            ).filter(
                models.ProjectBlockOperationTombstone.document_id == document_id
            ).all()
            assert [tombstone.revision for tombstone in tombstones] == [2]
            assert [tombstone.user_id for tombstone in tombstones] == [owner["id"]]
            publications = db.query(
                models.ProjectBlockOperationPublication
            ).filter(
                models.ProjectBlockOperationPublication.document_id == document_id
            ).order_by(
                models.ProjectBlockOperationPublication.revision.asc()
            ).all()
            assert [publication.revision for publication in publications] == [1, 2]
        finally:
            db.close()

        emitted.clear()
        asyncio.run(
            blocks_module.blocks_sync_request(
                "sid-survivor",
                {
                    "projectId": project_id,
                    "documentId": document_id,
                    "fromRev": 0,
                    "epoch": document["epoch"],
                    "workspaceHash": document["workspace_hash"],
                },
            )
        )
        snapshots = [
            payload
            for event, payload, *_ in emitted
            if event == "blocks_snapshot"
        ]
        assert len(snapshots) == 1
        assert snapshots[0]["rev"] == 2
        assert snapshots[0]["baseRev"] == 1
        assert snapshots[0]["workspaceJson"] == revision_two_workspace

        emitted.clear()
        asyncio.run(
            blocks_module.blocks_sync_request(
                "sid-survivor",
                {
                    "projectId": project_id,
                    "documentId": document_id,
                    "fromRev": 1,
                    "epoch": document["epoch"],
                    "workspaceHash": revision_one_hash,
                },
            )
        )
        replay = [
            payload
            for event, payload, *_ in emitted
            if event == "blocks_ops"
        ]
        assert len(replay) == 1
        assert replay[0]["baseRev"] == 1
        assert [operation["rev"] for operation in replay[0]["ops"]] == [2]
        assert replay[0]["ops"][0]["workspaceJson"] == revision_two_workspace

        fail_publication = False
        emitted.clear()
        published = asyncio.run(
            blocks_module._drain_block_operation_publications(
                project_id,
                document_id,
            )
        )
        assert published == 2
        assert [
            payload["rev"]
            for event, payload, room, _ in emitted
            if event == "blocks_op" and room == f"project_{project_id}"
        ] == [1, 2]
        assert document_id not in realtime_module._block_publication_locks

        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document_id
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_identity_free_block_write_returns_canonical_snapshot():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Identity Required Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-no-identity"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-no-identity",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "opId": "identity-free-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
                },
            )
        )

        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        assert len(snapshots) == 1
        assert snapshots[0]["epoch"] == document["epoch"]
        assert snapshots[0]["workspaceHash"] == document["workspace_hash"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op"]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 0
            assert persisted.workspace_json == document["workspace_json"]
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_operation_is_persisted_before_ack_and_visible_after_cache_clear():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    token = headers["Authorization"].split(" ", 1)[1]

    response = client.post(
        "/projects",
        json={"name": "Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    live_workspace_json = '{"blocks":{"languageVersion":0,"blocks":[]},"pycollabSpike":{"extensions":[]}}'

    realtime_module._sid_info["sid-editor"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }

    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None, **kwargs):
        if event == "blocks_op_ack":
            db = SessionLocal()
            try:
                persisted = db.query(models.ProjectBlockDocument).filter(
                    models.ProjectBlockDocument.id == document["id"]
                ).one()
                assert persisted.workspace_json == live_workspace_json
                assert persisted.revision == 1
                assert persisted.workspace_hash == blocks_module._block_workspace_hash(live_workspace_json)
                assert db.query(models.ProjectBlockOperation).filter(
                    models.ProjectBlockOperation.document_id == document["id"]
                ).count() == 1
                assert db.query(models.ProjectBlockOperationTombstone).filter(
                    models.ProjectBlockOperationTombstone.document_id == document["id"]
                ).count() == 1
            finally:
                db.close()
        emitted.append((event, payload, room, skip_sid))

    async def fake_enter_room(sid, room, **kwargs):
        return None

    original_emit = realtime_module.sio.emit
    original_enter_room = realtime_module.sio.enter_room
    realtime_module.sio.emit = fake_emit
    realtime_module.sio.enter_room = fake_enter_room
    try:
        async def exercise_durable_state():
            await blocks_module.blocks_op(
                "sid-editor",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "durable-op",
                    "event": {"type": "create", "blockId": "durable-block"},
                    "workspaceJson": live_workspace_json,
                },
            )
            realtime_module._block_states.clear()
            realtime_module._block_locks.clear()

            db = SessionLocal()
            try:
                tree_payload = project_tree_module._project_tree_payload(db, project["id"], include_revs=True)
            finally:
                db.close()

            emitted.clear()
            await project_sockets_module.connect(
                "sid-join",
                {"QUERY_STRING": f"projectId={project['id']}"},
                {"token": token},
            )
            return tree_payload

        tree_payload = asyncio.run(exercise_durable_state())
        tree_document = tree_payload["blockDocuments"][0]
        assert tree_document["workspace_json"] == live_workspace_json
        assert tree_document["rev"] == 1
        assert tree_document["epoch"] == document["epoch"]

        project_states = [payload for event, payload, room, _ in emitted if event == "project_state" and room == "sid-join"]
        assert len(project_states) == 1
        joined_document = project_states[0]["blockDocuments"][0]
        assert joined_document["workspace_json"] == live_workspace_json
        assert joined_document["rev"] == 1

        refreshed = client.get(f"/projects/{project['id']}", headers=headers)
        assert refreshed.status_code == 200
        refreshed_document = refreshed.json()["block_documents"][0]
        assert refreshed_document["workspace_json"] == live_workspace_json
        assert refreshed_document["rev"] == 1
    finally:
        realtime_module.sio.enter_room = original_enter_room
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_failed_block_publication_is_retried_without_losing_ack():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Retry Block Publication", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-publication-retry"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []
    fail_publication = True

    async def fake_emit(event, payload, room=None, skip_sid=None):
        nonlocal fail_publication
        if event == "blocks_op" and fail_publication:
            raise RuntimeError("simulated publication failure")
        emitted.append((event, payload, room, skip_sid))

    operation = {
        "projectId": project["id"],
        "documentId": document["id"],
        "baseRev": 0,
        "epoch": document["epoch"],
        "baseHash": document["workspace_hash"],
        "opId": "publication-retry-op",
        "event": {"type": "create", "blockId": "published-later"},
        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"published-later"}]}}',
    }
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(blocks_module.blocks_op("sid-publication-retry", operation))

        assert len([payload for event, payload, *_ in emitted if event == "blocks_op_ack"]) == 1
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op"]
        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 1
            assert db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one().revision == 1
        finally:
            db.close()

        fail_publication = False
        emitted.clear()
        asyncio.run(blocks_module.blocks_op("sid-publication-retry", operation))

        publications = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        assert [payload["rev"] for payload in publications] == [1]
        assert [payload["rev"] for payload in acks] == [1]
        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 1
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_publication_drain_does_not_delete_reused_row_identity():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)
    first_project = client.post(
        "/projects",
        json={"name": "Stale Publication One", "project_type": "spike"},
        headers=headers,
    ).json()
    second_project = client.post(
        "/projects",
        json={"name": "Stale Publication Two", "project_type": "spike"},
        headers=headers,
    ).json()
    first_document = first_project["block_documents"][0]
    second_document = second_project["block_documents"][0]
    publication_id = 900001
    first_payload = {
        "projectId": first_project["id"],
        "documentId": first_document["id"],
        "epoch": first_document["epoch"],
        "rev": 1,
    }
    second_payload = {
        "projectId": second_project["id"],
        "documentId": second_document["id"],
        "epoch": second_document["epoch"],
        "rev": 1,
    }
    db = SessionLocal()
    try:
        db.add(
            models.ProjectBlockOperationPublication(
                id=publication_id,
                document_id=first_document["id"],
                epoch=first_document["epoch"],
                revision=1,
                payload_json=json.dumps(first_payload, sort_keys=True),
            )
        )
        db.commit()
    finally:
        db.close()

    swapped = False

    async def fake_emit(event, payload, room=None, skip_sid=None):
        nonlocal swapped
        if event != "blocks_op" or swapped:
            return
        swapped = True
        swap_db = SessionLocal()
        try:
            swap_db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.id == publication_id
            ).delete(synchronize_session=False)
            swap_db.add(
                models.ProjectBlockOperationPublication(
                    id=publication_id,
                    document_id=second_document["id"],
                    epoch=second_document["epoch"],
                    revision=1,
                    payload_json=json.dumps(second_payload, sort_keys=True),
                )
            )
            swap_db.commit()
        finally:
            swap_db.close()

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module._drain_block_operation_publications(
                first_project["id"],
                first_document["id"],
            )
        )
        db = SessionLocal()
        try:
            remaining = db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.id == publication_id
            ).one()
            assert remaining.document_id == second_document["id"]
            assert remaining.epoch == second_document["epoch"]
            assert remaining.payload_json == json.dumps(second_payload, sort_keys=True)
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        db = SessionLocal()
        try:
            db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.id == publication_id
            ).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()
        client.close()
        _clear_block_state()


def test_block_ack_failure_does_not_prevent_committed_publication():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Independent Block Ack", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-ack-failure"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        if event == "blocks_op_ack":
            raise RuntimeError("simulated ack failure")
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-ack-failure",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "ack-failure-op",
                    "event": {"type": "create", "blockId": "ack-failure"},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"ack-failure"}]}}',
                },
            )
        )

        publications = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert [payload["rev"] for payload in publications] == [1]
        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperationPublication).filter(
                models.ProjectBlockOperationPublication.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one().revision == 1
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_state_integrity_repair_rotates_epoch_and_clears_history():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Integrity Repair Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-integrity"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }

    async def fake_emit(event, payload, room=None, skip_sid=None):
        return None

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        workspace_json = '{"blocks":{"languageVersion":0,"blocks":[]}}'
        asyncio.run(
            blocks_module.blocks_op(
                "sid-integrity",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "integrity-op",
                    "event": {},
                    "workspaceJson": workspace_json,
                },
            )
        )

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            persisted.workspace_json = '{"blocks":{"languageVersion":0,"blocks":[{"id":"tampered"}]}}'
            db.commit()
        finally:
            db.close()

        realtime_module._block_states.clear()
        realtime_module._block_locks.clear()
        db = SessionLocal()
        try:
            repaired = blocks_module._ensure_block_state(db, project["id"], document["id"])
            assert repaired is not None
            assert repaired.epoch != document["epoch"]
            assert repaired.rev == 0
            assert repaired.base_rev == 0
            assert repaired.ops == []
            assert repaired.workspace_hash == blocks_module._block_workspace_hash(repaired.workspace_json)
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_prepare_project_socket_state_repair_commit_failure_restores_previous_cache(
    monkeypatch,
):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Failed Connect Repair", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    sid = "sid-failed-connect-repair"

    identity_db = SessionLocal()
    try:
        persisted_user = identity_db.query(models.User).filter(
            models.User.id == user["id"]
        ).one()
        account_incarnation = persisted_user.account_incarnation
    finally:
        identity_db.close()

    socket_session = {
        "user_id": user["id"],
        "account_incarnation": account_incarnation,
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    realtime_module._sid_info[sid] = socket_session

    state_db = SessionLocal()
    try:
        previous_state = blocks_module._ensure_block_state(
            state_db,
            project["id"],
            document["id"],
        )
        assert previous_state is not None
    finally:
        state_db.close()

    corrupted_workspace = (
        '{"blocks":{"languageVersion":0,"blocks":[{"id":"uncommitted-repair"}]}}'
    )
    corrupt_db = SessionLocal()
    try:
        persisted_document = corrupt_db.query(models.ProjectBlockDocument).filter(
            models.ProjectBlockDocument.id == document["id"]
        ).one()
        original_hash = persisted_document.workspace_hash
        persisted_document.workspace_json = corrupted_workspace
        corrupt_db.commit()
    finally:
        corrupt_db.close()

    original_ensure_block_state = blocks_module._ensure_block_state
    replacement_states = []

    def ensure_then_fail_repair_commit(db, *args, **kwargs):
        state = original_ensure_block_state(db, *args, **kwargs)
        if kwargs.get("commit_repairs") is False:
            replacement_states.append(state)

            def fail_commit():
                raise RuntimeError("forced repair commit failure")

            db.commit = fail_commit
        return state

    monkeypatch.setattr(
        project_sockets_module,
        "_ensure_block_state",
        ensure_then_fail_repair_commit,
    )

    try:
        with pytest.raises(RuntimeError, match="forced repair commit failure"):
            asyncio.run(
                project_sockets_module._prepare_project_socket_state(
                    sid,
                    project["id"],
                    socket_session,
                )
            )

        assert len(replacement_states) == 1
        assert replacement_states[0] is not previous_state
        assert realtime_module._block_states[document["id"]] is previous_state

        verification_db = SessionLocal()
        try:
            persisted_document = verification_db.query(
                models.ProjectBlockDocument
            ).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted_document.workspace_json == corrupted_workspace
            assert persisted_document.workspace_hash == original_hash
        finally:
            verification_db.close()
    finally:
        client.close()
        _clear_block_state()


def test_project_deletion_explicitly_removes_durable_block_operations():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Delete Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-delete-project"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }

    async def fake_emit(event, payload, room=None, skip_sid=None):
        return None

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-delete-project",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "delete-project-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
                },
            )
        )
        assert document["id"] in realtime_module._block_states

        deleted = client.delete(f"/projects/{project['id']}", headers=headers)
        assert deleted.status_code == 200
        assert document["id"] not in realtime_module._block_states
        assert document["id"] not in realtime_module._block_locks
        assert document["id"] not in realtime_module._block_publication_locks

        db = SessionLocal()
        try:
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_project_deletion_waits_for_inflight_block_publication():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    created = client.post(
        "/projects",
        json={"name": "Publication Retirement", "project_type": "spike"},
        headers=headers,
    )
    assert created.status_code == 200
    project = created.json()
    document = project["block_documents"][0]

    publication_payload = {
        "projectId": project["id"],
        "documentId": document["id"],
        "epoch": document["epoch"],
        "baseRev": 0,
        "baseHash": document["workspace_hash"],
        "workspaceHash": document["workspace_hash"],
        "protocolVersion": document["protocol_version"],
        "events": [{}],
        "event": {},
        "rev": 1,
        "opId": "publication-before-delete",
        "userId": user["id"],
        "workspaceJson": document["workspace_json"],
    }
    fixture_db = SessionLocal()
    try:
        fixture_db.add(
            models.ProjectBlockOperationPublication(
                document_id=document["id"],
                epoch=document["epoch"],
                revision=1,
                payload_json=json.dumps(
                    publication_payload,
                    separators=(",", ":"),
                    sort_keys=True,
                ),
            )
        )
        fixture_db.commit()
    finally:
        fixture_db.close()

    async def run_race():
        emit_started = asyncio.Event()
        allow_emit = asyncio.Event()
        room_closed = asyncio.Event()

        async def gated_emit(event, payload, room=None, skip_sid=None):
            if event == "blocks_op":
                emit_started.set()
                await allow_emit.wait()

        async def fake_close_room(room):
            room_closed.set()

        async def fake_disconnect(sid):
            return None

        original_emit = realtime_module.sio.emit
        original_close_room = realtime_module.sio.close_room
        original_disconnect = realtime_module.sio.disconnect
        realtime_module.sio.emit = gated_emit
        realtime_module.sio.close_room = fake_close_room
        realtime_module.sio.disconnect = fake_disconnect
        delete_db = SessionLocal()
        try:
            current_user = authenticated_user(delete_db, user["id"])
            drain_task = asyncio.create_task(
                blocks_module._drain_block_operation_publications(
                    project["id"],
                    document["id"],
                )
            )
            await emit_started.wait()

            delete_task = asyncio.create_task(
                projects_module.delete_project(
                    project["id"],
                    current_user,
                    delete_db,
                )
            )
            await asyncio.sleep(0)
            assert not delete_task.done()
            assert not room_closed.is_set()

            verification_db = SessionLocal()
            try:
                assert verification_db.get(models.Project, project["id"]) is not None
            finally:
                verification_db.close()

            allow_emit.set()
            assert await drain_task == 1
            assert await delete_task == {"status": "deleted"}
            assert room_closed.is_set()
        finally:
            delete_db.close()
            realtime_module.sio.emit = original_emit
            realtime_module.sio.close_room = original_close_room
            realtime_module.sio.disconnect = original_disconnect

    try:
        asyncio.run(run_race())
        verification_db = SessionLocal()
        try:
            assert verification_db.get(models.Project, project["id"]) is None
        finally:
            verification_db.close()
    finally:
        client.close()
        _clear_block_state()


def test_publication_drain_discards_row_from_rotated_epoch():
    _clear_block_state()
    client = TestClient(app)
    headers, _ = _register_user(client)
    created = client.post(
        "/projects",
        json={"name": "Stale Publication", "project_type": "spike"},
        headers=headers,
    )
    assert created.status_code == 200
    project = created.json()
    document = project["block_documents"][0]

    replacement_workspace = json.dumps(
        {
            "blocks": {
                "languageVersion": 0,
                "blocks": [{"type": "spike_when_started", "id": "replacement"}],
            },
            "pycollabSpike": {"extensions": []},
        }
    )
    rotated = client.patch(
        f"/projects/{project['id']}/block-documents/{document['id']}",
        json={"workspace_json": replacement_workspace},
        headers=headers,
    )
    assert rotated.status_code == 200
    assert rotated.json()["epoch"] != document["epoch"]

    stale_payload = {
        "projectId": project["id"],
        "documentId": document["id"],
        "epoch": document["epoch"],
        "baseRev": 0,
        "baseHash": document["workspace_hash"],
        "workspaceHash": document["workspace_hash"],
        "protocolVersion": document["protocol_version"],
        "events": [{}],
        "event": {},
        "rev": 1,
        "opId": "stale-publication",
        "userId": project["owner_id"],
        "workspaceJson": document["workspace_json"],
    }
    fixture_db = SessionLocal()
    try:
        fixture_db.add(
            models.ProjectBlockOperationPublication(
                document_id=document["id"],
                epoch=document["epoch"],
                revision=1,
                payload_json=json.dumps(
                    stale_payload,
                    separators=(",", ":"),
                    sort_keys=True,
                ),
            )
        )
        fixture_db.commit()
    finally:
        fixture_db.close()

    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        published = asyncio.run(
            blocks_module._drain_block_operation_publications(
                project["id"],
                document["id"],
            )
        )
        assert published == 0
        assert emitted == []

        verification_db = SessionLocal()
        try:
            assert verification_db.query(
                models.ProjectBlockOperationPublication
            ).filter(
                models.ProjectBlockOperationPublication.document_id
                == document["id"]
            ).count() == 0
        finally:
            verification_db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_snapshot_only_block_event_is_normalized_to_a_transaction():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Snapshot Block Event", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-snapshot"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-snapshot",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "snapshot-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
                },
            )
        )

        state = realtime_module._block_states[document["id"]]
        assert state.ops[0].events == [{}]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert broadcasts[0]["events"] == [{}]
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_legacy_typed_block_event_is_normalized_to_a_transaction():
    assert blocks_module._normalize_block_events(None, {"type": "create", "blockId": "legacy-block"}) == [
        {"type": "create", "blockId": "legacy-block"}
    ]


def test_duplicate_block_op_gets_same_ack_without_reapplying_or_rebroadcasting():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Duplicate Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-duplicate"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    operation = {
        "projectId": project["id"],
        "documentId": document["id"],
        "baseRev": 0,
        "epoch": document["epoch"],
        "baseHash": document["workspace_hash"],
        "opId": "retry-op",
        "event": {"type": "move", "blockId": "block-1"},
        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
    }
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def send_twice():
            await blocks_module.blocks_op("sid-duplicate", operation)
            await blocks_module.blocks_op("sid-duplicate", operation)

        asyncio.run(send_twice())

        state = realtime_module._block_states[document["id"]]
        assert state.rev == 1
        assert len(state.ops) == 1
        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert [ack["rev"] for ack in acks] == [1, 1]
        assert len(broadcasts) == 1
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_duplicate_block_op_with_changed_payload_returns_snapshot():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Changed Duplicate Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-changed-duplicate"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    operation = {
        "projectId": project["id"],
        "documentId": document["id"],
        "baseRev": 0,
        "epoch": document["epoch"],
        "baseHash": document["workspace_hash"],
        "opId": "changed-retry-op",
        "event": {"type": "move", "blockId": "block-1"},
        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
    }
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def send_changed_retry():
            await blocks_module.blocks_op("sid-changed-duplicate", operation)
            await blocks_module.blocks_op(
                "sid-changed-duplicate",
                {
                    **operation,
                    "event": {"type": "change", "blockId": "block-2"},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"changed"}]}}',
                },
            )

        asyncio.run(send_changed_retry())

        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert len(acks) == 1
        assert len(snapshots) == 1
        assert snapshots[0]["opId"] == operation["opId"]
        assert snapshots[0]["rev"] == 1
        assert len(broadcasts) == 1

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.workspace_json == operation["workspaceJson"]
            assert persisted.revision == 1
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 1
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_duplicate_block_op_survives_cache_clear_without_rebroadcasting():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Restart Duplicate Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-restart-duplicate"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[]}}'
    operation = {
        "projectId": project["id"],
        "documentId": document["id"],
        "baseRev": 0,
        "epoch": document["epoch"],
        "baseHash": document["workspace_hash"],
        "opId": "restart-retry-op",
        "event": {"type": "move", "blockId": "block-1"},
        "workspaceJson": workspace_json,
    }
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def send_across_cache_clear():
            await blocks_module.blocks_op("sid-restart-duplicate", operation)
            realtime_module._block_states.clear()
            realtime_module._block_locks.clear()
            await blocks_module.blocks_op("sid-restart-duplicate", operation)

        asyncio.run(send_across_cache_clear())

        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert [ack["rev"] for ack in acks] == [1, 1]
        assert [ack["workspaceHash"] for ack in acks] == [
            blocks_module._block_workspace_hash(workspace_json),
            blocks_module._block_workspace_hash(workspace_json),
        ]
        assert len(broadcasts) == 1

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 1
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 1
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_epoch_and_hash_mismatches_return_canonical_snapshot():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Block Identity", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-identity"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def exercise_identity_mismatches():
            await blocks_module.blocks_op(
                "sid-identity",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": "stale-epoch",
                    "baseHash": document["workspace_hash"],
                    "opId": "stale-epoch-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"blocks":[]}}',
                },
            )
            await blocks_module.blocks_op(
                "sid-identity",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": "0" * 64,
                    "opId": "stale-hash-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"blocks":[]}}',
                },
            )

        asyncio.run(exercise_identity_mismatches())

        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        assert [payload["opId"] for payload in snapshots] == ["stale-epoch-op", "stale-hash-op"]
        assert all(payload["epoch"] == document["epoch"] for payload in snapshots)
        assert all(payload["rev"] == 0 for payload in snapshots)
        assert all(payload["workspaceHash"] == document["workspace_hash"] for payload in snapshots)
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op"]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 0
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_operation_commit_failure_emits_no_success_and_leaves_no_state(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Failed Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-failed-commit"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_session_factory = database_module.SessionLocal

    def failing_session_factory():
        db = original_session_factory()

        def fail_commit():
            raise RuntimeError("simulated block commit failure")

        db.commit = fail_commit
        return db

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    monkeypatch.setattr(database_module, "SessionLocal", failing_session_factory)
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-failed-commit",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "failed-commit-op",
                    "event": {},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
                },
            )
        )
    finally:
        realtime_module.sio.emit = original_emit
        monkeypatch.setattr(database_module, "SessionLocal", original_session_factory)

    try:
        assert emitted == []
        assert document["id"] not in realtime_module._block_states
        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 0
            assert persisted.workspace_json == document["workspace_json"]
            assert persisted.workspace_hash == document["workspace_hash"]
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 0
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 0
        finally:
            db.close()
    finally:
        client.close()
        _clear_block_state()


def test_block_operation_tombstone_retention_is_independent(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Bounded Block Tombstones", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-tombstone-retention"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }

    async def fake_emit(event, payload, room=None, skip_sid=None):
        return None

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    monkeypatch.setattr(blocks_module, "MAX_BLOCK_OPS_BUFFER", 2)
    monkeypatch.setattr(blocks_module, "MAX_BLOCK_DEDUP_TOMBSTONES", 3)
    try:
        async def exercise_retention():
            workspace_hash = document["workspace_hash"]
            for revision in range(5):
                workspace_json = json.dumps(
                    {"blocks": {"languageVersion": 0, "blocks": [{"id": f"block-{revision + 1}"}]}},
                    separators=(",", ":"),
                )
                await blocks_module.blocks_op(
                    "sid-tombstone-retention",
                    {
                        "projectId": project["id"],
                        "documentId": document["id"],
                        "baseRev": revision,
                        "epoch": document["epoch"],
                        "baseHash": workspace_hash,
                        "opId": f"bounded-tombstone-{revision + 1}",
                        "event": {"type": "change", "blockId": f"block-{revision + 1}"},
                        "workspaceJson": workspace_json,
                    },
                )
                workspace_hash = blocks_module._block_workspace_hash(workspace_json)

        asyncio.run(exercise_retention())

        db = SessionLocal()
        try:
            replay_revisions = [
                revision
                for (revision,) in db.query(models.ProjectBlockOperation.revision).filter(
                    models.ProjectBlockOperation.document_id == document["id"]
                ).order_by(models.ProjectBlockOperation.revision.asc()).all()
            ]
            tombstone_revisions = [
                revision
                for (revision,) in db.query(models.ProjectBlockOperationTombstone.revision).filter(
                    models.ProjectBlockOperationTombstone.document_id == document["id"]
                ).order_by(models.ProjectBlockOperationTombstone.revision.asc()).all()
            ]
            assert replay_revisions == [4, 5]
            assert tombstone_revisions == [3, 4, 5]
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_operation_retention_compacts_old_revisions(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Compacted Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-retention"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    monkeypatch.setattr(blocks_module, "MAX_BLOCK_OPS_BUFFER", 2)
    try:
        async def exercise_retention():
            workspace_hash = document["workspace_hash"]
            for revision in range(4):
                workspace_json = json.dumps(
                    {"blocks": {"languageVersion": 0, "blocks": [{"id": f"block-{revision + 1}"}]}},
                    separators=(",", ":"),
                )
                await blocks_module.blocks_op(
                    "sid-retention",
                    {
                        "projectId": project["id"],
                        "documentId": document["id"],
                        "baseRev": revision,
                        "epoch": document["epoch"],
                        "baseHash": workspace_hash,
                        "opId": f"retained-op-{revision + 1}",
                        "event": {"type": "change", "blockId": f"block-{revision + 1}"},
                        "workspaceJson": workspace_json,
                    },
                )
                workspace_hash = blocks_module._block_workspace_hash(workspace_json)
            emitted.clear()
            await blocks_module.blocks_sync_request(
                "sid-retention",
                {"projectId": project["id"], "documentId": document["id"], "fromRev": 0},
            )
            await blocks_module.blocks_sync_request(
                "sid-retention",
                {"projectId": project["id"], "documentId": document["id"], "fromRev": 2},
            )

        asyncio.run(exercise_retention())

        state = realtime_module._block_states[document["id"]]
        assert state.rev == 4
        assert state.base_rev == 2
        assert [operation.revision for operation in state.ops] == [3, 4]
        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        sync_batches = [payload for event, payload, *_ in emitted if event == "blocks_ops"]
        assert len(snapshots) == 1
        assert snapshots[0]["rev"] == 4
        assert len(sync_batches) == 1
        assert [operation["rev"] for operation in sync_batches[0]["ops"]] == [3, 4]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 4
            assert persisted.base_revision == 2
            revisions = [
                revision
                for (revision,) in db.query(models.ProjectBlockOperation.revision).filter(
                    models.ProjectBlockOperation.document_id == document["id"]
                ).order_by(models.ProjectBlockOperation.revision.asc()).all()
            ]
            assert revisions == [3, 4]
            tombstone_revisions = [
                revision
                for (revision,) in db.query(models.ProjectBlockOperationTombstone.revision).filter(
                    models.ProjectBlockOperationTombstone.document_id == document["id"]
                ).order_by(models.ProjectBlockOperationTombstone.revision.asc()).all()
            ]
            assert tombstone_revisions == [1, 2, 3, 4]
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_duplicate_block_op_survives_replay_compaction(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Compacted Duplicate Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-compacted-duplicate"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    monkeypatch.setattr(blocks_module, "MAX_BLOCK_OPS_BUFFER", 2)
    try:
        first_operation = None

        async def exercise_compacted_duplicate():
            nonlocal first_operation
            workspace_hash = document["workspace_hash"]
            for revision in range(4):
                workspace_json = json.dumps(
                    {"blocks": {"languageVersion": 0, "blocks": [{"id": f"block-{revision + 1}"}]}},
                    separators=(",", ":"),
                )
                operation = {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": revision,
                    "epoch": document["epoch"],
                    "baseHash": workspace_hash,
                    "opId": f"compacted-op-{revision + 1}",
                    "event": {"type": "change", "blockId": f"block-{revision + 1}"},
                    "workspaceJson": workspace_json,
                }
                if revision == 0:
                    first_operation = operation.copy()
                await blocks_module.blocks_op("sid-compacted-duplicate", operation)
                workspace_hash = blocks_module._block_workspace_hash(workspace_json)

            realtime_module._block_states.clear()
            realtime_module._block_locks.clear()
            emitted.clear()
            await blocks_module.blocks_op("sid-compacted-duplicate", first_operation)

        asyncio.run(exercise_compacted_duplicate())

        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert len(acks) == 1
        assert acks[0]["rev"] == 1
        assert acks[0]["baseRev"] == 0
        assert acks[0]["workspaceHash"] == blocks_module._block_workspace_hash(
            first_operation["workspaceJson"]
        )
        assert broadcasts == []

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 4
            assert [
                revision
                for (revision,) in db.query(models.ProjectBlockOperation.revision).filter(
                    models.ProjectBlockOperation.document_id == document["id"]
                ).order_by(models.ProjectBlockOperation.revision.asc()).all()
            ] == [3, 4]
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 4
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_compacted_duplicate_block_op_with_changed_payload_returns_snapshot(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Changed Compacted Duplicate", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-changed-compacted"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    monkeypatch.setattr(blocks_module, "MAX_BLOCK_OPS_BUFFER", 2)
    try:
        first_operation = None

        async def exercise_changed_compacted_duplicate():
            nonlocal first_operation
            workspace_hash = document["workspace_hash"]
            for revision in range(4):
                workspace_json = json.dumps(
                    {"blocks": {"languageVersion": 0, "blocks": [{"id": f"block-{revision + 1}"}]}},
                    separators=(",", ":"),
                )
                operation = {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": revision,
                    "epoch": document["epoch"],
                    "baseHash": workspace_hash,
                    "opId": f"changed-compacted-op-{revision + 1}",
                    "event": {"type": "change", "blockId": f"block-{revision + 1}"},
                    "workspaceJson": workspace_json,
                }
                if revision == 0:
                    first_operation = operation.copy()
                await blocks_module.blocks_op("sid-changed-compacted", operation)
                workspace_hash = blocks_module._block_workspace_hash(workspace_json)

            realtime_module._block_states.clear()
            realtime_module._block_locks.clear()
            emitted.clear()
            await blocks_module.blocks_op(
                "sid-changed-compacted",
                {
                    **first_operation,
                    "event": {"type": "change", "blockId": "different-block"},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"changed"}]}}',
                },
            )

        asyncio.run(exercise_changed_compacted_duplicate())

        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        assert len(snapshots) == 1
        assert snapshots[0]["rev"] == 4
        assert snapshots[0]["opId"] == first_operation["opId"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op"]

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 4
            assert db.query(models.ProjectBlockOperationTombstone).filter(
                models.ProjectBlockOperationTombstone.document_id == document["id"]
            ).count() == 4
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_concurrent_same_base_block_operations_accept_only_one():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Concurrent Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-concurrent"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def exercise_concurrent_writes():
            await asyncio.gather(
                blocks_module.blocks_op(
                    "sid-concurrent",
                    {
                        "projectId": project["id"],
                        "documentId": document["id"],
                        "baseRev": 0,
                        "epoch": document["epoch"],
                        "baseHash": document["workspace_hash"],
                        "opId": "concurrent-op-a",
                        "event": {"type": "create", "blockId": "a"},
                        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"a"}]}}',
                    },
                ),
                blocks_module.blocks_op(
                    "sid-concurrent",
                    {
                        "projectId": project["id"],
                        "documentId": document["id"],
                        "baseRev": 0,
                        "epoch": document["epoch"],
                        "baseHash": document["workspace_hash"],
                        "opId": "concurrent-op-b",
                        "event": {"type": "create", "blockId": "b"},
                        "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"b"}]}}',
                    },
                ),
            )

        asyncio.run(exercise_concurrent_writes())

        acks = [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        rejects = [payload for event, payload, *_ in emitted if event == "blocks_op_reject"]
        broadcasts = [payload for event, payload, *_ in emitted if event == "blocks_op"]
        assert len(acks) == 1
        assert len(rejects) == 1
        assert len(broadcasts) == 1
        assert acks[0]["rev"] == 1
        assert rejects[0]["expectedRev"] == 1
        assert len(rejects[0]["ops"]) == 1

        db = SessionLocal()
        try:
            persisted = db.query(models.ProjectBlockDocument).filter(
                models.ProjectBlockDocument.id == document["id"]
            ).one()
            assert persisted.revision == 1
            assert db.query(models.ProjectBlockOperation).filter(
                models.ProjectBlockOperation.document_id == document["id"]
            ).count() == 1
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_sqlite_busy_classifier_accepts_extended_locked_codes():
    locked = Exception("database schema is locked: main")
    locked.sqlite_errorcode = 262
    exc = OperationalError("SELECT 1", {}, locked)

    assert blocks_module._is_sqlite_busy_error(exc)


def test_sqlite_busy_recovery_waits_for_real_two_connection_lock(tmp_path, monkeypatch):
    database_path = tmp_path / "busy-recovery.db"
    recovery_engine = create_engine(
        f"sqlite:///{database_path}",
        connect_args={"timeout": 0.01},
        future=True,
    )
    Base.metadata.create_all(bind=recovery_engine)
    recovery_session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=recovery_engine,
        future=True,
    )
    setup_db = recovery_session_factory()
    try:
        user = models.User(
            username="busy-lock-user",
            password_hash="unused",
            display_name="Busy Lock User",
        )
        setup_db.add(user)
        setup_db.flush()
        project = models.Project(name="Busy Lock Project", owner_id=user.id, project_type="spike")
        setup_db.add(project)
        setup_db.flush()
        document = models.ProjectBlockDocument(
            project_id=project.id,
            name="Blocks",
            workspace_json='{"blocks":{"languageVersion":0,"blocks":[]}}',
            epoch=str(uuid.uuid4()),
            revision=0,
            base_revision=0,
            workspace_hash=blocks_module._block_workspace_hash(
                '{"blocks":{"languageVersion":0,"blocks":[]}}'
            ),
        )
        setup_db.add(document)
        setup_db.commit()
        project_id = project.id
        document_id = document.id
        user_id = user.id
    finally:
        setup_db.close()

    locker = recovery_engine.connect()
    locker.exec_driver_sql("BEGIN EXCLUSIVE")
    locker.exec_driver_sql(
        "UPDATE project_block_documents SET name = name WHERE id = ?",
        (document_id,),
    )
    attempts = 0
    original_ensure = blocks_module._ensure_block_state

    def ensure_and_release(db, pid, did):
        nonlocal attempts
        attempts += 1
        try:
            return original_ensure(db, pid, did)
        finally:
            if attempts == 1:
                locker.rollback()
                locker.close()

    monkeypatch.setattr(database_module, "SessionLocal", recovery_session_factory)
    monkeypatch.setattr(blocks_module, "DATABASE_URL", f"sqlite:///{database_path}")
    monkeypatch.setattr(blocks_module, "_ensure_block_state", ensure_and_release)
    realtime_module._block_states.pop(document_id, None)
    try:
        outcome = blocks_module._block_outcome_after_sqlite_contention(
            project_id,
            document_id,
            user_id,
            "busy-real-lock-op",
            None,
        )
    finally:
        if not locker.closed:
            locker.rollback()
            locker.close()
        realtime_module._block_states.pop(document_id, None)
        recovery_engine.dispose()

    assert attempts >= 2
    assert outcome is not None
    assert outcome[0] == "blocks_snapshot"
    assert outcome[1]["rev"] == 0


def test_sqlite_busy_recovery_retries_locked_reads(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Busy Recovery Reads", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    original_session_factory = database_module.SessionLocal
    recovery_reads = 0

    class BusyReadSession:
        def rollback(self):
            return None

        def close(self):
            return None

    def session_factory():
        nonlocal recovery_reads
        if recovery_reads < 2:
            recovery_reads += 1
            return BusyReadSession()
        return original_session_factory()

    original_ensure = blocks_module._ensure_block_state

    def ensure_with_locked_reads(db, project_id, document_id):
        if isinstance(db, BusyReadSession):
            raise OperationalError(
                "SELECT project_block_documents",
                {},
                Exception("database schema is locked: main"),
            )
        return original_ensure(db, project_id, document_id)

    monkeypatch.setattr(database_module, "SessionLocal", session_factory)
    monkeypatch.setattr(blocks_module, "_ensure_block_state", ensure_with_locked_reads)
    try:
        outcome = blocks_module._block_outcome_after_sqlite_contention(
            project["id"],
            document["id"],
            user["id"],
            "busy-read-op",
            None,
        )
    finally:
        monkeypatch.setattr(database_module, "SessionLocal", original_session_factory)
        monkeypatch.setattr(blocks_module, "_ensure_block_state", original_ensure)
        client.close()
        _clear_block_state()

    assert recovery_reads == 2
    assert outcome is not None
    assert outcome[0] == "blocks_snapshot"
    assert outcome[1]["rev"] == 0


def test_sqlite_busy_block_operation_returns_canonical_snapshot(monkeypatch):
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Busy Durable Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-busy"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_session_factory = database_module.SessionLocal
    session = original_session_factory()
    failed_flush = False

    def busy_flush():
        nonlocal failed_flush
        failed_flush = True
        raise OperationalError(
            "INSERT INTO project_block_operations",
            {},
            Exception("database is locked"),
        )

    session.flush = busy_flush
    monkeypatch.setattr(
        database_module,
        "SessionLocal",
        lambda: original_session_factory() if failed_flush else session,
    )
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        asyncio.run(
            blocks_module.blocks_op(
                "sid-busy",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "busy-op",
                    "event": {"type": "create", "blockId": "busy"},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"busy"}]}}',
                },
            )
        )
    finally:
        realtime_module.sio.emit = original_emit
        monkeypatch.setattr(database_module, "SessionLocal", original_session_factory)

    try:
        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        assert len(snapshots) == 1
        assert snapshots[0]["rev"] == 0
        assert snapshots[0]["workspaceJson"] == document["workspace_json"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op_ack"]
        assert not [payload for event, payload, *_ in emitted if event == "blocks_op"]
    finally:
        client.close()
        _clear_block_state()


def test_block_conflict_returns_missing_ops_and_sync_can_fall_back_to_snapshot():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Conflicting Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-conflict"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": True,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    workspace_json = '{"blocks":{"languageVersion":0,"blocks":[]},"pycollabSpike":{"extensions":[]}}'
    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        async def exercise_conflict_and_sync():
            await blocks_module.blocks_op(
                "sid-conflict",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "accepted-op",
                    "event": {"type": "create", "blockId": "block-1"},
                    "workspaceJson": workspace_json,
                },
            )
            emitted.clear()
            await blocks_module.blocks_op(
                "sid-conflict",
                {
                    "projectId": project["id"],
                    "documentId": document["id"],
                    "baseRev": 0,
                    "epoch": document["epoch"],
                    "baseHash": document["workspace_hash"],
                    "opId": "conflicting-op",
                    "event": {"type": "change", "blockId": "block-2"},
                    "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[{"id":"block-2"}]}}',
                },
            )
            await blocks_module.blocks_sync_request(
                "sid-conflict",
                {"projectId": project["id"], "documentId": document["id"], "fromRev": 0},
            )
            await blocks_module.blocks_sync_request(
                "sid-conflict",
                {"projectId": project["id"], "documentId": document["id"], "fromRev": 99},
            )

        asyncio.run(exercise_conflict_and_sync())

        rejects = [payload for event, payload, *_ in emitted if event == "blocks_op_reject"]
        sync_batches = [payload for event, payload, *_ in emitted if event == "blocks_ops"]
        snapshots = [payload for event, payload, *_ in emitted if event == "blocks_snapshot"]
        assert len(rejects) == 1
        assert rejects[0]["expectedRev"] == 1
        assert [op["opId"] for op in rejects[0]["ops"]] == ["accepted-op"]
        assert len(sync_batches) == 1
        assert [op["opId"] for op in sync_batches[0]["ops"]] == ["accepted-op"]
        assert len(snapshots) == 1
        assert snapshots[0]["rev"] == 1
        assert snapshots[0]["workspaceJson"] == workspace_json
        state = realtime_module._block_states[document["id"]]
        assert state.rev == 1
        assert state.workspace_json == workspace_json
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()


def test_block_ops_reject_read_only_and_malformed_payloads():
    _clear_block_state()
    client = TestClient(app)
    headers, user = _register_user(client)
    response = client.post(
        "/projects",
        json={"name": "Validated Blocks", "project_type": "spike"},
        headers=headers,
    )
    assert response.status_code == 200
    project = response.json()
    document = project["block_documents"][0]
    realtime_module._sid_info["sid-validated"] = {
        "user_id": user["id"],
        "account_incarnation": _account_incarnation(user["id"]),
        "is_admin": False,
        "project_id": project["id"],
        "can_edit": False,
        "name": user["display_name"],
    }
    emitted = []

    async def fake_emit(event, payload, room=None, skip_sid=None):
        emitted.append((event, payload, room, skip_sid))

    original_emit = realtime_module.sio.emit
    realtime_module.sio.emit = fake_emit
    try:
        valid_operation = {
            "projectId": project["id"],
            "documentId": document["id"],
            "baseRev": 0,
            "epoch": document["epoch"],
            "baseHash": document["workspace_hash"],
            "opId": "read-only-op",
            "event": {},
            "workspaceJson": '{"blocks":{"languageVersion":0,"blocks":[]}}',
        }
        asyncio.run(blocks_module.blocks_op("sid-validated", valid_operation))
        assert document["id"] not in realtime_module._block_states
        assert emitted == []

        realtime_module._sid_info["sid-validated"]["can_edit"] = True
        malformed_event = {**valid_operation, "opId": "bad-event", "event": []}
        missing_event_type = {**valid_operation, "opId": "missing-event-type", "event": {"blockId": "block-1"}}
        malformed_events = {**valid_operation, "opId": "bad-events", "events": [{"type": "create"}, []]}
        empty_events = {**valid_operation, "opId": "empty-events", "events": []}
        malformed_workspace = {**valid_operation, "opId": "bad-workspace", "workspaceJson": "[]"}
        asyncio.run(blocks_module.blocks_op("sid-validated", malformed_event))
        asyncio.run(blocks_module.blocks_op("sid-validated", missing_event_type))
        asyncio.run(blocks_module.blocks_op("sid-validated", malformed_events))
        asyncio.run(blocks_module.blocks_op("sid-validated", empty_events))
        asyncio.run(blocks_module.blocks_op("sid-validated", malformed_workspace))
        assert document["id"] not in realtime_module._block_states
        assert emitted == []

        invalid_rest_update = client.patch(
            f"/projects/{project['id']}/block-documents/{document['id']}",
            json={"workspace_json": "not-json"},
            headers=headers,
        )
        assert invalid_rest_update.status_code == 400
        db = SessionLocal()
        try:
            state = blocks_module._ensure_block_state(db, project["id"], document["id"])
            assert state is not None
            assert state.rev == 0
            assert state.workspace_json == document["workspace_json"]
        finally:
            db.close()
    finally:
        realtime_module.sio.emit = original_emit
        client.close()
        _clear_block_state()
