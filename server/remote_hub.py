import math
from typing import Any, Dict, List, Optional

from . import analytics
from .access import _get_robotics_project_socket_session
from .rate_limit import _socket_rate_limited
from .realtime import (
    _RemoteHubAccessRequest,
    _RemoteHubSession,
    _project_user_sids,
    _remote_hub_account_key,
    _remote_hub_sessions,
    _sid_info,
    sio,
)


def _coerce_nonnegative_int(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _sanitize_remote_hub_ports(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []
    ports: List[Dict[str, Any]] = []
    for raw in value[:8]:
        if not isinstance(raw, dict):
            continue
        port = {
            "port": str(raw.get("port") or "")[:2],
            "kind": str(raw.get("kind") or "empty")[:16],
            "device": str(raw.get("device") or "")[:64],
        }
        for key in (
            "deviceId",
            "angle",
            "speed",
            "speedPercent",
            "power",
            "rawPower",
            "absolutePosition",
            "relativePosition",
            "reflection",
            "distance",
            "force",
            "forcePercent",
            "ambient",
        ):
            number = raw.get(key)
            if isinstance(number, (int, float)) and not isinstance(number, bool):
                port[key] = number
        for key in ("color", "mode"):
            text = raw.get(key)
            if isinstance(text, str):
                port[key] = text[:64]
        if isinstance(raw.get("pressed"), bool):
            port["pressed"] = raw["pressed"]
        for key, limit in (("hsv", 8), ("value", 8), ("rawRgb", 3), ("pixels", 9)):
            sequence = raw.get(key)
            if isinstance(sequence, list):
                port[key] = [
                    item
                    for item in sequence[:limit]
                    if isinstance(item, (int, float, str)) and not isinstance(item, bool)
                ]
        ports.append(port)
    return ports


def _sanitize_remote_hub_motion(value: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(value, dict):
        return None

    def numbers(seq: Any, count: int) -> Optional[List[float]]:
        if not isinstance(seq, list):
            return None
        return [
            item
            for item in seq[:count]
            if isinstance(item, (int, float)) and not isinstance(item, bool)
        ]

    up = value.get("up")
    heading = value.get("heading")
    motion = {
        "up": up[:16] if isinstance(up, str) else None,
        "tilt": numbers(value.get("tilt"), 2),
        "heading": heading if isinstance(heading, (int, float)) and not isinstance(heading, bool) else None,
        "acceleration": numbers(value.get("acceleration"), 3),
        "angularVelocity": numbers(value.get("angularVelocity"), 3),
    }
    if isinstance(value.get("stationary"), bool):
        motion["stationary"] = value["stationary"]
    yaw_face = value.get("yawFace")
    if isinstance(yaw_face, str):
        motion["yawFace"] = yaw_face[:16]
    elif isinstance(yaw_face, (int, float)) and not isinstance(yaw_face, bool):
        motion["yawFace"] = yaw_face
    return motion


def _sanitize_remote_hub_buttons(value: Any) -> List[str]:
    if not isinstance(value, list):
        return []
    return [str(item)[:16] for item in value[:6] if isinstance(item, str) and item.strip()]


def _sanitize_remote_hub_display(value: Any) -> Optional[List[int]]:
    if not isinstance(value, list):
        return None
    pixels = []
    for item in value[:25]:
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            continue
        if isinstance(item, float) and not math.isfinite(item):
            continue
        pixels.append(max(0, min(100, int(item))))
    return pixels if len(pixels) == 25 else None


def _remote_hub_public_payload(project_id: int) -> Optional[Dict[str, Any]]:
    session = _remote_hub_sessions.get(project_id)
    if not session:
        return None

    guests = []
    for guest_identity, guest_user_name in session.guests.items():
        guest_user_id, _ = guest_identity
        connected = any(
            info.get("project_id") == project_id
            and _remote_hub_account_key(info) == guest_identity
            for info in _sid_info.values()
        )
        guests.append(
            {
                "userId": guest_user_id,
                "userName": guest_user_name,
                "connected": connected,
            }
        )

    guests.sort(key=lambda item: (item["userName"].lower(), item["userId"]))

    return {
        "host": {
            "userId": session.host_user_id,
            "userName": session.host_user_name,
            "deviceName": session.device_name,
            "hubType": session.hub_type,
            "firmwareVersion": session.firmware_version,
            "protocolVersion": session.protocol_version,
            "transport": session.transport,
            "transportLabel": session.transport_label,
            "hubRunning": session.hub_running,
            "batteryState": session.battery_state,
            "batteryVoltage": session.battery_voltage,
            "batteryPercent": session.battery_percent,
            "ports": session.ports,
            "motion": session.motion,
            "buttons": session.buttons,
            "display": session.display,
            "telemetryAvailable": session.telemetry_available,
            "telemetryError": session.telemetry_error,
            "telemetryUpdatedAt": session.telemetry_updated_at,
            "runtimeFamily": session.runtime_family,
            "maxUserProgramSize": session.max_user_program_size,
            "numOfSlots": session.num_of_slots,
            "selectedSlot": session.selected_slot,
            "warnings": session.warnings,
        },
        "guests": guests,
        "pendingUserIds": sorted(
            {user_id for user_id, _ in session.pending.keys()}
        ),
    }


def _remote_hub_pending_payload(project_id: int, sid: str) -> List[Dict[str, Any]]:
    session = _remote_hub_sessions.get(project_id)
    if not session or session.host_sid != sid:
        return []
    pending = [
        {
            "userId": request.user_id,
            "userName": request.user_name,
        }
        for request in session.pending.values()
    ]
    pending.sort(key=lambda item: (item["userName"].lower(), item["userId"]))
    return pending


def _remote_hub_guest_sids(project_id: int) -> List[str]:
    session = _remote_hub_sessions.get(project_id)
    if not session:
        return []
    guest_sids: List[str] = []
    for guest_user_id, account_incarnation in session.guests.keys():
        guest_sids.extend(
            _project_user_sids(
                project_id,
                guest_user_id,
                account_incarnation,
            )
        )
    return guest_sids


async def _emit_remote_hub_pending(project_id: int) -> None:
    session = _remote_hub_sessions.get(project_id)
    if not session:
        return
    await sio.emit(
        "remote_hub_pending_requests",
        {
            "projectId": project_id,
            "requests": _remote_hub_pending_payload(project_id, session.host_sid),
        },
        room=session.host_sid,
    )


async def _broadcast_remote_hub_state(project_id: int) -> None:
    await sio.emit(
        "remote_hub_state",
        {
            "projectId": project_id,
            "session": _remote_hub_public_payload(project_id),
        },
        room=f"project_{project_id}",
    )
    await _emit_remote_hub_pending(project_id)


@sio.event
@_socket_rate_limited
async def remote_hub_host_state(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    connected = data.get("connected")
    if project_id is None or not isinstance(connected, bool):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    existing = _remote_hub_sessions.get(pid)
    if not connected:
        if existing and existing.host_sid == sid:
            _remote_hub_sessions.pop(pid, None)
            await _broadcast_remote_hub_state(pid)
        return

    existing_host_is_active = bool(existing and existing.host_sid in _sid_info)
    if existing and existing.host_sid != sid and existing_host_is_active:
        await sio.emit(
            "remote_hub_host_conflict",
            {
                "projectId": pid,
                "message": f"{existing.host_user_name} is already hosting the project hub.",
                "hostUserId": existing.host_user_id,
                "hostUserName": existing.host_user_name,
            },
            room=sid,
        )
        return

    if existing is None or existing.host_sid != sid:
        analytics.record_event_now(
            "remote_hub_shared",
            user_id=int(session["user_id"]),
            project_id=pid,
            props={"hub": "spike" if str(data.get("runtimeFamily") or "").strip().lower() == "spike" else "pybricks"},
        )
    remote_session = existing or _RemoteHubSession(
        project_id=pid,
        host_sid=sid,
        host_user_id=int(session["user_id"]),
        host_user_name=session.get("name") or f"User {session['user_id']}",
    )
    remote_session.host_sid = sid
    remote_session.host_user_id = int(session["user_id"])
    remote_session.host_user_name = session.get("name") or f"User {session['user_id']}"
    remote_session.device_name = str(data.get("deviceName") or "").strip()
    remote_session.hub_type = str(data.get("hubType") or "").strip()
    remote_session.firmware_version = str(data.get("firmwareVersion") or "").strip()
    remote_session.protocol_version = str(data.get("protocolVersion") or "").strip()
    remote_session.transport = str(data.get("transport") or "").strip()
    remote_session.transport_label = str(data.get("transportLabel") or "").strip()
    remote_session.hub_running = bool(data.get("hubRunning"))
    battery_state = str(data.get("batteryState") or "unknown").strip()
    remote_session.battery_state = (
        battery_state
        if battery_state in {"unknown", "ok", "low", "critical", "high-current"}
        else "unknown"
    )
    battery_voltage = data.get("batteryVoltage")
    remote_session.battery_voltage = (
        _coerce_nonnegative_int(battery_voltage) if battery_voltage is not None else None
    )
    battery_percent = data.get("batteryPercent")
    remote_session.battery_percent = (
        min(100, _coerce_nonnegative_int(battery_percent)) if battery_percent is not None else None
    )
    remote_session.ports = _sanitize_remote_hub_ports(data.get("ports"))
    remote_session.motion = _sanitize_remote_hub_motion(data.get("motion"))
    remote_session.buttons = _sanitize_remote_hub_buttons(data.get("buttons"))
    remote_session.display = _sanitize_remote_hub_display(data.get("display"))
    remote_session.telemetry_available = bool(data.get("telemetryAvailable"))
    remote_session.telemetry_error = str(data.get("telemetryError") or "").strip()[:160]
    telemetry_updated_at = data.get("telemetryUpdatedAt")
    remote_session.telemetry_updated_at = (
        _coerce_nonnegative_int(telemetry_updated_at)
        if telemetry_updated_at is not None
        else None
    )
    runtime_family = str(data.get("runtimeFamily") or "").strip().lower()
    remote_session.runtime_family = (
        runtime_family if runtime_family in {"pybricks", "spike"} else "pybricks"
    )
    remote_session.max_user_program_size = _coerce_nonnegative_int(data.get("maxUserProgramSize"))
    remote_session.num_of_slots = _coerce_nonnegative_int(data.get("numOfSlots"))
    remote_session.selected_slot = _coerce_nonnegative_int(data.get("selectedSlot"))
    warnings = data.get("warnings")
    remote_session.warnings = (
        [str(warning).strip() for warning in warnings[:4] if str(warning).strip()]
        if isinstance(warnings, list)
        else []
    )
    _remote_hub_sessions[pid] = remote_session
    await _broadcast_remote_hub_state(pid)


@sio.event
@_socket_rate_limited
async def remote_hub_request_access(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session:
        return

    guest_identity = _remote_hub_account_key(session)
    if guest_identity is None:
        return
    user_id, account_incarnation = guest_identity
    if user_id == remote_session.host_user_id:
        return
    if guest_identity in remote_session.guests:
        await sio.emit(
            "remote_hub_request_resolved",
            {
                "projectId": pid,
                "approved": True,
                "hostUserId": remote_session.host_user_id,
                "hostUserName": remote_session.host_user_name,
            },
            room=sid,
        )
        return

    for pending_identity in list(remote_session.pending):
        if pending_identity[0] == user_id:
            remote_session.pending.pop(pending_identity, None)
    remote_session.pending[guest_identity] = _RemoteHubAccessRequest(
        user_id=user_id,
        account_incarnation=account_incarnation,
        user_name=session.get("name") or f"User {session['user_id']}",
        sid=sid,
    )
    await _broadcast_remote_hub_state(pid)


@sio.event
@_socket_rate_limited
async def remote_hub_respond_request(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    guest_user_id = data.get("guestUserId")
    approved = data.get("approved")
    if project_id is None or not isinstance(guest_user_id, int) or not isinstance(approved, bool):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session or remote_session.host_sid != sid:
        return

    request_identity = next(
        (
            identity
            for identity in remote_session.pending
            if identity[0] == guest_user_id
        ),
        None,
    )
    if request_identity is None:
        return
    request = remote_session.pending.pop(request_identity)
    if approved:
        remote_session.guests[request_identity] = request.user_name
        analytics.record_event_now("remote_hub_guest_joined", user_id=request.user_id, project_id=pid)
    await _broadcast_remote_hub_state(pid)

    for guest_sid in _project_user_sids(
        pid,
        request.user_id,
        request.account_incarnation,
    ):
        await sio.emit(
            "remote_hub_request_resolved",
            {
                "projectId": pid,
                "approved": approved,
                "hostUserId": remote_session.host_user_id,
                "hostUserName": remote_session.host_user_name,
            },
            room=guest_sid,
        )


@sio.event
@_socket_rate_limited
async def remote_hub_revoke_access(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    guest_user_id = data.get("guestUserId")
    if project_id is None or not isinstance(guest_user_id, int):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session or remote_session.host_sid != sid:
        return

    removed_identities = [
        identity
        for identity in remote_session.guests
        if identity[0] == guest_user_id
    ]
    for identity in removed_identities:
        remote_session.guests.pop(identity, None)
    for identity in list(remote_session.pending):
        if identity[0] == guest_user_id:
            remote_session.pending.pop(identity, None)
    await _broadcast_remote_hub_state(pid)
    if not removed_identities:
        return

    for removed_user_id, removed_incarnation in removed_identities:
        for guest_sid in _project_user_sids(
            pid,
            removed_user_id,
            removed_incarnation,
        ):
            await sio.emit(
                "remote_hub_access_revoked",
                {
                    "projectId": pid,
                    "hostUserId": remote_session.host_user_id,
                    "hostUserName": remote_session.host_user_name,
                },
                room=guest_sid,
            )


@sio.event
@_socket_rate_limited
async def remote_hub_run_request(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    run_request = data.get("runRequest")
    if project_id is None or not isinstance(run_request, dict):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session:
        return

    guest_identity = _remote_hub_account_key(session)
    if guest_identity is None:
        return
    user_id, _ = guest_identity
    if guest_identity not in remote_session.guests:
        await sio.emit(
            "remote_hub_error",
            {
                "projectId": pid,
                "message": "Remote hub access is required before you can run code.",
            },
            room=sid,
        )
        return

    await sio.emit(
        "remote_hub_execute_run",
        {
            "projectId": pid,
            "requestedByUserId": user_id,
            "requestedByUserName": session.get("name") or f"User {session['user_id']}",
            "runRequest": run_request,
        },
        room=remote_session.host_sid,
    )


@sio.event
@_socket_rate_limited
async def remote_hub_stop_request(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session:
        return

    guest_identity = _remote_hub_account_key(session)
    if guest_identity is None:
        return
    user_id, _ = guest_identity
    if guest_identity not in remote_session.guests:
        await sio.emit(
            "remote_hub_error",
            {
                "projectId": pid,
                "message": "Remote hub access is required before you can stop the shared hub.",
            },
            room=sid,
        )
        return

    await sio.emit(
        "remote_hub_execute_stop",
        {
            "projectId": pid,
            "requestedByUserId": user_id,
            "requestedByUserName": session.get("name") or f"User {session['user_id']}",
        },
        room=remote_session.host_sid,
    )


@sio.event
@_socket_rate_limited
async def remote_hub_run_started(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session or remote_session.host_sid != sid:
        return

    payload = {
        "projectId": pid,
        "fileName": str(data.get("fileName") or "").strip() or "unknown.py",
        "requestedByUserId": data.get("requestedByUserId"),
        "requestedByUserName": str(data.get("requestedByUserName") or "").strip() or remote_session.host_user_name,
        "hostUserId": remote_session.host_user_id,
        "hostUserName": remote_session.host_user_name,
    }
    for guest_sid in _remote_hub_guest_sids(pid):
        await sio.emit("remote_hub_run_started", payload, room=guest_sid)


@sio.event
@_socket_rate_limited
async def remote_hub_runtime_event(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    kind = data.get("kind")
    if project_id is None or not isinstance(kind, str):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_robotics_project_socket_session(sid, pid, require_edit=True)
    remote_session = _remote_hub_sessions.get(pid)
    if not session or not remote_session or remote_session.host_sid != sid:
        return

    payload = {"projectId": pid, "kind": kind}
    if kind in {"stdout", "stderr"}:
        payload["data"] = str(data.get("data") or "")
    elif kind == "status":
        payload["state"] = str(data.get("state") or "")
    elif kind == "run_result":
        payload["runId"] = data.get("runId")
        payload["returnCode"] = data.get("returnCode")
    else:
        return

    for guest_sid in _remote_hub_guest_sids(pid):
        await sio.emit("remote_hub_runtime_event", payload, room=guest_sid)
