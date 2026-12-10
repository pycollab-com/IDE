import gzip

import pytest
from fastapi.testclient import TestClient
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Mount, Route

from server.frontend import IMMUTABLE, FrontendMiddleware, PrecompressedStaticFiles

SOURCE = b"console.log('pycollab');\n" * 100


@pytest.fixture
def assets(tmp_path):
    (tmp_path / "app.js").write_bytes(SOURCE)
    (tmp_path / "app.js.br").write_bytes(b"brotli-bytes")
    (tmp_path / "app.js.gz").write_bytes(gzip.compress(SOURCE))
    (tmp_path / "plain.txt").write_bytes(b"plain")
    return PrecompressedStaticFiles(directory=str(tmp_path), cache_control=IMMUTABLE)


def _scope(path, accept_encoding):
    return {
        "type": "http",
        "method": "GET",
        "path": f"/{path}",
        "headers": [(b"accept-encoding", accept_encoding.encode())],
    }


@pytest.mark.asyncio
async def test_prefers_brotli_when_accepted(assets):
    response = await assets.get_response("app.js", _scope("app.js", "gzip, deflate, br"))

    assert response.path.endswith("app.js.br")
    assert response.headers["content-encoding"] == "br"
    assert response.headers["content-type"].startswith("text/javascript")
    assert response.headers["content-length"] == str(len(b"brotli-bytes"))
    assert response.headers["cache-control"] == IMMUTABLE
    assert response.headers["vary"] == "Accept-Encoding"


def test_serves_gzip_and_revalidates_it(assets):
    client = TestClient(Starlette(routes=[Mount("/", assets)]))
    response = client.get("/app.js", headers={"Accept-Encoding": "gzip"})

    assert response.headers["content-encoding"] == "gzip"
    assert response.content == SOURCE

    repeat = client.get("/app.js", headers={"Accept-Encoding": "gzip", "If-None-Match": response.headers["etag"]})
    assert repeat.status_code == 304


@pytest.mark.asyncio
async def test_serves_the_original_without_a_variant_or_accepted_encoding(assets):
    identity = await assets.get_response("app.js", _scope("app.js", "identity"))
    plain = await assets.get_response("plain.txt", _scope("plain.txt", "br, gzip"))

    assert identity.path.endswith("app.js")
    assert "content-encoding" not in identity.headers
    assert plain.path.endswith("plain.txt")
    assert "content-encoding" not in plain.headers


def test_isolation_headers_replace_any_set_by_the_app(monkeypatch):
    monkeypatch.delenv("PYCOLLAB_ENABLE_CROSS_ORIGIN_ISOLATION", raising=False)

    async def page(_request):
        return PlainTextResponse("ok", headers={"Cross-Origin-Opener-Policy": "unsafe-none"})

    client = TestClient(FrontendMiddleware(Starlette(routes=[Route("/page", page)])))
    response = client.get("/page")

    assert response.headers.get_list("cross-origin-opener-policy") == ["same-origin"]
    assert response.headers["cross-origin-embedder-policy"] == "require-corp"


def test_navigations_get_the_static_landing_page_or_the_app(tmp_path, monkeypatch):
    monkeypatch.delenv("PYCOLLAB_ENABLE_CROSS_ORIGIN_ISOLATION", raising=False)
    (tmp_path / "index.html").write_text("<div id=root></div>")
    (tmp_path / "welcome.html").write_text("<h1>Code Python together.</h1>" * 50)
    (tmp_path / "welcome.html.gz").write_bytes(gzip.compress(((tmp_path / "welcome.html").read_bytes())))

    async def api(_request):
        return PlainTextResponse("api")

    client = TestClient(FrontendMiddleware(Starlette(routes=[Route("/users/me", api)]), dist=str(tmp_path)))
    html = {"Accept": "text/html", "Accept-Encoding": "gzip"}

    welcome = client.get("/welcome", headers=html)
    assert welcome.text.startswith("<h1>Code Python together.</h1>")
    assert welcome.headers["content-encoding"] == "gzip"
    assert welcome.headers["cache-control"] == "no-cache"
    revisit = client.get("/welcome", headers={**html, "If-None-Match": welcome.headers["etag"]})
    assert revisit.status_code == 304
    assert "cross-origin-embedder-policy" not in welcome.headers
    assert client.get("/projects/1", headers=html).text == "<div id=root></div>"
    assert client.get("/users/me", headers={"Accept": "application/json"}).text == "api"
