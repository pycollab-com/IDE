import asyncio
import json
import math
import uuid
import datetime as dt
import logging
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from . import analytics, database, models
from .access import (
    _ensure_project_access,
    _extract_socket_token,
    _fence_socket_session_lifecycle,
    _get_project_socket_session,
    _get_user_from_token,
    _socket_session_active_user,
)
from .blocks import (
    _block_workspace_hash,
    _drain_project_block_operation_publications,
    _ensure_block_state,
    _project_block_document_payload,
)
from .file_sync import _file_state_from_row, _file_state_matches_row
from .project_tree import _project_folder_payload
from .project_types import PROJECT_TYPE_NORMAL, _project_supports_blocks
from .rate_limit import _rate_limit_allowed, _socket_rate_limited
from .realtime import (
    MAX_WS_PAYLOAD_BYTES,
    _normalize_cursor_presence,
    _block_locks,
    _block_states,
    _file_states,
    _remote_hub_sessions,
    _retiring_project_ids,
    _sid_info,
    presence,
    presence_changes,
    project_presence_broadcaster,
    sio,
    voice_rooms,
)
from .remote_hub import (
    _broadcast_remote_hub_state,
    _remote_hub_pending_payload,
    _remote_hub_public_payload,
)
from .tasks import _project_task_payload

logger = logging.getLogger("pycollab.runtime")


SESSION_CHAT_RATE_LIMIT_PER_MINUTE = 20
MAX_PRESENCE_EVENT_BYTES = min(MAX_WS_PAYLOAD_BYTES, 8 * 1024)


def _bounded_presence_string(value: Any, limit: int = 256) -> Optional[str]:
    if not isinstance(value, str):
        return None
    return value[:limit]


def _bounded_presence_number(
    value: Any,
    minimum: float,
    maximum: float,
) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    return max(minimum, min(maximum, number))


def _normalize_block_presence(value: Any) -> tuple[bool, Optional[Dict[str, Any]]]:
    if value is None:
        return True, None
    if not isinstance(value, dict):
        return False, None
    try:
        encoded = json.dumps(
            value,
            allow_nan=False,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    except (TypeError, ValueError, OverflowError, RecursionError, UnicodeError):
        return False, None
    if len(encoded) > MAX_PRESENCE_EVENT_BYTES:
        return False, None

    document_id = value.get("documentId")
    if isinstance(document_id, bool) or not isinstance(document_id, int) or document_id <= 0:
        return False, None

    normalized: Dict[str, Any] = {"documentId": document_id}
    for key in ("activeBlockId", "selectedBlockId"):
        normalized[key] = _bounded_presence_string(value.get(key))

    selected_block_ids = []
    raw_selected_block_ids = value.get("selectedBlockIds")
    if isinstance(raw_selected_block_ids, list):
        for block_id in raw_selected_block_ids[:16]:
            normalized_id = _bounded_presence_string(block_id)
            if normalized_id and normalized_id not in selected_block_ids:
                selected_block_ids.append(normalized_id)
    normalized["selectedBlockIds"] = selected_block_ids

    editing_field = value.get("editingField")
    normalized["editingField"] = (
        {
            "blockId": _bounded_presence_string(editing_field.get("blockId")),
            "name": _bounded_presence_string(editing_field.get("name"), 128),
            "value": _bounded_presence_string(editing_field.get("value"), 512),
        }
        if isinstance(editing_field, dict)
        else None
    )

    dragging = value.get("dragging")
    normalized["dragging"] = (
        {"blockId": _bounded_presence_string(dragging.get("blockId"))}
        if isinstance(dragging, dict)
        else None
    )

    pointer = value.get("pointer")
    normalized["pointer"] = (
        {
            "u": _bounded_presence_number(pointer.get("u"), 0.0, 1.0),
            "v": _bounded_presence_number(pointer.get("v"), 0.0, 1.0),
            "x": _bounded_presence_number(pointer.get("x"), 0.0, 10_000_000.0),
            "y": _bounded_presence_number(pointer.get("y"), 0.0, 10_000_000.0),
            "width": _bounded_presence_number(pointer.get("width"), 0.0, 10_000_000.0),
            "height": _bounded_presence_number(pointer.get("height"), 0.0, 10_000_000.0),
            "inside": pointer.get("inside") if isinstance(pointer.get("inside"), bool) else True,
            "capturedAt": _bounded_presence_number(pointer.get("capturedAt"), 0.0, 1_000_000_000_000_000.0),
        }
        if isinstance(pointer, dict)
        else None
    )

    viewport = value.get("viewport")
    normalized["viewport"] = (
        {
            "viewLeft": _bounded_presence_number(viewport.get("viewLeft"), -10_000_000.0, 10_000_000.0),
            "viewTop": _bounded_presence_number(viewport.get("viewTop"), -10_000_000.0, 10_000_000.0),
            "viewWidth": _bounded_presence_number(viewport.get("viewWidth"), 0.0, 10_000_000.0),
            "viewHeight": _bounded_presence_number(viewport.get("viewHeight"), 0.0, 10_000_000.0),
            "contentLeft": _bounded_presence_number(viewport.get("contentLeft"), -10_000_000.0, 10_000_000.0),
            "contentTop": _bounded_presence_number(viewport.get("contentTop"), -10_000_000.0, 10_000_000.0),
            "scale": _bounded_presence_number(viewport.get("scale"), 0.01, 10.0),
        }
        if isinstance(viewport, dict)
        else None
    )

    return True, normalized


def _public_presence_entry(sid: str, entry: Dict[str, Any]) -> Dict[str, Any]:
    return {**{key: value for key, value in entry.items() if key != "account_incarnation"}, "sid": sid}


async def _broadcast_presence(project_id: int):
    """The whole list, for joins and leaves."""
    users = [_public_presence_entry(sid, entry) for sid, entry in presence.get(project_id, {}).items()]
    await sio.emit("presence", {"projectId": project_id, "users": users}, room=f"project_{project_id}")


async def _broadcast_presence_changes(project_id: int):
    """Only the entries that moved since the last flush: cursor and block
    presence change many times a second, and the list grows with the room."""
    entries = presence.get(project_id, {})
    users = [
        _public_presence_entry(sid, entries[sid])
        for sid in sorted(presence_changes.pop(project_id, set()))
        if sid in entries
    ]
    if users:
        await sio.emit("presence_update", {"projectId": project_id, "users": users}, room=f"project_{project_id}")


def _schedule_presence_broadcast(project_id: int, sid: str) -> None:
    presence_changes.setdefault(project_id, set()).add(sid)
    project_presence_broadcaster.schedule(
        project_id,
        lambda: _broadcast_presence_changes(project_id),
    )


def _voice_participants_payload(project_id: int) -> List[Dict[str, Any]]:
    participants = list(voice_rooms.get(project_id, {}).values())
    participants.sort(key=lambda item: (item.get("user_name") or "", item.get("sid") or ""))
    return participants


def _load_project_socket_rows(
    sid: str,
    project_id: int,
    session: Dict[str, Any],
) -> Optional[tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]], List[int]]]:
    """Authorize the connection and load what its first project_state needs."""
    db = database.SessionLocal()
    try:
        if _sid_info.get(sid) is not session:
            return None
        if not _fence_socket_session_lifecycle(db, session):
            return None
        current_user = _socket_session_active_user(db, session)
        if current_user is None:
            return None
        try:
            project = _ensure_project_access(
                db,
                project_id,
                current_user,
                require_write=False,
            )
        except HTTPException:
            return None

        is_collaborator = (
            db.query(models.ProjectCollaborator.id)
            .filter(
                models.ProjectCollaborator.project_id == project_id,
                models.ProjectCollaborator.user_id == current_user.id,
            )
            .first()
            is not None
        )
        session["is_admin"] = current_user.is_admin
        session["can_edit"] = bool(
            project.owner_id == current_user.id
            or is_collaborator
        )
        session["name"] = (
            (current_user.display_name or current_user.username).strip()
            or current_user.username
        )
        session["avatar"] = current_user.profile_picture_path
        session["project_type"] = project.project_type or PROJECT_TYPE_NORMAL

        file_rows = [
            {
                "id": project_file.id,
                "name": project_file.name,
                "content": project_file.content or "",
                "sort_order": project_file.sort_order or 0,
                "project_public_id": project.public_id,
                "row": SimpleNamespace(
                    id=project_file.id,
                    project_id=project_file.project_id,
                    created_at=project_file.created_at,
                    rev=project_file.rev,
                    content=project_file.content,
                ),
            }
            for project_file in (
                db.query(models.ProjectFile)
                .filter(models.ProjectFile.project_id == project_id)
                .order_by(
                    models.ProjectFile.sort_order.asc(),
                    models.ProjectFile.created_at.asc(),
                    models.ProjectFile.id.asc(),
                )
                .all()
            )
        ]
        payload_folders = [
            _project_folder_payload(folder)
            for folder in (
                db.query(models.ProjectFolder)
                .filter(models.ProjectFolder.project_id == project_id)
                .order_by(
                    models.ProjectFolder.sort_order.asc(),
                    models.ProjectFolder.path.asc(),
                    models.ProjectFolder.id.asc(),
                )
                .all()
            )
        ]
        payload_tasks = [
            _project_task_payload(task)
            for task in (
                db.query(models.ProjectTask)
                .filter(models.ProjectTask.project_id == project_id)
                .order_by(
                    models.ProjectTask.is_done.asc(),
                    models.ProjectTask.created_at.desc(),
                    models.ProjectTask.id.desc(),
                )
                .all()
            )
        ]
        block_document_ids = [
            document_id
            for (document_id,) in (
                db.query(models.ProjectBlockDocument.id)
                .filter(models.ProjectBlockDocument.project_id == project_id)
                .order_by(
                    models.ProjectBlockDocument.created_at.asc(),
                    models.ProjectBlockDocument.id.asc(),
                )
                .all()
            )
        ] if _project_supports_blocks(project) else []
        db.commit()
        return file_rows, payload_folders, payload_tasks, block_document_ids
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _load_block_document_payload(project_id: int, document_id: int) -> tuple[bool, Optional[Dict[str, Any]]]:
    """(loaded, payload): payload is None for a document deleted meanwhile;
    loaded is False when its collaboration state can't be rebuilt."""
    previous_state = _block_states.get(document_id)
    db = database.SessionLocal()

    def restore_previous_state() -> None:
        # Repairs were only flushed, so a cache rebuilt from them must go too.
        if _block_states.get(document_id) is not previous_state:
            _block_states.pop(document_id, None)
            if previous_state is not None:
                _block_states[document_id] = previous_state

    try:
        document = (
            db.query(models.ProjectBlockDocument)
            .filter(
                models.ProjectBlockDocument.id == document_id,
                models.ProjectBlockDocument.project_id == project_id,
            )
            .first()
        )
        if document is None:
            db.commit()
            return True, None
        if _block_workspace_hash(document.workspace_json or "{}") != document.workspace_hash:
            # The stored workspace changed behind the collaboration state's
            # back: rebuild (and repair) it rather than trust the cache.
            _block_states.pop(document_id, None)
        # Otherwise the cached state is reused while it matches the stored document.
        if _ensure_block_state(db, project_id, document_id, commit_repairs=False) is None:
            db.rollback()
            restore_previous_state()
            return False, None
        payload = _project_block_document_payload(document, include_rev=True)
        db.commit()
        return True, payload
    except Exception:
        db.rollback()
        restore_previous_state()
        raise
    finally:
        db.close()


async def _prepare_project_socket_state(
    sid: str,
    project_id: int,
    session: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    if project_id in _retiring_project_ids:
        return None
    # Database work runs in threads, so a reconnect wave can't stall the event loop.
    rows = await asyncio.to_thread(_load_project_socket_rows, sid, project_id, session)
    if rows is None:
        return None
    file_rows, payload_folders, payload_tasks, block_document_ids = rows

    payload_files = []
    for file_row in file_rows:
        file_id = file_row["id"]
        state = _file_states.get(file_id)
        if not _file_state_matches_row(state, file_row["row"], file_row["project_public_id"]):
            state = _file_state_from_row(file_row["row"], file_row["project_public_id"])
        payload_files.append(
            {
                "id": file_id,
                "name": file_row["name"],
                "content": state.content,
                "sort_order": file_row["sort_order"],
                "rev": state.rev,
            }
        )

    payload_block_documents = []
    for document_id in block_document_ids:
        async with _block_locks.hold(document_id):
            if _sid_info.get(sid) is not session:
                return None
            loaded, document_payload = await asyncio.to_thread(
                _load_block_document_payload,
                project_id,
                document_id,
            )
        if not loaded or _sid_info.get(sid) is not session:
            return None
        if document_payload is not None:
            payload_block_documents.append(document_payload)

    return {
        "projectId": project_id,
        "files": payload_files,
        "folders": payload_folders,
        "blockDocuments": payload_block_documents,
        "tasks": payload_tasks,
        "voiceParticipants": _voice_participants_payload(project_id),
        "remoteHubSession": _remote_hub_public_payload(project_id),
        "remoteHubPendingRequests": _remote_hub_pending_payload(project_id, sid),
    }


async def _discard_project_socket_acceptance(
    sid: str,
    project_id: int,
    session: Dict[str, Any],
    *,
    room_entered: bool,
) -> None:
    current_session = _sid_info.get(sid)
    owns_session = current_session is session
    if owns_session:
        _sid_info.pop(sid, None)

    project_users = presence.get(project_id)
    presence_removed = False
    entry = project_users.get(sid) if project_users else None
    if (
        isinstance(entry, dict)
        and entry.get("user_id") == session.get("user_id")
        and entry.get("account_incarnation")
        == session.get("account_incarnation")
        and (owns_session or current_session is None)
    ):
        project_users.pop(sid, None)
        presence_removed = True
        if not project_users:
            presence.pop(project_id, None)
            project_presence_broadcaster.cancel(project_id)
            presence_changes.pop(project_id, None)

    if room_entered and (owns_session or current_session is None):
        try:
            await sio.leave_room(sid, f"project_{project_id}")
        except Exception:
            logger.warning(
                "Failed to leave project room after rejected socket acceptance sid=%s project_id=%s",
                sid,
                project_id,
            )

    if presence_removed:
        try:
            await _broadcast_presence(project_id)
        except Exception:
            logger.warning(
                "Failed to broadcast project presence cleanup sid=%s project_id=%s",
                sid,
                project_id,
            )


@sio.event
async def connect(sid, environ, auth=None):
    query = environ.get("QUERY_STRING", "")
    params = dict(qc.split("=", 1) for qc in query.split("&") if "=" in qc)
    token = _extract_socket_token(auth)
    project_id = params.get("projectId")

    user = await _get_user_from_token(token) if token else None
    if user is None:
        return False

    if project_id is None:
        return False
    try:
        pid = int(project_id)
    except ValueError:
        return False

    user_name = (user.display_name or user.username).strip() or user.username
    socket_session = {
        "user_id": user.id,
        "account_incarnation": user.account_incarnation,
        "is_admin": user.is_admin,
        "project_id": pid,
        "can_edit": False,
        "name": user_name,
        "avatar": user.profile_picture_path,
    }

    _sid_info[sid] = socket_session
    try:
        project_state = await _prepare_project_socket_state(
            sid,
            pid,
            socket_session,
        )
    except Exception:
        if _sid_info.get(sid) is socket_session:
            _sid_info.pop(sid, None)
        raise
    if (
        project_state is None
        or _get_project_socket_session(sid, pid) is not socket_session
    ):
        if _sid_info.get(sid) is socket_session:
            _sid_info.pop(sid, None)
        return False

    room_entered = False
    try:
        await sio.enter_room(sid, f"project_{pid}")
        room_entered = True
        if _get_project_socket_session(sid, pid) is not socket_session:
            await _discard_project_socket_acceptance(
                sid,
                pid,
                socket_session,
                room_entered=room_entered,
            )
            return False

        color = f"#{uuid.uuid4().hex[:6]}"
        presence.setdefault(pid, {})[sid] = {
            "user_id": socket_session["user_id"],
            "account_incarnation": socket_session["account_incarnation"],
            "name": socket_session["name"],
            "color": color,
            "cursor": None,
            "block_presence": None,
            "avatar": socket_session["avatar"],
            "is_admin": socket_session["is_admin"],
        }
        await _broadcast_presence(pid)
        if _get_project_socket_session(sid, pid) is not socket_session:
            await _discard_project_socket_acceptance(
                sid,
                pid,
                socket_session,
                room_entered=room_entered,
            )
            return False

        await sio.emit("project_state", project_state, room=sid)
        if _get_project_socket_session(sid, pid) is not socket_session:
            await _discard_project_socket_acceptance(
                sid,
                pid,
                socket_session,
                room_entered=room_entered,
            )
            return False
        await _drain_project_block_operation_publications(pid)
        if _get_project_socket_session(sid, pid) is not socket_session:
            await _discard_project_socket_acceptance(
                sid,
                pid,
                socket_session,
                room_entered=room_entered,
            )
            return False
        analytics.editor_session_started(socket_session, environ)
        return None
    except Exception:
        await _discard_project_socket_acceptance(
            sid,
            pid,
            socket_session,
            room_entered=room_entered,
        )
        raise


@sio.event
async def disconnect(sid):
    session = _sid_info.pop(sid, None)
    project_id = session.get("project_id") if session else None
    if session:
        analytics.editor_session_ended(session)
    project_users = presence.get(project_id)
    if project_users and sid in project_users:
        project_users.pop(sid)
        if not project_users:
            presence.pop(project_id, None)
            project_presence_broadcaster.cancel(project_id)
            presence_changes.pop(project_id, None)
            analytics.room_emptied(project_id)
        await _broadcast_presence(project_id)

    # A socket only hosts or asks to join its own project's hub.
    remote_session = _remote_hub_sessions.get(project_id)
    if remote_session is not None:
        if remote_session.host_sid == sid:
            _remote_hub_sessions.pop(project_id, None)
            await _broadcast_remote_hub_state(project_id)
        else:
            pending_identities = [
                identity
                for identity, request in remote_session.pending.items()
                if request.sid == sid
            ]
            for identity in pending_identities:
                remote_session.pending.pop(identity, None)
            if pending_identities:
                await _broadcast_remote_hub_state(project_id)

    voice_project_id = session.get("project_id") if session else None
    if voice_project_id is not None:
        room = voice_rooms.get(voice_project_id)
        participant = room.pop(sid, None) if room else None
        if room is not None and not room:
            voice_rooms.pop(voice_project_id, None)
        analytics.voice_left(voice_project_id, sid)
        if participant:
            await sio.emit(
                "voice_participant_left",
                {
                    "projectId": voice_project_id,
                    "sid": sid,
                    "userId": participant["user_id"],
                    "userName": participant["user_name"],
                },
                room=f"project_{voice_project_id}",
            )


@sio.event
@_socket_rate_limited
async def cursor(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return
    valid_cursor, cursor_pos = _normalize_cursor_presence(data.get("cursor"))
    if valid_cursor and pid in presence and sid in presence[pid]:
        presence[pid][sid]["cursor"] = cursor_pos
        _schedule_presence_broadcast(pid, sid)


@sio.event
@_socket_rate_limited
async def blocks_presence(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return
    valid_presence, block_presence = _normalize_block_presence(data.get("presence"))
    if valid_presence and pid in presence and sid in presence[pid]:
        presence[pid][sid]["block_presence"] = block_presence
        _schedule_presence_broadcast(pid, sid)


@sio.event
@_socket_rate_limited
async def voice_join(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    room = voice_rooms.setdefault(pid, {})
    existing = room.get(sid)
    if existing:
        existing["sid"] = sid
        existing["user_id"] = int(session["user_id"])
        existing["user_name"] = session.get("name") or f"User {session['user_id']}"
        if not isinstance(existing.get("muted"), bool):
            existing["muted"] = False
        if not isinstance(existing.get("speaking"), bool):
            existing["speaking"] = False
        await sio.emit("voice_state", {"projectId": pid, "participants": _voice_participants_payload(pid)}, room=sid)
        return

    room[sid] = {
        "sid": sid,
        "user_id": int(session["user_id"]),
        "user_name": session.get("name") or f"User {session['user_id']}",
        "muted": False,
        "speaking": False,
    }
    analytics.voice_joined(pid, sid, int(session["user_id"]))

    await sio.emit("voice_state", {"projectId": pid, "participants": _voice_participants_payload(pid)}, room=sid)
    await sio.emit("voice_participant_joined", {"projectId": pid, "participant": room[sid]}, room=f"project_{pid}", skip_sid=sid)


@sio.event
@_socket_rate_limited
async def voice_leave(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    room = voice_rooms.get(pid)
    participant = room.pop(sid, None) if room else None
    if room is not None and not room:
        voice_rooms.pop(pid, None)
    analytics.voice_left(pid, sid)
    if participant:
        await sio.emit(
            "voice_participant_left",
            {
                "projectId": pid,
                "sid": sid,
                "userId": participant["user_id"],
                "userName": participant["user_name"],
            },
            room=f"project_{pid}",
        )


async def _relay_voice_signal(sid, data, event: str, field: str, field_type: type) -> None:
    """Forward one WebRTC signaling message to another voice participant."""
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    to_sid = data.get("toSid")
    value = data.get(field)
    if project_id is None or not isinstance(to_sid, str) or not isinstance(value, field_type):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return
    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return
    room = voice_rooms.get(pid) or {}
    if sid not in room or to_sid not in room:
        return
    await sio.emit(
        event,
        {
            "projectId": pid,
            "fromSid": sid,
            "fromUserId": room[sid]["user_id"],
            "fromUserName": room[sid]["user_name"],
            field: value,
        },
        room=to_sid,
    )


@sio.event
@_socket_rate_limited
async def voice_commit(sid, data):
    # The answerer's fingerprint commitment; see client/src/editor/voiceSafetyCode.js.
    await _relay_voice_signal(sid, data, "voice_commit", "commit", str)


@sio.event
@_socket_rate_limited
async def voice_offer(sid, data):
    await _relay_voice_signal(sid, data, "voice_offer", "sdp", dict)


@sio.event
@_socket_rate_limited
async def voice_answer(sid, data):
    await _relay_voice_signal(sid, data, "voice_answer", "sdp", dict)


@sio.event
@_socket_rate_limited
async def voice_ice(sid, data):
    await _relay_voice_signal(sid, data, "voice_ice", "candidate", dict)


@sio.event
@_socket_rate_limited
async def voice_state(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    if project_id is None:
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return
    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    room = voice_rooms.get(pid) or {}
    participant = room.get(sid)
    if not participant:
        return

    muted = data.get("muted")
    speaking = data.get("speaking")
    has_changes = False
    if isinstance(muted, bool) and participant.get("muted") != muted:
        participant["muted"] = muted
        has_changes = True
    if isinstance(speaking, bool) and participant.get("speaking") != speaking:
        participant["speaking"] = speaking
        has_changes = True
    if not has_changes:
        return

    await sio.emit(
        "voice_participant_state",
        {
            "projectId": pid,
            "sid": sid,
            "userId": participant["user_id"],
            "userName": participant["user_name"],
            "muted": participant["muted"],
            "speaking": participant["speaking"],
        },
        room=f"project_{pid}",
    )


SESSION_CHAT_MAX_LENGTH = 500


@sio.event
@_socket_rate_limited
async def session_chat(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    message_raw = data.get("message")
    if project_id is None or not isinstance(message_raw, str):
        return
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return

    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    message = message_raw.strip()
    if not message or len(message) > SESSION_CHAT_MAX_LENGTH:
        return
    if not _rate_limit_allowed(f"session-chat:{session['user_id']}", SESSION_CHAT_RATE_LIMIT_PER_MINUTE):
        return
    analytics.record_event_now("session_chat_sent", user_id=session["user_id"], project_id=pid)

    await sio.emit(
        "session_chat",
        {
            "projectId": pid,
            "userId": session["user_id"],
            "userName": session.get("name") or f"User {session['user_id']}",
            "message": message,
            "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(),
        },
        room=f"project_{pid}",
    )
