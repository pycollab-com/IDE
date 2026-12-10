import hashlib
import re
import uuid
from dataclasses import dataclass
from typing import Callable, Iterable, Optional

from sqlalchemy import DateTime, Integer, String, inspect, text
from sqlalchemy.engine import Connection, Engine


MIGRATION_TABLE_NAME = "pycollab_schema_migrations"
_CHECKSUM_PATTERN = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class SchemaMigration:
    version: int
    name: str
    checksum: str
    apply: Callable[[Connection], None]


def _validate_migration_table(conn: Connection) -> None:
    inspector = inspect(conn)
    columns = {
        column["name"]: column
        for column in inspector.get_columns(MIGRATION_TABLE_NAME)
    }
    expected_columns = {
        "component": (String, 64),
        "version": (Integer, None),
        "name": (String, 128),
        "checksum": (String, 64),
        "applied_at": (DateTime, None),
    }
    missing_columns = sorted(expected_columns.keys() - columns.keys())
    unexpected_columns = sorted(columns.keys() - expected_columns.keys())
    incompatible_columns = []
    for column_name, (expected_type, expected_length) in expected_columns.items():
        column = columns.get(column_name)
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
        inspector.get_pk_constraint(MIGRATION_TABLE_NAME).get("constrained_columns")
        or ()
    )
    details = []
    if missing_columns:
        details.append("missing columns " + ", ".join(missing_columns))
    if unexpected_columns:
        details.append("unexpected columns " + ", ".join(unexpected_columns))
    if incompatible_columns:
        details.append("incompatible columns " + "; ".join(incompatible_columns))
    if primary_key != ("component", "version"):
        details.append("primary key must be (component, version)")
    if details:
        raise RuntimeError(
            f"Incompatible {MIGRATION_TABLE_NAME} schema: " + "; ".join(details)
        )


def _normalize_migrations(
    migrations: Iterable[SchemaMigration],
) -> tuple[SchemaMigration, ...]:
    normalized = tuple(sorted(migrations, key=lambda migration: migration.version))
    versions = [migration.version for migration in normalized]
    if not normalized:
        raise ValueError("At least one schema migration is required")
    if any(version <= 0 for version in versions):
        raise ValueError("Schema migration versions must be positive integers")
    if len(versions) != len(set(versions)):
        raise ValueError("Schema migration versions must be unique")
    expected_versions = list(range(1, len(versions) + 1))
    if versions != expected_versions:
        raise ValueError(
            "Schema migration versions must be contiguous starting at 1; "
            f"received {versions}"
        )
    for migration in normalized:
        if not migration.name or len(migration.name) > 128:
            raise ValueError("Schema migration names must contain 1 to 128 characters")
        if not _CHECKSUM_PATTERN.fullmatch(migration.checksum):
            raise ValueError("Schema migration checksums must be lowercase SHA-256 hashes")
    return normalized


def _begin_locked_migration_transaction(
    conn: Connection,
    lock_key: int,
) -> None:
    dialect = conn.dialect.name
    if dialect == "sqlite":
        conn.exec_driver_sql("BEGIN IMMEDIATE")
        return
    if dialect == "postgresql":
        conn.begin()
        conn.execute(
            text("SELECT pg_advisory_xact_lock(:lock_key)"),
            {"lock_key": lock_key},
        )
        return
    raise RuntimeError(
        "Versioned schema migrations require SQLite or PostgreSQL; "
        f"received {dialect}"
    )


def run_schema_migrations(
    engine: Engine,
    *,
    component: str,
    lock_key: int,
    migrations: Iterable[SchemaMigration],
) -> list[int]:
    if not component or len(component) > 64:
        raise ValueError("Migration component must contain 1 to 64 characters")
    normalized = _normalize_migrations(migrations)
    known = {migration.version: migration for migration in normalized}
    applied_versions = []

    with engine.connect() as conn:
        _begin_locked_migration_transaction(conn, lock_key)

        try:
            conn.execute(
                text(
                    f"CREATE TABLE IF NOT EXISTS {MIGRATION_TABLE_NAME} ("
                    "component VARCHAR(64) NOT NULL, "
                    "version INTEGER NOT NULL, "
                    "name VARCHAR(128) NOT NULL, "
                    "checksum VARCHAR(64) NOT NULL, "
                    "applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, "
                    "PRIMARY KEY (component, version)"
                    ")"
                )
            )
            _validate_migration_table(conn)
            rows = conn.execute(
                text(
                    f"SELECT version, name, checksum FROM {MIGRATION_TABLE_NAME} "
                    "WHERE component = :component ORDER BY version"
                ),
                {"component": component},
            ).fetchall()
            for row in rows:
                recorded_version = row[0]
                if type(recorded_version) is not int:
                    raise RuntimeError(
                        f"Database {component} migration version must be an exact "
                        f"integer; received {recorded_version!r}"
                    )
                migration = known.get(recorded_version)
                if migration is None:
                    raise RuntimeError(
                        f"Database has unknown {component} migration version "
                        f"{recorded_version}"
                    )
                if row[1] != migration.name or row[2] != migration.checksum:
                    raise RuntimeError(
                        f"Database {component} migration version {recorded_version} "
                        "does not match this application"
                    )
                applied_versions.append(recorded_version)

            expected_prefix = [
                migration.version
                for migration in normalized[: len(applied_versions)]
            ]
            if applied_versions != expected_prefix:
                raise RuntimeError(
                    f"Database {component} migration ledger must be a contiguous "
                    f"prefix; recorded versions are {applied_versions}"
                )

            already_applied = set(applied_versions)
            for migration in normalized:
                if migration.version in already_applied:
                    continue
                migration.apply(conn)
                conn.execute(
                    text(
                        f"INSERT INTO {MIGRATION_TABLE_NAME} "
                        "(component, version, name, checksum) "
                        "VALUES (:component, :version, :name, :checksum)"
                    ),
                    {
                        "component": component,
                        "version": migration.version,
                        "name": migration.name,
                        "checksum": migration.checksum,
                    },
                )
                applied_versions.append(migration.version)
            conn.commit()
        except Exception:
            conn.rollback()
            raise

    return applied_versions


def _canonical_account_incarnation(value: object) -> Optional[str]:
    if not isinstance(value, str):
        return None
    try:
        canonical = str(uuid.UUID(value))
    except (ValueError, AttributeError, TypeError):
        return None
    return canonical if canonical == value else None


def _migrate_user_account_incarnations(conn: Connection) -> None:
    columns = {
        column["name"]
        for column in inspect(conn).get_columns("users")
    }
    if "account_incarnation" not in columns:
        conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN "
                "account_incarnation VARCHAR(36)"
            )
        )

    rows = conn.execute(
        text("SELECT id, account_incarnation FROM users ORDER BY id")
    ).fetchall()
    seen: set[str] = set()
    for user_id, raw_incarnation in rows:
        incarnation = _canonical_account_incarnation(raw_incarnation)
        if incarnation is None or incarnation in seen:
            incarnation = str(uuid.uuid4())
            while incarnation in seen:
                incarnation = str(uuid.uuid4())
            conn.execute(
                text(
                    "UPDATE users SET account_incarnation = :account_incarnation "
                    "WHERE id = :user_id"
                ),
                {
                    "account_incarnation": incarnation,
                    "user_id": user_id,
                },
            )
        seen.add(incarnation)

    invalid_rows = conn.execute(
        text(
            "SELECT id, account_incarnation FROM users "
            "WHERE account_incarnation IS NULL"
        )
    ).fetchall()
    if invalid_rows:
        raise RuntimeError("User account-incarnation backfill left null identities")

    duplicate = conn.execute(
        text(
            "SELECT account_incarnation FROM users "
            "GROUP BY account_incarnation HAVING COUNT(*) > 1 LIMIT 1"
        )
    ).first()
    if duplicate is not None:
        raise RuntimeError("User account-incarnation backfill left duplicate identities")

    malformed = [
        (user_id, value)
        for user_id, value in conn.execute(
            text("SELECT id, account_incarnation FROM users")
        ).fetchall()
        if _canonical_account_incarnation(value) is None
    ]
    if malformed:
        raise RuntimeError("User account-incarnation backfill left malformed identities")

    conn.execute(
        text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_account_incarnation "
            "ON users (account_incarnation)"
        )
    )

    canonical_uuid_glob = (
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]"
        "[0-9a-f][0-9a-f][0-9a-f][0-9a-f]"
    )
    if conn.dialect.name == "sqlite":
        invalid_new_identity = (
            "NEW.account_incarnation IS NULL "
            "OR NEW.account_incarnation NOT GLOB "
            f"'{canonical_uuid_glob}'"
        )
        conn.exec_driver_sql(
            "CREATE TRIGGER IF NOT EXISTS users_account_incarnation_insert_guard "
            "BEFORE INSERT ON users FOR EACH ROW "
            f"WHEN {invalid_new_identity} "
            "BEGIN SELECT RAISE(ABORT, "
            "'users.account_incarnation must be a canonical UUID'); END"
        )
        conn.exec_driver_sql(
            "CREATE TRIGGER IF NOT EXISTS users_account_incarnation_update_guard "
            "BEFORE UPDATE OF account_incarnation ON users FOR EACH ROW "
            f"WHEN {invalid_new_identity} "
            "OR NEW.account_incarnation != OLD.account_incarnation "
            "BEGIN SELECT RAISE(ABORT, "
            "'users.account_incarnation is immutable'); END"
        )
        return

    if conn.dialect.name == "postgresql":
        conn.execute(
            text(
                "ALTER TABLE users ALTER COLUMN account_incarnation SET NOT NULL"
            )
        )
        conn.exec_driver_sql(
            "CREATE OR REPLACE FUNCTION "
            "pycollab_guard_user_account_incarnation() RETURNS trigger AS $$ "
            "BEGIN "
            "IF NEW.account_incarnation IS NULL OR NEW.account_incarnation !~ "
            "'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-"
            "[0-9a-f]{4}-[0-9a-f]{12}$' "
            "THEN RAISE EXCEPTION "
            "'users.account_incarnation must be a canonical UUID'; "
            "END IF; "
            "IF TG_OP = 'UPDATE' AND "
            "NEW.account_incarnation IS DISTINCT FROM OLD.account_incarnation "
            "THEN RAISE EXCEPTION 'users.account_incarnation is immutable'; "
            "END IF; RETURN NEW; END; $$ LANGUAGE plpgsql"
        )
        conn.exec_driver_sql(
            "DROP TRIGGER IF EXISTS users_account_incarnation_guard ON users"
        )
        conn.exec_driver_sql(
            "CREATE TRIGGER users_account_incarnation_guard "
            "BEFORE INSERT OR UPDATE OF account_incarnation ON users "
            "FOR EACH ROW EXECUTE FUNCTION "
            "pycollab_guard_user_account_incarnation()"
        )
        return

    raise RuntimeError(
        "User identity migrations require SQLite or PostgreSQL; "
        f"received {conn.dialect.name}"
    )


_USER_ACCOUNT_INCARNATION_INDEX = "ix_users_account_incarnation"


def _ensure_user_account_incarnation_unique_index(conn: Connection) -> None:
    expected_columns = ["account_incarnation"]
    index = next(
        (
            candidate
            for candidate in inspect(conn).get_indexes("users")
            if candidate.get("name") == _USER_ACCOUNT_INCARNATION_INDEX
        ),
        None,
    )
    if index is not None and (
        bool(index.get("unique"))
        and index.get("column_names") == expected_columns
    ):
        return

    conn.exec_driver_sql(
        f"DROP INDEX IF EXISTS {_USER_ACCOUNT_INCARNATION_INDEX}"
    )
    conn.exec_driver_sql(
        f"CREATE UNIQUE INDEX {_USER_ACCOUNT_INCARNATION_INDEX} "
        "ON users (account_incarnation)"
    )

    repaired_index = next(
        (
            candidate
            for candidate in inspect(conn).get_indexes("users")
            if candidate.get("name") == _USER_ACCOUNT_INCARNATION_INDEX
        ),
        None,
    )
    if repaired_index is None or not bool(repaired_index.get("unique")) or (
        repaired_index.get("column_names") != expected_columns
    ):
        raise RuntimeError(
            "User account-incarnation identity index is not uniquely enforced"
        )


USER_IDENTITY_MIGRATION_COMPONENT = "user-identity"
USER_IDENTITY_MIGRATION_LOCK_KEY = 0x5059434F4C4C4944
USER_IDENTITY_SCHEMA_MIGRATIONS = (
    SchemaMigration(
        version=1,
        name="immutable-account-incarnation",
        checksum=hashlib.sha256(
            b"user-identity:1:immutable-account-incarnation-v1"
        ).hexdigest(),
        apply=_migrate_user_account_incarnations,
    ),
    SchemaMigration(
        version=2,
        name="enforce-account-incarnation-unique-index",
        checksum=hashlib.sha256(
            b"user-identity:2:enforce-account-incarnation-unique-index-v1"
        ).hexdigest(),
        apply=_ensure_user_account_incarnation_unique_index,
    ),
)


def run_user_identity_schema_migrations(engine: Engine) -> list[int]:
    return run_schema_migrations(
        engine,
        component=USER_IDENTITY_MIGRATION_COMPONENT,
        lock_key=USER_IDENTITY_MIGRATION_LOCK_KEY,
        migrations=USER_IDENTITY_SCHEMA_MIGRATIONS,
    )


# (table, column, DDL type) for columns added after their table first shipped.
# Applied idempotently so databases created at any point converge.
_CORE_LEGACY_COLUMNS = (
    ("users", "is_admin", "BOOLEAN DEFAULT FALSE"),
    ("users", "bio", "TEXT"),
    ("users", "description", "TEXT"),
    ("users", "links", "TEXT"),
    ("users", "profile_picture_path", "VARCHAR"),
    ("users", "email", "VARCHAR"),
    ("users", "email_verified", "BOOLEAN DEFAULT FALSE"),
    ("users", "google_sub", "VARCHAR"),
    ("users", "is_banned", "BOOLEAN DEFAULT FALSE"),
    ("projects", "is_public", "BOOLEAN DEFAULT FALSE"),
    ("projects", "description", "TEXT"),
    ("projects", "project_type", "VARCHAR DEFAULT 'normal'"),
    ("projects", "editor_mode", "VARCHAR DEFAULT 'text'"),
    ("projects", "entry_block_document_id", "INTEGER"),
    ("projects", "public_id", "VARCHAR"),
    ("projects", "share_pin", "VARCHAR"),
    ("project_files", "sort_order", "INTEGER DEFAULT 0 NOT NULL"),
    ("project_tasks", "assigned_to_user_id", "INTEGER"),
    ("project_tasks", "assigned_to_name", "VARCHAR"),
)

_CORE_LEGACY_STATEMENTS = (
    "UPDATE users SET email_verified = FALSE WHERE email_verified IS NULL",
    "UPDATE users SET email_verified = TRUE WHERE google_sub IS NOT NULL "
    "AND email IS NOT NULL AND email_verified = FALSE",
    "UPDATE users SET is_banned = FALSE WHERE is_banned IS NULL",
    "UPDATE projects SET project_type = 'normal' WHERE project_type IS NULL OR project_type = ''",
    "UPDATE projects SET editor_mode = 'text' WHERE editor_mode IS NULL OR editor_mode = ''",
    "UPDATE project_files SET sort_order = id * 1000 WHERE sort_order = 0 OR sort_order IS NULL",
    "CREATE INDEX IF NOT EXISTS ix_projects_project_type ON projects (project_type)",
    "CREATE INDEX IF NOT EXISTS ix_project_tasks_assigned_to_user_id ON project_tasks (assigned_to_user_id)",
)

# The unique indexes the models declare on columns older versions added later.
_MODEL_UNIQUE_INDEXES = (
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)",
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_google_sub ON users (google_sub)",
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_projects_public_id ON projects (public_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_projects_share_pin ON projects (share_pin)",
)

_CORE_DURABILITY_COLUMNS = (
    ("project_files", "rev", "INTEGER DEFAULT 0 NOT NULL"),
    ("users", "token_version", "INTEGER DEFAULT 0 NOT NULL"),
    ("users", "password_set", "BOOLEAN DEFAULT TRUE NOT NULL"),
)


def _add_missing_columns(conn: Connection, columns) -> None:
    inspector = inspect(conn)
    existing: dict[str, set[str]] = {}
    for table, column, ddl in columns:
        if table not in existing:
            existing[table] = {c["name"] for c in inspector.get_columns(table)}
        if column not in existing[table]:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))
            existing[table].add(column)


def _migrate_core_legacy_columns(conn: Connection) -> None:
    _add_missing_columns(conn, _CORE_LEGACY_COLUMNS)
    for statement in _CORE_LEGACY_STATEMENTS:
        conn.execute(text(statement))
    missing_public_ids = conn.execute(
        text("SELECT id FROM projects WHERE public_id IS NULL OR public_id = ''")
    ).fetchall()
    from .models import generate_project_public_id

    for (project_id,) in missing_public_ids:
        public_id = generate_project_public_id()
        while conn.execute(
            text("SELECT 1 FROM projects WHERE public_id = :public_id"),
            {"public_id": public_id},
        ).first():
            public_id = generate_project_public_id()
        conn.execute(
            text("UPDATE projects SET public_id = :public_id WHERE id = :project_id"),
            {"public_id": public_id, "project_id": project_id},
        )
    for statement in _MODEL_UNIQUE_INDEXES:
        conn.execute(text(statement))


def _migrate_core_durability_columns(conn: Connection) -> None:
    _add_missing_columns(conn, _CORE_DURABILITY_COLUMNS)


def _drop_legacy_share_tokens(conn: Connection) -> None:
    conn.execute(text("DROP TABLE IF EXISTS project_share_tokens"))


# Indexes that repeat a primary key, a unique constraint, or a model index
# that older versions created under a second name.
_DUPLICATE_INDEXES = (
    "ix_users_id",
    "ix_projects_id",
    "ix_project_files_id",
    "ix_project_folders_id",
    "ix_project_tasks_id",
    "ix_project_snapshots_id",
    "ix_project_snapshot_files_id",
    "ix_project_snapshot_block_documents_id",
    "ix_project_block_documents_id",
    "ix_project_block_operations_id",
    "ix_project_block_operation_tombstones_id",
    "ix_project_block_operation_publications_id",
    "ix_project_folders_project_path",
    "ix_project_snapshot_files_snapshot_name",
    "ix_project_snapshot_block_documents_snapshot_name",
    "uq_users_email",
    "uq_users_google_sub",
    "uq_projects_public_id",
    "uq_projects_share_pin",
)


def _align_legacy_schema(conn: Connection) -> None:
    for statement in _MODEL_UNIQUE_INDEXES:
        conn.execute(text(statement))
    for index_name in _DUPLICATE_INDEXES:
        conn.execute(text(f"DROP INDEX IF EXISTS {index_name}"))

    if conn.dialect.name == "sqlite":
        # Older versions also created explicit indexes named after a table's
        # unique constraint, which SQLite already backs with its own index.
        inspector = inspect(conn)
        for table in inspector.get_table_names():
            constraint_names = {c["name"] for c in inspector.get_unique_constraints(table)}
            for index in inspector.get_indexes(table):
                if index["name"] in constraint_names:
                    conn.execute(text(f"DROP INDEX {index['name']}"))
        # SQLite cannot make columns NOT NULL or add a foreign key in place.
        return

    # Older databases added these columns as nullable and without the entry
    # document foreign key.
    conn.execute(
        text(
            "ALTER TABLE projects "
            "ALTER COLUMN project_type SET NOT NULL, "
            "ALTER COLUMN editor_mode SET NOT NULL, "
            "ALTER COLUMN public_id SET NOT NULL"
        )
    )
    conn.execute(text("ALTER TABLE users ALTER COLUMN is_banned SET NOT NULL"))
    if not any(
        foreign_key["constrained_columns"] == ["entry_block_document_id"]
        for foreign_key in inspect(conn).get_foreign_keys("projects")
    ):
        conn.execute(
            text(
                "ALTER TABLE projects ADD CONSTRAINT fk_projects_entry_block_document_id "
                "FOREIGN KEY (entry_block_document_id) REFERENCES project_block_documents (id)"
            )
        )


def _drop_ai_assistant_tables(conn: Connection) -> None:
    # Left behind by the removed AI assistant; no code reads them.
    conn.execute(text("DROP TABLE IF EXISTS ai_messages"))
    conn.execute(text("DROP TABLE IF EXISTS ai_threads"))
    if "ai_credits" in {column["name"] for column in inspect(conn).get_columns("users")}:
        conn.execute(text("ALTER TABLE users DROP COLUMN ai_credits"))


CORE_MIGRATION_COMPONENT = "core"
CORE_MIGRATION_LOCK_KEY = 0x5059434F4C434F52
CORE_SCHEMA_MIGRATIONS = (
    SchemaMigration(
        version=1,
        name="legacy-columns",
        checksum=hashlib.sha256(b"core:1:legacy-columns-v1").hexdigest(),
        apply=_migrate_core_legacy_columns,
    ),
    SchemaMigration(
        version=2,
        name="file-rev-token-version-password-set",
        checksum=hashlib.sha256(b"core:2:file-rev-token-version-password-set-v1").hexdigest(),
        apply=_migrate_core_durability_columns,
    ),
    SchemaMigration(
        version=3,
        name="drop-legacy-share-tokens",
        checksum=hashlib.sha256(b"core:3:drop-legacy-share-tokens-v1").hexdigest(),
        apply=_drop_legacy_share_tokens,
    ),
    SchemaMigration(
        version=4,
        name="align-legacy-schema",
        checksum=hashlib.sha256(b"core:4:align-legacy-schema-v1").hexdigest(),
        apply=_align_legacy_schema,
    ),
    SchemaMigration(
        version=5,
        name="drop-ai-assistant-tables",
        checksum=hashlib.sha256(b"core:5:drop-ai-assistant-tables-v1").hexdigest(),
        apply=_drop_ai_assistant_tables,
    ),
)


def run_core_schema_migrations(engine: Engine) -> list[int]:
    return run_schema_migrations(
        engine,
        component=CORE_MIGRATION_COMPONENT,
        lock_key=CORE_MIGRATION_LOCK_KEY,
        migrations=CORE_SCHEMA_MIGRATIONS,
    )
