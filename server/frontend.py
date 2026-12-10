"""Serve the built client from client/dist.

The build writes `.br` and `.gz` next to every compressible file; those are
sent to clients that accept them. Content-hashed `/assets` are cached for a
year; HTML and other static files revalidate on every use, so a deploy takes
effect on the next navigation while unchanged pages cost a 304.
"""
import os
from typing import List, Tuple

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.datastructures import Headers
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .settings import COEP_VALUE, COOP_VALUE, UPLOADS_DIR, _cross_origin_isolation_enabled

FRONTEND_DIST = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "client", "dist"))
INDEX_FILE = os.path.join(FRONTEND_DIST, "index.html")

IMMUTABLE = "public, max-age=31536000, immutable"
REVALIDATE = "no-cache"

# Pages that embed Google sign-in, which breaks under COEP.
_ISOLATION_EXEMPT_PATHS = {"/welcome", "/login", "/register", "/support"}
# Browsers ignore this over plain HTTP, so local development is unaffected.
_HSTS_HEADER = (b"strict-transport-security", b"max-age=31536000")
_SET_HEADER_NAMES = {b"cross-origin-opener-policy", b"cross-origin-embedder-policy", _HSTS_HEADER[0]}

# Browser navigations to anything else get the SPA's index.html.
_SPA_PASSTHROUGH_PREFIXES = (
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

_ENCODINGS = (("br", ".br"), ("gzip", ".gz"))


def _isolation_headers(path: str) -> List[Tuple[bytes, bytes]]:
    normalized_path = (path or "").rstrip("/") or "/"
    if (
        not _cross_origin_isolation_enabled()
        or normalized_path in _ISOLATION_EXEMPT_PATHS
        or normalized_path.startswith("/support/")
    ):
        return []
    return [
        (b"cross-origin-opener-policy", COOP_VALUE.encode()),
        (b"cross-origin-embedder-policy", COEP_VALUE.encode()),
    ]


def html_response(path: str) -> FileResponse:
    return FileResponse(path, headers={"Cache-Control": REVALIDATE})


class FrontendMiddleware:
    """Adds HSTS and cross-origin isolation headers, and serves index.html to navigations."""

    def __init__(self, app: ASGIApp, dist: str = FRONTEND_DIST) -> None:
        self.app = app
        self.serve_index = os.path.exists(os.path.join(dist, "index.html"))
        self.serve_welcome = os.path.exists(os.path.join(dist, "welcome.html"))
        self.pages = PrecompressedStaticFiles(directory=dist, cache_control=REVALIDATE) if self.serve_index else None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope["path"]
        added_headers = [_HSTS_HEADER, *_isolation_headers(path)]

        async def respond(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [
                    header
                    for header in message.get("headers", [])
                    if header[0].lower() not in _SET_HEADER_NAMES
                ]
                message = {**message, "headers": headers + added_headers}
            await send(message)

        if (
            self.serve_index
            and scope["method"] == "GET"
            and not path.startswith(_SPA_PASSTHROUGH_PREFIXES)
            and "text/html" in Headers(scope=scope).get("accept", "")
        ):
            # The landing page is pre-rendered at build time and needs no app bundle.
            page = "welcome.html" if self.serve_welcome and path.rstrip("/") == "/welcome" else "index.html"
            response = await self.pages.get_response(page, scope)
            await response(scope, receive, respond)
            return
        await self.app(scope, receive, respond)


class PrecompressedStaticFiles(StaticFiles):
    def __init__(self, *, directory: str, cache_control: str) -> None:
        super().__init__(directory=directory)
        self.cache_control = cache_control
        # The build output never changes while the server runs.
        self.compressed = {
            os.path.join(root, name)
            for root, _dirs, names in os.walk(directory)
            for name in names
            if name.endswith((".br", ".gz"))
        }

    def file_response(self, full_path, stat_result, scope, status_code=200):
        accepted = Headers(scope=scope).get("accept-encoding", "")
        encoding = None
        for candidate, suffix in _ENCODINGS:
            variant = f"{full_path}{suffix}"
            if candidate in accepted and variant in self.compressed:
                full_path, stat_result, encoding = variant, os.stat(variant), candidate
                break
        response = super().file_response(full_path, stat_result, scope, status_code)
        response.headers["Cache-Control"] = self.cache_control
        response.headers["Vary"] = "Accept-Encoding"
        if encoding:
            response.headers["Content-Encoding"] = encoding
        return response


def mount_frontend(app: FastAPI) -> None:
    if not os.path.exists(INDEX_FILE):
        return

    app.mount(
        "/assets",
        PrecompressedStaticFiles(directory=os.path.join(FRONTEND_DIST, "assets"), cache_control=IMMUTABLE),
        name="assets",
    )
    # Vendored bundles carry content hashes or versions in their file names;
    # Blockly's media doesn't.
    for static_name, cache_control in (("vendor", IMMUTABLE), ("blockly-media", REVALIDATE)):
        static_dir = os.path.join(FRONTEND_DIST, static_name)
        if os.path.isdir(static_dir):
            app.mount(
                f"/{static_name}",
                PrecompressedStaticFiles(directory=static_dir, cache_control=cache_control),
                name=static_name,
            )

    os.makedirs(UPLOADS_DIR, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")

    root_files = PrecompressedStaticFiles(directory=FRONTEND_DIST, cache_control=REVALIDATE)
    support_index = os.path.join(FRONTEND_DIST, "support", "index.html")

    @app.get("/favicon.ico")
    @app.get("/pybricks-blocks-host.js")
    async def root_static_file(request: Request):
        return await root_files.get_response(request.url.path.lstrip("/"), request.scope)

    @app.get("/support")
    @app.get("/support/")
    async def support_page():
        return html_response(support_index if os.path.exists(support_index) else INDEX_FILE)

    @app.get("/pybricks-blocks-host.html")
    async def pybricks_blocks_host_page():
        host_page = os.path.join(FRONTEND_DIST, "pybricks-blocks-host.html")
        if not os.path.exists(host_page):
            raise HTTPException(status_code=404, detail="Not found")
        return html_response(host_page)

    @app.get("/{full_path:path}")
    async def spa_index(full_path: str):
        return html_response(INDEX_FILE)
