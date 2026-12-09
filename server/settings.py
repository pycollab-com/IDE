import os
from typing import Any, Dict, List


# Auth uses bearer tokens, not cookies, so credentialed CORS is never needed.
# Unset keeps the API open to any origin (the desktop app calls it cross-origin).
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
] or ["*"]


def _env_int(name: str, default: int) -> int:
    try:
        return max(0, int(os.getenv(name, str(default))))
    except (TypeError, ValueError):
        return default


_raw_uploads_dir = os.getenv("PYCOLLAB_UPLOADS_DIR", "").strip()
UPLOADS_DIR = os.path.abspath(_raw_uploads_dir) if _raw_uploads_dir else os.path.join(os.path.dirname(__file__), "uploads")
PROFILE_PICTURES_DIR = os.path.join(UPLOADS_DIR, "profile_pictures")
COOP_VALUE = "same-origin"
COEP_VALUE = "require-corp"
DEFAULT_PYODIDE_VERSION = "0.29.3"
DEFAULT_PYODIDE_BASE_URL = f"https://cdn.jsdelivr.net/pyodide/v{DEFAULT_PYODIDE_VERSION}/full/"
DEFAULT_PYODIDE_MAX_RUN_SECONDS = 0


def _parse_allowed_packages(raw: str) -> List[str]:
    if not raw:
        return []
    seen = set()
    allowed = []
    for part in raw.split(","):
        normalized = part.strip().lower()
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        allowed.append(normalized)
    return allowed


def _runtime_pyodide_config() -> Dict[str, Any]:
    version = os.getenv("PYCOLLAB_PYODIDE_VERSION", DEFAULT_PYODIDE_VERSION).strip() or DEFAULT_PYODIDE_VERSION
    base_url = os.getenv("PYCOLLAB_PYODIDE_BASE_URL", DEFAULT_PYODIDE_BASE_URL).strip() or DEFAULT_PYODIDE_BASE_URL
    allowed_packages = _parse_allowed_packages(os.getenv("PYCOLLAB_PYODIDE_ALLOWED_PACKAGES", ""))

    raw_timeout = os.getenv("PYCOLLAB_PYODIDE_MAX_RUN_SECONDS", str(DEFAULT_PYODIDE_MAX_RUN_SECONDS)).strip()
    try:
        max_run_seconds = max(0, int(raw_timeout))
    except ValueError:
        max_run_seconds = DEFAULT_PYODIDE_MAX_RUN_SECONDS

    return {
        "pyodide_version": version,
        "pyodide_base_url": base_url,
        "allowed_packages": allowed_packages,
        "max_run_seconds": max_run_seconds,
    }


def _cross_origin_isolation_enabled() -> bool:
    raw = os.getenv("PYCOLLAB_ENABLE_CROSS_ORIGIN_ISOLATION", "true")
    return raw.strip().lower() in {"1", "true", "yes", "on"}
