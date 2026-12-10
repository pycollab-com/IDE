import os
import tempfile

# Never let a test module that doesn't pick its own database fall through to the
# developer's server/app.db.
_TEST_ROOT = tempfile.mkdtemp(prefix="pycollab-tests-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TEST_ROOT}/test.db")
os.environ.setdefault("PYCOLLAB_UPLOADS_DIR", os.path.join(_TEST_ROOT, "uploads"))

os.environ.setdefault(
    "SECRET_KEY",
    "test-secret-key-for-pycollab-security-regression-tests-0123456789",
)
os.environ.setdefault("AUTH_RATE_LIMIT_PER_MINUTE", "100000")
os.environ.setdefault("JOIN_CODE_RATE_LIMIT_PER_MINUTE", "100000")
os.environ.setdefault("SOCKET_RATE_LIMIT_PER_SECOND", "100000")
