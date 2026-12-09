import asyncio
import datetime as dt
import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["DATABASE_URL"] = "sqlite://"

from server import auth, models  # noqa: E402
from server.clock import utcnow  # noqa: E402
from server.database import Base  # noqa: E402
from server.main import app  # noqa: E402
import server.access as access_module  # noqa: E402
import server.database as database_module  # noqa: E402
import server.messaging as messaging_module  # noqa: E402
import server.project_sockets as project_sockets_module  # noqa: E402
import server.projects as projects_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402
from server.realtime_messaging import KeyedBroadcastCoalescer, PresenceManager, TypingManager  # noqa: E402
from auth_helpers import authenticated_user  # noqa: E402


engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
    future=True,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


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
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def create_user(db, username, is_admin=False):
    user = models.User(
        username=username,
        password_hash=auth.get_password_hash("password"),
        display_name=username.capitalize(),
        is_admin=is_admin,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def auth_headers(user):
    token = auth.create_user_access_token(user)
    return {"Authorization": f"Bearer {token}"}


def add_follow(db, follower_id, followed_id):
    db.add(models.Follow(follower_id=follower_id, followed_id=followed_id))
    db.commit()


def test_user_notifications_target_only_current_incarnation_room(
    client,
    db,
    monkeypatch,
):
    alice = create_user(db, "room-alice")
    original = create_user(db, "room-original")
    reused_id = original.id
    old_room = messaging_module._message_user_room_for_user(original)
    db.delete(original)
    db.commit()

    replacement = models.User(
        id=reused_id,
        username="room-replacement",
        password_hash=auth.get_password_hash("password"),
        display_name="Room Replacement",
    )
    db.add(replacement)
    db.commit()
    db.refresh(replacement)
    add_follow(db, alice.id, replacement.id)
    add_follow(db, replacement.id, alice.id)

    emitted = []

    def capture_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(messaging_module, "_emit_message_event", capture_emit)
    response = client.post(
        "/messages/conversation/start",
        json={
            "target_user_id": replacement.id,
            "initial_message": "new incarnation only",
        },
        headers=auth_headers(alice),
    )

    assert response.status_code == 200
    replacement_room = messaging_module._message_user_room_for_user(replacement)
    alice_room = messaging_module._message_user_room_for_user(alice)
    user_rooms = {
        room
        for _, _, room in emitted
        if isinstance(room, str) and room.startswith("user_")
    }
    assert user_rooms == {alice_room, replacement_room}
    assert old_room not in user_rooms


@pytest.mark.asyncio
async def test_stale_messaging_socket_cannot_emit_after_user_id_reuse(
    db,
    monkeypatch,
):
    original = create_user(db, "socket-original")
    partner = create_user(db, "socket-partner")
    reused_id = original.id
    old_incarnation = original.account_incarnation
    db.delete(original)
    db.commit()

    replacement = models.User(
        id=reused_id,
        username="socket-replacement",
        password_hash=auth.get_password_hash("password"),
        display_name="Socket Replacement",
    )
    db.add(replacement)
    db.flush()
    user_a_id, user_b_id = sorted((replacement.id, partner.id))
    conversation = models.Conversation(
        user_a_id=user_a_id,
        user_b_id=user_b_id,
        pair_key=f"{user_a_id}:{user_b_id}",
        requester_id=replacement.id,
        status="accepted",
    )
    db.add(conversation)
    db.commit()
    db.refresh(conversation)

    sid = "stale-message-sid"
    stale_session = {
        "user_id": reused_id,
        "account_incarnation": old_incarnation,
    }
    entered_rooms = []
    emitted = []

    async def enter_room(*args, **kwargs):
        entered_rooms.append((args, kwargs))

    async def emit(*args, **kwargs):
        emitted.append((args, kwargs))

    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(realtime_module.sio, "enter_room", enter_room)
    monkeypatch.setattr(realtime_module.sio, "emit", emit)
    realtime_module.message_presence.connect(reused_id, sid)

    try:
        for handler, payload in (
            (messaging_module.join_conversation, {"conversation_id": conversation.id}),
            (messaging_module.typing_start, {"conversation_id": conversation.id}),
            (messaging_module.typing_stop, {"conversation_id": conversation.id}),
            (messaging_module.presence_heartbeat, None),
        ):
            realtime_module.message_sid_info[sid] = dict(stale_session)
            if payload is None:
                await handler(sid)
            else:
                await handler(sid, payload)
            assert sid not in realtime_module.message_sid_info

        assert entered_rooms == []
        assert emitted == []
        db.expire_all()
        assert db.get(models.Presence, reused_id) is None
        presence = realtime_module.message_presence.get(reused_id)
        assert presence["sids"] == set()
        assert presence["status"] == "offline"
    finally:
        realtime_module.message_sid_info.pop(sid, None)
        realtime_module.message_presence.state.pop(reused_id, None)


@pytest.mark.asyncio
async def test_stale_messaging_disconnect_does_not_change_replacement_presence(
    db,
    monkeypatch,
):
    original = create_user(db, "disconnect-original")
    reused_id = original.id
    old_incarnation = original.account_incarnation
    db.delete(original)
    db.commit()

    replacement = models.User(
        id=reused_id,
        username="disconnect-replacement",
        password_hash=auth.get_password_hash("password"),
        display_name="Disconnect Replacement",
    )
    db.add(replacement)
    db.flush()
    db.add(
        models.Presence(
            user_id=reused_id,
            status="online",
            last_seen_at=utcnow(),
        )
    )
    db.commit()

    sid = "stale-disconnect-sid"
    realtime_module.message_sid_info[sid] = {
        "user_id": reused_id,
        "account_incarnation": old_incarnation,
    }
    realtime_module.message_presence.connect(reused_id, sid)
    broadcasts = []

    async def capture_presence_broadcast(user_id):
        broadcasts.append(user_id)

    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(messaging_module, "_broadcast_presence_update", capture_presence_broadcast)

    try:
        await messaging_module.disconnect_messages(sid)
        db.expire_all()
        stored_presence = db.get(models.Presence, reused_id)
        assert stored_presence.status == "online"
        assert broadcasts == []
        assert sid not in realtime_module.message_sid_info
    finally:
        realtime_module.message_sid_info.pop(sid, None)
        realtime_module.message_presence.state.pop(reused_id, None)


@pytest.mark.asyncio
async def test_messaging_disconnect_commit_failure_keeps_local_presence_reapable(
    db,
    monkeypatch,
):
    user = create_user(db, "disconnect-commit-failure")
    connected_at = utcnow()
    db.add(
        models.Presence(
            user_id=user.id,
            status="online",
            last_seen_at=connected_at,
        )
    )
    db.commit()

    sid = "disconnect-commit-failure-sid"
    session = {
        "user_id": user.id,
        "account_incarnation": user.account_incarnation,
    }
    realtime_module.message_sid_info[sid] = session
    realtime_module.message_presence.connect(user.id, sid, connected_at)
    broadcasts = []

    class CommitFailureSession:
        def __init__(self):
            self.inner = TestingSessionLocal()

        def __getattr__(self, name):
            return getattr(self.inner, name)

        def commit(self):
            raise RuntimeError("forced presence commit failure")

    async def capture_presence_broadcast(user_id):
        broadcasts.append(user_id)

    monkeypatch.setattr(database_module, "SessionLocal", CommitFailureSession)
    monkeypatch.setattr(messaging_module, "_broadcast_presence_update", capture_presence_broadcast)

    try:
        with pytest.raises(RuntimeError, match="forced presence commit failure"):
            await messaging_module.disconnect_messages(sid)

        assert realtime_module.message_sid_info.get(sid) is session
        presence = realtime_module.message_presence.get(user.id)
        assert presence["status"] == "online"
        assert presence["sids"] == {sid}
        assert presence["last_seen_at"] == connected_at
        assert broadcasts == []

        db.expire_all()
        stored_presence = db.get(models.Presence, user.id)
        assert stored_presence.status == "online"

        stale_at = connected_at + dt.timedelta(
            seconds=realtime_module.message_presence.stale_seconds + 1,
        )
        assert realtime_module.message_presence.reap_stale(stale_at) == [user.id]
    finally:
        realtime_module.message_sid_info.pop(sid, None)
        realtime_module.message_presence.state.pop(user.id, None)


@pytest.mark.asyncio
async def test_messaging_handshake_joins_only_token_incarnation_room(
    db,
    monkeypatch,
):
    original = create_user(db, "handshake-original")
    reused_id = original.id
    old_room = messaging_module._message_user_room_for_user(original)
    stale_token = auth.create_user_access_token(original)
    db.delete(original)
    db.commit()

    replacement = models.User(
        id=reused_id,
        username="handshake-replacement",
        password_hash=auth.get_password_hash("password"),
        display_name="Handshake Replacement",
    )
    db.add(replacement)
    db.commit()
    db.refresh(replacement)
    replacement_token = auth.create_user_access_token(replacement)
    replacement_room = messaging_module._message_user_room_for_user(replacement)
    entered_rooms = []

    async def enter_room(sid, room, namespace=None):
        entered_rooms.append((sid, room, namespace))

    async def skip_presence_broadcast(_user_id):
        return None

    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(realtime_module.sio, "enter_room", enter_room)
    monkeypatch.setattr(messaging_module, "_broadcast_presence_update", skip_presence_broadcast)

    try:
        assert not await messaging_module.connect_messages(
            "stale-handshake-sid",
            {},
            {"token": stale_token},
        )
        assert "stale-handshake-sid" not in realtime_module.message_sid_info
        assert await messaging_module.connect_messages(
            "replacement-handshake-sid",
            {},
            {"token": replacement_token},
        )
        assert entered_rooms == [
            (
                "replacement-handshake-sid",
                replacement_room,
                realtime_module.MESSAGING_NAMESPACE,
            )
        ]
        assert old_room != replacement_room
    finally:
        realtime_module.message_sid_info.pop("stale-handshake-sid", None)
        realtime_module.message_sid_info.pop("replacement-handshake-sid", None)
        realtime_module.message_presence.state.pop(reused_id, None)


@pytest.mark.asyncio
async def test_project_deletion_retires_realtime_state_before_id_reuse(
    db,
    monkeypatch,
):
    owner = create_user(db, "project-retirement-owner")
    project = models.Project(
        name="Retired Realtime Project",
        owner_id=owner.id,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    project_id = project.id
    project_room = f"project_{project_id}"

    editor_sid = "retired-project-editor"
    host_sid = "retired-project-host"
    pending_sid = "retired-project-pending"
    editor_session = {
        "user_id": owner.id,
        "account_incarnation": owner.account_incarnation,
        "project_id": project_id,
        "is_admin": False,
        "can_edit": True,
    }
    realtime_module._sid_info[editor_sid] = editor_session
    realtime_module.presence[project_id] = {
        editor_sid: {
            "user_id": owner.id,
            "account_incarnation": owner.account_incarnation,
            "name": owner.display_name,
        }
    }
    realtime_module.voice_rooms[project_id] = {
        editor_sid: {
            "sid": editor_sid,
            "user_id": owner.id,
            "user_name": owner.display_name,
        }
    }
    realtime_module._remote_hub_sessions[project_id] = realtime_module._RemoteHubSession(
        project_id=project_id,
        host_sid=host_sid,
        host_user_id=owner.id,
        host_user_name=owner.display_name,
        pending={
            (owner.id, owner.account_incarnation): realtime_module._RemoteHubAccessRequest(
                user_id=owner.id,
                account_incarnation=owner.account_incarnation,
                user_name=owner.display_name,
                sid=pending_sid,
            )
        },
    )

    closed_rooms = []
    disconnected_sids = []

    async def close_room(room, namespace=None):
        assert room == project_room
        assert namespace is None
        assert project_id in realtime_module._retiring_project_ids
        assert realtime_module._sid_info.get(editor_sid) is None
        assert project_id not in realtime_module.presence
        assert project_id not in realtime_module.voice_rooms
        assert project_id not in realtime_module._remote_hub_sessions
        assert db.get(models.Project, project_id) is project
        closed_rooms.append((room, namespace))

    async def disconnect_socket(sid, namespace=None, ignore_queue=False):
        disconnected_sids.append((sid, namespace, ignore_queue))

    monkeypatch.setattr(realtime_module.sio, "close_room", close_room)
    monkeypatch.setattr(realtime_module.sio, "disconnect", disconnect_socket)

    try:
        result = await projects_module.delete_project(
            project_id, authenticated_user(db, owner.id), db
        )
        assert result == {"status": "deleted"}
        assert closed_rooms == [(project_room, None)]
        assert {sid for sid, _, _ in disconnected_sids} == {
            editor_sid,
            host_sid,
            pending_sid,
        }
        assert project_id not in realtime_module._retiring_project_ids
        assert editor_sid not in realtime_module._sid_info
        assert project_id not in realtime_module.presence
        assert project_id not in realtime_module.voice_rooms
        assert project_id not in realtime_module._remote_hub_sessions

        replacement = models.Project(
            name="Replacement Realtime Project",
            owner_id=owner.id,
        )
        db.add(replacement)
        db.commit()
        db.refresh(replacement)
        assert replacement.id == project_id
        assert access_module._get_project_socket_session(editor_sid, project_id) is None
    finally:
        realtime_module._retiring_project_ids.discard(project_id)
        realtime_module._sid_info.pop(editor_sid, None)
        realtime_module.presence.pop(project_id, None)
        realtime_module.voice_rooms.pop(project_id, None)
        realtime_module._remote_hub_sessions.pop(project_id, None)


@pytest.mark.asyncio
async def test_project_socket_acceptance_revocation_cleans_session_presence_and_room(
    db,
    monkeypatch,
):
    user = create_user(db, "project-acceptance-revoked")
    project = models.Project(
        name="Revoked Project Acceptance",
        owner_id=user.id,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    token = auth.create_user_access_token(user)
    sid = "revoked-project-acceptance-sid"
    project_room = f"project_{project.id}"
    acceptance_paused = asyncio.Event()
    release_acceptance = asyncio.Event()
    active_rooms = set()
    left_rooms = []
    connect_task = None

    async def enter_room(room_sid, room, namespace=None, **_kwargs):
        active_rooms.add((room_sid, room, namespace))

    async def leave_room(room_sid, room, namespace=None, **_kwargs):
        active_rooms.discard((room_sid, room, namespace))
        left_rooms.append((room_sid, room, namespace))

    async def emit(event, _payload, room=None, namespace=None, **_kwargs):
        if event == "project_state" and room == sid:
            acceptance_paused.set()
            await release_acceptance.wait()

    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(realtime_module.sio, "enter_room", enter_room)
    monkeypatch.setattr(realtime_module.sio, "leave_room", leave_room)
    monkeypatch.setattr(realtime_module.sio, "emit", emit)

    try:
        connect_task = asyncio.create_task(
            project_sockets_module.connect(
                sid,
                {"QUERY_STRING": f"projectId={project.id}"},
                {"token": token},
            )
        )
        await asyncio.wait_for(acceptance_paused.wait(), timeout=2)

        assert realtime_module._sid_info[sid]["account_incarnation"] == user.account_incarnation
        assert sid in realtime_module.presence[project.id]
        assert active_rooms == {(sid, project_room, None)}

        project_sids, message_sids = access_module._revoke_user_socket_sessions(
            user.id,
            user.account_incarnation,
        )
        assert project_sids == [sid]
        assert message_sids == []

        release_acceptance.set()
        assert await asyncio.wait_for(connect_task, timeout=2) is False
        assert sid not in realtime_module._sid_info
        assert project.id not in realtime_module.presence
        assert active_rooms == set()
        assert left_rooms == [(sid, project_room, None)]
    finally:
        release_acceptance.set()
        if connect_task is not None and not connect_task.done():
            connect_task.cancel()
            await asyncio.gather(connect_task, return_exceptions=True)
        realtime_module._sid_info.pop(sid, None)
        realtime_module.presence.pop(project.id, None)
        realtime_module.project_presence_broadcaster.cancel(project.id)


@pytest.mark.asyncio
async def test_messaging_socket_acceptance_revocation_cleans_session_presence_and_room(
    db,
    monkeypatch,
):
    user = create_user(db, "message-acceptance-revoked")
    token = auth.create_user_access_token(user)
    sid = "revoked-message-acceptance-sid"
    user_room = messaging_module._message_user_room(user.id, user.account_incarnation)
    acceptance_paused = asyncio.Event()
    release_acceptance = asyncio.Event()
    active_rooms = set()
    left_rooms = []
    connect_task = None

    async def enter_room(room_sid, room, namespace=None, **_kwargs):
        active_rooms.add((room_sid, room, namespace))

    async def leave_room(room_sid, room, namespace=None, **_kwargs):
        active_rooms.discard((room_sid, room, namespace))
        left_rooms.append((room_sid, room, namespace))

    async def emit(event, _payload, room=None, namespace=None, **_kwargs):
        if event == "presence:update" and room == user_room:
            acceptance_paused.set()
            await release_acceptance.wait()

    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(realtime_module.sio, "enter_room", enter_room)
    monkeypatch.setattr(realtime_module.sio, "leave_room", leave_room)
    monkeypatch.setattr(realtime_module.sio, "emit", emit)

    try:
        connect_task = asyncio.create_task(
            messaging_module.connect_messages(sid, {}, {"token": token})
        )
        await asyncio.wait_for(acceptance_paused.wait(), timeout=2)

        assert realtime_module.message_sid_info[sid]["account_incarnation"] == user.account_incarnation
        assert sid in realtime_module.message_presence.get(user.id)["sids"]
        assert active_rooms == {
            (sid, user_room, realtime_module.MESSAGING_NAMESPACE),
        }
        db.expire_all()
        assert db.get(models.Presence, user.id).status == "online"

        project_sids, message_sids = access_module._revoke_user_socket_sessions(
            user.id,
            user.account_incarnation,
        )
        assert project_sids == []
        assert message_sids == [sid]

        release_acceptance.set()
        assert await asyncio.wait_for(connect_task, timeout=2) is False
        assert sid not in realtime_module.message_sid_info
        presence_entry = realtime_module.message_presence.get(user.id)
        assert presence_entry["sids"] == set()
        assert presence_entry["status"] == "offline"
        db.expire_all()
        assert db.get(models.Presence, user.id).status == "offline"
        assert active_rooms == set()
        assert left_rooms == [
            (sid, user_room, realtime_module.MESSAGING_NAMESPACE),
        ]
    finally:
        release_acceptance.set()
        if connect_task is not None and not connect_task.done():
            connect_task.cancel()
            await asyncio.gather(connect_task, return_exceptions=True)
        realtime_module.message_sid_info.pop(sid, None)
        realtime_module.message_presence.state.pop(user.id, None)


def test_mutual_follow_allows_immediate_dm(client, db):
    alice = create_user(db, "alice")
    bob = create_user(db, "bob")
    add_follow(db, alice.id, bob.id)
    add_follow(db, bob.id, alice.id)

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": bob.id, "initial_message": "hi"},
        headers=auth_headers(alice),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["conversation"]["status"] == "accepted"
    convo_id = data["conversation"]["id"]

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "second"},
        headers=auth_headers(alice),
    )
    assert res2.status_code == 200


def test_non_mutual_pending_and_single_message_limit(client, db):
    carol = create_user(db, "carol")
    dave = create_user(db, "dave")

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": dave.id, "initial_message": "hello"},
        headers=auth_headers(carol),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["conversation"]["status"] == "pending"
    convo_id = data["conversation"]["id"]

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "second"},
        headers=auth_headers(carol),
    )
    assert res2.status_code == 403


def test_accept_unlocks_sending(client, db):
    emma = create_user(db, "emma")
    frank = create_user(db, "frank")

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": frank.id, "initial_message": "request"},
        headers=auth_headers(emma),
    )
    convo_id = res.json()["conversation"]["id"]

    accept = client.post(
        f"/messages/conversation/{convo_id}/accept",
        headers=auth_headers(frank),
    )
    assert accept.status_code == 200
    assert accept.json()["conversation"]["status"] == "accepted"

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "now allowed"},
        headers=auth_headers(emma),
    )
    assert res2.status_code == 200


def test_decline_allows_future_request(client, db):
    gina = create_user(db, "gina")
    hank = create_user(db, "hank")

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": hank.id, "initial_message": "request"},
        headers=auth_headers(gina),
    )
    convo_id = res.json()["conversation"]["id"]

    decline = client.post(
        f"/messages/conversation/{convo_id}/decline",
        headers=auth_headers(hank),
    )
    assert decline.status_code == 200

    blocked_send = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "should fail"},
        headers=auth_headers(gina),
    )
    assert blocked_send.status_code in (403, 404)

    res2 = client.post(
        "/messages/conversation/start",
        json={"target_user_id": hank.id, "initial_message": "new request"},
        headers=auth_headers(gina),
    )
    assert res2.status_code == 200
    assert res2.json()["conversation"]["status"] == "pending"


def test_unfollow_does_not_disable_messaging(client, db):
    ivy = create_user(db, "ivy")
    jules = create_user(db, "jules")
    add_follow(db, ivy.id, jules.id)
    add_follow(db, jules.id, ivy.id)

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": jules.id, "initial_message": "start"},
        headers=auth_headers(ivy),
    )
    convo_id = res.json()["conversation"]["id"]

    unfollow = client.delete(
        f"/users/{jules.id}/follow",
        headers=auth_headers(ivy),
    )
    assert unfollow.status_code == 200

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "still ok"},
        headers=auth_headers(ivy),
    )
    assert res2.status_code == 200


def test_block_removes_follows_and_disables_messaging(client, db):
    kara = create_user(db, "kara")
    liam = create_user(db, "liam")
    add_follow(db, kara.id, liam.id)
    add_follow(db, liam.id, kara.id)

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": liam.id, "initial_message": "hello"},
        headers=auth_headers(kara),
    )
    convo_id = res.json()["conversation"]["id"]

    block = client.post(
        f"/users/{liam.id}/block",
        headers=auth_headers(kara),
    )
    assert block.status_code == 200

    follow_count = (
        db.query(models.Follow)
        .filter(
            models.Follow.follower_id.in_([kara.id, liam.id]),
            models.Follow.followed_id.in_([kara.id, liam.id]),
        )
        .count()
    )
    assert follow_count == 0

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "blocked"},
        headers=auth_headers(kara),
    )
    assert res2.status_code == 403

    res3 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "blocked"},
        headers=auth_headers(liam),
    )
    assert res3.status_code == 403


def test_unblock_restores_messaging_for_accepted_conversation(client, db):
    mia = create_user(db, "mia")
    noah = create_user(db, "noah")
    add_follow(db, mia.id, noah.id)
    add_follow(db, noah.id, mia.id)

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": noah.id, "initial_message": "hello"},
        headers=auth_headers(mia),
    )
    convo_id = res.json()["conversation"]["id"]

    client.post(f"/users/{noah.id}/block", headers=auth_headers(mia))
    unblock = client.post(f"/users/{noah.id}/unblock", headers=auth_headers(mia))
    assert unblock.status_code == 200

    res2 = client.post(
        f"/messages/conversation/{convo_id}/send",
        json={"body": "back again"},
        headers=auth_headers(mia),
    )
    assert res2.status_code == 200


def test_presence_manager_online_offline():
    manager = PresenceManager(stale_seconds=1)
    now = utcnow()
    assert manager.connect(1, "sid1", now=now) is True
    assert manager.get(1)["status"] == "online"

    later = now + dt.timedelta(seconds=5)
    assert manager.disconnect(1, "sid1", now=later) is True
    assert manager.get(1)["status"] == "offline"

    manager.connect(2, "sid2", now=now)
    stale = manager.reap_stale(now=now + dt.timedelta(seconds=5))
    assert 2 in stale


@pytest.mark.asyncio
async def test_typing_throttle_and_timeout():
    manager = TypingManager(throttle_seconds=1.0, timeout_seconds=0.05)
    assert manager.should_emit(1, "c1", now=0.0) is True
    manager.mark_emit(1, "c1", now=0.0)
    assert manager.should_emit(1, "c1", now=0.2) is False
    assert manager.should_emit(1, "c1", now=1.2) is True

    fired = {"value": False}

    async def emit_stop():
        fired["value"] = True

    await manager.schedule_timeout(1, "c1", emit_stop)
    await asyncio.sleep(0.1)
    assert fired["value"] is True


@pytest.mark.asyncio
async def test_broadcast_coalescer_collapses_bursts_and_keeps_trailing_updates():
    coalescer = KeyedBroadcastCoalescer(interval_seconds=0.01)
    calls = []
    first_emit_started = asyncio.Event()
    second_emit_finished = asyncio.Event()
    release_first_emit = asyncio.Event()

    async def emit():
        calls.append(len(calls) + 1)
        if len(calls) == 1:
            first_emit_started.set()
            await release_first_emit.wait()
        elif len(calls) == 2:
            second_emit_finished.set()

    task = None
    for _ in range(25):
        task = coalescer.schedule("project-1", emit)

    await asyncio.wait_for(first_emit_started.wait(), timeout=0.2)
    assert calls == [1]

    for _ in range(25):
        task = coalescer.schedule("project-1", emit)
    release_first_emit.set()

    await asyncio.wait_for(second_emit_finished.wait(), timeout=0.2)
    await asyncio.wait_for(task, timeout=0.2)
    assert calls == [1, 2]


@pytest.mark.asyncio
async def test_broadcast_coalescer_cancel_reschedule_keeps_replacement():
    coalescer = KeyedBroadcastCoalescer(interval_seconds=0.01)
    calls = []

    cancelled_task = coalescer.schedule("project-1", lambda: calls.append("cancelled"))
    await asyncio.sleep(0)
    coalescer.cancel("project-1")
    replacement_task = coalescer.schedule("project-1", lambda: calls.append("replacement"))

    await asyncio.gather(cancelled_task, replacement_task)
    assert calls == ["replacement"]


@pytest.mark.asyncio
async def test_broadcast_coalescer_contains_callback_failures():
    coalescer = KeyedBroadcastCoalescer(interval_seconds=0)

    async def fail():
        raise RuntimeError("temporary emit failure")

    task = coalescer.schedule("project-1", fail)
    await asyncio.wait_for(task, timeout=0.2)
    assert "project-1" not in coalescer._tasks


@pytest.mark.asyncio
async def test_presence_handlers_coalesce_and_normalize_room_broadcasts(monkeypatch):
    project_id = 913
    coalescer = KeyedBroadcastCoalescer(interval_seconds=0.01)
    emitted = []

    async def emit(event, payload, room=None, **_kwargs):
        emitted.append((event, payload, room))

    monkeypatch.setattr(project_sockets_module, "project_presence_broadcaster", coalescer)
    monkeypatch.setattr(realtime_module.sio, "emit", emit)
    realtime_module.presence[project_id] = {
        "sid-a": {
            "user_id": 1,
            "account_incarnation": "server-only-identity",
            "name": "Ada",
            "color": "#123456",
            "cursor": None,
            "block_presence": None,
            "avatar": None,
            "is_admin": False,
        }
    }

    try:
        for index in range(50):
            await project_sockets_module.blocks_presence(
                "sid-a",
                {
                    "projectId": project_id,
                    "presence": {
                        "documentId": 7,
                        "activeBlockId": f"block-{index}",
                        "selectedBlockIds": [f"block-{index}"],
                        "pointer": {"u": index / 100, "v": 0.5, "inside": True},
                        "ignored": "not rebroadcast",
                    },
                },
            )

        await asyncio.wait_for(coalescer._tasks[project_id], timeout=0.2)
        assert len(emitted) == 1
        event, payload, room = emitted[0]
        assert event == "presence"
        assert room == f"project_{project_id}"
        assert payload["users"][0]["block_presence"]["activeBlockId"] == "block-49"
        assert "ignored" not in payload["users"][0]["block_presence"]
        assert "account_incarnation" not in payload["users"][0]

        emitted.clear()
        await project_sockets_module.cursor(
            "sid-a",
            {
                "projectId": project_id,
                "cursor": {"from": 12, "to": 14, "fileId": 3},
            },
        )
        await asyncio.wait_for(coalescer._tasks[project_id], timeout=0.2)
        assert len(emitted) == 1
        assert emitted[0][1]["users"][0]["cursor"] == {
            "from": 12,
            "to": 14,
            "fileId": 3,
        }

        emitted.clear()
        previous_presence = realtime_module.presence[project_id]["sid-a"]["block_presence"]
        await project_sockets_module.blocks_presence(
            "sid-a",
            {
                "projectId": project_id,
                "presence": {
                    "documentId": 7,
                    "activeBlockId": "x" * (project_sockets_module.MAX_PRESENCE_EVENT_BYTES + 1),
                },
            },
        )
        assert project_id not in coalescer._tasks
        assert emitted == []
        assert realtime_module.presence[project_id]["sid-a"]["block_presence"] == previous_presence
    finally:
        coalescer.cancel(project_id)
        realtime_module.presence.pop(project_id, None)


def test_read_marks_do_not_broadcast(client, db, monkeypatch):
    oliver = create_user(db, "oliver")
    pia = create_user(db, "pia")
    add_follow(db, oliver.id, pia.id)
    add_follow(db, pia.id, oliver.id)

    res = client.post(
        "/messages/conversation/start",
        json={"target_user_id": pia.id, "initial_message": "hey"},
        headers=auth_headers(oliver),
    )
    convo_id = res.json()["conversation"]["id"]

    events = []

    def fake_emit(event, data, room=None):
        events.append((event, data, room))

    monkeypatch.setattr(messaging_module, "_emit_message_event", fake_emit)

    convo = client.get(
        f"/messages/conversation/{convo_id}",
        headers=auth_headers(pia),
    )
    assert convo.status_code == 200
    messages = convo.json()["messages"]
    assert messages[0]["read_at"] is not None
    assert not any(event[0] == "message:read" for event in events)
