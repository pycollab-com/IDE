import os
import threading

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import create_engine, or_
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from unittest.mock import AsyncMock

os.environ["DATABASE_URL"] = "sqlite://"

from server import auth, models  # noqa: E402
from server.database import Base  # noqa: E402
from server.main import app  # noqa: E402
import server.access as access_module  # noqa: E402
import server.accounts as accounts_module  # noqa: E402
import server.admin as admin_module  # noqa: E402
import server.messaging as messaging_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402


engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
    future=True,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


@pytest.fixture(autouse=True)
def clear_socket_sessions():

    realtime_module._sid_info.clear()
    realtime_module.message_sid_info.clear()
    realtime_module.message_presence.state.clear()
    yield
    realtime_module._sid_info.clear()
    realtime_module.message_sid_info.clear()
    realtime_module.message_presence.state.clear()


@pytest.fixture
def db():
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client(db):
    def override_get_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[auth.get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _create_user(db, username: str, is_admin: bool = False):
    user = models.User(
        username=username,
        display_name=username.title(),
        password_hash=auth.get_password_hash("pw"),
        is_admin=is_admin,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _auth_header(user: models.User):
    token = auth.create_user_access_token(user)
    return {"Authorization": f"Bearer {token}"}


def _seed_user_graph(db, target: models.User, other: models.User):
    owned_project = models.Project(name="owned", owner_id=target.id, description="x")
    db.add(owned_project)
    db.commit()
    db.refresh(owned_project)

    db.add(models.ProjectFile(project_id=owned_project.id, name="main.py", content="print('x')"))
    db.add(models.ProjectCollaborator(project_id=owned_project.id, user_id=other.id, role="editor"))

    other_project = models.Project(name="other-owned", owner_id=other.id, description="y")
    db.add(other_project)
    db.commit()
    db.refresh(other_project)
    db.add(models.ProjectCollaborator(project_id=other_project.id, user_id=target.id, role="editor"))

    db.add(models.Follow(follower_id=target.id, followed_id=other.id))
    db.add(models.Follow(follower_id=other.id, followed_id=target.id))
    db.add(models.Block(blocker_id=target.id, blocked_id=other.id))

    convo = models.Conversation(
        user_a_id=min(target.id, other.id),
        user_b_id=max(target.id, other.id),
        pair_key=f"{min(target.id, other.id)}:{max(target.id, other.id)}",
        requester_id=target.id,
        status="accepted",
    )
    db.add(convo)
    db.commit()
    db.refresh(convo)
    db.add(models.Message(conversation_id=convo.id, sender_id=target.id, body="hello"))

    db.add(models.Presence(user_id=target.id, status="online"))
    db.add(
        models.UserCredential(
            user_id=target.id,
            credential_id=b"cred-id",
            public_key=b"pk",
            sign_count=1,
            device_name="test-device",
        )
    )
    db.commit()


def test_admin_users_page_returns_account_details(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    other = _create_user(db, "other")
    _seed_user_graph(db, target, other)

    res = client.get("/admin/api/users", headers=_auth_header(admin), params={"q": "targ"})
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    assert body["counts"] == {"all": 3, "members": 2, "admins": 1, "banned": 0}
    row = body["items"][0]
    assert row["username"] == "target"
    assert row["project_count"] == 1
    assert row["online"] is True
    assert row["passkeys"] == 1


def test_admin_project_pages_show_metadata_only(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    other = _create_user(db, "other")
    _seed_user_graph(db, target, other)

    page = client.get("/admin/api/projects", headers=_auth_header(admin), params={"sort": "files-desc"})
    assert page.status_code == 200
    first = page.json()["items"][0]
    assert first["name"] == "owned"
    assert first["file_count"] == 1
    assert first["collaborator_count"] == 1

    detail = client.get(f"/admin/api/projects/{first['id']}", headers=_auth_header(admin))
    assert detail.status_code == 200
    assert "files" not in detail.json()
    assert "main.py" not in detail.text
    assert [c["username"] for c in detail.json()["collaborators"]] == ["other"]


def test_admin_api_is_hidden_from_non_admins(client, db):
    member = _create_user(db, "member")
    for path in ("/admin/api/users", "/admin/api/projects", "/admin/api/analytics/overview"):
        assert client.get(path, headers=_auth_header(member)).status_code == 404


def test_admin_can_promote_and_demote_members(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")

    promote = client.patch(
        f"/admin/api/users/{target.id}",
        headers=_auth_header(admin),
        json={"is_admin": True},
    )
    assert promote.status_code == 200
    assert promote.json()["is_admin"] is True
    db.refresh(target)
    assert target.is_admin is True

    demote = client.patch(
        f"/admin/api/users/{target.id}",
        headers=_auth_header(admin),
        json={"is_admin": False},
    )
    assert demote.status_code == 200
    assert demote.json()["is_admin"] is False


def test_admin_cannot_change_own_admin_status(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    res = client.patch(
        f"/admin/api/users/{admin.id}",
        headers=_auth_header(admin),
        json={"is_admin": False},
    )
    assert res.status_code == 400
    db.refresh(admin)
    assert admin.is_admin is True


def test_admin_force_project_is_recorded_as_admin_action(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    owner = _create_user(db, "owner")

    res_project = client.post(
        "/admin/api/force/project",
        headers=_auth_header(admin),
        params={"user_id": owner.id},
        json={"name": "  seeded  ", "description": "seeded project", "is_public": False, "project_type": "spike"},
    )
    assert res_project.status_code == 200
    body = res_project.json()
    assert body["name"] == "seeded"
    assert body["owner_id"] == owner.id
    action = db.query(models.AnalyticsEvent).filter(models.AnalyticsEvent.name == "admin_action").one()
    assert action.user_id == admin.id
    assert '"action":"create_project"' in action.props


def test_force_follow_no_longer_exists(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    res = client.post("/admin/api/force/follow", headers=_auth_header(admin), params={"follower_id": 1, "followed_id": 2})
    assert res.status_code in {404, 405}


def test_admins_cannot_read_or_change_private_projects(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    owner = _create_user(db, "owner")
    project = models.Project(name="secret", owner_id=owner.id, is_public=False)
    db.add(project)
    db.commit()
    db.add(models.ProjectFile(project_id=project.id, name="main.py", content="print('secret')"))
    db.commit()

    assert client.get(f"/projects/{project.id}", headers=_auth_header(admin)).status_code == 403
    for path in (f"/admin/api/projects/{project.id}", f"/projects/{project.id}/files"):
        assert "print('secret')" not in client.get(path, headers=_auth_header(admin)).text
    assert client.patch(f"/projects/{project.id}/visibility", headers=_auth_header(admin)).status_code == 403
    db.refresh(project)
    assert project.is_public is False

    # Moderation still works: the project shows up in the admin list and can be deleted.
    listed = client.get("/admin/api/projects", headers=_auth_header(admin)).json()
    assert [entry["id"] for entry in listed["items"]] == [project.id]
    assert client.delete(f"/admin/api/projects/{project.id}", headers=_auth_header(admin)).status_code == 200


def test_admins_cannot_take_over_accounts(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    original_hash = target.password_hash

    impersonate = client.post(f"/admin/api/impersonate/{target.id}", headers=_auth_header(admin))
    assert "access_token" not in impersonate.text
    res = client.patch(
        f"/admin/api/users/{target.id}",
        headers=_auth_header(admin),
        json={"password": "attacker-chosen-password"},
    )
    assert res.status_code == 200
    db.refresh(target)
    assert target.password_hash == original_hash


def test_tokens_minted_by_removed_impersonation_are_rejected(db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    token = jwt.encode(
        {
            "sub": str(target.id),
            auth.ACCOUNT_INCARNATION_CLAIM: target.account_incarnation,
            auth.TOKEN_VERSION_CLAIM: 0,
            "impersonator_id": admin.id,
            "impersonator_aid": admin.account_incarnation,
        },
        auth.SECRET_KEY,
        algorithm=auth.ALGORITHM,
    )
    with pytest.raises(HTTPException) as exc_info:
        auth.get_current_user(token=token, db=db)
    assert exc_info.value.status_code == 401


def test_admin_api_namespace_supports_mutation_actions(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    follower = _create_user(db, "follower")
    target = _create_user(db, "target")

    res_project = client.post(
        "/admin/api/force/project",
        headers=_auth_header(admin),
        params={"user_id": follower.id},
        json={"name": "admin-api-project", "description": "seeded project", "is_public": False},
    )
    assert res_project.status_code == 200
    assert res_project.json()["owner_id"] == follower.id

    res_delete = client.delete(f"/admin/api/users/{target.id}", headers=_auth_header(admin))
    assert res_delete.status_code == 200
    assert db.query(models.User).filter(models.User.id == target.id).first() is None


def test_stale_access_token_does_not_authenticate_reused_user_id(db):
    original = _create_user(db, "original")
    original_id = original.id
    original_incarnation = original.account_incarnation
    stale_token = auth.create_user_access_token(original)

    db.delete(original)
    db.commit()
    replacement = models.User(
        id=original_id,
        username="replacement",
        display_name="Replacement",
        password_hash=auth.get_password_hash("pw"),
    )
    db.add(replacement)
    db.commit()
    db.refresh(replacement)

    assert replacement.account_incarnation != original_incarnation
    with pytest.raises(HTTPException) as exc_info:
        auth.get_current_user(token=stale_token, db=db)
    assert exc_info.value.status_code == 401
    assert auth.get_optional_user(token=stale_token, db=db) is None


def test_socket_revocation_targets_only_matching_account_incarnation():

    user_id = 77
    old_incarnation = models.generate_account_incarnation()
    replacement_incarnation = models.generate_account_incarnation()
    realtime_module._sid_info["old-project-sid"] = {
        "user_id": user_id,
        "account_incarnation": old_incarnation,
        "can_edit": True,
    }
    realtime_module._sid_info["replacement-project-sid"] = {
        "user_id": user_id,
        "account_incarnation": replacement_incarnation,
        "can_edit": True,
    }
    realtime_module.message_sid_info["old-message-sid"] = {
        "user_id": user_id,
        "account_incarnation": old_incarnation,
    }
    realtime_module.message_sid_info["replacement-message-sid"] = {
        "user_id": user_id,
        "account_incarnation": replacement_incarnation,
    }
    realtime_module.message_presence.connect(user_id, "old-message-sid")
    realtime_module.message_presence.connect(user_id, "replacement-message-sid")

    project_sids, message_sids = access_module._revoke_user_socket_sessions(
        user_id,
        old_incarnation,
    )

    assert project_sids == ["old-project-sid"]
    assert message_sids == ["old-message-sid"]
    assert realtime_module._sid_info["old-project-sid"]["can_edit"] is False
    assert realtime_module._sid_info["old-project-sid"]["is_banned"] is True
    assert realtime_module._sid_info["replacement-project-sid"]["can_edit"] is True
    assert "is_banned" not in realtime_module._sid_info["replacement-project-sid"]
    assert "old-message-sid" not in realtime_module.message_sid_info
    assert "replacement-message-sid" in realtime_module.message_sid_info
    presence = realtime_module.message_presence.get(user_id)
    assert presence["sids"] == {"replacement-message-sid"}
    assert presence["status"] == "online"


def test_operation_first_lifecycle_fence_completes_before_ban(tmp_path):

    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / 'operation-first-ban.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    lifecycle_session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    setup_db = lifecycle_session_factory()
    try:
        admin = models.User(
            username="operation-first-admin",
            display_name="Operation First Admin",
            password_hash="unused",
            is_admin=True,
        )
        actor = models.User(
            username="operation-first-actor",
            display_name="Operation First Actor",
            password_hash="unused",
        )
        setup_db.add_all([admin, actor])
        setup_db.commit()
        admin_id = admin.id
        actor_id = actor.id
        actor_incarnation = actor.account_incarnation
    finally:
        setup_db.close()

    operation_fenced = threading.Event()
    release_operation = threading.Event()
    ban_finished = threading.Event()
    errors = []

    def run_operation():
        operation_db = lifecycle_session_factory()
        try:
            if not access_module._fence_user_lifecycle(
                operation_db,
                actor_id,
                require_active=True,
                account_incarnation=actor_incarnation,
            ):
                raise RuntimeError("active actor failed to acquire lifecycle fence")
            operation_fenced.set()
            if not release_operation.wait(timeout=3):
                raise RuntimeError("timed out releasing operation lifecycle fence")
            operation_db.commit()
        except Exception as exc:  # pragma: no cover - asserted through errors
            errors.append(exc)
        finally:
            operation_db.close()

    def run_ban():
        ban_db = lifecycle_session_factory()
        try:
            current_admin = ban_db.get(models.User, admin_id)
            # As authentication hands it to the route.
            current_admin.authenticated_token_version = current_admin.token_version
            requesting_admin, target = access_module._fence_admin_user_mutation(
                ban_db,
                current_admin,
                actor_id,
            )
            if requesting_admin is None or target is None:
                raise RuntimeError("ban lifecycle fence lost an existing user")
            admin_module._set_user_banned_state(ban_db, target, is_banned=True)
            ban_db.commit()
        except Exception as exc:  # pragma: no cover - asserted through errors
            errors.append(exc)
        finally:
            ban_db.close()
            ban_finished.set()

    operation_thread = threading.Thread(target=run_operation)
    ban_thread = threading.Thread(target=run_ban)
    operation_thread.start()
    assert operation_fenced.wait(timeout=2)
    ban_thread.start()
    assert not ban_finished.wait(timeout=0.1)
    release_operation.set()
    operation_thread.join(timeout=5)
    ban_thread.join(timeout=5)

    try:
        assert not operation_thread.is_alive()
        assert not ban_thread.is_alive()
        assert errors == []
        verify_db = lifecycle_session_factory()
        try:
            assert verify_db.get(models.User, actor_id).is_banned is True
        finally:
            verify_db.close()
    finally:
        release_operation.set()
        lifecycle_engine.dispose()


def test_ban_first_lifecycle_fence_rejects_later_operation(tmp_path):

    lifecycle_engine = create_engine(
        f"sqlite:///{tmp_path / 'ban-first-operation.db'}",
        connect_args={"check_same_thread": False, "timeout": 5},
        future=True,
    )
    lifecycle_session_factory = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=lifecycle_engine,
        future=True,
    )
    Base.metadata.create_all(bind=lifecycle_engine)
    setup_db = lifecycle_session_factory()
    try:
        admin = models.User(
            username="ban-first-admin",
            display_name="Ban First Admin",
            password_hash="unused",
            is_admin=True,
        )
        actor = models.User(
            username="ban-first-actor",
            display_name="Ban First Actor",
            password_hash="unused",
        )
        setup_db.add_all([admin, actor])
        setup_db.commit()
        admin_id = admin.id
        actor_id = actor.id
        actor_incarnation = actor.account_incarnation
    finally:
        setup_db.close()

    ban_fenced = threading.Event()
    release_ban = threading.Event()
    operation_finished = threading.Event()
    operation_results = []
    errors = []

    def run_ban():
        ban_db = lifecycle_session_factory()
        try:
            current_admin = ban_db.get(models.User, admin_id)
            # As authentication hands it to the route.
            current_admin.authenticated_token_version = current_admin.token_version
            requesting_admin, target = access_module._fence_admin_user_mutation(
                ban_db,
                current_admin,
                actor_id,
            )
            if requesting_admin is None or target is None:
                raise RuntimeError("ban lifecycle fence lost an existing user")
            admin_module._set_user_banned_state(ban_db, target, is_banned=True)
            ban_fenced.set()
            if not release_ban.wait(timeout=3):
                raise RuntimeError("timed out releasing ban lifecycle fence")
            ban_db.commit()
        except Exception as exc:  # pragma: no cover - asserted through errors
            errors.append(exc)
        finally:
            ban_db.close()

    def run_operation():
        operation_db = lifecycle_session_factory()
        try:
            operation_results.append(
                access_module._fence_user_lifecycle(
                    operation_db,
                    actor_id,
                    require_active=True,
                    account_incarnation=actor_incarnation,
                )
            )
            operation_db.commit()
        except Exception as exc:  # pragma: no cover - asserted through errors
            errors.append(exc)
        finally:
            operation_db.close()
            operation_finished.set()

    ban_thread = threading.Thread(target=run_ban)
    operation_thread = threading.Thread(target=run_operation)
    ban_thread.start()
    assert ban_fenced.wait(timeout=2)
    operation_thread.start()
    assert not operation_finished.wait(timeout=0.1)
    release_ban.set()
    ban_thread.join(timeout=5)
    operation_thread.join(timeout=5)

    try:
        assert not ban_thread.is_alive()
        assert not operation_thread.is_alive()
        assert errors == []
        assert operation_results == [False]
    finally:
        release_ban.set()
        lifecycle_engine.dispose()


def test_admin_delete_user_cleans_related_rows(client, db, monkeypatch):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    other = _create_user(db, "other")
    _seed_user_graph(db, target, other)


    project_sid = "admin-delete-project-sid"
    message_sid = "admin-delete-message-sid"
    realtime_module._sid_info[project_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
        "is_admin": False,
        "project_id": 123,
        "can_edit": True,
        "name": "Target",
    }
    realtime_module.message_sid_info[message_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
    }
    realtime_module.message_presence.connect(target.id, message_sid)
    disconnect_mock = AsyncMock(
        side_effect=RuntimeError("simulated disconnect failure")
    )
    monkeypatch.setattr(realtime_module.sio, "disconnect", disconnect_mock)

    res = client.delete(f"/admin/api/users/{target.id}", headers=_auth_header(admin))
    assert res.status_code == 200
    assert access_module._get_project_socket_session(
        project_sid,
        123,
        require_edit=True,
    ) is None
    assert message_sid not in realtime_module.message_sid_info
    message_presence = realtime_module.message_presence.get(target.id)
    assert message_presence["sids"] == set()
    assert message_presence["status"] == "offline"
    disconnect_mock.assert_any_call(project_sid)
    disconnect_mock.assert_any_call(
        message_sid,
        namespace=realtime_module.MESSAGING_NAMESPACE,
    )

    assert db.query(models.User).filter(models.User.id == target.id).first() is None
    assert (
        db.query(models.Follow)
        .filter(or_(models.Follow.follower_id == target.id, models.Follow.followed_id == target.id))
        .count()
        == 0
    )
    assert (
        db.query(models.Block)
        .filter(or_(models.Block.blocker_id == target.id, models.Block.blocked_id == target.id))
        .count()
        == 0
    )
    assert (
        db.query(models.ProjectCollaborator)
        .filter(models.ProjectCollaborator.user_id == target.id)
        .count()
        == 0
    )
    assert (
        db.query(models.Conversation)
        .filter(or_(models.Conversation.user_a_id == target.id, models.Conversation.user_b_id == target.id))
        .count()
        == 0
    )
    assert db.query(models.Message).filter(models.Message.sender_id == target.id).count() == 0
    assert db.query(models.Presence).filter(models.Presence.user_id == target.id).count() == 0
    assert db.query(models.UserCredential).filter(models.UserCredential.user_id == target.id).count() == 0


def test_failed_admin_delete_revokes_and_disconnects_sockets(
    client,
    db,
    monkeypatch,
):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")


    project_sid = "failed-delete-project-sid"
    message_sid = "failed-delete-message-sid"
    realtime_module._sid_info[project_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
        "is_admin": False,
        "project_id": 789,
        "can_edit": True,
        "name": "Target",
    }
    realtime_module.message_sid_info[message_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
    }
    realtime_module.message_presence.connect(target.id, message_sid)
    disconnect_mock = AsyncMock()
    monkeypatch.setattr(realtime_module.sio, "disconnect", disconnect_mock)

    def fail_delete(*_args, **_kwargs):
        raise RuntimeError("simulated account deletion failure")

    monkeypatch.setattr(accounts_module, "_delete_user_account", fail_delete)

    with pytest.raises(RuntimeError, match="simulated account deletion failure"):
        client.delete(
            f"/admin/api/users/{target.id}",
            headers=_auth_header(admin),
        )

    assert db.get(models.User, target.id) is not None
    assert access_module._get_project_socket_session(
        project_sid,
        789,
        require_edit=True,
    ) is None
    assert message_sid not in realtime_module.message_sid_info
    message_presence = realtime_module.message_presence.get(target.id)
    assert message_presence["sids"] == set()
    assert message_presence["status"] == "offline"
    # The account survived, so its clients reconnect and authenticate again.
    disconnect_mock.assert_any_await(project_sid)
    disconnect_mock.assert_any_await(message_sid, namespace=messaging_module.MESSAGING_NAMESPACE)


def test_delete_me_cleans_related_rows(client, db, monkeypatch):
    target = _create_user(db, "deleteme")
    other = _create_user(db, "other")
    _seed_user_graph(db, target, other)


    project_sid = "self-delete-project-sid"
    message_sid = "self-delete-message-sid"
    realtime_module._sid_info[project_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
        "is_admin": False,
        "project_id": 456,
        "can_edit": True,
        "name": "Target",
    }
    realtime_module.message_sid_info[message_sid] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
    }
    realtime_module.message_presence.connect(target.id, message_sid)
    disconnect_mock = AsyncMock(
        side_effect=RuntimeError("simulated disconnect failure")
    )
    monkeypatch.setattr(realtime_module.sio, "disconnect", disconnect_mock)

    res = client.delete("/users/me", headers=_auth_header(target))
    assert res.status_code == 200
    assert access_module._get_project_socket_session(
        project_sid,
        456,
        require_edit=True,
    ) is None
    assert message_sid not in realtime_module.message_sid_info
    message_presence = realtime_module.message_presence.get(target.id)
    assert message_presence["sids"] == set()
    assert message_presence["status"] == "offline"
    disconnect_mock.assert_any_call(project_sid)
    disconnect_mock.assert_any_call(
        message_sid,
        namespace=realtime_module.MESSAGING_NAMESPACE,
    )
    assert db.query(models.User).filter(models.User.id == target.id).first() is None
    assert (
        db.query(models.Follow)
        .filter(or_(models.Follow.follower_id == target.id, models.Follow.followed_id == target.id))
        .count()
        == 0
    )
    assert (
        db.query(models.Block)
        .filter(or_(models.Block.blocker_id == target.id, models.Block.blocked_id == target.id))
        .count()
        == 0
    )
    assert (
        db.query(models.ProjectCollaborator)
        .filter(models.ProjectCollaborator.user_id == target.id)
        .count()
        == 0
    )
    assert (
        db.query(models.Conversation)
        .filter(or_(models.Conversation.user_a_id == target.id, models.Conversation.user_b_id == target.id))
        .count()
        == 0
    )
    assert db.query(models.Message).filter(models.Message.sender_id == target.id).count() == 0
    assert db.query(models.Presence).filter(models.Presence.user_id == target.id).count() == 0
    assert db.query(models.UserCredential).filter(models.UserCredential.user_id == target.id).count() == 0


def test_admin_can_ban_and_unban_user_without_deleting_data(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    project = models.Project(name="public-project", owner_id=target.id, is_public=True, share_pin="abc123")
    db.add(project)
    db.commit()
    db.refresh(project)

    ban_res = client.post(f"/admin/api/users/{target.id}/ban", headers=_auth_header(admin))
    assert ban_res.status_code == 200
    db.refresh(target)
    db.refresh(project)
    assert target.is_banned is True
    assert project.is_public is False
    assert project.share_pin is None

    protected_res = client.get("/projects", headers=_auth_header(target))
    assert protected_res.status_code == 403
    assert "banned" in protected_res.json()["detail"].lower()

    unban_res = client.post(f"/admin/api/users/{target.id}/unban", headers=_auth_header(admin))
    assert unban_res.status_code == 200
    db.refresh(target)
    assert target.is_banned is False
    assert db.query(models.Project).filter(models.Project.id == project.id).first() is not None


def test_banned_user_can_log_in_but_cannot_access_authenticated_routes(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")

    ban_res = client.post(f"/admin/api/users/{target.id}/ban", headers=_auth_header(admin))
    assert ban_res.status_code == 200

    login_res = client.post("/auth/login", data={"username": "target", "password": "pw"})
    assert login_res.status_code == 200
    login_payload = login_res.json()
    assert login_payload["user"]["is_banned"] is True

    me_res = client.get(
        "/users/me",
        headers={"Authorization": f"Bearer {login_payload['access_token']}"},
    )
    assert me_res.status_code == 403
    assert "support@pycollab.com" in me_res.json()["detail"]

    profile_res = client.get(f"/users/{target.id}")
    assert profile_res.status_code == 404


def test_banned_users_are_hidden_from_search_and_public_projects(client, db):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")
    visible = _create_user(db, "visible")
    db.add(models.Project(name="banned-public", owner_id=target.id, is_public=True))
    db.add(models.Project(name="visible-public", owner_id=visible.id, is_public=True))
    db.commit()

    ban_res = client.post(f"/admin/api/users/{target.id}/ban", headers=_auth_header(admin))
    assert ban_res.status_code == 200

    search_res = client.get("/users/search", params={"q": "tar"})
    assert search_res.status_code == 200
    assert search_res.json() == []

    explore_res = client.get("/projects/explore/all")
    assert explore_res.status_code == 200
    project_names = [project["name"] for project in explore_res.json()]
    assert "banned-public" not in project_names
    assert "visible-public" in project_names


def test_banning_disconnects_active_socket_sessions(client, db, monkeypatch):
    admin = _create_user(db, "admin", is_admin=True)
    target = _create_user(db, "target")


    realtime_module._sid_info["project_sid"] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
        "is_admin": False,
        "project_id": 123,
        "can_edit": True,
        "name": "Target",
    }
    realtime_module.message_sid_info["message_sid"] = {
        "user_id": target.id,
        "account_incarnation": target.account_incarnation,
    }
    realtime_module.message_presence.connect(target.id, "message_sid")

    disconnect_mock = AsyncMock()
    monkeypatch.setattr(realtime_module.sio, "disconnect", disconnect_mock)

    res = client.post(f"/admin/api/users/{target.id}/ban", headers=_auth_header(admin))
    assert res.status_code == 200
    assert realtime_module._sid_info["project_sid"]["can_edit"] is False
    assert realtime_module._sid_info["project_sid"]["is_banned"] is True
    message_presence = realtime_module.message_presence.get(target.id)
    assert message_presence["sids"] == set()
    assert message_presence["status"] == "offline"
    disconnect_mock.assert_any_call("project_sid")
    disconnect_mock.assert_any_call("message_sid", namespace=realtime_module.MESSAGING_NAMESPACE)


def test_projects_endpoint_excludes_projects_owned_by_banned_users(client, db):
    owner = _create_user(db, "owner")
    banned_owner = _create_user(db, "bannedowner")

    visible_project = models.Project(name="visible", owner_id=owner.id, description="x")
    banned_project = models.Project(name="hidden", owner_id=banned_owner.id, description="y")
    db.add(visible_project)
    db.add(banned_project)
    db.commit()
    db.refresh(visible_project)
    db.refresh(banned_project)

    db.add(models.ProjectCollaborator(project_id=visible_project.id, user_id=owner.id, role="editor"))
    db.add(models.ProjectCollaborator(project_id=banned_project.id, user_id=owner.id, role="editor"))
    banned_owner.is_banned = True
    db.commit()

    res = client.get("/projects", headers=_auth_header(owner))
    assert res.status_code == 200
    names = [project["name"] for project in res.json()]
    assert "visible" in names
    assert "hidden" not in names
