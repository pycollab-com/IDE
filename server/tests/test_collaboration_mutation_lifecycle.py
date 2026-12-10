import asyncio
import os
import threading
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

os.environ["DATABASE_URL"] = (
    f"sqlite:////tmp/test_collaboration_mutation_lifecycle_{uuid.uuid4().hex}.db"
)

from server import models, schemas  # noqa: E402
from server.database import Base  # noqa: E402
import server.access as access_module  # noqa: E402
import server.accounts as accounts_module  # noqa: E402
import server.admin as admin_module  # noqa: E402
import server.database as database_module  # noqa: E402
import server.file_sync as file_sync_module  # noqa: E402
import server.project_tree as project_tree_module  # noqa: E402
import server.projects as projects_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402
import server.tasks as tasks_module  # noqa: E402
from auth_helpers import authenticated_user  # noqa: E402


@pytest.fixture(autouse=True)
def clear_realtime_mutation_state():
    realtime_module._sid_info.clear()
    realtime_module._file_states.clear()
    realtime_module._file_locks.clear()
    yield
    realtime_module._sid_info.clear()
    realtime_module._file_states.clear()
    realtime_module._file_locks.clear()


def _create_lifecycle_fixture(tmp_path, name, *, with_file=False, with_task=False):
    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / f'{name}.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )

    db = session_factory()
    try:
        owner = models.User(
            username=f"{name}-owner",
            password_hash="unused",
            display_name="Lifecycle Owner",
        )
        actor = models.User(
            username=f"{name}-actor",
            password_hash="unused",
            display_name="Lifecycle Actor",
        )
        db.add_all([owner, actor])
        db.flush()
        project = models.Project(
            name=f"{name} project",
            owner_id=owner.id,
            project_type="normal",
        )
        db.add(project)
        db.flush()
        db.add(
            models.ProjectCollaborator(
                project_id=project.id,
                user_id=actor.id,
                role="editor",
            )
        )

        project_file = None
        if with_file:
            project_file = models.ProjectFile(
                project_id=project.id,
                name="main.py",
                content="old",
            )
            db.add(project_file)

        project_task = None
        if with_task:
            project_task = models.ProjectTask(
                project_id=project.id,
                content="before",
                is_done=False,
                created_by_user_id=owner.id,
                created_by_name="Lifecycle Owner",
            )
            db.add(project_task)

        db.commit()
        return {
            "engine": lifecycle_engine,
            "session_factory": session_factory,
            "owner_id": owner.id,
            "actor_id": actor.id,
            "actor_incarnation": actor.account_incarnation,
            "project_id": project.id,
            "file_id": project_file.id if project_file else None,
            "task_id": project_task.id if project_task else None,
        }
    finally:
        db.close()


def _stamped_project_session(fixture):
    return {
        "user_id": fixture["actor_id"],
        "account_incarnation": fixture["actor_incarnation"],
        "is_admin": False,
        "project_id": fixture["project_id"],
        "can_edit": True,
        "name": "Lifecycle Actor",
    }


def _ban_actor(fixture):
    db = fixture["session_factory"]()
    try:
        actor = db.get(models.User, fixture["actor_id"])
        assert actor is not None
        admin_module._set_user_banned_state(db, actor, is_banned=True)
        db.commit()
    finally:
        db.close()


def _delete_actor(fixture):
    db = fixture["session_factory"]()
    try:
        actor = access_module._fence_user_for_deletion(db, fixture["actor_id"])
        assert actor is not None
        cleanup = accounts_module._delete_user_account(db, actor)
        db.commit()
        realtime_module._clear_user_block_cleanup_caches(cleanup)
    finally:
        db.close()


def _delete_and_reuse_actor(fixture):
    _delete_actor(fixture)
    db = fixture["session_factory"]()
    try:
        replacement = models.User(
            id=fixture["actor_id"],
            username=f"replacement-{uuid.uuid4().hex}",
            password_hash="unused",
            display_name="Replacement Actor",
        )
        db.add(replacement)
        db.flush()
        replacement_incarnation = replacement.account_incarnation
        db.add(
            models.ProjectCollaborator(
                project_id=fixture["project_id"],
                user_id=replacement.id,
                role="editor",
            )
        )
        db.commit()
        return replacement_incarnation
    finally:
        db.close()


def _run_lifecycle_action(fixture, action):
    if action == "ban":
        _ban_actor(fixture)
        return None
    if action == "delete_reuse":
        return _delete_and_reuse_actor(fixture)
    raise AssertionError(f"Unsupported lifecycle action: {action}")


def _detached_actor(fixture):
    db = fixture["session_factory"]()
    try:
        actor = authenticated_user(db, fixture["actor_id"])
        assert actor.account_incarnation == fixture["actor_incarnation"]
        db.expunge(actor)
        return actor
    finally:
        db.close()


async def _wait_until_queued_on(locks, key, holders=2):
    while locks.holders(key) < holders:
        await asyncio.sleep(0)


@pytest.mark.asyncio
@pytest.mark.parametrize("lifecycle_action", ["ban", "delete_reuse"])
async def test_queued_file_operation_stops_after_actor_revocation(
    tmp_path,
    monkeypatch,
    lifecycle_action,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        f"queued-file-{lifecycle_action}",
        with_file=True,
    )
    session = _stamped_project_session(fixture)
    realtime_module._sid_info["stale-file-sid"] = session
    emitted = []

    async def fake_emit(event, payload=None, **kwargs):
        emitted.append((event, payload, kwargs))

    monkeypatch.setattr(database_module, "SessionLocal", fixture["session_factory"])
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    state_db = fixture["session_factory"]()
    try:
        state = file_sync_module._ensure_file_state(
            state_db,
            fixture["project_id"],
            fixture["file_id"],
        )
        assert state is not None
    finally:
        state_db.close()

    # Hold the file's lock so the operation queues behind it.
    await realtime_module._file_locks.acquire(fixture["file_id"])
    operation = asyncio.create_task(
        file_sync_module.file_op(
            "stale-file-sid",
            {
                "projectId": fixture["project_id"],
                "fileId": fixture["file_id"],
                "baseRev": 0,
                "changeset": [[3, "new"]],
                "opId": f"queued-file-{lifecycle_action}",
            },
        )
    )
    await asyncio.wait_for(_wait_until_queued_on(realtime_module._file_locks, fixture["file_id"]), timeout=2)

    replacement_incarnation = _run_lifecycle_action(fixture, lifecycle_action)
    if replacement_incarnation is not None:
        assert replacement_incarnation != fixture["actor_incarnation"]
    assert realtime_module._sid_info["stale-file-sid"] is session

    realtime_module._file_locks.release(fixture["file_id"])
    await asyncio.wait_for(operation, timeout=5)

    verify_db = fixture["session_factory"]()
    try:
        persisted = verify_db.get(models.ProjectFile, fixture["file_id"])
        assert persisted is not None
        assert persisted.content == "old"
    finally:
        verify_db.close()

    state = realtime_module._file_states[fixture["file_id"]]
    assert state.content == "old"
    assert state.rev == 0
    assert state.ops == []
    assert emitted == []
    fixture["engine"].dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("lifecycle_action", ["ban", "delete_reuse"])
async def test_queued_file_resync_stops_after_actor_revocation(
    tmp_path,
    monkeypatch,
    lifecycle_action,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        f"queued-file-resync-{lifecycle_action}",
        with_file=True,
    )
    session = _stamped_project_session(fixture)
    realtime_module._sid_info["stale-file-resync-sid"] = session
    emitted = []

    async def fake_emit(event, payload=None, **kwargs):
        emitted.append((event, payload, kwargs))

    monkeypatch.setattr(database_module, "SessionLocal", fixture["session_factory"])
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    state_db = fixture["session_factory"]()
    try:
        state = file_sync_module._ensure_file_state(
            state_db,
            fixture["project_id"],
            fixture["file_id"],
        )
        assert state is not None
    finally:
        state_db.close()

    # Hold the file's lock so the operation queues behind it.
    await realtime_module._file_locks.acquire(fixture["file_id"])
    operation = asyncio.create_task(
        file_sync_module.file_op(
            "stale-file-resync-sid",
            {
                "projectId": fixture["project_id"],
                "fileId": fixture["file_id"],
                "baseRev": 0,
                "changeset": [[3, "ignored"]],
                "opId": f"queued-file-resync-{lifecycle_action}",
            },
        )
    )
    await asyncio.wait_for(_wait_until_queued_on(realtime_module._file_locks, fixture["file_id"]), timeout=2)

    update_db = fixture["session_factory"]()
    try:
        project_file = update_db.get(models.ProjectFile, fixture["file_id"])
        assert project_file is not None
        project_file.content = "current-secret"
        update_db.commit()
    finally:
        update_db.close()
    state.content = "current-secret"
    state.rev = 1
    state.base_rev = 1

    replacement_incarnation = _run_lifecycle_action(fixture, lifecycle_action)
    if replacement_incarnation is not None:
        assert replacement_incarnation != fixture["actor_incarnation"]

    realtime_module._file_locks.release(fixture["file_id"])
    await asyncio.wait_for(operation, timeout=5)

    assert emitted == []
    fixture["engine"].dispose()


@pytest.mark.asyncio
async def test_file_resync_revalidates_after_rejection_commit(
    tmp_path,
    monkeypatch,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        "post-commit-file-resync",
        with_file=True,
    )
    session = _stamped_project_session(fixture)
    sid = "post-commit-file-resync-sid"
    realtime_module._sid_info[sid] = session
    emitted = []
    revoked = False

    async def fake_emit(event, payload=None, **kwargs):
        emitted.append((event, payload, kwargs))

    raw_session_factory = fixture["session_factory"]

    def revoking_session_factory():
        nonlocal revoked
        db = raw_session_factory()
        original_commit = db.commit

        def commit_and_revoke():
            nonlocal revoked
            original_commit()
            if not revoked:
                revoked = True
                _ban_actor(fixture)
                project_sids, message_sids = access_module._revoke_user_socket_sessions(
                    fixture["actor_id"],
                    fixture["actor_incarnation"],
                )
                assert project_sids == [sid]
                assert message_sids == []

        db.commit = commit_and_revoke
        return db

    monkeypatch.setattr(database_module, "SessionLocal", revoking_session_factory)
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    state_db = raw_session_factory()
    try:
        state = file_sync_module._ensure_file_state(
            state_db,
            fixture["project_id"],
            fixture["file_id"],
        )
        assert state is not None
    finally:
        state_db.close()
    state.content = "current-secret"
    state.rev = 1
    state.base_rev = 1

    await file_sync_module.file_op(
        sid,
        {
            "projectId": fixture["project_id"],
            "fileId": fixture["file_id"],
            "baseRev": 0,
            "changeset": [[3, "ignored"]],
            "opId": "post-commit-file-resync",
        },
    )

    assert revoked
    assert session["is_banned"] is True
    assert session["can_edit"] is False
    assert emitted == []
    fixture["engine"].dispose()


@pytest.mark.asyncio
async def test_http_file_commit_failure_keeps_authoritative_cache(
    tmp_path,
    monkeypatch,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        "http-file-commit-failure",
        with_file=True,
    )
    actor = _detached_actor(fixture)
    db = fixture["session_factory"]()
    try:
        state = file_sync_module._ensure_file_state(
            db,
            fixture["project_id"],
            fixture["file_id"],
        )
        assert state is not None
        assert state.content == "old"
        assert state.rev == 0

        def fail_commit():
            raise RuntimeError("forced commit failure")

        monkeypatch.setattr(db, "commit", fail_commit)
        with pytest.raises(RuntimeError, match="forced commit failure"):
            await project_tree_module.update_file(
                fixture["project_id"],
                fixture["file_id"],
                schemas.FileUpdate(content="phantom"),
                actor,
                db,
            )
    finally:
        db.rollback()
        db.close()

    verify_db = fixture["session_factory"]()
    try:
        persisted = verify_db.get(models.ProjectFile, fixture["file_id"])
        assert persisted is not None
        assert persisted.content == "old"
    finally:
        verify_db.close()
    assert state.content == "old"
    assert state.rev == 0
    assert state.ops == []
    fixture["engine"].dispose()


def test_file_operation_holds_lifecycle_fence_through_commit(tmp_path, monkeypatch):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        "operation-first-file",
        with_file=True,
    )
    realtime_module._sid_info["operation-first-file-sid"] = _stamped_project_session(fixture)
    emitted = []
    operation_fenced = threading.Event()
    release_operation = threading.Event()
    deletion_started = threading.Event()
    deletion_finished = threading.Event()
    thread_errors = []
    original_fence = access_module._fence_socket_session_lifecycle

    async def fake_emit(event, payload=None, **kwargs):
        emitted.append((event, payload, kwargs))

    def pause_after_fence(db, session):
        allowed = original_fence(db, session)
        if allowed and session.get("user_id") == fixture["actor_id"]:
            operation_fenced.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing file operation")
        return allowed

    monkeypatch.setattr(database_module, "SessionLocal", fixture["session_factory"])
    monkeypatch.setattr(file_sync_module, "_fence_socket_session_lifecycle", pause_after_fence)
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    def run_operation():
        try:
            asyncio.run(
                file_sync_module.file_op(
                    "operation-first-file-sid",
                    {
                        "projectId": fixture["project_id"],
                        "fileId": fixture["file_id"],
                        "baseRev": 0,
                        "changeset": [[3, "new"]],
                        "opId": "operation-first-file",
                    },
                )
            )
        except Exception as exc:  # pragma: no cover - asserted below
            thread_errors.append(exc)

    def delete_actor():
        deletion_started.set()
        try:
            _delete_actor(fixture)
        except Exception as exc:  # pragma: no cover - asserted below
            thread_errors.append(exc)
        finally:
            deletion_finished.set()

    operation_thread = threading.Thread(target=run_operation)
    deletion_thread = threading.Thread(target=delete_actor)
    operation_thread.start()
    assert operation_fenced.wait(timeout=2)
    deletion_thread.start()
    assert deletion_started.wait(timeout=1)
    assert not deletion_finished.wait(timeout=0.1)
    release_operation.set()
    operation_thread.join(timeout=5)
    deletion_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert not deletion_thread.is_alive()
        assert thread_errors == []
        verify_db = fixture["session_factory"]()
        try:
            persisted = verify_db.get(models.ProjectFile, fixture["file_id"])
            assert persisted is not None
            assert persisted.content == "new"
            assert verify_db.get(models.User, fixture["actor_id"]) is None
        finally:
            verify_db.close()
        assert realtime_module._file_states[fixture["file_id"]].content == "new"
        assert [event for event, *_ in emitted] == ["file_op", "op_ack"]
    finally:
        fixture["engine"].dispose()


@pytest.mark.parametrize(
    ("lifecycle_action", "expected_status"),
    [("ban", 403), ("delete_reuse", 401)],
)
def test_http_project_mutation_stops_after_actor_revocation(
    tmp_path,
    monkeypatch,
    lifecycle_action,
    expected_status,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        f"stale-http-project-{lifecycle_action}",
    )
    actor = _detached_actor(fixture)
    operation_entered = threading.Event()
    release_operation = threading.Event()
    operation_errors = []
    original_access_fence = access_module._fence_project_mutation_access

    def pause_before_access_fence(db, project_ref, user, *, require_write=True):
        if user.id == fixture["actor_id"]:
            operation_entered.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing stale HTTP mutation")
        return original_access_fence(
            db,
            project_ref,
            user,
            require_write=require_write,
        )

    monkeypatch.setattr(
        projects_module,
        "_fence_project_mutation_access",
        pause_before_access_fence,
    )

    def run_operation():
        operation_db = fixture["session_factory"]()
        try:
            projects_module.update_project(
                fixture["project_id"],
                schemas.ProjectCreate(name="after revocation"),
                current_user=actor,
                db=operation_db,
            )
        except Exception as exc:  # pragma: no cover - asserted below
            operation_errors.append(exc)
        finally:
            operation_db.close()

    operation_thread = threading.Thread(target=run_operation)
    operation_thread.start()
    assert operation_entered.wait(timeout=2)
    replacement_incarnation = _run_lifecycle_action(
        fixture,
        lifecycle_action,
    )
    if replacement_incarnation is not None:
        assert replacement_incarnation != fixture["actor_incarnation"]
    release_operation.set()
    operation_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert len(operation_errors) == 1
        assert isinstance(operation_errors[0], HTTPException)
        assert operation_errors[0].status_code == expected_status
        verify_db = fixture["session_factory"]()
        try:
            project = verify_db.get(models.Project, fixture["project_id"])
            assert project is not None
            assert project.name != "after revocation"
        finally:
            verify_db.close()
    finally:
        fixture["engine"].dispose()


def test_http_project_mutation_holds_lifecycle_fence_through_commit(
    tmp_path,
    monkeypatch,
):
    fixture = _create_lifecycle_fixture(
        tmp_path,
        "operation-first-http-project",
        with_task=True,
    )
    actor = _detached_actor(fixture)
    emitted = []
    operation_fenced = threading.Event()
    release_operation = threading.Event()
    deletion_started = threading.Event()
    deletion_finished = threading.Event()
    thread_errors = []
    original_access_fence = access_module._fence_project_mutation_access

    async def fake_emit(event, payload=None, **kwargs):
        emitted.append((event, payload, kwargs))

    def pause_after_access_fence(db, project_ref, user, *, require_write=True):
        result = original_access_fence(
            db,
            project_ref,
            user,
            require_write=require_write,
        )
        if user.id == fixture["actor_id"]:
            operation_fenced.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing fenced HTTP mutation")
        return result

    monkeypatch.setattr(
        tasks_module,
        "_fence_project_mutation_access",
        pause_after_access_fence,
    )
    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    def run_operation():
        operation_db = fixture["session_factory"]()
        try:
            asyncio.run(
                tasks_module.delete_project_task(
                    fixture["project_id"],
                    fixture["task_id"],
                    current_user=actor,
                    db=operation_db,
                )
            )
        except Exception as exc:  # pragma: no cover - asserted below
            thread_errors.append(exc)
        finally:
            operation_db.close()

    def delete_actor():
        deletion_started.set()
        try:
            _delete_actor(fixture)
        except Exception as exc:  # pragma: no cover - asserted below
            thread_errors.append(exc)
        finally:
            deletion_finished.set()

    operation_thread = threading.Thread(target=run_operation)
    deletion_thread = threading.Thread(target=delete_actor)
    operation_thread.start()
    assert operation_fenced.wait(timeout=2)
    deletion_thread.start()
    assert deletion_started.wait(timeout=1)
    assert not deletion_finished.wait(timeout=0.1)
    release_operation.set()
    operation_thread.join(timeout=5)
    deletion_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert not deletion_thread.is_alive()
        assert thread_errors == []
        verify_db = fixture["session_factory"]()
        try:
            assert verify_db.get(models.ProjectTask, fixture["task_id"]) is None
            assert verify_db.get(models.User, fixture["actor_id"]) is None
        finally:
            verify_db.close()
        assert [event for event, *_ in emitted] == ["task_deleted"]
    finally:
        fixture["engine"].dispose()


def test_admin_forced_project_does_not_transfer_after_target_id_reuse(
    tmp_path,
    monkeypatch,
):
    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / 'admin-target-reuse.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )
    setup_db = session_factory()
    try:
        target = models.User(
            username="forced-project-target",
            password_hash="unused",
            display_name="Original Target",
        )
        admin = models.User(
            username="forced-project-admin",
            password_hash="unused",
            display_name="Forced Project Admin",
            is_admin=True,
        )
        setup_db.add_all([target, admin])
        setup_db.commit()
        target_id = target.id
        target_aid = target.account_incarnation
        admin_id = admin.id
        assert target_id < admin_id
        admin = authenticated_user(setup_db, admin_id)
        setup_db.expunge(admin)
    finally:
        setup_db.close()

    target_fence_entered = threading.Event()
    release_target_fence = threading.Event()
    operation_errors = []
    original_user_fence = access_module._fence_user_lifecycle

    def pause_before_target_fence(
        db,
        user_id,
        *,
        require_active,
        account_incarnation=None,
    ):
        if user_id == target_id and account_incarnation == target_aid:
            target_fence_entered.set()
            if not release_target_fence.wait(timeout=3):
                raise RuntimeError("timed out releasing admin target fence")
        return original_user_fence(
            db,
            user_id,
            require_active=require_active,
            account_incarnation=account_incarnation,
        )

    monkeypatch.setattr(access_module, "_fence_user_lifecycle", pause_before_target_fence)

    def run_operation():
        operation_db = session_factory()
        try:
            admin_module.admin_create_project_for_user(
                target_id,
                schemas.ProjectCreate(name="must not transfer"),
                current_user=admin,
                db=operation_db,
            )
        except Exception as exc:  # pragma: no cover - asserted below
            operation_errors.append(exc)
        finally:
            operation_db.close()

    operation_thread = threading.Thread(target=run_operation)
    operation_thread.start()
    assert target_fence_entered.wait(timeout=2)

    deletion_db = session_factory()
    try:
        current_target = access_module._fence_user_for_deletion(deletion_db, target_id)
        assert current_target is not None
        cleanup = accounts_module._delete_user_account(deletion_db, current_target)
        deletion_db.commit()
        realtime_module._clear_user_block_cleanup_caches(cleanup)
    finally:
        deletion_db.close()

    replacement_db = session_factory()
    try:
        replacement = models.User(
            id=target_id,
            username="forced-project-replacement",
            password_hash="unused",
            display_name="Replacement Target",
        )
        replacement_db.add(replacement)
        replacement_db.commit()
        replacement_aid = replacement.account_incarnation
    finally:
        replacement_db.close()
    assert replacement_aid != target_aid

    release_target_fence.set()
    operation_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert len(operation_errors) == 1
        assert isinstance(operation_errors[0], HTTPException)
        assert operation_errors[0].status_code == 403
        verify_db = session_factory()
        try:
            projects = (
                verify_db.query(models.Project)
                .filter(models.Project.owner_id == target_id)
                .all()
            )
            assert projects == []
        finally:
            verify_db.close()
    finally:
        lifecycle_engine.dispose()
