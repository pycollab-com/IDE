import asyncio
import os

import pytest

os.environ["DATABASE_URL"] = "sqlite://"

import server.project_sockets as project_sockets_module  # noqa: E402
import server.realtime as realtime_module  # noqa: E402
import server.access as access_module  # noqa: E402


@pytest.fixture(autouse=True)
def allow_project_access(monkeypatch):
    # These tests exercise the handlers' own logic with fictional users and
    # projects; database authorization is covered by the access/lifecycle tests.
    monkeypatch.setattr(access_module, "_user_can_edit_project", lambda *_args: True)
    monkeypatch.setattr(access_module, "_user_can_access_project", lambda *_args: True)


@pytest.fixture(autouse=True)
def clean_sid_info():
    """Reset _sid_info between tests."""
    original = realtime_module._sid_info.copy()
    yield
    realtime_module._sid_info.clear()
    realtime_module._sid_info.update(original)


@pytest.mark.asyncio
async def test_session_chat_broadcasts_to_room(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_alice"] = {
        "user_id": 1,
        "account_incarnation": f"acct-{1}",
        "is_admin": False,
        "project_id": 42,
        "can_edit": True,
        "name": "Alice",
    }

    await project_sockets_module.session_chat("sid_alice", {"projectId": 42, "message": "hello team"})

    assert len(emitted) == 1
    event, data, room = emitted[0]
    assert event == "session_chat"
    assert data["userId"] == 1
    assert data["userName"] == "Alice"
    assert data["message"] == "hello team"
    assert data["projectId"] == 42
    assert "timestamp" in data
    assert room == "project_42"


@pytest.mark.asyncio
async def test_session_chat_rejects_unknown_sid(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    # sid not in _sid_info
    await project_sockets_module.session_chat("unknown_sid", {"projectId": 1, "message": "hi"})
    assert len(emitted) == 0


@pytest.mark.asyncio
async def test_session_chat_rejects_wrong_project(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_bob"] = {
        "user_id": 2,
        "account_incarnation": f"acct-{2}",
        "is_admin": False,
        "project_id": 10,
        "can_edit": True,
        "name": "Bob",
    }

    # Wrong project_id
    await project_sockets_module.session_chat("sid_bob", {"projectId": 99, "message": "hi"})
    assert len(emitted) == 0


@pytest.mark.asyncio
async def test_session_chat_rejects_empty_message(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_carol"] = {
        "user_id": 3,
        "account_incarnation": f"acct-{3}",
        "is_admin": False,
        "project_id": 5,
        "can_edit": True,
        "name": "Carol",
    }

    await project_sockets_module.session_chat("sid_carol", {"projectId": 5, "message": "   "})
    assert len(emitted) == 0


@pytest.mark.asyncio
async def test_session_chat_rejects_too_long_message(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_dave"] = {
        "user_id": 4,
        "account_incarnation": f"acct-{4}",
        "is_admin": False,
        "project_id": 7,
        "can_edit": True,
        "name": "Dave",
    }

    long_msg = "x" * 501
    await project_sockets_module.session_chat("sid_dave", {"projectId": 7, "message": long_msg})
    assert len(emitted) == 0


@pytest.mark.asyncio
async def test_session_chat_rejects_invalid_data(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_eve"] = {
        "user_id": 5,
        "account_incarnation": f"acct-{5}",
        "is_admin": False,
        "project_id": 1,
        "can_edit": True,
        "name": "Eve",
    }

    # Non-dict data
    await project_sockets_module.session_chat("sid_eve", "not a dict")
    assert len(emitted) == 0

    # Missing message field
    await project_sockets_module.session_chat("sid_eve", {"projectId": 1})
    assert len(emitted) == 0

    # Non-string message
    await project_sockets_module.session_chat("sid_eve", {"projectId": 1, "message": 12345})
    assert len(emitted) == 0


@pytest.mark.asyncio
async def test_session_chat_strips_whitespace(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_fay"] = {
        "user_id": 6,
        "account_incarnation": f"acct-{6}",
        "is_admin": False,
        "project_id": 3,
        "can_edit": True,
        "name": "Fay",
    }

    await project_sockets_module.session_chat("sid_fay", {"projectId": 3, "message": "  hi there  "})
    assert len(emitted) == 1
    assert emitted[0][1]["message"] == "hi there"


@pytest.mark.asyncio
async def test_session_chat_rejects_banned_session(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None):
        emitted.append((event, data, room))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_banned"] = {
        "user_id": 7,
        "account_incarnation": f"acct-{7}",
        "is_admin": False,
        "project_id": 9,
        "can_edit": False,
        "is_banned": True,
        "name": "Banned",
    }

    await project_sockets_module.session_chat("sid_banned", {"projectId": 9, "message": "should not send"})
    assert emitted == []
