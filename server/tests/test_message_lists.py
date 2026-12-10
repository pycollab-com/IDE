import datetime as dt
import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from server import auth, models
from server.clock import utcnow
from server.database import Base
from server.main import app
from server.messaging import _pair_key
import server.database as database_module
import server.messaging as messaging_module
import server.realtime as realtime_module

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool, future=True)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
statements = []
event.listen(engine, "before_cursor_execute", lambda *args, **kwargs: statements.append(args[2]))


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
    app.dependency_overrides[auth.get_db] = lambda: db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def _user(db, **fields):
    user = models.User(username=f"lists-{uuid.uuid4().hex[:10]}", password_hash="unused", display_name="Lists", **fields)
    db.add(user)
    db.commit()
    return user


def _conversation(db, me, other, *, status="accepted", requester=None, minutes_ago=0, unread=0):
    user_a_id, user_b_id, pair_key = _pair_key(me.id, other.id)
    at = utcnow() - dt.timedelta(minutes=minutes_ago)
    convo = models.Conversation(
        user_a_id=user_a_id,
        user_b_id=user_b_id,
        pair_key=pair_key,
        requester_id=(requester or me).id,
        status=status,
        last_message_at=at,
        last_message_preview="hello",
    )
    db.add(convo)
    db.flush()
    for _ in range(unread):
        db.add(models.Message(conversation_id=convo.id, sender_id=other.id, body="hi", created_at=at))
    db.add(models.Message(conversation_id=convo.id, sender_id=me.id, body="read", created_at=at, read_at=at))
    db.commit()
    return convo


def _headers(user):
    return {"Authorization": f"Bearer {auth.create_user_access_token(user)}"}


def test_inbox_lists_newest_first_with_unread_counts_and_presence(client, db):
    me, older, newer = _user(db), _user(db), _user(db)
    older_convo = _conversation(db, me, older, minutes_ago=10, unread=2)
    newer_convo = _conversation(db, me, newer, minutes_ago=1)
    db.add(models.Presence(user_id=older.id, status="online", last_seen_at=utcnow()))
    db.commit()

    inbox = client.get("/messages/inbox", headers=_headers(me)).json()

    assert [entry["conversation"]["id"] for entry in inbox] == [newer_convo.id, older_convo.id]
    assert [entry["unread_count"] for entry in inbox] == [0, 2]
    assert [entry["online_status"] for entry in inbox] == [None, "online"]
    assert inbox[1]["other_user"]["id"] == older.id


def test_inbox_hides_incoming_requests_banned_partners_and_partners_who_blocked_me(client, db):
    me, requester, banned, blocker, sent_to = _user(db), _user(db), _user(db, is_banned=True), _user(db), _user(db)
    _conversation(db, me, requester, status="pending", requester=requester)
    _conversation(db, me, banned)
    _conversation(db, me, blocker)
    sent = _conversation(db, me, sent_to, status="pending", requester=me)
    db.add(models.Block(blocker_id=blocker.id, blocked_id=me.id))
    db.commit()

    inbox = client.get("/messages/inbox", headers=_headers(me)).json()

    assert [entry["conversation"]["id"] for entry in inbox] == [sent.id]
    assert inbox[0]["is_request_sent"] is True


def test_inbox_keeps_partners_i_blocked_without_unread_counts(client, db):
    me, blocked = _user(db), _user(db)
    _conversation(db, me, blocked, unread=3)
    db.add(models.Block(blocker_id=me.id, blocked_id=blocked.id))
    db.commit()

    [entry] = client.get("/messages/inbox", headers=_headers(me)).json()

    assert entry["block_state"] == "blocked_by_me"
    assert entry["unread_count"] == 0


def test_requests_list_incoming_requests_from_unblocked_visible_users(client, db):
    me, asker, blocked, banned = _user(db), _user(db), _user(db), _user(db, is_banned=True)
    wanted = _conversation(db, me, asker, status="pending", requester=asker)
    _conversation(db, me, blocked, status="pending", requester=blocked)
    _conversation(db, me, banned, status="pending", requester=banned)
    _conversation(db, me, _user(db), status="pending", requester=me)
    db.add(models.Block(blocker_id=me.id, blocked_id=blocked.id))
    db.commit()

    requests = client.get("/messages/requests", headers=_headers(me)).json()

    assert [entry["conversation"]["id"] for entry in requests] == [wanted.id]
    assert requests[0]["preview_message"] == "hello"


def test_inbox_query_count_does_not_grow_with_conversations(client, db):
    me = _user(db)

    def inbox_statements():
        statements.clear()
        assert client.get("/messages/inbox", headers=_headers(me)).status_code == 200
        return len(statements)

    _conversation(db, me, _user(db), unread=1)
    one = inbox_statements()
    for _ in range(10):
        _conversation(db, me, _user(db), unread=1)

    assert inbox_statements() == one


def test_opening_a_conversation_marks_the_partners_messages_read(client, db):
    me, other = _user(db), _user(db)
    convo = _conversation(db, me, other, unread=3)

    detail = client.get(f"/messages/conversation/{convo.id}", headers=_headers(me)).json()

    assert detail["unread_count"] == 0
    assert detail["can_send"] is True
    assert len(detail["messages"]) == 4
    assert all(message["read_at"] for message in detail["messages"])
    db.expire_all()
    assert db.query(models.Message).filter(models.Message.read_at.is_(None)).count() == 0


def test_a_pending_request_can_be_sent_only_by_its_requester_before_any_message(client, db):
    me, other = _user(db), _user(db)
    user_a_id, user_b_id, pair_key = _pair_key(me.id, other.id)
    convo = models.Conversation(user_a_id=user_a_id, user_b_id=user_b_id, pair_key=pair_key, requester_id=me.id, status="pending")
    db.add(convo)
    db.commit()

    assert client.get(f"/messages/conversation/{convo.id}", headers=_headers(me)).json()["can_send"] is True
    assert client.get(f"/messages/conversation/{convo.id}", headers=_headers(other)).json()["can_send"] is False


def test_conversation_query_count_does_not_grow_with_messages(client, db):
    me, other = _user(db), _user(db)
    convo = _conversation(db, me, other, unread=1)

    def conversation_statements():
        statements.clear()
        assert client.get(f"/messages/conversation/{convo.id}", headers=_headers(me)).status_code == 200
        return len(statements)

    conversation_statements()
    few = conversation_statements()
    for _ in range(20):
        db.add(models.Message(conversation_id=convo.id, sender_id=other.id, body="more", created_at=utcnow()))
    db.commit()
    conversation_statements()

    assert conversation_statements() == few


@pytest.mark.asyncio
async def test_presence_heartbeat_writes_only_when_the_status_changes(db, monkeypatch):
    user = _user(db)
    sid = "heartbeat-sid"
    monkeypatch.setattr(database_module, "SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(realtime_module.sio, "emit", AsyncMock())
    realtime_module.message_sid_info[sid] = {"user_id": user.id, "account_incarnation": user.account_incarnation}
    try:
        await messaging_module.presence_heartbeat(sid)
        db.expire_all()
        assert db.get(models.Presence, user.id).status == "online"

        statements.clear()
        await messaging_module.presence_heartbeat(sid)
        assert statements == []
    finally:
        realtime_module.message_sid_info.pop(sid, None)
        realtime_module.message_presence.state.pop(user.id, None)
