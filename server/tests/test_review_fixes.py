import asyncio
import io
import uuid
import zipfile

import pytest
from fastapi.testclient import TestClient

from server import auth, models
from server.database import Base, engine
from server.main import app
import server.access as access_module
import server.blocks as blocks_module
import server.database as database_module
import server.file_sync as file_sync_module
import server.project_sockets as project_sockets_module
import server.realtime as realtime_module
import server.startup as startup_module
from server.realtime_messaging import TypingManager


Base.metadata.create_all(bind=engine)

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def _register(client, password="testpass123"):
    username = f"u{uuid.uuid4().hex[:12]}"
    res = client.post("/auth/register", json={"username": username, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


def _create_project(client, headers, **overrides):
    payload = {"name": "Review fixes", "is_public": False, **overrides}
    res = client.post("/projects", json=payload, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def test_changeset_positions_are_utf16_code_units():
    text = "# \U0001F40D\nprint(1)\n"
    utf16_length = len(text.encode("utf-16-le")) // 2
    assert file_sync_module._apply_changeset(text, [utf16_length, [0, "x"]]) == text + "x"
    # Delete the emoji (two UTF-16 units) and replace it.
    assert file_sync_module._apply_changeset(text, [2, [2, "snake"], utf16_length - 4]) == "# snake\nprint(1)\n"
    # Splitting a surrogate pair is rejected rather than corrupting the text.
    assert file_sync_module._apply_changeset(text, [3, [1], utf16_length - 4]) is None


def test_file_revision_survives_cache_loss(client):
    headers, _ = _register(client)
    project = _create_project(client, headers)
    file_id = project["files"][0]["id"]
    for content in ("one", "two"):
        res = client.patch(f"/projects/{project['id']}/files/{file_id}", json={"content": content}, headers=headers)
        assert res.status_code == 200
    rev_before = res.json()["rev"]
    assert rev_before >= 2

    realtime_module._file_states.pop(file_id, None)  # simulate a server restart
    db = database_module.SessionLocal()
    try:
        state = file_sync_module._ensure_file_state(db, project["id"], file_id)
    finally:
        db.close()
    assert state.rev == rev_before
    assert state.content == "two"


def test_startup_never_creates_a_default_admin(monkeypatch):
    monkeypatch.delenv("ADMIN_BOOTSTRAP_USERNAME", raising=False)
    monkeypatch.delenv("ADMIN_BOOTSTRAP_PASSWORD", raising=False)
    db = database_module.SessionLocal()
    try:
        db.query(models.User).filter(models.User.username == "adam").delete()
        db.commit()
        startup_module._bootstrap_admin_account()
        assert db.query(models.User).filter(models.User.username == "adam").first() is None
    finally:
        db.close()


def test_admin_bootstrap_creates_configured_admin(monkeypatch):
    username = f"boot{uuid.uuid4().hex[:8]}"
    monkeypatch.setenv("ADMIN_BOOTSTRAP_USERNAME", username)
    monkeypatch.setenv("ADMIN_BOOTSTRAP_PASSWORD", "bootstrap-password")
    startup_module._bootstrap_admin_account()
    db = database_module.SessionLocal()
    try:
        admin = db.query(models.User).filter(models.User.username == username).one()
        assert admin.is_admin is True
        assert auth.verify_password("bootstrap-password", admin.password_hash)
    finally:
        db.close()


def test_register_enforces_password_and_username_rules(client):
    short = client.post("/auth/register", json={"username": f"u{uuid.uuid4().hex[:8]}", "password": "pw"})
    assert short.status_code == 400
    bad_name = client.post("/auth/register", json={"username": "has space", "password": "testpass123"})
    assert bad_name.status_code == 400


def test_password_change_requires_current_password_and_revokes_sessions(client):
    headers, _ = _register(client)
    wrong = client.post(
        "/users/me/password",
        json={"current_password": "not-it", "new_password": "newpass1234"},
        headers=headers,
    )
    assert wrong.status_code == 400

    res = client.post(
        "/users/me/password",
        json={"current_password": "testpass123", "new_password": "newpass1234"},
        headers=headers,
    )
    assert res.status_code == 200
    assert client.get("/users/me", headers=headers).status_code == 401
    new_headers = {"Authorization": f"Bearer {res.json()['access_token']}"}
    assert client.get("/users/me", headers=new_headers).status_code == 200


def test_logout_all_revokes_existing_tokens(client):
    headers, _ = _register(client)
    assert client.post("/auth/logout-all", headers=headers).status_code == 200
    assert client.get("/users/me", headers=headers).status_code == 401


def test_admin_user_list_never_includes_password_hashes(client):
    headers, user = _register(client)
    db = database_module.SessionLocal()
    try:
        db.get(models.User, user["id"]).is_admin = True
        db.commit()
    finally:
        db.close()
    res = client.get("/admin/api/users", headers=headers)
    assert res.status_code == 200
    assert all("password_hash" not in row for row in res.json())


def test_profile_picture_must_be_a_real_image(client):
    headers, _ = _register(client)
    fake = client.put(
        "/users/me/picture",
        files={"file": ("avatar.png", b"<html>not an image</html>", "image/png")},
        headers=headers,
    )
    assert fake.status_code == 400
    real = client.put(
        "/users/me/picture",
        files={"file": ("avatar.bin", PNG_BYTES, "application/octet-stream")},
        headers=headers,
    )
    assert real.status_code == 200
    assert real.json()["profile_picture_path"].endswith(".png")


def test_explore_lists_projects_without_file_contents(client):
    headers, _ = _register(client)
    _create_project(client, headers, is_public=True, name="Explorable")
    res = client.get("/projects/explore/all")
    assert res.status_code == 200
    listed = res.json()
    assert listed
    assert all("files" not in project for project in listed)
    assert all(project["file_count"] >= 1 for project in listed)


def test_search_treats_like_wildcards_literally(client):
    headers, _ = _register(client)
    _create_project(client, headers, is_public=True, name="plain name")
    res = client.get("/projects/search", params={"q": "%"})
    assert res.status_code == 200
    assert all("%" in (p["name"] + (p["description"] or "")) for p in res.json())


def test_project_names_are_validated(client):
    headers, _ = _register(client)
    assert client.post("/projects", json={"name": "   "}, headers=headers).status_code == 400
    project = _create_project(client, headers)
    renamed = client.patch(f"/projects/{project['id']}", json={"name": "Renamed"}, headers=headers)
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Renamed"
    assert client.patch(f"/projects/{project['id']}", json={"name": "x" * 101}, headers=headers).status_code == 400


def test_public_project_checkpoints_are_hidden_from_viewers(client):
    owner_headers, _ = _register(client)
    viewer_headers, _ = _register(client)
    project = _create_project(client, owner_headers, is_public=True)
    snapshot = client.post(f"/projects/{project['id']}/snapshots", json={"name": "cp"}, headers=owner_headers)
    assert snapshot.status_code == 200
    assert client.get(f"/projects/{project['id']}/snapshots", headers=viewer_headers).status_code == 403
    assert client.get(
        f"/projects/{project['id']}/snapshots/{snapshot.json()['id']}/export",
        headers=viewer_headers,
    ).status_code == 403


def test_owner_can_remove_collaborator_and_collaborator_can_leave(client):
    owner_headers, _ = _register(client)
    first_headers, first = _register(client)
    second_headers, second = _register(client)
    project = _create_project(client, owner_headers)
    code = client.post(f"/projects/{project['id']}/share", headers=owner_headers).json()["token"]
    for headers in (first_headers, second_headers):
        assert client.post(f"/projects/access/{code}", headers=headers).status_code == 200

    # A collaborator cannot remove someone else.
    assert client.delete(
        f"/projects/{project['id']}/collaborators/{second['id']}", headers=first_headers
    ).status_code == 403
    assert client.delete(
        f"/projects/{project['id']}/collaborators/{first['id']}", headers=owner_headers
    ).status_code == 200
    assert client.delete(
        f"/projects/{project['id']}/collaborators/{second['id']}", headers=second_headers
    ).status_code == 200
    for headers in (first_headers, second_headers):
        assert client.get(f"/projects/{project['id']}", headers=headers).status_code == 403


def test_rotating_the_share_code_invalidates_the_old_one(client):
    owner_headers, _ = _register(client)
    joiner_headers, _ = _register(client)
    project = _create_project(client, owner_headers)
    old_code = client.post(f"/projects/{project['id']}/share", headers=owner_headers).json()["token"]
    new_code = client.post(f"/projects/{project['id']}/share/rotate", headers=owner_headers).json()["token"]
    assert new_code != old_code
    assert client.post(f"/projects/access/{old_code}", headers=joiner_headers).status_code == 404
    assert client.post(f"/projects/access/{new_code}", headers=joiner_headers).status_code == 200


def test_profile_lookup_by_exact_username(client):
    _, user = _register(client)
    res = client.get(f"/users/by-username/{user['username'].upper()}")
    assert res.status_code == 200
    assert res.json()["id"] == user["id"]
    assert client.get("/users/by-username/nobodyhasthisname").status_code == 404


def test_empty_messages_are_rejected(client):
    sender_headers, _ = _register(client)
    _, recipient = _register(client)
    started = client.post(
        "/messages/conversation/start",
        json={"target_user_id": recipient["id"], "initial_message": "hi"},
        headers=sender_headers,
    )
    assert started.status_code == 200
    conversation_id = started.json()["conversation"]["id"]
    res = client.post(
        f"/messages/conversation/{conversation_id}/send",
        json={"body": "   "},
        headers=sender_headers,
    )
    assert res.status_code == 422


def test_export_includes_empty_folders(client):
    headers, _ = _register(client)
    project = _create_project(client, headers)
    assert client.post(f"/projects/{project['id']}/folders", json={"name": "empty"}, headers=headers).status_code == 200
    res = client.get(f"/projects/{project['id']}/export", headers=headers)
    assert res.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(res.content)).namelist()
    assert any(name.endswith("/empty/") for name in names)


def test_typing_timeout_is_replaced_not_orphaned():
    stops = []

    async def scenario():
        manager = TypingManager(throttle_seconds=0, timeout_seconds=0.05)
        await manager.schedule_timeout(1, "c", lambda: stops.append("first"))
        await asyncio.sleep(0)
        await manager.schedule_timeout(1, "c", lambda: stops.append("second"))
        await asyncio.sleep(0)  # let the cancelled first task finish
        manager.cancel_timeout(1, "c")
        await asyncio.sleep(0.1)

    asyncio.run(scenario())
    assert stops == []


def test_socket_join_after_restart_keeps_persisted_file_revision(client, monkeypatch):
    headers, _ = _register(client)
    project = _create_project(client, headers)
    file_id = project["files"][0]["id"]
    for content in ("one", "two", "three"):
        client.patch(f"/projects/{project['id']}/files/{file_id}", json={"content": content}, headers=headers)
    realtime_module._file_states.pop(file_id, None)  # simulate a server restart

    async def fake_emit(*_args, **_kwargs):
        return None

    async def fake_enter_room(*_args, **_kwargs):
        return None

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    monkeypatch.setattr(realtime_module.sio, "enter_room", fake_enter_room)
    sid = f"rev-{uuid.uuid4().hex}"
    token = headers["Authorization"].split(" ", 1)[1]
    try:
        assert asyncio.run(
            project_sockets_module.connect(sid, {"QUERY_STRING": f"projectId={project['id']}"}, {"token": token})
        ) is None
        assert realtime_module._file_states[file_id].rev == 3
    finally:
        realtime_module._sid_info.pop(sid, None)
        realtime_module.presence.get(project["id"], {}).pop(sid, None)


def test_block_state_cache_is_reused_until_the_durable_row_moves_on(client):
    headers, _ = _register(client)
    project = _create_project(client, headers, project_type="spike")
    document_id = project["block_documents"][0]["id"]
    realtime_module._block_states.pop(document_id, None)
    db = database_module.SessionLocal()
    try:
        first = blocks_module._ensure_block_state(db, project["id"], document_id)
        assert blocks_module._ensure_block_state(db, project["id"], document_id) is first

        row = db.get(models.ProjectBlockDocument, document_id)
        row.workspace_json = '{"blocks":{"languageVersion":0,"blocks":[]}}'
        row.workspace_hash = blocks_module._block_workspace_hash(row.workspace_json)
        db.commit()
        reloaded = blocks_module._ensure_block_state(db, project["id"], document_id)
        assert reloaded is not first
        assert reloaded.workspace_json == row.workspace_json
    finally:
        db.close()


def test_messaging_namespace_runs_its_connect_and_disconnect_handlers():
    import server.messaging as messaging_module

    handlers = realtime_module.sio.handlers[messaging_module.MESSAGING_NAMESPACE]
    assert handlers["connect"] is messaging_module.connect_messages
    assert handlers["disconnect"] is messaging_module.disconnect_messages


def test_lifecycle_fence_rejects_a_token_revoked_after_authentication(client):
    headers, user = _register(client)
    db = database_module.SessionLocal()
    try:
        token = headers["Authorization"].removeprefix("Bearer ")
        current_user = auth.get_current_user(token=token, db=db)
        # Logout-all lands between authentication and the request's write fence.
        other_db = database_module.SessionLocal()
        try:
            other_db.get(models.User, user["id"]).token_version += 1
            other_db.commit()
        finally:
            other_db.close()

        with pytest.raises(auth.HTTPException) as rejected:
            access_module._fence_authenticated_user_lifecycle(db, current_user)
        assert rejected.value.status_code == 401
    finally:
        db.close()


def _tree_names(client, headers, project_id):
    project = client.get(f"/projects/{project_id}", headers=headers).json()
    return sorted(f["name"] for f in project["files"]), sorted(f["path"] for f in project["folders"])


def test_folder_delete_and_move_treat_underscores_literally(client):
    headers, _ = _register(client)
    project = _create_project(client, headers)
    pid = project["id"]
    for name in ("my_lib", "myXlib"):
        res = client.post(f"/projects/{pid}/folders", json={"name": name}, headers=headers)
        assert res.status_code == 200, res.text
        res = client.post(f"/projects/{pid}/files", json={"name": "a.py", "folder_path": name}, headers=headers)
        assert res.status_code == 200, res.text
    folders = {f["path"]: f["id"] for f in client.get(f"/projects/{pid}", headers=headers).json()["folders"]}

    res = client.patch(f"/projects/{pid}/folders/{folders['my_lib']}", json={"name": "renamed"}, headers=headers)
    assert res.status_code == 200, res.text
    files, _ = _tree_names(client, headers, pid)
    assert "myXlib/a.py" in files and "renamed/a.py" in files

    res = client.delete(f"/projects/{pid}/folders/{folders['my_lib']}", headers=headers)
    assert res.status_code == 200, res.text
    files, paths = _tree_names(client, headers, pid)
    assert "myXlib/a.py" in files and "myXlib" in paths


def test_a_file_is_not_a_parent_folder(client):
    headers, _ = _register(client)
    project = _create_project(client, headers)
    pid = project["id"]
    main_file = project["files"][0]["name"]
    res = client.post(f"/projects/{pid}/folders", json={"name": "inner", "parent_path": main_file}, headers=headers)
    assert res.status_code == 404
    # A folder implied by a nested file (older data has these) still counts.
    db = database_module.SessionLocal()
    try:
        db.add(models.ProjectFile(project_id=pid, name="src/app.py", content=""))
        db.commit()
    finally:
        db.close()
    res = client.post(f"/projects/{pid}/folders", json={"name": "inner", "parent_path": "src"}, headers=headers)
    assert res.status_code == 200, res.text


def test_folder_move_rejects_descendant_paths_over_the_limit(client):
    headers, _ = _register(client)
    pid = _create_project(client, headers)["id"]
    res = client.post(f"/projects/{pid}/folders", json={"name": "short"}, headers=headers)
    folder_id = res.json()["id"]
    deep_name = "d" * 200
    res = client.post(f"/projects/{pid}/files", json={"name": f"{deep_name}.py", "folder_path": "short"}, headers=headers)
    assert res.status_code == 200, res.text
    res = client.patch(f"/projects/{pid}/folders/{folder_id}", json={"name": "n" * 320}, headers=headers)
    assert res.status_code == 400
    files, _ = _tree_names(client, headers, pid)
    assert f"short/{deep_name}.py" in files


def test_http_message_routes_emit_realtime_events(client, monkeypatch):
    emitted = []

    async def record_emit(event, data, room=None, namespace=None, **_kwargs):
        emitted.append((event, room, namespace))

    monkeypatch.setattr(realtime_module.sio, "emit", record_emit)
    sender_headers, _ = _register(client)
    _, recipient = _register(client)
    started = client.post(
        "/messages/conversation/start",
        json={"target_user_id": recipient["id"], "initial_message": "hi"},
        headers=sender_headers,
    )
    assert started.status_code == 200, started.text
    assert any(event == "message:new" and namespace == "/messages" for event, _, namespace in emitted)


def test_block_replay_starts_after_an_unreadable_operation(client):
    headers, user = _register(client)
    project = _create_project(client, headers, project_type="spike")
    document_id = project["block_documents"][0]["id"]
    realtime_module._block_states.pop(document_id, None)
    db = database_module.SessionLocal()
    try:
        document = db.get(models.ProjectBlockDocument, document_id)
        workspace = document.workspace_json
        workspace_hash = blocks_module._block_workspace_hash(workspace)
        for revision, events_json in ((1, '[{"type":"create"}]'), (2, "not json"), (3, '[{"type":"move"}]')):
            db.add(models.ProjectBlockOperation(
                document_id=document_id,
                epoch=document.epoch,
                revision=revision,
                user_id=user["id"],
                op_id=f"op-{revision}",
                events_json=events_json,
                result_workspace_json=workspace,
                base_hash=workspace_hash,
                result_hash=workspace_hash,
            ))
        document.revision = 3
        document.base_revision = 0
        db.commit()

        state = blocks_module._ensure_block_state(db, project["id"], document_id)
        assert [op.revision for op in state.ops] == [3]
        assert state.base_rev == 2
        db.refresh(document)
        assert document.base_revision == 2
    finally:
        db.close()
        realtime_module._block_states.pop(document_id, None)


def test_socket_origin_check_always_allows_the_sites_own_origin(monkeypatch):
    allowed = realtime_module._socket_origin_allowed
    monkeypatch.setattr(realtime_module, "CORS_ALLOWED_ORIGINS", ["http://localhost:5173"])
    direct = {"HTTP_HOST": "pycollab.com", "wsgi.url_scheme": "https"}
    proxied = {"HTTP_HOST": "internal:8080", "wsgi.url_scheme": "http",
               "HTTP_X_FORWARDED_HOST": "pycollab.com", "HTTP_X_FORWARDED_PROTO": "https"}
    assert allowed("https://pycollab.com", direct)
    assert allowed("https://pycollab.com", proxied)
    assert allowed("http://localhost:5173", direct)
    assert not allowed("https://evil.example", direct)
    assert not allowed(None, direct)

    monkeypatch.setattr(realtime_module, "CORS_ALLOWED_ORIGINS", ["*"])
    assert allowed("https://evil.example", direct)
