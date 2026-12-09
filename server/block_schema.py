import hashlib
import json

from sqlalchemy import DateTime, Integer, String, Text, text, inspect

from . import models
from .blocks import _block_operation_payload_hash, _block_workspace_hash
from .realtime import BLOCK_COLLABORATION_PROTOCOL_VERSION
from .schema_migrations import SchemaMigration


def _schema_id_generates_values(conn, table_name: str, id_column) -> bool:
    if id_column is None:
        return False
    id_type = id_column.get("type")
    if conn.dialect.name == "sqlite":
        table_sql = conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'table' AND name = :table_name"
            ),
            {"table_name": table_name},
        ).scalar_one_or_none()
        normalized_sql = " ".join(str(table_sql or "").upper().split())
        quoted_table_name = table_name.replace('"', '""')
        has_separate_primary_key_index = any(
            row.get("origin") == "pk"
            for row in conn.exec_driver_sql(
                f'PRAGMA index_list("{quoted_table_name}")'
            ).mappings()
        )
        return (
            id_type is not None
            and str(id_type).upper() == "INTEGER"
            and "WITHOUT ROWID" not in normalized_sql
            and not has_separate_primary_key_index
        )
    if conn.dialect.name == "postgresql":
        identity = id_column.get("identity")
        default = str(id_column.get("default") or "").lower()
        return bool(identity) or "nextval(" in default
    return bool(
        id_column.get("autoincrement") is True
        or id_column.get("identity")
        or id_column.get("default")
    )


def _schema_unique_columns(inspector, table_name: str):
    global_unique_columns = {
        tuple(constraint.get("column_names") or ())
        for constraint in inspector.get_unique_constraints(table_name)
    }
    partial_unique_columns = set()
    for index in inspector.get_indexes(table_name):
        if not index.get("unique"):
            continue
        columns = tuple(index.get("column_names") or ())
        dialect_options = index.get("dialect_options") or {}
        if any(
            key.endswith("_where") and value is not None
            for key, value in dialect_options.items()
        ):
            partial_unique_columns.add(columns)
        else:
            global_unique_columns.add(columns)
    return global_unique_columns, partial_unique_columns


def _format_schema_column_sets(column_sets) -> str:
    ordered_sets = sorted(
        column_sets,
        key=lambda columns: tuple(
            "" if column is None else str(column)
            for column in columns
        ),
    )
    return ", ".join(
        "("
        + ", ".join(
            "<expression>" if column is None else str(column)
            for column in columns
        )
        + ")"
        for columns in ordered_sets
    )


def _sqlite_table_sql(conn, table_name: str) -> str:
    return str(
        conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'table' AND name = :table_name"
            ),
            {"table_name": table_name},
        ).scalar_one_or_none()
        or ""
    )


def _sql_unquoted_tokens(sql: str) -> list[str]:
    tokens = []
    index = 0
    length = len(sql)
    while index < length:
        char = sql[index]
        next_char = sql[index + 1] if index + 1 < length else ""
        if char == "-" and next_char == "-":
            index += 2
            while index < length and sql[index] not in "\r\n":
                index += 1
            continue
        if char == "/" and next_char == "*":
            index += 2
            while index + 1 < length and sql[index : index + 2] != "*/":
                index += 1
            index = min(length, index + 2)
            continue
        if char in {"'", '"', "`"}:
            quote = char
            index += 1
            while index < length:
                if sql[index] == quote:
                    if index + 1 < length and sql[index + 1] == quote:
                        index += 2
                        continue
                    index += 1
                    break
                index += 1
            continue
        if char == "[":
            index += 1
            while index < length and sql[index] != "]":
                index += 1
            index = min(length, index + 1)
            continue
        if char.isalpha() or char == "_":
            start = index
            index += 1
            while index < length and (
                sql[index].isalnum() or sql[index] == "_"
            ):
                index += 1
            tokens.append(sql[start:index].upper())
            continue
        index += 1
    return tokens


def _schema_has_exact_document_foreign_key(
    conn,
    inspector,
    table_name: str,
) -> bool:
    if conn.dialect.name == "sqlite":
        quoted_table_name = table_name.replace('"', '""')
        rows = conn.exec_driver_sql(
            f'PRAGMA foreign_key_list("{quoted_table_name}")'
        ).mappings().all()
        if len(rows) != 1:
            return False
        foreign_key = rows[0]
        tokens = _sql_unquoted_tokens(_sqlite_table_sql(conn, table_name))
        return (
            foreign_key.get("id") == 0
            and foreign_key.get("seq") == 0
            and foreign_key.get("from") == "document_id"
            and foreign_key.get("table") == "project_block_documents"
            and foreign_key.get("to") == "id"
            and str(foreign_key.get("on_update") or "").upper() == "NO ACTION"
            and str(foreign_key.get("on_delete") or "").upper() == "CASCADE"
            and str(foreign_key.get("match") or "").upper() == "NONE"
            and "DEFERRABLE" not in tokens
            and "INITIALLY" not in tokens
        )

    foreign_keys = inspector.get_foreign_keys(table_name)
    if len(foreign_keys) != 1:
        return False

    foreign_key = foreign_keys[0]
    referred_schema = foreign_key.get("referred_schema")
    if referred_schema not in {None, inspector.default_schema_name}:
        return False

    normalized_options = {}
    for key, value in (foreign_key.get("options") or {}).items():
        normalized_key = str(key).lower()
        normalized_value = value.upper() if isinstance(value, str) else value
        if value is None or value is False or value == "":
            continue
        if normalized_key == "onupdate" and normalized_value == "NO ACTION":
            continue
        if normalized_key == "match" and normalized_value == "NONE":
            continue
        normalized_options[normalized_key] = normalized_value

    if conn.dialect.name == "postgresql":
        validation_rows = conn.execute(
            text(
                "SELECT constraint_record.convalidated "
                "FROM pg_constraint AS constraint_record "
                "JOIN pg_class AS table_record "
                "ON table_record.oid = constraint_record.conrelid "
                "JOIN pg_namespace AS schema_record "
                "ON schema_record.oid = table_record.relnamespace "
                "WHERE constraint_record.contype = 'f' "
                "AND table_record.relname = :table_name "
                "AND schema_record.nspname = current_schema()"
            ),
            {"table_name": table_name},
        ).scalars().all()
        if validation_rows != [True]:
            return False

    return (
        tuple(foreign_key.get("constrained_columns") or ()) == ("document_id",)
        and foreign_key.get("referred_table") == "project_block_documents"
        and tuple(foreign_key.get("referred_columns") or ()) == ("id",)
        and normalized_options == {"ondelete": "CASCADE"}
    )


def _schema_has_unexpected_check_constraints(
    conn,
    inspector,
    table_name: str,
) -> bool:
    if conn.dialect.name == "sqlite":
        return "CHECK" in _sql_unquoted_tokens(
            _sqlite_table_sql(conn, table_name)
        )
    if conn.dialect.name == "postgresql":
        return bool(
            conn.execute(
                text(
                    "SELECT 1 "
                    "FROM pg_constraint AS constraint_record "
                    "JOIN pg_class AS table_record "
                    "ON table_record.oid = constraint_record.conrelid "
                    "JOIN pg_namespace AS schema_record "
                    "ON schema_record.oid = table_record.relnamespace "
                    "WHERE constraint_record.contype = 'c' "
                    "AND table_record.relname = :table_name "
                    "AND schema_record.nspname = current_schema() "
                    "LIMIT 1"
                ),
                {"table_name": table_name},
            ).first()
        )
    return bool(inspector.get_check_constraints(table_name))


def _validate_block_operation_schema(conn) -> None:
    inspector = inspect(conn)
    table_name = "project_block_operations"
    actual_columns = {
        column["name"]: column
        for column in inspector.get_columns(table_name)
    }
    expected_columns = {
        "id": (Integer, None),
        "document_id": (Integer, None),
        "epoch": (String, 36),
        "revision": (Integer, None),
        "user_id": (Integer, None),
        "op_id": (String, 128),
        "events_json": (Text, None),
        "result_workspace_json": (Text, None),
        "base_hash": (String, 64),
        "result_hash": (String, 64),
        "created_at": (DateTime, None),
    }
    missing_columns = sorted(expected_columns.keys() - actual_columns.keys())
    unexpected_columns = sorted(actual_columns.keys() - expected_columns.keys())
    incompatible_columns = []
    for column_name, (expected_type, expected_length) in expected_columns.items():
        column = actual_columns.get(column_name)
        if column is None:
            continue
        actual_type = column.get("type")
        if not isinstance(actual_type, expected_type):
            incompatible_columns.append(
                f"{column_name} has type {actual_type}, expected {expected_type.__name__}"
            )
            continue
        if (
            expected_length is not None
            and getattr(actual_type, "length", None) != expected_length
        ):
            incompatible_columns.append(
                f"{column_name} has length {getattr(actual_type, 'length', None)}, "
                f"expected {expected_length}"
            )
        if column.get("nullable"):
            incompatible_columns.append(f"{column_name} must be NOT NULL")

    primary_key = tuple(
        inspector.get_pk_constraint(table_name).get("constrained_columns") or ()
    )
    id_column = actual_columns.get("id")
    primary_key_valid = primary_key == ("id",)
    primary_key_generates_values = _schema_id_generates_values(
        conn,
        table_name,
        id_column,
    )

    document_foreign_key_valid = _schema_has_exact_document_foreign_key(
        conn,
        inspector,
        table_name,
    )
    unexpected_check_constraints = _schema_has_unexpected_check_constraints(
        conn,
        inspector,
        table_name,
    )
    expected_unique_columns = {
        ("document_id", "epoch", "revision"),
        ("document_id", "epoch", "user_id", "op_id"),
    }
    actual_unique_columns, partial_unique_columns = _schema_unique_columns(
        inspector,
        table_name,
    )
    missing_unique_columns = expected_unique_columns - actual_unique_columns
    unexpected_unique_columns = actual_unique_columns - expected_unique_columns

    details = []
    if missing_columns:
        details.append("missing columns " + ", ".join(missing_columns))
    if unexpected_columns:
        details.append("unexpected columns " + ", ".join(unexpected_columns))
    if incompatible_columns:
        details.append("incompatible columns " + "; ".join(incompatible_columns))
    if not primary_key_valid:
        details.append("primary key must be (id)")
    elif not primary_key_generates_values:
        details.append("id primary key must generate values")
    if not document_foreign_key_valid:
        details.append(
            "foreign keys must be exactly document_id referencing "
            "project_block_documents(id) ON DELETE CASCADE"
        )
    if unexpected_check_constraints:
        details.append("unexpected CHECK constraints")
    if missing_unique_columns:
        details.append(
            "missing unique keys "
            + _format_schema_column_sets(missing_unique_columns)
        )
    if unexpected_unique_columns:
        details.append(
            "unexpected unique keys "
            + _format_schema_column_sets(unexpected_unique_columns)
        )
    if partial_unique_columns:
        details.append(
            "unexpected partial unique indexes "
            + _format_schema_column_sets(partial_unique_columns)
        )
    if details:
        raise RuntimeError(
            "Incompatible project_block_operations schema: "
            + "; ".join(details)
        )


def _validate_block_operation_tombstone_schema(conn) -> None:
    inspector = inspect(conn)
    table_name = "project_block_operation_tombstones"
    actual_columns = {
        column["name"]: column
        for column in inspector.get_columns(table_name)
    }
    expected_columns = {
        "id": (Integer, None),
        "document_id": (Integer, None),
        "epoch": (String, 36),
        "revision": (Integer, None),
        "base_revision": (Integer, None),
        "user_id": (Integer, None),
        "op_id": (String, 128),
        "payload_hash": (String, 64),
        "base_hash": (String, 64),
        "result_hash": (String, 64),
        "protocol_version": (Integer, None),
        "created_at": (DateTime, None),
    }
    missing_columns = sorted(expected_columns.keys() - actual_columns.keys())
    unexpected_columns = sorted(actual_columns.keys() - expected_columns.keys())
    incompatible_columns = []
    for column_name, (expected_type, expected_length) in expected_columns.items():
        column = actual_columns.get(column_name)
        if column is None:
            continue
        actual_type = column.get("type")
        if not isinstance(actual_type, expected_type):
            incompatible_columns.append(
                f"{column_name} has type {actual_type}, expected {expected_type.__name__}"
            )
            continue
        if (
            expected_length is not None
            and getattr(actual_type, "length", None) != expected_length
        ):
            incompatible_columns.append(
                f"{column_name} has length {getattr(actual_type, 'length', None)}, "
                f"expected {expected_length}"
            )
        if column.get("nullable"):
            incompatible_columns.append(f"{column_name} must be NOT NULL")

    primary_key = tuple(
        inspector.get_pk_constraint(table_name).get("constrained_columns") or ()
    )
    id_column = actual_columns.get("id")
    primary_key_valid = primary_key == ("id",)
    primary_key_generates_values = _schema_id_generates_values(
        conn,
        table_name,
        id_column,
    )

    document_foreign_key_valid = _schema_has_exact_document_foreign_key(
        conn,
        inspector,
        table_name,
    )
    unexpected_check_constraints = _schema_has_unexpected_check_constraints(
        conn,
        inspector,
        table_name,
    )

    expected_unique_columns = {
        ("document_id", "epoch", "revision"),
        ("document_id", "epoch", "user_id", "op_id"),
    }
    actual_unique_columns, partial_unique_columns = _schema_unique_columns(
        inspector,
        table_name,
    )
    missing_unique_columns = expected_unique_columns - actual_unique_columns
    unexpected_unique_columns = actual_unique_columns - expected_unique_columns

    details = []
    if missing_columns:
        details.append("missing columns " + ", ".join(missing_columns))
    if unexpected_columns:
        details.append("unexpected columns " + ", ".join(unexpected_columns))
    if incompatible_columns:
        details.append("incompatible columns " + "; ".join(incompatible_columns))
    if not primary_key_valid:
        details.append("primary key must be (id)")
    elif not primary_key_generates_values:
        details.append("id primary key must generate values")
    if not document_foreign_key_valid:
        details.append(
            "foreign keys must be exactly document_id referencing "
            "project_block_documents(id) ON DELETE CASCADE"
        )
    if unexpected_check_constraints:
        details.append("unexpected CHECK constraints")
    if missing_unique_columns:
        details.append(
            "missing unique keys "
            + _format_schema_column_sets(missing_unique_columns)
        )
    if unexpected_unique_columns:
        details.append(
            "unexpected unique keys "
            + _format_schema_column_sets(unexpected_unique_columns)
        )
    if partial_unique_columns:
        details.append(
            "unexpected partial unique indexes "
            + _format_schema_column_sets(partial_unique_columns)
        )
    if details:
        raise RuntimeError(
            "Incompatible project_block_operation_tombstones schema: "
            + "; ".join(details)
        )


def _validate_block_operation_publication_schema(conn) -> None:
    inspector = inspect(conn)
    table_name = "project_block_operation_publications"
    actual_columns = {
        column["name"]: column
        for column in inspector.get_columns(table_name)
    }
    expected_columns = {
        "id": (Integer, None),
        "document_id": (Integer, None),
        "epoch": (String, 36),
        "revision": (Integer, None),
        "payload_json": (Text, None),
        "created_at": (DateTime, None),
    }
    missing_columns = sorted(expected_columns.keys() - actual_columns.keys())
    unexpected_columns = sorted(actual_columns.keys() - expected_columns.keys())
    incompatible_columns = []
    for column_name, (expected_type, expected_length) in expected_columns.items():
        column = actual_columns.get(column_name)
        if column is None:
            continue
        actual_type = column.get("type")
        if not isinstance(actual_type, expected_type):
            incompatible_columns.append(
                f"{column_name} has type {actual_type}, expected {expected_type.__name__}"
            )
            continue
        if (
            expected_length is not None
            and getattr(actual_type, "length", None) != expected_length
        ):
            incompatible_columns.append(
                f"{column_name} has length {getattr(actual_type, 'length', None)}, "
                f"expected {expected_length}"
            )
        if column.get("nullable"):
            incompatible_columns.append(f"{column_name} must be NOT NULL")

    primary_key = tuple(
        inspector.get_pk_constraint(table_name).get("constrained_columns") or ()
    )
    id_column = actual_columns.get("id")
    primary_key_valid = primary_key == ("id",)
    primary_key_generates_values = _schema_id_generates_values(
        conn,
        table_name,
        id_column,
    )
    document_foreign_key_valid = _schema_has_exact_document_foreign_key(
        conn,
        inspector,
        table_name,
    )
    unexpected_check_constraints = _schema_has_unexpected_check_constraints(
        conn,
        inspector,
        table_name,
    )
    expected_unique_columns = {("document_id", "epoch", "revision")}
    actual_unique_columns, partial_unique_columns = _schema_unique_columns(
        inspector,
        table_name,
    )
    missing_unique_columns = expected_unique_columns - actual_unique_columns
    unexpected_unique_columns = actual_unique_columns - expected_unique_columns

    details = []
    if missing_columns:
        details.append("missing columns " + ", ".join(missing_columns))
    if unexpected_columns:
        details.append("unexpected columns " + ", ".join(unexpected_columns))
    if incompatible_columns:
        details.append("incompatible columns " + "; ".join(incompatible_columns))
    if not primary_key_valid:
        details.append("primary key must be (id)")
    elif not primary_key_generates_values:
        details.append("id primary key must generate values")
    if not document_foreign_key_valid:
        details.append(
            "foreign keys must be exactly document_id referencing "
            "project_block_documents(id) ON DELETE CASCADE"
        )
    if unexpected_check_constraints:
        details.append("unexpected CHECK constraints")
    if missing_unique_columns:
        details.append(
            "missing unique keys "
            + _format_schema_column_sets(missing_unique_columns)
        )
    if unexpected_unique_columns:
        details.append(
            "unexpected unique keys "
            + _format_schema_column_sets(unexpected_unique_columns)
        )
    if partial_unique_columns:
        details.append(
            "unexpected partial unique indexes "
            + _format_schema_column_sets(partial_unique_columns)
        )
    if details:
        raise RuntimeError(
            "Incompatible project_block_operation_publications schema: "
            + "; ".join(details)
        )


def _block_document_name_constraint_exists(conn) -> bool:
    return any(
        constraint["column_names"] == ["project_id", "name"]
        for constraint in inspect(conn).get_unique_constraints("project_block_documents")
    )


def _migrate_project_block_documents(
    conn,
    *,
    manage_transaction: bool = True,
) -> None:
    trans = conn.begin() if manage_transaction else None
    try:
        models.ProjectBlockDocument.__table__.create(
            bind=conn,
            checkfirst=True,
        )
        models.ProjectBlockOperation.__table__.create(
            bind=conn,
            checkfirst=True,
        )
        models.ProjectBlockOperationTombstone.__table__.create(
            bind=conn,
            checkfirst=True,
        )
        models.ProjectBlockOperationPublication.__table__.create(
            bind=conn,
            checkfirst=True,
        )
        _validate_block_operation_schema(conn)
        _validate_block_operation_tombstone_schema(conn)
        _validate_block_operation_publication_schema(conn)
        for column_name, column_sql in (
            ("epoch", "VARCHAR(36)"),
            ("revision", "INTEGER DEFAULT 0 NOT NULL"),
            ("base_revision", "INTEGER DEFAULT 0 NOT NULL"),
            ("workspace_hash", "VARCHAR(64)"),
            ("protocol_version", "INTEGER DEFAULT 1 NOT NULL"),
        ):
            savepoint = conn.begin_nested()
            try:
                conn.execute(text(f"SELECT {column_name} FROM project_block_documents LIMIT 1"))
                savepoint.commit()
            except Exception:
                savepoint.rollback()
                conn.execute(
                    text(f"ALTER TABLE project_block_documents ADD COLUMN {column_name} {column_sql}")
                )
        rows = conn.execute(
            text(
                "SELECT id, workspace_json, epoch, workspace_hash, revision, base_revision "
                "FROM project_block_documents"
            )
        ).fetchall()
        for row in rows:
            workspace_json = row[1] or "{}"
            calculated_hash = _block_workspace_hash(workspace_json)
            integrity_mismatch = bool(row[3] and row[3] != calculated_hash)
            if integrity_mismatch:
                for table_name in (
                    "project_block_operations",
                    "project_block_operation_tombstones",
                    "project_block_operation_publications",
                ):
                    conn.execute(
                        text(
                            f"DELETE FROM {table_name} "
                            "WHERE document_id = :document_id"
                        ),
                        {"document_id": row[0]},
                    )
            conn.execute(
                text(
                    "UPDATE project_block_documents SET "
                    "epoch = :epoch, revision = :revision, "
                    "base_revision = :base_revision, "
                    "workspace_hash = :workspace_hash, "
                    "protocol_version = COALESCE(protocol_version, :protocol_version) "
                    "WHERE id = :document_id"
                ),
                {
                    "epoch": (
                        models.generate_block_document_epoch()
                        if integrity_mismatch
                        else row[2] or models.generate_block_document_epoch()
                    ),
                    "revision": 0 if integrity_mismatch else int(row[4] or 0),
                    "base_revision": 0 if integrity_mismatch else int(row[5] or 0),
                    "workspace_hash": calculated_hash,
                    "protocol_version": BLOCK_COLLABORATION_PROTOCOL_VERSION,
                    "document_id": row[0],
                },
            )
        if not _block_document_name_constraint_exists(conn):
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_project_block_document_name "
                    "ON project_block_documents (project_id, name)"
                )
            )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_project_block_documents_project_id "
                "ON project_block_documents (project_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_project_block_documents_epoch "
                "ON project_block_documents (epoch)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_projects_entry_block_document_id "
                "ON projects (entry_block_document_id)"
            )
        )
        operation_rows = conn.execute(
            text(
                "SELECT operation.document_id, operation.epoch, operation.revision, "
                "operation.user_id, operation.op_id, operation.events_json, "
                "operation.result_workspace_json, operation.base_hash, "
                "operation.result_hash, operation.created_at, document.protocol_version "
                "FROM project_block_operations AS operation "
                "JOIN project_block_documents AS document "
                "ON document.id = operation.document_id "
                "WHERE operation.epoch = document.epoch"
            )
        ).fetchall()
        for operation_row in operation_rows:
            try:
                events = json.loads(operation_row[5])
                if not isinstance(events, list) or not events:
                    continue
                payload_hash = _block_operation_payload_hash(
                    protocol_version=int(
                        operation_row[10]
                        or BLOCK_COLLABORATION_PROTOCOL_VERSION
                    ),
                    epoch=operation_row[1],
                    base_revision=int(operation_row[2]) - 1,
                    base_hash=operation_row[7],
                    events=events,
                    workspace_json=operation_row[6],
                )
            except (TypeError, ValueError, OverflowError, RecursionError, UnicodeError):
                continue
            existing_tombstone = conn.execute(
                text(
                    "SELECT payload_hash FROM project_block_operation_tombstones "
                    "WHERE document_id = :document_id AND epoch = :epoch "
                    "AND user_id = :user_id AND op_id = :op_id"
                ),
                {
                    "document_id": operation_row[0],
                    "epoch": operation_row[1],
                    "user_id": operation_row[3],
                    "op_id": operation_row[4],
                },
            ).fetchone()
            if existing_tombstone is not None:
                continue
            conn.execute(
                models.ProjectBlockOperationTombstone.__table__.insert().values(
                    document_id=operation_row[0],
                    epoch=operation_row[1],
                    revision=operation_row[2],
                    base_revision=int(operation_row[2]) - 1,
                    user_id=operation_row[3],
                    op_id=operation_row[4],
                    payload_hash=payload_hash,
                    base_hash=operation_row[7],
                    result_hash=operation_row[8],
                    protocol_version=int(
                        operation_row[10]
                        or BLOCK_COLLABORATION_PROTOCOL_VERSION
                    ),
                )
            )
        if trans is not None:
            trans.commit()
    except Exception:
        if trans is not None:
            trans.rollback()
        raise


def _validate_block_collaboration_schema(conn) -> None:
    _validate_block_operation_schema(conn)
    _validate_block_operation_tombstone_schema(conn)
    _validate_block_operation_publication_schema(conn)


def _require_block_document_identity(conn) -> None:
    # Version 1 adds and backfills these columns as nullable. SQLite cannot
    # tighten a column in place; every write goes through the model, which
    # always sets both.
    if conn.dialect.name != "postgresql":
        return
    conn.execute(
        text(
            "ALTER TABLE project_block_documents "
            "ALTER COLUMN epoch SET NOT NULL, "
            "ALTER COLUMN workspace_hash SET NOT NULL"
        )
    )


BLOCK_SCHEMA_MIGRATION_COMPONENT = "block-collaboration"
BLOCK_SCHEMA_MIGRATION_LOCK_KEY = 0x5059434F4C4C4142
BLOCK_SCHEMA_MIGRATION_TABLE_NAMES = frozenset(
    {
        "project_block_operations",
        "project_block_operation_tombstones",
        "project_block_operation_publications",
    }
)
BLOCK_SCHEMA_MIGRATIONS = (
    SchemaMigration(
        version=1,
        name="durable-block-collaboration",
        checksum=hashlib.sha256(
            b"block-collaboration:1:durable-schema-publication-outbox"
        ).hexdigest(),
        apply=lambda conn: _migrate_project_block_documents(
            conn,
            manage_transaction=False,
        ),
    ),
    SchemaMigration(
        version=2,
        name="validate-durable-block-collaboration-schema",
        checksum=hashlib.sha256(
            b"block-collaboration:2:validate-operation-tombstone-publication-schema"
        ).hexdigest(),
        apply=_validate_block_collaboration_schema,
    ),
    SchemaMigration(
        version=3,
        name="require-block-document-identity",
        checksum=hashlib.sha256(
            b"block-collaboration:3:epoch-workspace-hash-not-null"
        ).hexdigest(),
        apply=_require_block_document_identity,
    ),
)
