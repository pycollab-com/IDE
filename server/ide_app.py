import os
import secrets
import json
import ssl
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request as UrlRequest, urlopen

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import ide_store


BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST = (BASE_DIR / "client" / "dist") if (BASE_DIR / "client" / "dist").is_dir() else (BASE_DIR / "dist")
INDEX_FILE = FRONTEND_DIST / "index.html"
DEFAULT_PYODIDE_VERSION = "0.29.3"
DEFAULT_PYODIDE_BASE_URL = f"/vendor/pyodide/v{DEFAULT_PYODIDE_VERSION}/full/"
DESKTOP_GOOGLE_AUTH_TTL_SECONDS = 600
HOSTED_API_BASE = (os.environ.get("PYCOLLAB_HOSTED_API_BASE") or os.environ.get("PYCOLLAB_HOSTED_WEB_BASE") or "https://pycollab.com").rstrip("/")
desktop_google_auth_sessions: Dict[str, Dict[str, Any]] = {}

app = FastAPI(
    title="PyCollab IDE",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


LOOPBACK_HOSTS = {"127.0.0.1", "localhost"}


def _origin_of(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""


# In development Electron loads the renderer from the Vite server and passes its URL down here.
DEV_RENDERER_ORIGIN = _origin_of(os.environ.get("PYCOLLAB_IDE_RENDERER_URL", "").strip())


# CORS stays open for the rest of the local service, but cached hosted projects are private source:
# only the app's own pages (or the dev renderer) may read them, not another local or web page.
# Browsers always send Origin on cross-origin requests; checking the Host as well stops DNS rebinding.
@app.middleware("http")
async def restrict_hosted_cache_to_app_pages(request, call_next):
    if request.url.path.startswith("/ide/hosted-cache"):
        origin = request.headers.get("origin")
        own_origin = f"{request.url.scheme}://{request.url.netloc}"
        allowed = origin is None or origin in (own_origin, DEV_RENDERER_ORIGIN)
        if request.url.hostname not in LOOPBACK_HOSTS or not allowed:
            return JSONResponse({"detail": "Cached projects are only available in PyCollab IDE"}, status_code=403)
    return await call_next(request)


@app.middleware("http")
async def add_cross_origin_isolation_headers(request, call_next):
    response = await call_next(request)
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    if request.headers.get("access-control-request-private-network") == "true":
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    path = request.url.path
    if path.startswith("/vendor/") or path.endswith("/pyodide.worker.js") or "/assets/pyodide.worker-" in path:
        response.headers["Cache-Control"] = "no-store"
    return response


class ProjectCreateBody(BaseModel):
    name: str
    project_type: str = ide_store.PROJECT_TYPE_NORMAL
    location_path: str


class ProjectOpenBody(BaseModel):
    folder_path: str
    project_type: Optional[str] = None


class ProjectImportBody(BaseModel):
    source_path: str
    project_type: Optional[str] = None


class HostedProjectCacheBody(BaseModel):
    project: dict
    user_id: Optional[int] = None
    # "listed": from the account's dashboard list; "opened": opened in the hosted editor.
    source: str = "opened"
    # Required for "listed": the generation returned by the account's latest /ide/hosted-cache/listing.
    generation: Optional[int] = None


class HostedCacheListingBody(BaseModel):
    user_id: int
    project_ids: List[str]
    source: str = "listed"


class HostedCacheUserBody(BaseModel):
    user_id: int


class HostedProjectCopyBody(BaseModel):
    name: Optional[str] = None
    user_id: Optional[int] = None


class DesktopGoogleAuthCallbackBody(BaseModel):
    state: str
    result: dict


class HostedLoginBody(BaseModel):
    username: str
    password: str


class ProjectUpdateBody(BaseModel):
    name: Optional[str] = None


class FileCreateBody(BaseModel):
    name: str
    content: str = ""


class FileUpdateBody(BaseModel):
    name: Optional[str] = None
    content: Optional[str] = None


class BlockDocumentCreateBody(BaseModel):
    name: str


class BlockDocumentUpdateBody(BaseModel):
    name: Optional[str] = None
    workspace_json: Optional[str] = None
    generated_entry_module: Optional[str] = None
    workspace_version: Optional[int] = None


class TaskCreateBody(BaseModel):
    content: str


class TaskUpdateBody(BaseModel):
    content: Optional[str] = None
    is_done: Optional[bool] = None
    assigned_to_user_id: Optional[int] = None


class SnapshotCreateBody(BaseModel):
    name: Optional[str] = None


class PinRecentBody(BaseModel):
    pinned: bool


@app.get("/health")
def healthcheck():
    return {"status": "ok"}


@app.get("/ide/asset-proxy")
def ide_asset_proxy(asset_url: str):
    parsed = urlparse(asset_url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Only HTTP and HTTPS asset URLs are supported")

    request = UrlRequest(
        asset_url,
        headers={
            "User-Agent": "PyCollab IDE",
            "Accept": "image/*,*/*;q=0.8",
        },
    )

    try:
        with urlopen(request, timeout=10, context=ssl._create_unverified_context()) as upstream:
            return Response(
                content=upstream.read(),
                media_type=upstream.headers.get_content_type() or "application/octet-stream",
                headers={
                    "Cache-Control": upstream.headers.get("Cache-Control", "public, max-age=300"),
                },
            )
    except HTTPError as error:
        raise HTTPException(status_code=error.code, detail="Hosted asset request failed") from error
    except URLError as error:
        raise HTTPException(status_code=502, detail="Hosted asset could not be fetched") from error


def _forward_hosted_request(upstream_request: UrlRequest) -> Response:
    try:
        with urlopen(upstream_request, timeout=15, context=ssl._create_unverified_context()) as upstream:
            response_headers = {}
            for header_name in ("Cache-Control", "Content-Disposition", "ETag", "Last-Modified", "Location"):
                header_value = upstream.headers.get(header_name)
                if header_value:
                    response_headers[header_name] = header_value
            return Response(
                content=upstream.read(),
                status_code=getattr(upstream, "status", 200),
                media_type=upstream.headers.get_content_type() or "application/octet-stream",
                headers=response_headers,
            )
    except HTTPError as error:
        response_headers = {}
        for header_name in ("Cache-Control", "Content-Disposition", "ETag", "Last-Modified", "Location"):
            header_value = error.headers.get(header_name)
            if header_value:
                response_headers[header_name] = header_value
        return Response(
            content=error.read(),
            status_code=error.code,
            media_type=error.headers.get_content_type() or "application/json",
            headers=response_headers,
        )
    except URLError as error:
        raise HTTPException(status_code=502, detail="Hosted service unavailable") from error


@app.api_route("/ide/hosted-proxy/{target_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def ide_hosted_proxy(target_path: str, request: Request):
    target = f"{HOSTED_API_BASE}/{target_path.lstrip('/')}"
    if request.url.query:
        target = f"{target}?{request.url.query}"

    forwarded_headers = {
        "User-Agent": "PyCollab IDE",
        "Accept": request.headers.get("accept", "application/json, text/plain, */*"),
    }

    for header_name in ("authorization", "content-type", "if-match", "if-none-match", "accept-language"):
        header_value = request.headers.get(header_name)
        if header_value:
            forwarded_headers[header_name] = header_value

    request_body = await request.body()
    upstream_request = UrlRequest(
        target,
        data=request_body or None,
        headers=forwarded_headers,
        method=request.method,
    )

    # urlopen blocks, so run it off the event loop; a slow hosted reply must not stall /health or local routes.
    return await run_in_threadpool(_forward_hosted_request, upstream_request)


@app.post("/ide/auth/login")
def ide_hosted_login(body: HostedLoginBody):
    payload = urlencode({"username": body.username, "password": body.password})
    upstream_request = UrlRequest(
        f"{HOSTED_API_BASE}/auth/login",
        data=payload.encode("utf-8"),
        headers={
            "User-Agent": "PyCollab IDE",
            "Accept": "application/json, text/plain, */*",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )

    try:
        with urlopen(upstream_request, timeout=15, context=ssl._create_unverified_context()) as upstream:
            return Response(
                content=upstream.read(),
                status_code=getattr(upstream, "status", 200),
                media_type=upstream.headers.get_content_type() or "application/json",
            )
    except HTTPError as error:
        return Response(
            content=error.read(),
            status_code=error.code,
            media_type=error.headers.get_content_type() or "application/json",
        )
    except URLError as error:
        raise HTTPException(status_code=502, detail="Hosted service unavailable") from error


def _cleanup_desktop_google_auth_sessions() -> None:
    now = time.time()
    expired = [
        session_id
        for session_id, payload in desktop_google_auth_sessions.items()
        if now - float(payload.get("created_at") or 0) > DESKTOP_GOOGLE_AUTH_TTL_SECONDS
    ]
    for session_id in expired:
        desktop_google_auth_sessions.pop(session_id, None)


async def _read_desktop_google_auth_callback(request: Request) -> DesktopGoogleAuthCallbackBody:
    content_type = (request.headers.get("content-type") or "").lower()

    if "application/json" in content_type:
        payload = await request.json()
    elif "application/x-www-form-urlencoded" in content_type or "multipart/form-data" in content_type:
        form = await request.form()
        raw_result = form.get("result")
        try:
            result = json.loads(str(raw_result or "null"))
        except json.JSONDecodeError as error:
            raise HTTPException(status_code=400, detail="Desktop Google auth result payload was invalid") from error

        payload = {
            "state": form.get("state"),
            "result": result,
        }
    else:
        payload = {
            "state": request.query_params.get("state"),
            "result": request.query_params.get("result"),
        }
        if isinstance(payload["result"], str):
            try:
                payload["result"] = json.loads(payload["result"])
            except json.JSONDecodeError as error:
                raise HTTPException(status_code=400, detail="Desktop Google auth result payload was invalid") from error

    try:
        return DesktopGoogleAuthCallbackBody.model_validate(payload)
    except Exception as error:
        raise HTTPException(status_code=400, detail="Desktop Google auth callback payload was invalid") from error


def _desktop_google_auth_completed_page() -> HTMLResponse:
    return HTMLResponse(
        """
        <!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>PyCollab IDE</title>
            <style>
              :root {
                color-scheme: dark;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
              }
              body {
                margin: 0;
                min-height: 100vh;
                display: grid;
                place-items: center;
                background:
                  radial-gradient(circle at top left, rgba(137, 152, 120, 0.22), transparent 36%),
                  #121113;
                color: #f7f7f2;
              }
              .card {
                width: min(92vw, 520px);
                padding: 28px;
                border-radius: 24px;
                background: rgba(18, 17, 19, 0.9);
                border: 1px solid rgba(247, 247, 242, 0.14);
                box-shadow: 0 24px 64px rgba(0, 0, 0, 0.32);
              }
              .kicker {
                display: inline-flex;
                margin-bottom: 12px;
                padding: 6px 10px;
                border-radius: 999px;
                border: 1px solid rgba(137, 152, 120, 0.35);
                background: rgba(137, 152, 120, 0.12);
                color: #899878;
                font-size: 12px;
                letter-spacing: 0.12em;
                text-transform: uppercase;
              }
              h1 {
                margin: 0 0 10px;
                font-size: clamp(2rem, 6vw, 2.6rem);
                line-height: 1;
                letter-spacing: -0.05em;
              }
              p {
                margin: 0;
                color: rgba(247, 247, 242, 0.72);
                line-height: 1.6;
              }
            </style>
          </head>
          <body>
            <main class="card">
              <div class="kicker">PyCollab IDE</div>
              <h1>Sign-in complete</h1>
              <p>Return to the desktop app. You can close this browser tab.</p>
            </main>
            <script>
              window.setTimeout(() => {
                window.close();
              }, 300);
            </script>
          </body>
        </html>
        """
    )


@app.get("/projects")
def list_projects():
    return ide_store.list_projects()


@app.get("/projects/{project_id}")
def get_project(project_id: int):
    return ide_store.get_project(project_id)


@app.patch("/projects/{project_id}")
def update_project(project_id: int, body: ProjectUpdateBody):
    return ide_store.update_project(project_id, name=body.name)


@app.delete("/projects/{project_id}")
def delete_project(project_id: int):
    return ide_store.delete_project(project_id)


@app.post("/projects/{project_id}/files")
def add_file(project_id: int, body: FileCreateBody):
    return ide_store.add_file(project_id, name=body.name, content=body.content)


@app.patch("/projects/{project_id}/files/{file_id}")
def update_file(project_id: int, file_id: int, body: FileUpdateBody):
    return ide_store.update_file(project_id, file_id, name=body.name, content=body.content)


@app.delete("/projects/{project_id}/files/{file_id}")
def delete_file(project_id: int, file_id: int):
    return ide_store.delete_file(project_id, file_id)


@app.post("/projects/{project_id}/block-documents")
def add_block_document(project_id: int, body: BlockDocumentCreateBody):
    return ide_store.add_block_document(project_id, body.name)


@app.patch("/projects/{project_id}/block-documents/{document_id}")
def update_block_document(project_id: int, document_id: int, body: BlockDocumentUpdateBody):
    return ide_store.update_block_document(
        project_id,
        document_id,
        name=body.name,
        workspace_json=body.workspace_json,
        generated_entry_module=body.generated_entry_module,
        workspace_version=body.workspace_version,
    )


@app.delete("/projects/{project_id}/block-documents/{document_id}")
def delete_block_document(project_id: int, document_id: int):
    return ide_store.delete_block_document(project_id, document_id)


@app.get("/projects/{project_id}/tasks")
def list_tasks(project_id: int):
    return ide_store.list_tasks(project_id)


@app.post("/projects/{project_id}/tasks")
def create_task(project_id: int, body: TaskCreateBody):
    return ide_store.create_task(project_id, body.content)


@app.patch("/projects/{project_id}/tasks/{task_id}")
def update_task(project_id: int, task_id: int, body: TaskUpdateBody):
    return ide_store.update_task(project_id, task_id, body.model_dump(exclude_unset=True))


@app.delete("/projects/{project_id}/tasks/{task_id}")
def delete_task(project_id: int, task_id: int):
    return ide_store.delete_task(project_id, task_id)


@app.get("/projects/{project_id}/snapshots")
def list_snapshots(project_id: int):
    return ide_store.list_snapshots(project_id)


@app.post("/projects/{project_id}/snapshots")
def create_snapshot(project_id: int, body: SnapshotCreateBody):
    return ide_store.create_snapshot(project_id, body.name)


@app.post("/projects/{project_id}/snapshots/{snapshot_id}/restore")
def restore_snapshot(project_id: int, snapshot_id: int):
    return ide_store.restore_snapshot(project_id, snapshot_id)


@app.delete("/projects/{project_id}/snapshots/{snapshot_id}")
def delete_snapshot(project_id: int, snapshot_id: int):
    return ide_store.delete_snapshot(project_id, snapshot_id)


@app.get("/projects/{project_id}/snapshots/{snapshot_id}/export")
def export_snapshot(project_id: int, snapshot_id: int):
    payload = ide_store.export_snapshot(project_id, snapshot_id)
    response = FileResponse(payload["archive_path"], media_type="application/zip")
    response.headers["Content-Disposition"] = f'attachment; filename="{payload["download_name"]}"'
    response.headers["Access-Control-Expose-Headers"] = "Content-Disposition"
    return response


@app.post("/ide/projects/create")
def ide_create_project(body: ProjectCreateBody):
    return ide_store.create_project(body.name, body.project_type, body.location_path)


@app.post("/ide/projects/open-folder")
def ide_open_project_folder(body: ProjectOpenBody):
    return ide_store.open_project_folder(body.folder_path, body.project_type)


@app.post("/ide/projects/import")
def ide_import_project(body: ProjectImportBody):
    return ide_store.import_project(body.source_path, body.project_type)


# Snapshots are scoped to the signed-in account: the renderer passes its user id, and a
# snapshot another account saved reads as missing.
@app.get("/ide/hosted-cache")
def ide_list_hosted_project_caches(user_id: Optional[int] = None):
    return {"projects": ide_store.list_hosted_caches(user_id)}


@app.post("/ide/hosted-cache/listing")
def ide_sync_hosted_cache_listing(body: HostedCacheListingBody):
    return ide_store.sync_hosted_cache_listing(body.user_id, body.project_ids)


@app.post("/ide/hosted-cache/claim")
def ide_claim_legacy_hosted_caches(body: HostedCacheListingBody):
    return ide_store.claim_legacy_hosted_caches(body.user_id, body.project_ids, body.source)


@app.get("/ide/hosted-cache/unclaimed")
def ide_list_unclaimed_hosted_caches(user_id: Optional[int] = None):
    return {"project_ids": ide_store.list_unclaimed_hosted_caches(user_id)}


@app.post("/ide/hosted-cache/{project_id}")
def ide_cache_hosted_project(project_id: str, body: HostedProjectCacheBody):
    return ide_store.cache_hosted_project(project_id, body.project, body.user_id, body.source, body.generation)


@app.get("/ide/hosted-cache/{project_id}")
def ide_get_hosted_project_cache(project_id: str, user_id: Optional[int] = None):
    return ide_store.get_hosted_project_cache(project_id, user_id)


@app.delete("/ide/hosted-cache/{project_id}")
def ide_delete_hosted_project_cache(project_id: str):
    return ide_store.delete_hosted_project_cache(project_id)


@app.post("/ide/hosted-cache/{project_id}/revoke")
def ide_revoke_hosted_cache_access(project_id: str, body: HostedCacheUserBody):
    return ide_store.revoke_hosted_cache_access(project_id, body.user_id)


@app.get("/ide/hosted-cache/{project_id}/copy-plan")
def ide_hosted_cache_copy_plan(project_id: str, user_id: Optional[int] = None):
    return ide_store.hosted_cache_copy_plan(project_id, user_id)


@app.post("/ide/hosted-cache/{project_id}/copy")
def ide_copy_hosted_project_cache(project_id: str, body: HostedProjectCopyBody):
    return ide_store.create_local_copy_from_hosted_cache(project_id, body.name, body.user_id)


@app.post("/ide/auth/google/desktop/start")
def ide_start_desktop_google_auth(request: Request):
    _cleanup_desktop_google_auth_sessions()
    session_id = secrets.token_urlsafe(24)
    state = secrets.token_urlsafe(24)
    callback_url = str(request.base_url).rstrip("/") + f"/ide/auth/google/desktop/{session_id}/complete"
    desktop_google_auth_sessions[session_id] = {
        "state": state,
        "created_at": time.time(),
        "result": None,
    }
    return {
        "session_id": session_id,
        "state": state,
        "callback_url": callback_url,
    }


@app.get("/ide/auth/google/desktop/{session_id}")
def ide_poll_desktop_google_auth(session_id: str):
    _cleanup_desktop_google_auth_sessions()
    session = desktop_google_auth_sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Desktop Google auth session not found or expired")
    if session.get("result") is None:
        return {"status": "pending"}
    return {
        "status": "completed",
        "result": session["result"],
    }


@app.api_route("/ide/auth/google/desktop/{session_id}/complete", methods=["GET", "POST"])
async def ide_complete_desktop_google_auth(session_id: str, request: Request):
    _cleanup_desktop_google_auth_sessions()
    session = desktop_google_auth_sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Desktop Google auth session not found or expired")
    body = await _read_desktop_google_auth_callback(request)
    if body.state != session.get("state"):
        raise HTTPException(status_code=400, detail="Desktop Google auth state mismatch")
    session["result"] = body.result
    session["completed_at"] = time.time()
    accepts_html = "text/html" in (request.headers.get("accept") or "").lower()
    if accepts_html:
        return _desktop_google_auth_completed_page()
    return {"status": "ok"}


@app.get("/ide/recents")
def ide_recents():
    return ide_store.list_recent_projects()


@app.post("/ide/recents/{project_id}/pin")
def ide_pin_recent(project_id: int, body: PinRecentBody):
    return ide_store.pin_recent_project(project_id, body.pinned)


@app.delete("/ide/recents/{project_id}")
def ide_remove_recent(project_id: int):
    return ide_store.remove_recent_project(project_id)


@app.get("/runtime/pyodide-config")
def runtime_pyodide_config():
    version = os.getenv("PYCOLLAB_PYODIDE_VERSION", DEFAULT_PYODIDE_VERSION).strip() or DEFAULT_PYODIDE_VERSION
    base_url = os.getenv("PYCOLLAB_PYODIDE_BASE_URL", DEFAULT_PYODIDE_BASE_URL).strip() or DEFAULT_PYODIDE_BASE_URL
    return {
        "pyodide_version": version,
        "pyodide_base_url": base_url,
        "allowed_packages": [],
        "max_run_seconds": 0,
    }


def _html_response(path: Path) -> HTMLResponse:
    return HTMLResponse(path.read_text(encoding="utf-8"))


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    vendor_dir = FRONTEND_DIST / "vendor"
    if vendor_dir.is_dir():
        app.mount("/vendor", StaticFiles(directory=vendor_dir), name="vendor")

    # Sprites and sounds for the Pybricks and SPIKE block editors.
    blockly_media_dir = FRONTEND_DIST / "blockly-media"
    if blockly_media_dir.is_dir():
        app.mount("/blockly-media", StaticFiles(directory=blockly_media_dir), name="blockly-media")

    pybricks_host_html = FRONTEND_DIST / "pybricks-blocks-host.html"
    pybricks_host_js = FRONTEND_DIST / "pybricks-blocks-host.js"

    @app.get("/pybricks-blocks-host.html")
    async def pybricks_blocks_host_page():
        return _html_response(pybricks_host_html)

    @app.get("/pybricks-blocks-host.js")
    async def pybricks_blocks_host_script():
        response = FileResponse(pybricks_host_js)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/{full_path:path}")
    async def spa_fallback(full_path: str):
        del full_path
        return _html_response(INDEX_FILE)
