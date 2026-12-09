import os
import logging
from contextlib import asynccontextmanager

# Load environment variables from .env file if it exists (for local development)
# In production/Docker, environment variables should be set directly
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    # python-dotenv not installed, skip
    pass

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").strip().upper() or "INFO")

import socketio
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

# Socket.IO handlers register on `sio` when their modules are imported.
from . import (
    accounts,
    admin,
    analytics,
    blocks,  # noqa: F401
    file_sync,  # noqa: F401
    messaging,
    project_sockets,  # noqa: F401
    project_tree,
    projects,
    remote_hub,  # noqa: F401
    snapshots,
    tasks,
    users,
)
from .realtime import sio
from .settings import (
    CORS_ALLOWED_ORIGINS,
    COEP_VALUE,
    COOP_VALUE,
    UPLOADS_DIR,
    _cross_origin_isolation_enabled,
    _runtime_pyodide_config,
)
from .startup import start_background_tasks, startup_db_client


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    startup_db_client()
    background_tasks = start_background_tasks()
    try:
        yield
    finally:
        for task in background_tasks:
            task.cancel()


app = FastAPI(
    lifespan=_lifespan,
    title="Collaborative Python IDE",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

socket_app = socketio.ASGIApp(sio, other_asgi_app=app)

FRONTEND_DIST = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "client", "dist"))
INDEX_FILE = os.path.join(FRONTEND_DIST, "index.html")
FAVICON_FILE = os.path.join(FRONTEND_DIST, "favicon.ico")


def _cross_origin_isolation_exempt_path(path: str) -> bool:
    normalized_path = (path or "").rstrip("/") or "/"
    # Pages that embed Google sign-in, which breaks under COEP.
    exempt_paths = {"/welcome", "/login", "/register", "/support"}
    return normalized_path in exempt_paths or normalized_path.startswith("/support/")


def _apply_cross_origin_isolation_headers(response, request_path: str = ""):
    if _cross_origin_isolation_enabled() and not _cross_origin_isolation_exempt_path(request_path):
        response.headers["Cross-Origin-Opener-Policy"] = COOP_VALUE
        response.headers["Cross-Origin-Embedder-Policy"] = COEP_VALUE
    return response


def _frontend_html_response(path: str, request_path: str):
    response = FileResponse(path)
    response.headers["Cache-Control"] = "no-store"
    return _apply_cross_origin_isolation_headers(response, request_path=request_path)


@app.middleware("http")
async def add_cross_origin_isolation_headers(request: Request, call_next):
    response = await call_next(request)
    return _apply_cross_origin_isolation_headers(response, request_path=request.url.path)


@app.middleware("http")
async def spa_fallback(request: Request, call_next):
    """
    Serve the built SPA for direct browser navigations (Accept: text/html) so
    that deep links like /projects/:id return index.html instead of hitting API routes.
    """
    spa_passthrough_prefixes = (
        "/redoc",
        "/openapi",
        "/static",
        "/assets",
        "/vendor",
        "/blockly-media",
        "/socket.io",
        "/admin/api",
        "/support",
        "/pybricks-blocks-host",
        "/uploads",
    )
    if (
        request.method == "GET"
        and "text/html" in request.headers.get("accept", "")
        and os.path.exists(INDEX_FILE)
        and not request.url.path.startswith(spa_passthrough_prefixes)
    ):
        return _frontend_html_response(INDEX_FILE, request_path=request.url.path)
    return await call_next(request)


# Registered last so it wraps spa_fallback, which answers HTML navigations itself.
@app.middleware("http")
async def add_strict_transport_security(request: Request, call_next):
    response = await call_next(request)
    # Browsers ignore this over plain HTTP, so local development is unaffected.
    response.headers["Strict-Transport-Security"] = "max-age=31536000"
    return response


@app.get("/health")
def healthcheck():
    return {"status": "ok"}


@app.get("/favicon.ico")
async def favicon():
    return _apply_cross_origin_isolation_headers(FileResponse(FAVICON_FILE), request_path="/favicon.ico")


@app.get("/runtime/pyodide-config")
def runtime_pyodide_config():
    return _runtime_pyodide_config()


# Order matters where paths overlap: /users/me before /users/{user_id}, and
# /projects/{project_id}/<item> before /projects/access/{token}.
app.include_router(admin.router)
app.include_router(accounts.router)
app.include_router(analytics.router)
app.include_router(project_tree.router)
app.include_router(tasks.router)
app.include_router(snapshots.router)
app.include_router(projects.router)
app.include_router(users.router)
app.include_router(messaging.router)


# Static frontend serving (if built)
if os.path.exists(INDEX_FILE):
    from fastapi.staticfiles import StaticFiles

    app.mount("/assets", StaticFiles(directory=os.path.join(FRONTEND_DIST, "assets")), name="assets")
    for static_name in ("vendor", "blockly-media"):
        static_dir = os.path.join(FRONTEND_DIST, static_name)
        if os.path.isdir(static_dir):
            app.mount(f"/{static_name}", StaticFiles(directory=static_dir), name=static_name)

    # Mount uploads
    upload_dir = UPLOADS_DIR
    os.makedirs(upload_dir, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=upload_dir), name="uploads")

    support_index = os.path.join(FRONTEND_DIST, "support", "index.html")
    pybricks_blocks_host_html = os.path.join(FRONTEND_DIST, "pybricks-blocks-host.html")
    pybricks_blocks_host_js = os.path.join(FRONTEND_DIST, "pybricks-blocks-host.js")

    @app.get("/support")
    @app.get("/support/")
    async def support_page():
        if os.path.exists(support_index):
            return _frontend_html_response(support_index, request_path="/support")
        return _frontend_html_response(INDEX_FILE, request_path="/support")

    @app.get("/pybricks-blocks-host.html")
    async def pybricks_blocks_host_page():
        if not os.path.exists(pybricks_blocks_host_html):
            raise HTTPException(status_code=404, detail="Not found")
        return _frontend_html_response(
            pybricks_blocks_host_html,
            request_path="/pybricks-blocks-host.html",
        )

    @app.get("/pybricks-blocks-host.js")
    async def pybricks_blocks_host_script():
        if not os.path.exists(pybricks_blocks_host_js):
            raise HTTPException(status_code=404, detail="Not found")
        response = FileResponse(pybricks_blocks_host_js)
        response.headers["Cache-Control"] = "no-store"
        return _apply_cross_origin_isolation_headers(
            response,
            request_path="/pybricks-blocks-host.js",
        )

    @app.get("/{full_path:path}")
    async def spa_index(full_path: str):
        return _frontend_html_response(INDEX_FILE, request_path=f"/{full_path}")
