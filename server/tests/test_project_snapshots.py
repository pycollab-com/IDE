import asyncio
import io
import os
import uuid
import zipfile

from fastapi.testclient import TestClient

os.environ["DATABASE_URL"] = f"sqlite:////tmp/test_project_snapshots_{uuid.uuid4().hex}.db"

import server.main as main_module  # noqa: E402
import server.database as database_module  # noqa: E402
import server.file_sync as file_sync_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402
import server.snapshots as snapshots_module  # noqa: E402
from server import models  # noqa: E402
from server import schemas  # noqa: E402
from server.database import Base, engine  # noqa: E402
from auth_helpers import authenticated_user  # noqa: E402

app = main_module.app


Base.metadata.drop_all(bind=engine)
Base.metadata.create_all(bind=engine)


_user_counter = 0


def _register_user(client: TestClient):
    global _user_counter
    _user_counter += 1
    res = client.post(
        "/auth/register",
        json={
            "username": f"snapuser{_user_counter}",
            "password": "testpass123",
            "display_name": f"Snapshot User {_user_counter}",
        },
    )
    assert res.status_code == 200
    payload = res.json()
    return {"Authorization": f"Bearer {payload['access_token']}"}, payload["user"]


def _project_file_by_name(project_payload: dict, name: str):
    for file_entry in project_payload.get("files", []):
        if file_entry.get("name") == name:
            return file_entry
    return None


def _clear_realtime_file_state():
    realtime_module._file_states.clear()
    realtime_module._file_locks.clear()
    realtime_module._block_publication_project_locks.clear()


def test_snapshot_create_restore_and_delete_roundtrip():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)

    create_project = client.post(
        "/projects",
        json={"name": "Snapshot Lab", "description": "restore test", "is_public": True},
        headers=owner_headers,
    )
    assert create_project.status_code == 200
    project = create_project.json()
    project_id = project["id"]
    main_file = _project_file_by_name(project, "main.py")
    assert main_file is not None

    set_main_v1 = client.patch(
        f"/projects/{project_id}/files/{main_file['id']}",
        json={"content": "print('main-v1')"},
        headers=owner_headers,
    )
    assert set_main_v1.status_code == 200

    create_helper = client.post(
        f"/projects/{project_id}/files",
        json={"name": "helpers.py", "content": "print('helper-v1')"},
        headers=owner_headers,
    )
    assert create_helper.status_code == 200
    helper_file = create_helper.json()

    create_snapshot = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "Baseline"},
        headers=owner_headers,
    )
    assert create_snapshot.status_code == 200
    snapshot = create_snapshot.json()
    assert snapshot["name"] == "Baseline"
    assert snapshot["file_count"] >= 2
    snapshot_id = snapshot["id"]

    mutate_helper = client.patch(
        f"/projects/{project_id}/files/{helper_file['id']}",
        json={"content": "print('helper-v2')"},
        headers=owner_headers,
    )
    assert mutate_helper.status_code == 200

    create_temp = client.post(
        f"/projects/{project_id}/files",
        json={"name": "temp.py", "content": "print('temp-live')"},
        headers=owner_headers,
    )
    assert create_temp.status_code == 200
    temp_file = create_temp.json()

    # A stale process-local cache must never override synchronously persisted content.
    realtime_module._file_states[main_file["id"]] = realtime_module._FileSyncState(
        project_id=project_id,
        content="print('main-unsaved')",
        rev=3,
        base_rev=3,
    )

    restore_snapshot = client.post(
        f"/projects/{project_id}/snapshots/{snapshot_id}/restore",
        headers=owner_headers,
    )
    assert restore_snapshot.status_code == 200
    assert restore_snapshot.json()["status"] == "restored"
    assert restore_snapshot.json()["updated_files"] == 2
    assert restore_snapshot.json()["restore_scope"] == "full"
    assert restore_snapshot.json()["safety_snapshot"]["name"] == "Before restoring checkpoint: Baseline"

    project_after_restore = client.get(f"/projects/{project_id}", headers=owner_headers)
    assert project_after_restore.status_code == 200
    restored = project_after_restore.json()

    restored_main = _project_file_by_name(restored, "main.py")
    restored_helper = _project_file_by_name(restored, "helpers.py")
    restored_temp = _project_file_by_name(restored, "temp.py")

    assert restored_main is not None
    assert restored_helper is not None
    assert restored_temp is None
    assert restored_main["content"] == "print('main-v1')"
    assert restored_helper["content"] == "print('helper-v1')"
    assert realtime_module._file_states[main_file["id"]].content == "print('main-v1')"
    assert temp_file["id"] not in realtime_module._file_states

    list_snapshots = client.get(f"/projects/{project_id}/snapshots", headers=owner_headers)
    assert list_snapshots.status_code == 200
    snapshots_after_restore = list_snapshots.json()
    assert len(snapshots_after_restore) == 2

    delete_snapshot = client.delete(f"/projects/{project_id}/snapshots/{snapshot_id}", headers=owner_headers)
    assert delete_snapshot.status_code == 200

    safety_snapshot_id = next(
        entry["id"]
        for entry in snapshots_after_restore
        if entry["name"] == "Before restoring checkpoint: Baseline"
    )
    snapshot_db = database_module.SessionLocal()
    try:
        safety_main = (
            snapshot_db.query(models.ProjectSnapshotFile)
            .filter(
                models.ProjectSnapshotFile.snapshot_id
                == safety_snapshot_id,
                models.ProjectSnapshotFile.file_name == "main.py",
            )
            .one()
        )
        assert safety_main.content == "print('main-v1')"
    finally:
        snapshot_db.close()

    delete_safety_snapshot = client.delete(
        f"/projects/{project_id}/snapshots/{safety_snapshot_id}",
        headers=owner_headers,
    )
    assert delete_safety_snapshot.status_code == 200

    list_after_delete = client.get(f"/projects/{project_id}/snapshots", headers=owner_headers)
    assert list_after_delete.status_code == 200
    assert list_after_delete.json() == []

    client.close()
    _clear_realtime_file_state()


def test_snapshot_inspect_and_partial_restore():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)

    create_project = client.post(
        "/projects",
        json={"name": "Snapshot Inspector Lab", "description": "inspect test", "is_public": True},
        headers=owner_headers,
    )
    assert create_project.status_code == 200
    project = create_project.json()
    project_id = project["id"]
    main_file = _project_file_by_name(project, "main.py")
    assert main_file is not None

    set_main_v1 = client.patch(
        f"/projects/{project_id}/files/{main_file['id']}",
        json={"content": "print('main-v1')"},
        headers=owner_headers,
    )
    assert set_main_v1.status_code == 200

    create_helper = client.post(
        f"/projects/{project_id}/files",
        json={"name": "helpers.py", "content": "print('helper-v1')"},
        headers=owner_headers,
    )
    assert create_helper.status_code == 200
    helper_file = create_helper.json()

    create_stable = client.post(
        f"/projects/{project_id}/files",
        json={"name": "stable.py", "content": "print('stable-v1')"},
        headers=owner_headers,
    )
    assert create_stable.status_code == 200

    create_snapshot = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "Before changes"},
        headers=owner_headers,
    )
    assert create_snapshot.status_code == 200
    snapshot_id = create_snapshot.json()["id"]

    mutate_main = client.patch(
        f"/projects/{project_id}/files/{main_file['id']}",
        json={"content": "print('main-v2')"},
        headers=owner_headers,
    )
    assert mutate_main.status_code == 200

    delete_helper = client.delete(
        f"/projects/{project_id}/files/{helper_file['id']}",
        headers=owner_headers,
    )
    assert delete_helper.status_code == 200

    create_current_only = client.post(
        f"/projects/{project_id}/files",
        json={"name": "current_only.py", "content": "print('added-now')"},
        headers=owner_headers,
    )
    assert create_current_only.status_code == 200

    inspect_snapshot = client.get(
        f"/projects/{project_id}/snapshots/{snapshot_id}/inspect",
        headers=owner_headers,
    )
    assert inspect_snapshot.status_code == 200
    inspection = inspect_snapshot.json()
    assert inspection["changed_file_count"] == 3

    files_by_name = {entry["file_name"]: entry for entry in inspection["files"]}
    assert files_by_name["main.py"]["status"] == "modified"
    assert files_by_name["main.py"]["snapshot_content"] == "print('main-v1')"
    assert files_by_name["main.py"]["current_content"] == "print('main-v2')"
    assert files_by_name["helpers.py"]["status"] == "deleted"
    assert files_by_name["current_only.py"]["status"] == "added"
    assert files_by_name["stable.py"]["status"] == "unchanged"

    delete_without_confirmation = client.post(
        f"/projects/{project_id}/snapshots/{snapshot_id}/restore",
        json={"file_names": ["current_only.py"], "create_safety_snapshot": False},
        headers=owner_headers,
    )
    assert delete_without_confirmation.status_code == 400

    partial_restore = client.post(
        f"/projects/{project_id}/snapshots/{snapshot_id}/restore",
        json={
            "file_names": ["helpers.py", "current_only.py"],
            "allow_added_file_deletions": True,
            "create_safety_snapshot": False,
        },
        headers=owner_headers,
    )
    assert partial_restore.status_code == 200
    payload = partial_restore.json()
    assert payload["restore_scope"] == "partial"
    assert payload["updated_files"] == 2
    assert payload["safety_snapshot"] is None

    project_after_restore = client.get(f"/projects/{project_id}", headers=owner_headers)
    assert project_after_restore.status_code == 200
    restored = project_after_restore.json()

    restored_main = _project_file_by_name(restored, "main.py")
    restored_helper = _project_file_by_name(restored, "helpers.py")
    restored_current_only = _project_file_by_name(restored, "current_only.py")
    restored_stable = _project_file_by_name(restored, "stable.py")

    assert restored_main is not None
    assert restored_main["content"] == "print('main-v2')"
    assert restored_helper is not None
    assert restored_helper["content"] == "print('helper-v1')"
    assert restored_current_only is None
    assert restored_stable is not None
    assert restored_stable["content"] == "print('stable-v1')"

    client.close()
    _clear_realtime_file_state()


def test_snapshot_export_zip_includes_only_python_files():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)

    create_project = client.post(
        "/projects",
        json={"name": "Snapshot Export Lab", "description": "export test", "is_public": True},
        headers=owner_headers,
    )
    assert create_project.status_code == 200
    project = create_project.json()
    project_id = project["id"]
    main_file = _project_file_by_name(project, "main.py")
    assert main_file is not None

    update_main = client.patch(
        f"/projects/{project_id}/files/{main_file['id']}",
        json={"content": "print('baseline-main')"},
        headers=owner_headers,
    )
    assert update_main.status_code == 200

    add_notes = client.post(
        f"/projects/{project_id}/files",
        json={"name": "notes.txt", "content": "ignore me"},
        headers=owner_headers,
    )
    assert add_notes.status_code == 200

    add_helper = client.post(
        f"/projects/{project_id}/files",
        json={"name": "helpers.py", "content": "print('helper-v1')"},
        headers=owner_headers,
    )
    assert add_helper.status_code == 200

    realtime_module._file_states[main_file["id"]] = realtime_module._FileSyncState(
        project_id=project_id,
        content="print('stale-export-cache')",
        rev=9,
        base_rev=9,
    )
    project_export = client.get(
        f"/projects/{project_id}/export",
        headers=owner_headers,
    )
    assert project_export.status_code == 200
    project_archive = zipfile.ZipFile(io.BytesIO(project_export.content))
    exported_main_path = next(
        name for name in project_archive.namelist() if name.endswith("/main.py")
    )
    assert (
        project_archive.read(exported_main_path).decode()
        == "print('baseline-main')"
    )
    project_archive.close()

    create_first_snapshot = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "Baseline"},
        headers=owner_headers,
    )
    assert create_first_snapshot.status_code == 200
    baseline_snapshot_id = create_first_snapshot.json()["id"]

    update_helper = client.patch(
        f"/projects/{project_id}/files/{add_helper.json()['id']}",
        json={"content": "print('helper-v2')"},
        headers=owner_headers,
    )
    assert update_helper.status_code == 200

    add_runner = client.post(
        f"/projects/{project_id}/files",
        json={"name": "runner.py", "content": "print('runner-v1')"},
        headers=owner_headers,
    )
    assert add_runner.status_code == 200

    create_second_snapshot = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "Release Candidate"},
        headers=owner_headers,
    )
    assert create_second_snapshot.status_code == 200
    release_snapshot_id = create_second_snapshot.json()["id"]

    baseline_export = client.get(
        f"/projects/{project_id}/snapshots/{baseline_snapshot_id}/export",
        headers=owner_headers,
    )
    assert baseline_export.status_code == 200
    assert baseline_export.headers["content-type"] == "application/zip"
    assert "attachment;" in baseline_export.headers["content-disposition"]

    baseline_archive = zipfile.ZipFile(io.BytesIO(baseline_export.content))
    baseline_names = sorted(baseline_archive.namelist())
    assert baseline_names == [
        "Snapshot-Export-Lab/Baseline/helpers.py",
        "Snapshot-Export-Lab/Baseline/main.py",
    ]
    assert all(name.endswith(".py") for name in baseline_names)
    assert baseline_archive.read("Snapshot-Export-Lab/Baseline/helpers.py").decode() == "print('helper-v1')"
    baseline_archive.close()

    release_export = client.get(
        f"/projects/{project_id}/snapshots/{release_snapshot_id}/export",
        headers=owner_headers,
    )
    assert release_export.status_code == 200

    release_archive = zipfile.ZipFile(io.BytesIO(release_export.content))
    release_names = sorted(release_archive.namelist())
    assert release_names == [
        "Snapshot-Export-Lab/Release-Candidate/helpers.py",
        "Snapshot-Export-Lab/Release-Candidate/main.py",
        "Snapshot-Export-Lab/Release-Candidate/runner.py",
    ]
    assert all(name.endswith(".py") for name in release_names)
    assert release_archive.read("Snapshot-Export-Lab/Release-Candidate/helpers.py").decode() == "print('helper-v2')"
    assert release_archive.read("Snapshot-Export-Lab/Release-Candidate/runner.py").decode() == "print('runner-v1')"
    release_archive.close()

    client.close()
    _clear_realtime_file_state()


def test_snapshot_permissions_for_collaborator_and_viewer():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)
    collaborator_headers, _ = _register_user(client)
    outsider_headers, _ = _register_user(client)

    create_project = client.post(
        "/projects",
        json={"name": "Private Checkpoint Room", "description": "private", "is_public": False},
        headers=owner_headers,
    )
    assert create_project.status_code == 200
    project = create_project.json()
    project_id = project["id"]

    share_res = client.post(f"/projects/{project_id}/share", headers=owner_headers)
    assert share_res.status_code == 200
    token = share_res.json()["token"]

    join_res = client.post(f"/projects/access/{token}", headers=collaborator_headers)
    assert join_res.status_code == 200

    collab_snapshot = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "Collab Save"},
        headers=collaborator_headers,
    )
    assert collab_snapshot.status_code == 200
    snapshot_id = collab_snapshot.json()["id"]

    collaborator_export = client.get(
        f"/projects/{project_id}/snapshots/{snapshot_id}/export",
        headers=collaborator_headers,
    )
    assert collaborator_export.status_code == 200

    outsider_inspect = client.get(
        f"/projects/{project_id}/snapshots/{snapshot_id}/inspect",
        headers=outsider_headers,
    )
    assert outsider_inspect.status_code == 403

    outsider_list = client.get(f"/projects/{project_id}/snapshots", headers=outsider_headers)
    assert outsider_list.status_code == 403

    outsider_export = client.get(
        f"/projects/{project_id}/snapshots/{snapshot_id}/export",
        headers=outsider_headers,
    )
    assert outsider_export.status_code == 403

    outsider_create = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": "No Access"},
        headers=outsider_headers,
    )
    assert outsider_create.status_code == 403

    too_long_name = "x" * 121
    bad_name = client.post(
        f"/projects/{project_id}/snapshots",
        json={"name": too_long_name},
        headers=owner_headers,
    )
    assert bad_name.status_code == 400

    restore_by_owner = client.post(
        f"/projects/{project_id}/snapshots/{snapshot_id}/restore",
        headers=owner_headers,
    )
    assert restore_by_owner.status_code == 200

    client.close()
    _clear_realtime_file_state()


def test_restore_preserves_newer_file_operation_committed_before_cache_sync():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, owner = _register_user(client)

    created = client.post(
        "/projects",
        json={"name": "Queued Restore Edit", "description": "race", "is_public": False},
        headers=owner_headers,
    )
    assert created.status_code == 200
    project = created.json()
    main_file = _project_file_by_name(project, "main.py")
    assert main_file is not None

    baseline_content = "print('snapshot-baseline')"
    baseline = client.patch(
        f"/projects/{project['id']}/files/{main_file['id']}",
        json={"content": baseline_content},
        headers=owner_headers,
    )
    assert baseline.status_code == 200
    snapshot_response = client.post(
        f"/projects/{project['id']}/snapshots",
        json={"name": "Baseline"},
        headers=owner_headers,
    )
    assert snapshot_response.status_code == 200
    snapshot = snapshot_response.json()

    live_content = "print('before-restore')"
    mutated = client.patch(
        f"/projects/{project['id']}/files/{main_file['id']}",
        json={"content": live_content},
        headers=owner_headers,
    )
    assert mutated.status_code == 200

    identity_db = database_module.SessionLocal()
    try:
        project_row = identity_db.get(models.Project, project["id"])
        file_row = identity_db.get(models.ProjectFile, main_file["id"])
        project_public_id = project_row.public_id
        file_created_at = file_row.created_at
        live_rev = file_row.rev
    finally:
        identity_db.close()

    state = realtime_module._FileSyncState(
        project_id=project["id"],
        project_public_id=project_public_id,
        file_created_at=file_created_at,
        content=live_content,
        rev=live_rev,
        base_rev=live_rev,
    )
    realtime_module._file_states[main_file["id"]] = state
    emitted = []

    async def run_race():
        async def fake_emit(event, payload, room=None, skip_sid=None):
            emitted.append((event, payload, room, skip_sid))

        original_emit = realtime_module.sio.emit
        realtime_module.sio.emit = fake_emit
        restore_db = database_module.SessionLocal()
        # Hold the file lock so the restore commits but queues before syncing the cache.
        await realtime_module._file_locks.acquire(main_file["id"])
        holding_lock = True
        try:
            current_user = authenticated_user(restore_db, owner["id"])
            restore_task = asyncio.create_task(
                snapshots_module.restore_project_snapshot(
                    project["id"],
                    snapshot["id"],
                    schemas.ProjectSnapshotRestoreRequest(
                        create_safety_snapshot=False
                    ),
                    current_user,
                    restore_db,
                )
            )
            await asyncio.sleep(0)
            assert not restore_task.done()

            committed_db = database_module.SessionLocal()
            try:
                committed_file = committed_db.get(
                    models.ProjectFile,
                    main_file["id"],
                )
                assert committed_file.content == baseline_content
                newer_content = "print('queued-after-restore')"
                committed_file.content = newer_content
                committed_file.rev = live_rev + 1
                committed_db.commit()
            finally:
                committed_db.close()

            state.content = newer_content
            state.ops.append(
                realtime_module._FileOp(
                    op_id="queued-after-restore",
                    user_id=owner["id"],
                    changeset=[len(live_content), [0, newer_content]],
                )
            )
            state.rev = live_rev + 1

            realtime_module._file_locks.release(main_file["id"])
            holding_lock = False
            result = await restore_task
            assert result["status"] == "restored"
        finally:
            if holding_lock:
                realtime_module._file_locks.release(main_file["id"])
            restore_db.close()
            realtime_module.sio.emit = original_emit

    try:
        asyncio.run(run_race())

        verification_db = database_module.SessionLocal()
        try:
            persisted_file = verification_db.get(
                models.ProjectFile,
                main_file["id"],
            )
            assert persisted_file.content == "print('queued-after-restore')"
        finally:
            verification_db.close()

        synchronized_state = realtime_module._file_states[main_file["id"]]
        assert synchronized_state is state
        assert synchronized_state.content == "print('queued-after-restore')"
        assert synchronized_state.rev == live_rev + 1
        assert [op.op_id for op in synchronized_state.ops] == [
            "queued-after-restore"
        ]

        project_state_payload = next(
            payload
            for event, payload, _, _ in emitted
            if event == "project_state"
        )
        emitted_main = next(
            file_payload
            for file_payload in project_state_payload["files"]
            if file_payload["id"] == main_file["id"]
        )
        assert emitted_main["content"] == "print('queued-after-restore')"
        assert emitted_main["rev"] == live_rev + 1
    finally:
        client.close()
        _clear_realtime_file_state()


def test_project_deletion_generation_fences_file_cache():
    _clear_realtime_file_state()
    client = TestClient(app)
    owner_headers, _ = _register_user(client)

    created = client.post(
        "/projects",
        json={"name": "Cache Retirement", "description": "old", "is_public": False},
        headers=owner_headers,
    )
    assert created.status_code == 200
    old_project = created.json()
    old_file = _project_file_by_name(old_project, "main.py")
    assert old_file is not None

    identity_db = database_module.SessionLocal()
    try:
        old_project_row = identity_db.get(models.Project, old_project["id"])
        old_file_row = identity_db.get(models.ProjectFile, old_file["id"])
        old_project_public_id = old_project_row.public_id
        old_file_created_at = old_file_row.created_at
    finally:
        identity_db.close()

    stale_state = realtime_module._FileSyncState(
        project_id=old_project["id"],
        project_public_id=old_project_public_id,
        file_created_at=old_file_created_at,
        content=old_file["content"],
        rev=7,
        base_rev=7,
        ops=[
            realtime_module._FileOp(
                op_id="retired-operation",
                user_id=old_project["owner_id"],
                changeset=[len(old_file["content"])],
            )
        ],
    )
    realtime_module._file_states[old_file["id"]] = stale_state

    deleted = client.delete(
        f"/projects/{old_project['id']}",
        headers=owner_headers,
    )
    assert deleted.status_code == 200
    assert old_file["id"] not in realtime_module._file_states
    assert old_file["id"] not in realtime_module._file_locks

    replacement = client.post(
        "/projects",
        json={"name": "Cache Replacement", "description": "new", "is_public": False},
        headers=owner_headers,
    )
    assert replacement.status_code == 200
    replacement_project = replacement.json()
    replacement_file = _project_file_by_name(replacement_project, "main.py")
    assert replacement_file is not None
    assert replacement_project["id"] == old_project["id"]
    assert replacement_file["id"] == old_file["id"]
    assert replacement_file["content"] == stale_state.content

    # Simulate delayed eviction from another deletion path. Equal IDs and content
    # are insufficient to make this retired state authoritative.
    realtime_module._file_states[replacement_file["id"]] = stale_state

    state_db = database_module.SessionLocal()
    try:
        state = file_sync_module._ensure_file_state(
            state_db,
            replacement_project["id"],
            replacement_file["id"],
        )
        assert state is not None
        assert state is not stale_state
        assert state.project_public_id == replacement_project["public_id"]
        assert state.project_public_id != old_project_public_id
        assert state.file_created_at != old_file_created_at
        assert state.content == replacement_file["content"]
        assert state.rev == 0
        assert state.ops == []
    finally:
        state_db.close()

    client.close()
    _clear_realtime_file_state()
