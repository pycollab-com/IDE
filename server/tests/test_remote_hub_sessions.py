import os

import pytest

os.environ["DATABASE_URL"] = "sqlite://"

import server.realtime as realtime_module  # noqa: E402
import server.access as access_module  # noqa: E402
import server.remote_hub as remote_hub_module  # noqa: E402


@pytest.fixture(autouse=True)
def allow_project_access(monkeypatch):
    # These tests exercise the handlers' own logic with fictional users and
    # projects; database authorization is covered by the access/lifecycle tests.
    monkeypatch.setattr(access_module, "_user_can_edit_project", lambda *_args: True)
    monkeypatch.setattr(access_module, "_user_can_access_project", lambda *_args: True)


@pytest.fixture(autouse=True)
def clean_remote_hub_state():
    original_sid_info = realtime_module._sid_info.copy()
    original_sessions = realtime_module._remote_hub_sessions.copy()
    yield
    realtime_module._sid_info.clear()
    realtime_module._sid_info.update(original_sid_info)
    realtime_module._remote_hub_sessions.clear()
    realtime_module._remote_hub_sessions.update(original_sessions)


def test_remote_hub_display_rejects_non_finite_pixels():
    assert remote_hub_module._sanitize_remote_hub_display([0] * 24 + [float("nan")]) is None
    assert remote_hub_module._sanitize_remote_hub_display([0] * 24 + [float("inf")]) is None
    assert remote_hub_module._sanitize_remote_hub_display([0] * 24 + [10**100]) == [0] * 24 + [100]


@pytest.mark.asyncio
async def test_normal_project_cannot_host_remote_hub(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    realtime_module._sid_info["sid_normal"] = {
        "user_id": 10,
        "account_incarnation": f"acct-{10}",
        "is_admin": False,
        "project_id": 6,
        "project_type": "normal",
        "can_edit": True,
        "name": "Normal project owner",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_normal",
        {"projectId": 6, "connected": True, "deviceName": "Unexpected Hub"},
    )

    assert 6 not in realtime_module._remote_hub_sessions
    assert emitted == []


@pytest.mark.asyncio
async def test_remote_hub_host_state_creates_and_clears_session(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_host"] = {
        "user_id": 11,
        "account_incarnation": f"acct-{11}",
        "is_admin": False,
        "project_id": 7,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Alex",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 7,
            "connected": True,
            "deviceName": "LEGO Hub 12A3",
            "hubType": "Prime Hub",
            "firmwareVersion": "3.6.1",
            "protocolVersion": "1.5.0",
            "transport": "bluetooth",
            "transportLabel": "Bluetooth",
            "hubRunning": False,
            "batteryState": "low",
            "batteryVoltage": 7412,
            "batteryPercent": 59,
            "ports": [
                {"port": "A", "kind": "motor", "device": "SPIKE M Motor", "angle": 123, "speed": 0},
                {"port": "B", "kind": "color", "device": "Color Sensor", "color": "RED", "hsv": [350, 90, 70]},
            ],
            "telemetryAvailable": True,
            "telemetryError": "",
            "maxUserProgramSize": 262144,
            "numOfSlots": 8,
            "selectedSlot": 2,
            "warnings": ["Low Bluetooth signal"],
        },
    )

    assert 7 in realtime_module._remote_hub_sessions
    session = realtime_module._remote_hub_sessions[7]
    assert session.host_user_id == 11
    assert session.device_name == "LEGO Hub 12A3"
    assert session.hub_type == "Prime Hub"
    assert session.firmware_version == "3.6.1"
    assert session.protocol_version == "1.5.0"
    assert session.battery_state == "low"
    assert session.battery_voltage == 7412
    assert session.battery_percent == 59
    assert session.ports[0]["angle"] == 123
    assert session.telemetry_available is True
    assert session.max_user_program_size == 262144
    assert session.num_of_slots == 8
    assert session.selected_slot == 2
    assert session.warnings == ["Low Bluetooth signal"]

    state_events = [event for event in emitted if event[0] == "remote_hub_state"]
    assert state_events[-1][1]["session"]["host"] == {
        "userId": 11,
        "userName": "Alex",
        "deviceName": "LEGO Hub 12A3",
        "hubType": "Prime Hub",
        "firmwareVersion": "3.6.1",
        "protocolVersion": "1.5.0",
        "transport": "bluetooth",
        "transportLabel": "Bluetooth",
        "hubRunning": False,
        "batteryState": "low",
        "batteryVoltage": 7412,
        "batteryPercent": 59,
        "ports": [
            {"port": "A", "kind": "motor", "device": "SPIKE M Motor", "angle": 123, "speed": 0},
            {"port": "B", "kind": "color", "device": "Color Sensor", "color": "RED", "hsv": [350, 90, 70]},
        ],
        "motion": None,
            "buttons": [],
            "display": None,
            "telemetryAvailable": True,
            "telemetryError": "",
            "telemetryUpdatedAt": None,
            "runtimeFamily": "pybricks",
            "maxUserProgramSize": 262144,
        "numOfSlots": 8,
        "selectedSlot": 2,
        "warnings": ["Low Bluetooth signal"],
    }
    assert state_events[-1][2] == "project_7"

    emitted.clear()
    await remote_hub_module.remote_hub_host_state("sid_host", {"projectId": 7, "connected": False})

    assert 7 not in realtime_module._remote_hub_sessions
    state_events = [event for event in emitted if event[0] == "remote_hub_state"]
    assert state_events[-1][1]["session"] is None


@pytest.mark.asyncio
async def test_remote_hub_host_state_broadcasts_battery_updates(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    realtime_module._sid_info["sid_host"] = {
        "user_id": 12,
        "account_incarnation": f"acct-{12}",
        "is_admin": False,
        "project_id": 9,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Host",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 9,
            "connected": True,
            "deviceName": "Prime",
            "batteryState": "ok",
        },
    )
    emitted.clear()

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 9,
            "connected": True,
            "deviceName": "Prime",
            "batteryState": "critical",
            "warnings": ["Hub shutting down"],
        },
    )

    state_events = [event for event in emitted if event[0] == "remote_hub_state"]
    assert state_events[-1][1]["session"]["host"]["batteryState"] == "critical"
    assert state_events[-1][1]["session"]["host"]["warnings"] == ["Hub shutting down"]
    assert state_events[-1][2] == "project_9"


@pytest.mark.asyncio
async def test_remote_hub_host_state_relays_motion_and_buttons(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    realtime_module._sid_info["sid_host"] = {
        "user_id": 13,
        "account_incarnation": f"acct-{13}",
        "is_admin": False,
        "project_id": 10,
        "project_type": "spike",
        "can_edit": True,
        "name": "Host",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 10,
            "connected": True,
            "deviceName": "Prime",
            "motion": {
                "up": "TOP",
                "tilt": [3, -2],
                "heading": 142,
                "acceleration": [10, -5, 980],
                "angularVelocity": [1, 0, -1],
                "stationary": True,
                "yawFace": "LEFT",
                "bogus": "dropped",
            },
            "buttons": ["CENTER", "LEFT", 5, ""],
            "ports": [
                {
                    "port": "A",
                    "kind": "motor",
                    "device": "Large angular motor",
                    "speedPercent": 48,
                    "power": 52,
                    "absolutePosition": 178,
                    "rawRgb": [10, 20, 30],
                },
            ],
            "display": [index % 101 for index in range(25)],
            "telemetryUpdatedAt": 1_722_424_800_000,
            "runtimeFamily": "spike",
        },
    )

    host = [event for event in emitted if event[0] == "remote_hub_state"][-1][1]["session"]["host"]
    assert host["motion"]["up"] == "TOP"
    assert host["motion"]["tilt"] == [3, -2]
    assert host["motion"]["stationary"] is True
    assert host["motion"]["yawFace"] == "LEFT"
    assert "bogus" not in host["motion"]
    assert host["buttons"] == ["CENTER", "LEFT"]
    assert host["ports"][0]["speedPercent"] == 48
    assert host["ports"][0]["power"] == 52
    assert host["ports"][0]["absolutePosition"] == 178
    assert host["ports"][0]["rawRgb"] == [10, 20, 30]
    assert host["display"] == [index % 101 for index in range(25)]
    assert host["telemetryUpdatedAt"] == 1_722_424_800_000
    assert host["runtimeFamily"] == "spike"


@pytest.mark.asyncio
async def test_remote_hub_same_user_cannot_steal_active_host_session(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    for sid in ("sid_first_tab", "sid_second_tab"):
        realtime_module._sid_info[sid] = {
            "user_id": 14,
            "account_incarnation": f"acct-{14}",
            "is_admin": False,
            "project_id": 11,
            "project_type": "spike",
            "can_edit": True,
            "name": "Host",
        }

    await remote_hub_module.remote_hub_host_state(
        "sid_first_tab",
        {"projectId": 11, "connected": True, "deviceName": "First tab"},
    )
    await remote_hub_module.remote_hub_host_state(
        "sid_second_tab",
        {"projectId": 11, "connected": True, "deviceName": "Second tab"},
    )

    assert realtime_module._remote_hub_sessions[11].host_sid == "sid_first_tab"
    assert realtime_module._remote_hub_sessions[11].device_name == "First tab"
    conflicts = [event for event in emitted if event[0] == "remote_hub_host_conflict"]
    assert len(conflicts) == 1
    assert conflicts[0][2] == "sid_second_tab"


@pytest.mark.asyncio
async def test_remote_hub_access_request_accept_and_revoke(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_host"] = {
        "user_id": 21,
        "account_incarnation": f"acct-{21}",
        "is_admin": False,
        "project_id": 8,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Host",
    }
    realtime_module._sid_info["sid_guest"] = {
        "user_id": 22,
        "account_incarnation": f"acct-{22}",
        "is_admin": False,
        "project_id": 8,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Guest",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 8,
            "connected": True,
            "deviceName": "Prime",
            "transport": "usb",
            "transportLabel": "Wired",
            "hubRunning": False,
        },
    )
    emitted.clear()

    await remote_hub_module.remote_hub_request_access("sid_guest", {"projectId": 8})
    assert (22, "acct-22") in realtime_module._remote_hub_sessions[8].pending

    pending_events = [event for event in emitted if event[0] == "remote_hub_pending_requests"]
    assert pending_events[-1][1]["requests"] == [{"userId": 22, "userName": "Guest"}]
    state_events = [event for event in emitted if event[0] == "remote_hub_state"]
    assert state_events[-1][1]["session"]["pendingUserIds"] == [22]

    emitted.clear()
    await remote_hub_module.remote_hub_respond_request(
        "sid_host",
        {"projectId": 8, "guestUserId": 22, "approved": True},
    )

    session = realtime_module._remote_hub_sessions[8]
    assert (22, "acct-22") not in session.pending
    assert session.guests == {(22, "acct-22"): "Guest"}

    resolved_events = [event for event in emitted if event[0] == "remote_hub_request_resolved"]
    assert resolved_events[-1][1]["approved"] is True
    assert resolved_events[-1][2] == "sid_guest"

    emitted.clear()
    await remote_hub_module.remote_hub_revoke_access("sid_host", {"projectId": 8, "guestUserId": 22})

    assert realtime_module._remote_hub_sessions[8].guests == {}
    revoked_events = [event for event in emitted if event[0] == "remote_hub_access_revoked"]
    assert revoked_events[-1][1]["hostUserName"] == "Host"
    assert revoked_events[-1][2] == "sid_guest"


@pytest.mark.asyncio
async def test_remote_hub_approval_does_not_transfer_after_user_id_reuse(
    monkeypatch,
):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    def fake_project_session(sid, project_id, require_edit=False):
        session = realtime_module._sid_info.get(sid)
        if not session or session.get("project_id") != project_id:
            return None
        if require_edit and not session.get("can_edit"):
            return None
        return session

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)
    monkeypatch.setattr(
        remote_hub_module,
        "_get_robotics_project_socket_session",
        fake_project_session,
    )

    project_id = 18
    guest_user_id = 122
    old_incarnation = "00000000-0000-0000-0000-000000000122"
    replacement_incarnation = "10000000-0000-0000-0000-000000000122"
    realtime_module._sid_info["sid_host"] = {
        "user_id": 121,
        "account_incarnation": "00000000-0000-0000-0000-000000000121",
        "project_id": project_id,
        "project_type": "spike",
        "can_edit": True,
        "name": "Host",
    }
    realtime_module._sid_info["sid_old_guest"] = {
        "user_id": guest_user_id,
        "account_incarnation": old_incarnation,
        "project_id": project_id,
        "project_type": "spike",
        "can_edit": True,
        "name": "Old Guest",
    }
    realtime_module._remote_hub_sessions[project_id] = realtime_module._RemoteHubSession(
        project_id=project_id,
        host_sid="sid_host",
        host_user_id=121,
        host_user_name="Host",
    )

    await remote_hub_module.remote_hub_request_access(
        "sid_old_guest",
        {"projectId": project_id},
    )
    await remote_hub_module.remote_hub_respond_request(
        "sid_host",
        {
            "projectId": project_id,
            "guestUserId": guest_user_id,
            "approved": True,
        },
    )
    remote_session = realtime_module._remote_hub_sessions[project_id]
    assert remote_session.guests == {
        (guest_user_id, old_incarnation): "Old Guest"
    }

    realtime_module._sid_info.pop("sid_old_guest")
    realtime_module._sid_info["sid_replacement_guest"] = {
        "user_id": guest_user_id,
        "account_incarnation": replacement_incarnation,
        "project_id": project_id,
        "project_type": "spike",
        "can_edit": True,
        "name": "Replacement Guest",
    }
    emitted.clear()

    await remote_hub_module.remote_hub_run_request(
        "sid_replacement_guest",
        {
            "projectId": project_id,
            "runRequest": {
                "entryFileId": 1,
                "entryFileName": "main.py",
                "files": [],
            },
        },
    )
    await remote_hub_module.remote_hub_stop_request(
        "sid_replacement_guest",
        {"projectId": project_id},
    )

    assert [event for event in emitted if event[0] == "remote_hub_error"]
    assert not [
        event
        for event in emitted
        if event[0] in {"remote_hub_execute_run", "remote_hub_execute_stop"}
    ]

    emitted.clear()
    await remote_hub_module.remote_hub_request_access(
        "sid_replacement_guest",
        {"projectId": project_id},
    )
    assert (
        guest_user_id,
        replacement_incarnation,
    ) in remote_session.pending
    assert not [
        event
        for event in emitted
        if event[0] == "remote_hub_request_resolved"
    ]


@pytest.mark.asyncio
async def test_remote_hub_run_and_stop_forward_only_for_approved_guest(monkeypatch):
    emitted = []

    async def fake_emit(event, data, room=None, skip_sid=None):
        emitted.append((event, data, room, skip_sid))

    monkeypatch.setattr(realtime_module.sio, "emit", fake_emit)

    realtime_module._sid_info["sid_host"] = {
        "user_id": 31,
        "account_incarnation": f"acct-{31}",
        "is_admin": False,
        "project_id": 9,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Host",
    }
    realtime_module._sid_info["sid_guest"] = {
        "user_id": 32,
        "account_incarnation": f"acct-{32}",
        "is_admin": False,
        "project_id": 9,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Guest",
    }
    realtime_module._sid_info["sid_other"] = {
        "user_id": 33,
        "account_incarnation": f"acct-{33}",
        "is_admin": False,
        "project_id": 9,
        "project_type": "pybricks",
        "can_edit": True,
        "name": "Other",
    }

    await remote_hub_module.remote_hub_host_state(
        "sid_host",
        {
            "projectId": 9,
            "connected": True,
            "deviceName": "Prime",
            "transport": "bluetooth",
            "transportLabel": "Bluetooth",
            "hubRunning": False,
        },
    )
    await remote_hub_module.remote_hub_request_access("sid_guest", {"projectId": 9})
    await remote_hub_module.remote_hub_respond_request(
        "sid_host",
        {"projectId": 9, "guestUserId": 32, "approved": True},
    )
    emitted.clear()

    await remote_hub_module.remote_hub_run_request(
        "sid_guest",
        {
            "projectId": 9,
            "runRequest": {
                "entryFileId": 1,
                "entryFileName": "main.py",
                "files": [{"id": 1, "name": "main.py", "content": "print('hi')"}],
            },
        },
    )
    run_events = [event for event in emitted if event[0] == "remote_hub_execute_run"]
    assert len(run_events) == 1
    assert run_events[0][1]["requestedByUserName"] == "Guest"
    assert run_events[0][2] == "sid_host"

    emitted.clear()
    await remote_hub_module.remote_hub_stop_request("sid_guest", {"projectId": 9})
    stop_events = [event for event in emitted if event[0] == "remote_hub_execute_stop"]
    assert len(stop_events) == 1
    assert stop_events[0][2] == "sid_host"

    emitted.clear()
    await remote_hub_module.remote_hub_run_request(
        "sid_other",
        {
            "projectId": 9,
            "runRequest": {"entryFileId": 1, "entryFileName": "main.py", "files": []},
        },
    )
    error_events = [event for event in emitted if event[0] == "remote_hub_error"]
    assert len(error_events) == 1
    assert error_events[0][2] == "sid_other"
