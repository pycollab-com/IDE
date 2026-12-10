import os
import sqlite3

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base
from sqlalchemy.exc import OperationalError as SQLAlchemyOperationalError
from sqlalchemy.pool import StaticPool

try:
    from psycopg2 import OperationalError as Psycopg2OperationalError
except ImportError:  # pragma: no cover - psycopg2 is installed in production
    Psycopg2OperationalError = None


_OPERATIONAL_ERROR_TYPES = (SQLAlchemyOperationalError,)
if Psycopg2OperationalError is not None:
    _OPERATIONAL_ERROR_TYPES += (Psycopg2OperationalError,)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))  # folder of database.py
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{os.path.join(BASE_DIR, 'app.db')}")
if DATABASE_URL and DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)
# FastAPI runs sync endpoints on up to 40 threads, each holding a connection
# for its request. With fewer connections than that, the threads drain the pool
# and anything else waiting on it (socket handlers, background tasks) stalls
# for the 30 s pool timeout.
POOL_SIZE = 10
POOL_MAX_OVERFLOW = 40

# Handle connection arguments based on database type
if DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}
    engine_kwargs = {"connect_args": connect_args, "future": True}
    if DATABASE_URL in {"sqlite://", "sqlite:///:memory:"}:
        engine_kwargs["poolclass"] = StaticPool
    else:
        engine_kwargs.update(pool_size=POOL_SIZE, max_overflow=POOL_MAX_OVERFLOW)
    engine = create_engine(DATABASE_URL, **engine_kwargs)

    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
        finally:
            cursor.close()
elif DATABASE_URL.startswith("postgresql"):
    # For PostgreSQL (including Supabase), use connection pooling
    # Supabase requires SSL/TLS for all connections
    # Ensure SSL mode is set in connection URL if not already present
    connection_url = DATABASE_URL
    if "sslmode" not in connection_url.lower():
        separator = "&" if "?" in connection_url else "?"
        connection_url = f"{connection_url}{separator}sslmode=require"
    
    engine = create_engine(
        connection_url,
        pool_pre_ping=True,  # Verify connections before using them
        pool_recycle=300,    # Recycle connections after 5 minutes
        pool_size=POOL_SIZE,
        max_overflow=POOL_MAX_OVERFLOW,
        future=True
    )
else:
    engine = create_engine(DATABASE_URL, future=True)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)

Base = declarative_base()


def is_transient_db_startup_error(exc: Exception) -> bool:
    if not isinstance(exc, _OPERATIONAL_ERROR_TYPES):
        return False

    original = getattr(exc, "orig", exc)
    if isinstance(original, sqlite3.OperationalError):
        error_code = getattr(original, "sqlite_errorcode", None)
        if error_code is not None and (error_code & 0xFF) in {
            sqlite3.SQLITE_BUSY,
            sqlite3.SQLITE_LOCKED,
        }:
            return True
        sqlite_message = str(original).lower()
        if "database is locked" in sqlite_message or "database table is locked" in sqlite_message:
            return True

    message = str(exc).lower()
    transient_markers = (
        "the database system is starting up",
        "connection refused",
        "could not connect to server",
        "server closed the connection unexpectedly",
        "terminating connection due to administrator command",
    )
    return any(marker in message for marker in transient_markers)


def _like_pattern(query: str) -> str:
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"
