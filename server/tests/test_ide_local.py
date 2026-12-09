import json
import os
import tempfile
from email.message import Message
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient


def test_local_project_create_task_snapshot_and_restore():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        project_root = Path(temp_dir) / "projects"
        project_root.mkdir(parents=True, exist_ok=True)

        create = client.post(
            "/ide/projects/create",
            json={
                "name": "Offline Bot",
                "project_type": "normal",
                "location_path": str(project_root),
            },
        )
        assert create.status_code == 200
        project = create.json()
        project_id = project["id"]
        assert project["project_type"] == "normal"
        assert project["files"][0]["name"] == "main.py"

        main_file = project["files"][0]
        update_file = client.patch(
            f"/projects/{project_id}/files/{main_file['id']}",
            json={"content": "print('v1')"},
        )
        assert update_file.status_code == 200
        assert update_file.json()["content"] == "print('v1')"

        create_task = client.post(
            f"/projects/{project_id}/tasks",
            json={"content": "Check drivetrain"},
        )
        assert create_task.status_code == 200
        task = create_task.json()
        assert task["content"] == "Check drivetrain"

        snapshot = client.post(
            f"/projects/{project_id}/snapshots",
            json={"name": "Baseline"},
        )
        assert snapshot.status_code == 200
        snapshot_id = snapshot.json()["id"]

        mutate_file = client.patch(
            f"/projects/{project_id}/files/{main_file['id']}",
            json={"content": "print('v2')"},
        )
        assert mutate_file.status_code == 200

        restore = client.post(f"/projects/{project_id}/snapshots/{snapshot_id}/restore")
        assert restore.status_code == 200

        refreshed = client.get(f"/projects/{project_id}")
        assert refreshed.status_code == 200
        assert refreshed.json()["files"][0]["content"] == "print('v1')"


def test_open_existing_folder_creates_local_manifest():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        existing_folder = Path(temp_dir) / "robot-code"
        existing_folder.mkdir(parents=True, exist_ok=True)
        (existing_folder / "main.py").write_text("from pybricks.hubs import PrimeHub\n", encoding="utf-8")

        opened = client.post(
            "/ide/projects/open-folder",
            json={"folder_path": str(existing_folder)},
        )
        assert opened.status_code == 200
        payload = opened.json()
        assert payload["project_type"] == "pybricks"
        assert len(payload["block_documents"]) == 1
        assert (existing_folder / ".pycollab" / "project.json").exists()


def test_open_folder_only_indexes_python_files_and_recent_can_be_removed():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        existing_folder = Path(temp_dir) / "mission"
        (existing_folder / ".git").mkdir(parents=True, exist_ok=True)
        (existing_folder / "pkg").mkdir(parents=True, exist_ok=True)
        (existing_folder / "main.py").write_text("print('hello')\n", encoding="utf-8")
        (existing_folder / "pkg" / "helpers.py").write_text("def helper():\n    return 1\n", encoding="utf-8")
        (existing_folder / ".git" / "config").write_text("[core]\n", encoding="utf-8")
        (existing_folder / "README.md").write_text("# ignored\n", encoding="utf-8")
        (existing_folder / "notes.txt").write_text("ignored\n", encoding="utf-8")

        opened = client.post(
            "/ide/projects/open-folder",
            json={"folder_path": str(existing_folder)},
        )
        assert opened.status_code == 200
        payload = opened.json()
        assert sorted(file["name"] for file in payload["files"]) == ["main.py", "pkg/helpers.py"]

        create_non_python = client.post(
            f"/projects/{payload['id']}/files",
            json={"name": "README.md", "content": "# nope\n"},
        )
        assert create_non_python.status_code == 400
        assert create_non_python.json()["detail"] == "Only Python files are supported"

        recents = client.get("/ide/recents")
        assert recents.status_code == 200
        assert len(recents.json()) == 1

        remove_recent = client.delete(f"/ide/recents/{payload['id']}")
        assert remove_recent.status_code == 200

        recents_after = client.get("/ide/recents")
        assert recents_after.status_code == 200
        assert recents_after.json() == []


def test_cached_hosted_project_can_create_explicit_local_copy():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")

        cached = client.post(
            "/ide/hosted-cache/hosted-abc",
            json={
                "user_id": 7,
                "project": {
                    "id": 42,
                    "public_id": "hosted-abc",
                    "name": "Competition Robot",
                    "project_type": "normal",
                    "files": [
                        {"id": 1, "name": "main.py", "content": "print('cached')\n"},
                        {"id": 2, "name": "lib/helpers.py", "content": "def helper():\n    return 1\n"},
                    ],
                }
            },
        )
        assert cached.status_code == 200
        assert cached.json()["file_count"] == 2

        read_cache = client.get("/ide/hosted-cache/hosted-abc?user_id=7")
        assert read_cache.status_code == 200
        assert read_cache.json()["project"]["files"][0]["content"] == "print('cached')\n"

        copied = client.post(
            "/ide/hosted-cache/hosted-abc/copy",
            json={"name": "Competition Robot Offline Copy", "user_id": 7},
        )
        assert copied.status_code == 200
        local_project = copied.json()
        assert local_project["name"] == "Competition Robot Offline Copy"
        assert local_project["origin"]["kind"] == "hosted-cache"
        assert local_project["origin"]["hostedProjectId"] == "hosted-abc"
        assert local_project["local_project_kind"] == "offline-copy"
        assert local_project["is_offline_copy"] is True
        assert sorted(file["name"] for file in local_project["files"]) == ["lib/helpers.py", "main.py"]
        assert next(file for file in local_project["files"] if file["name"] == "main.py")["content"] == "print('cached')\n"

        delete_local = client.delete(f"/projects/{local_project['id']}")
        assert delete_local.status_code == 200
        assert delete_local.json()["deleted_files"] is True

        project_after_delete = client.get(f"/projects/{local_project['id']}")
        assert project_after_delete.status_code == 404


def test_robotics_offline_copies_keep_blocks_and_refuse_unsupported_types():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        missions = '{"blocks":{"blocks":[{"type":"mission"}]}}'
        cached = client.post(
            "/ide/hosted-cache/pybricks-abc",
            json={
                "user_id": 7,
                "project": {
                    "id": 7,
                    "public_id": "pybricks-abc",
                    "name": "Robot",
                    "project_type": "pybricks",
                    "entry_block_document_id": 31,
                    "files": [{"id": 1, "name": "main.py", "content": "print('robot')\n"}],
                    "block_documents": [
                        {"id": 30, "name": "Warmup", "workspace_json": "{}"},
                        {"id": 31, "name": "Missions", "workspace_json": missions},
                    ],
                }
            },
        )
        assert cached.status_code == 200

        copied = client.post("/ide/hosted-cache/pybricks-abc/copy", json={"user_id": 7})
        assert copied.status_code == 200
        documents = copied.json()["block_documents"]
        assert [document["name"] for document in documents] == ["Warmup", "Missions"]
        assert documents[1]["workspace_json"] == missions
        assert copied.json()["entry_block_document_id"] == documents[1]["id"]

        client.post(
            "/ide/hosted-cache/spike-abc",
            json={"user_id": 7, "project": {"id": 8, "public_id": "spike-abc", "name": "Spike", "project_type": "spike", "files": []}},
        )
        library_before = sorted(os.listdir(os.path.join(ide_home, "library")))
        refused = client.post("/ide/hosted-cache/spike-abc/copy", json={"user_id": 7})
        assert refused.status_code == 400
        assert sorted(os.listdir(os.path.join(ide_home, "library"))) == library_before


def test_desktop_google_auth_complete_accepts_form_post():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")

        started = client.post("/ide/auth/google/desktop/start")
        assert started.status_code == 200
        payload = started.json()
        session_id = payload["session_id"]
        state = payload["state"]

        complete = client.post(
            f"/ide/auth/google/desktop/{session_id}/complete",
            data={
                "state": state,
                "result": '{"status":"authenticated","payload":{"access_token":"token","user":{"id":1}}}',
            },
            headers={"accept": "text/html"},
        )
        assert complete.status_code == 200
        assert "Sign-in complete" in complete.text

        polled = client.get(f"/ide/auth/google/desktop/{session_id}")
        assert polled.status_code == 200
        assert polled.json()["status"] == "completed"
        assert polled.json()["result"]["payload"]["access_token"] == "token"


def test_hosted_proxy_relays_requests_through_local_service():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        captured = {}

        headers = Message()
        headers["Content-Type"] = "application/json"
        headers["Cache-Control"] = "no-store"

        class FakeResponse:
            def __init__(self):
                self.status = 200
                self.headers = headers

            def read(self):
                return b'{"status":"ok"}'

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        def fake_urlopen(request, timeout=0, context=None):
            captured["url"] = request.full_url
            captured["authorization"] = request.headers.get("Authorization")
            return FakeResponse()

        with patch("server.ide_app.urlopen", side_effect=fake_urlopen):
            proxied = client.get(
                "/ide/hosted-proxy/health?probe=1",
                headers={"Authorization": "Bearer desktop-token"},
            )

        assert proxied.status_code == 200
        assert proxied.json() == {"status": "ok"}
        assert captured["url"].endswith("/health?probe=1")
        assert captured["authorization"] == "Bearer desktop-token"


def test_hosted_login_relays_password_sign_in():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        captured = {}

        headers = Message()
        headers["Content-Type"] = "application/json"

        class FakeResponse:
            def __init__(self):
                self.status = 200
                self.headers = headers

            def read(self):
                return b'{"access_token":"token","user":{"id":1,"username":"adam"}}'

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        def fake_urlopen(request, timeout=0, context=None):
            captured["url"] = request.full_url
            captured["method"] = request.get_method()
            captured["body"] = request.data.decode("utf-8")
            captured["content_type"] = request.headers.get("Content-type")
            return FakeResponse()

        with patch("server.ide_app.urlopen", side_effect=fake_urlopen):
            proxied = client.post(
                "/ide/auth/login",
                json={"username": "adam", "password": "p&ss=w+rd%"},
            )

        assert proxied.status_code == 200
        assert proxied.json()["access_token"] == "token"
        assert captured["url"].endswith("/auth/login")
        assert captured["method"] == "POST"
        assert captured["body"] == "username=adam&password=p%26ss%3Dw%2Brd%25"
        assert captured["content_type"] == "application/x-www-form-urlencoded"


def test_hosted_cache_access_follows_the_account():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        project = {"name": "B", "updated_at": "2026-12-01T00:00:00", "files": [{"name": "main.py", "content": "x"}]}
        generation = client.post("/ide/hosted-cache/listing", json={"user_id": 7, "project_ids": ["listed-b"]}).json()["generation"]
        client.post("/ide/hosted-cache/listed-b", json={"project": project, "user_id": 7, "source": "listed", "generation": generation})
        client.post("/ide/hosted-cache/explored-c", json={"project": {"name": "C", "files": []}, "user_id": 7})
        client.post("/ide/hosted-cache/private-d", json={"project": {"name": "D", "files": []}, "user_id": 9})

        def listed(user):
            query = f"?user_id={user}" if user is not None else ""
            return [entry["hosted_project_id"] for entry in client.get(f"/ide/hosted-cache{query}").json()["projects"]]

        # Each account sees only its own snapshots; no account means none.
        assert listed(7) == ["explored-c", "listed-b"]
        assert listed(9) == ["private-d"]
        assert listed(None) == []
        assert client.get("/ide/hosted-cache/private-d?user_id=7").status_code == 404
        assert client.get("/ide/hosted-cache/private-d").status_code == 404
        assert client.post("/ide/hosted-cache/private-d/copy", json={"user_id": 7}).status_code == 404
        summary = client.get("/ide/hosted-cache?user_id=7").json()["projects"][1]
        assert summary["listed"] is True and summary["project"]["updated_at"] == "2026-12-01T00:00:00"
        assert "files" not in summary["project"] and "access" not in summary

        # A dashboard sync without listed-b drops it, but an opened (Explore) project stays.
        client.post("/ide/hosted-cache/listing", json={"user_id": 7, "project_ids": []})
        assert listed(7) == ["explored-c"]
        # Losing access to an opened project removes it, and the file goes once nobody can see it.
        client.post("/ide/hosted-cache/explored-c/revoke", json={"user_id": 7})
        assert listed(7) == []
        assert sorted(os.listdir(os.path.join(ide_home, "hosted-cache"))) == ["private-d.json"]


def test_legacy_snapshots_are_claimed_from_the_saved_list_only():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.get("/health")
        cache_dir = Path(ide_home, "hosted-cache")
        cache_dir.mkdir(parents=True, exist_ok=True)
        for public_id in ("old-a", "old-b"):
            legacy = {"hosted_project_id": public_id, "project": {"name": public_id, "files": []}}
            (cache_dir / f"{public_id}.json").write_text(json.dumps(legacy), encoding="utf-8")
        client.post("/ide/hosted-cache/explored-x", json={"project": {"name": "X", "files": []}, "user_id": 9})

        assert client.get("/ide/hosted-cache?user_id=7").json() == {"projects": []}
        client.post("/ide/hosted-cache/claim", json={"user_id": 7, "project_ids": ["old-a", "explored-x"]})
        ids = [entry["hosted_project_id"] for entry in client.get("/ide/hosted-cache?user_id=7").json()["projects"]]
        # Only untracked snapshots named in the account's saved list are claimed.
        assert ids == ["old-a"]


def test_pybricks_offline_copy_keeps_hosted_editor_mode():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        for public_id, editor_mode in (("pybricks-text", "text"), ("pybricks-blocks", "blocks")):
            client.post(
                f"/ide/hosted-cache/{public_id}",
                json={
                    "user_id": 7,
                    "project": {
                        "name": public_id,
                        "project_type": "pybricks",
                        "editor_mode": editor_mode,
                        "files": [{"name": "main.py", "content": ""}],
                        "block_documents": [{"id": 5, "name": "Missions", "workspace_json": "{}"}],
                    },
                },
            )
            copied = client.post(f"/ide/hosted-cache/{public_id}/copy", json={"user_id": 7}).json()
            assert copied["editor_mode"] == editor_mode


def test_offline_copy_reports_every_file_it_cannot_hold():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        files = [
            {"name": "main.py", "content": "print(1)"},
            {"name": "lib/helpers.py", "content": ""},
            {"name": "notes.txt", "content": "todo"},
            {"name": "LIB.PY", "content": ""},
            {"name": ".team/robot.py", "content": ""},
        ]
        client.post("/ide/hosted-cache/mixed", json={"project": {"name": "Mixed", "files": files}, "user_id": 7})
        expected_skipped = ["notes.txt", "LIB.PY", ".team/robot.py"]
        assert client.get("/ide/hosted-cache/mixed/copy-plan?user_id=7").json() == {"skipped_files": expected_skipped}

        copied = client.post("/ide/hosted-cache/mixed/copy", json={"user_id": 7}).json()
        assert copied["skipped_files"] == expected_skipped
        assert sorted(file["name"] for file in copied["files"]) == ["lib/helpers.py", "main.py"]


def test_failed_or_simultaneous_offline_copies_stay_separate():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from concurrent.futures import ThreadPoolExecutor
        from server import ide_store
        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.post("/ide/hosted-cache/twin", json={"project": {"name": "Twin", "files": [{"name": "main.py", "content": "x"}]}, "user_id": 7})

        with ThreadPoolExecutor(max_workers=4) as pool:
            copies = list(pool.map(lambda _: ide_store.create_local_copy_from_hosted_cache("twin", "Twin Copy", 7), range(4)))
        assert len({copy["root_path"] for copy in copies}) == 4

        library = os.path.join(ide_home, "library")
        before = sorted(os.listdir(library))
        with patch.object(ide_store, "_load_project_state", side_effect=RuntimeError("disk full")):
            try:
                ide_store.create_local_copy_from_hosted_cache("twin", "Twin Copy", 7)
            except RuntimeError:
                pass
        assert sorted(os.listdir(library)) == before


def test_deleting_a_hosted_cache_removes_it_from_the_listing():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.post("/ide/hosted-cache/gone", json={"project": {"name": "Gone", "files": []}, "user_id": 7})
        assert client.delete("/ide/hosted-cache/gone").status_code == 200
        assert client.get("/ide/hosted-cache?user_id=7").json() == {"projects": []}
        assert client.get("/ide/hosted-cache/gone?user_id=7").status_code == 404
        assert client.delete("/ide/hosted-cache/gone").status_code == 200


def test_cached_projects_refuse_web_pages_and_rebound_hosts():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.post("/ide/hosted-cache/private-a", json={"project": {"name": "A", "files": []}, "user_id": 7})

        assert client.get("/ide/hosted-cache?user_id=7").status_code == 200
        assert client.get("/ide/hosted-cache?user_id=7", headers={"Origin": "http://127.0.0.1"}).status_code == 200
        # Other pages on this machine (another dev server, a notebook) are refused like web pages.
        for origin in ("https://evil.example", "null", "http://localhost:5173", "http://127.0.0.1:8888"):
            headers = {"Origin": origin}
            assert client.get("/ide/hosted-cache?user_id=7", headers=headers).status_code == 403
            assert client.get("/ide/hosted-cache/private-a?user_id=7", headers=headers).status_code == 403
            assert client.post("/ide/hosted-cache/private-a/copy", json={"user_id": 7}, headers=headers).status_code == 403
        # DNS rebinding: a web page served from a name that resolves to 127.0.0.1.
        rebound = TestClient(app, base_url="http://evil.example:8000")
        assert rebound.get("/ide/hosted-cache?user_id=7", headers={"Origin": "http://evil.example:8000"}).status_code == 403
        # The rest of the local service is unchanged.
        assert client.get("/health", headers={"Origin": "https://evil.example"}).status_code == 200


def test_stale_dashboard_downloads_cannot_restore_access():
    with tempfile.TemporaryDirectory() as temp_dir:
        os.environ["PYCOLLAB_IDE_HOME"] = os.path.join(temp_dir, "ide-home")

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        project = {"name": "Left", "files": []}

        def listed(user):
            return [entry["hosted_project_id"] for entry in client.get(f"/ide/hosted-cache?user_id={user}").json()["projects"]]

        old = client.post("/ide/hosted-cache/listing", json={"user_id": 7, "project_ids": ["left"]}).json()["generation"]
        client.post("/ide/hosted-cache/left", json={"project": project, "user_id": 7, "source": "listed", "generation": old})
        assert listed(7) == ["left"]

        # A newer sync no longer lists it; a download from the older sync lands afterwards.
        new = client.post("/ide/hosted-cache/listing", json={"user_id": 7, "project_ids": []}).json()["generation"]
        assert new == old + 1
        late = client.post("/ide/hosted-cache/left", json={"project": project, "user_id": 7, "source": "listed", "generation": old})
        assert late.json()["status"] == "stale"
        assert listed(7) == []
        # Without a generation a listed write is never trusted; generations are per account.
        assert client.post("/ide/hosted-cache/left", json={"project": project, "user_id": 7, "source": "listed"}).json()["status"] == "stale"
        other = client.post("/ide/hosted-cache/listing", json={"user_id": 9, "project_ids": ["left"]}).json()["generation"]
        assert other == 1


def test_legacy_snapshots_can_be_claimed_once_access_is_confirmed():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.get("/health")
        cache_dir = Path(ide_home, "hosted-cache")
        cache_dir.mkdir(parents=True, exist_ok=True)
        legacy = {"hosted_project_id": "explored-old", "project": {"name": "Explored", "files": []}}
        (cache_dir / "explored-old.json").write_text(json.dumps(legacy), encoding="utf-8")

        assert client.get("/ide/hosted-cache/unclaimed").json() == {"project_ids": ["explored-old"]}
        client.post("/ide/hosted-cache/claim", json={"user_id": 7, "project_ids": ["explored-old"], "source": "opened"})
        assert client.get("/ide/hosted-cache/unclaimed").json() == {"project_ids": []}
        projects = client.get("/ide/hosted-cache?user_id=7").json()["projects"]
        assert [(entry["hosted_project_id"], entry["listed"]) for entry in projects] == [("explored-old", False)]
        # A snapshot the hosted site refused for an account isn't offered to that account again.
        other = {"hosted_project_id": "someone-elses", "project": {"name": "Theirs", "files": []}}
        (cache_dir / "someone-elses.json").write_text(json.dumps(other), encoding="utf-8")
        client.post("/ide/hosted-cache/claim", json={"user_id": 7, "project_ids": ["someone-elses"], "source": "checked"})
        assert client.get("/ide/hosted-cache/unclaimed?user_id=7").json() == {"project_ids": []}
        assert client.get("/ide/hosted-cache/unclaimed?user_id=9").json() == {"project_ids": ["someone-elses"]}
        assert client.get("/ide/hosted-cache?user_id=7").json()["projects"][0]["hosted_project_id"] == "explored-old"
        # Claimed snapshots aren't claimable again by another account.
        client.post("/ide/hosted-cache/claim", json={"user_id": 9, "project_ids": ["explored-old"], "source": "opened"})
        assert client.get("/ide/hosted-cache?user_id=9").json() == {"projects": []}


def test_a_copy_failing_after_catalog_registration_leaves_no_folder_or_row():
    with tempfile.TemporaryDirectory() as temp_dir:
        ide_home = os.path.join(temp_dir, "ide-home")
        os.environ["PYCOLLAB_IDE_HOME"] = ide_home

        from server import ide_store
        from server.ide_app import app

        client = TestClient(app, base_url="http://127.0.0.1")
        client.post("/ide/hosted-cache/late", json={"project": {"name": "Late", "files": [{"name": "main.py", "content": ""}]}, "user_id": 7})
        projects_before = client.get("/projects").json()
        library_before = sorted(os.listdir(os.path.join(ide_home, "library")))
        real_register = ide_store._register_catalog_project

        def register_then_fail(*args, **kwargs):
            real_register(*args, **kwargs)
            raise RuntimeError("disk full")

        with patch.object(ide_store, "_register_catalog_project", side_effect=register_then_fail):
            try:
                ide_store.create_local_copy_from_hosted_cache("late", None, 7)
            except RuntimeError:
                pass
        assert sorted(os.listdir(os.path.join(ide_home, "library"))) == library_before
        assert client.get("/projects").json() == projects_before
