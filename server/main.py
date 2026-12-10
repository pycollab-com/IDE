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
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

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
from .frontend import FrontendMiddleware, mount_frontend
from .realtime import sio
from .settings import CORS_ALLOWED_ORIGINS, _runtime_pyodide_config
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

app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)
app.add_middleware(FrontendMiddleware)

socket_app = socketio.ASGIApp(sio, other_asgi_app=app)


@app.get("/health")
def healthcheck():
    return {"status": "ok"}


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


# Last: its catch-all route serves index.html.
mount_frontend(app)
