from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from . import database, models
from .access import (
    _block_actor_can_edit_project,
    _fence_socket_session_lifecycle,
    _get_project_socket_session,
)
from .rate_limit import _socket_rate_limited
from .realtime import (
    _FileOp,
    _FileSyncState,
    _file_locks,
    _file_states,
    _normalize_cursor_presence,
    _sid_info,
    presence,
    sio,
)


MAX_FILE_OPS_BUFFER = 2000  # per file, before we fall back to full sync


def _apply_changeset(text: str, changeset: Any) -> Optional[str]:
    """
    Apply a CodeMirror ChangeSet JSON representation (ChangeSet.toJSON()) to `text`.
    CodeMirror positions count UTF-16 code units, so the text is indexed as UTF-16.
    Returns the updated text, or None if the changeset doesn't apply.
    """
    if not isinstance(changeset, list):
        return None
    units = text.encode("utf-16-le")
    unit_count = len(units) // 2
    pos = 0
    out: List[bytes] = []
    for part in changeset:
        if isinstance(part, int) and not isinstance(part, bool):
            if part < 0 or pos + part > unit_count:
                return None
            out.append(units[pos * 2 : (pos + part) * 2])
            pos += part
            continue
        if isinstance(part, list):
            if not part or not isinstance(part[0], int) or isinstance(part[0], bool):
                return None
            delete_count = part[0]
            if delete_count < 0 or pos + delete_count > unit_count:
                return None
            pos += delete_count
            if len(part) > 1:
                insert_lines = part[1:]
                if not all(isinstance(line, str) for line in insert_lines):
                    return None
                out.append("\n".join(insert_lines).encode("utf-16-le", "surrogatepass"))
            continue
        return None
    if pos != unit_count:
        return None
    try:
        return b"".join(out).decode("utf-16-le")
    except UnicodeDecodeError:
        # The changeset split a surrogate pair.
        return None


def _utf16_length(text: str) -> int:
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def _map_position(changeset: List[Any], pos: int) -> int:
    """
    Where `pos` lands once a ChangeSet JSON is applied, like CodeMirror's
    ChangeDesc.mapPos with its default assoc: text inserted exactly at `pos`
    goes after it, and a position inside replaced text moves to its start.
    """
    old = new = 0
    for part in changeset:
        if isinstance(part, int):
            if pos < old + part:
                return new + pos - old
            old += part
            new += part
            continue
        deleted = part[0]
        if pos < old + deleted or (pos == old and deleted == 0):
            return new
        old += deleted
        new += _utf16_length("\n".join(part[1:]))
    return new + pos - old


def _follow_cursors(
    project_presence: Dict[str, Dict[str, Any]],
    file_id: int,
    changeset: List[Any],
    sender_sid: str,
    sender_cursor: Optional[Dict[str, int]],
) -> None:
    """
    Keep everyone's stored cursor in this file on the same text after an edit,
    and put the sender's where their edit left it, so presence snapshots match
    the document instead of where people last clicked.
    """
    for sid, entry in project_presence.items():
        if sid == sender_sid:
            if sender_cursor is not None:
                entry["cursor"] = sender_cursor
            continue
        cursor = entry.get("cursor")
        if cursor and cursor.get("fileId") == file_id:
            entry["cursor"] = {
                **cursor,
                "from": _map_position(changeset, cursor["from"]),
                "to": _map_position(changeset, cursor["to"]),
            }


def _set_file_content(project_file: models.ProjectFile, content: str) -> bool:
    """Write file content, bumping its durable revision. Returns whether it changed."""
    if (project_file.content or "") == content:
        return False
    project_file.content = content
    project_file.rev = int(project_file.rev or 0) + 1
    return True


def _file_state_from_row(project_file: models.ProjectFile, project_public_id: str) -> _FileSyncState:
    rev = int(project_file.rev or 0)
    state = _FileSyncState(
        project_id=project_file.project_id,
        project_public_id=project_public_id,
        file_created_at=project_file.created_at,
        content=project_file.content or "",
        rev=rev,
        base_rev=rev,
    )
    _file_states[project_file.id] = state
    return state


def _file_state_matches_row(
    state: Optional[_FileSyncState],
    project_file: models.ProjectFile,
    project_public_id: str,
) -> bool:
    return bool(
        state
        and state.project_id == project_file.project_id
        and state.project_public_id == project_public_id
        and state.file_created_at == project_file.created_at
        and state.rev == int(project_file.rev or 0)
        and state.content == (project_file.content or "")
    )


def _ensure_file_state(db: Session, project_id: int, file_id: int) -> Optional[_FileSyncState]:
    pf = (
        db.query(models.ProjectFile)
        .filter(models.ProjectFile.id == file_id, models.ProjectFile.project_id == project_id)
        .first()
    )
    if not pf:
        return None

    project_public_id = (
        db.query(models.Project.public_id)
        .filter(models.Project.id == project_id)
        .scalar()
    )
    if not project_public_id:
        return None

    state = _file_states.get(file_id)
    if _file_state_matches_row(state, pf, project_public_id):
        return state
    return _file_state_from_row(pf, project_public_id)


@sio.event
async def file_op(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    file_id = data.get("fileId")
    base_rev = data.get("baseRev")
    changeset = data.get("changeset")
    op_id = data.get("opId")
    _, cursor = _normalize_cursor_presence(data.get("cursor"))

    if project_id is None or file_id is None or base_rev is None or changeset is None or op_id is None:
        return

    try:
        pid = int(project_id)
        fid = int(file_id)
        client_rev = int(base_rev)
    except (TypeError, ValueError):
        return

    if not isinstance(op_id, str) or not op_id:
        return

    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return
    user_id = int(session["user_id"])
    state = _file_states.get(fid)
    if not state or state.project_id != pid:
        db = database.SessionLocal()
        try:
            state = _ensure_file_state(db, pid, fid)
            if not state:
                return
        finally:
            db.close()

    async with _file_locks.hold(fid):
        state = _file_states.get(fid)
        if not state or state.project_id != pid:
            return
        if _sid_info.get(sid) is not session:
            return

        rejection: Optional[tuple[str, Dict[str, Any]]] = None
        mutation_db = database.SessionLocal()
        try:
            if not _fence_socket_session_lifecycle(mutation_db, session):
                return
            if not _block_actor_can_edit_project(
                mutation_db,
                user_id,
                pid,
                account_incarnation=session.get("account_incarnation"),
            ):
                return
            project_file = (
                mutation_db.query(models.ProjectFile)
                .filter(
                    models.ProjectFile.id == fid,
                    models.ProjectFile.project_id == pid,
                )
                .first()
            )
            if project_file is None:
                return

            if client_rev != state.rev:
                # Client is behind (or ahead). Send missing ops if we still have them,
                # else send a full synchronization payload.
                if client_rev < state.base_rev or client_rev > state.rev:
                    rejection = (
                        "file_sync",
                        {
                            "projectId": pid,
                            "fileId": fid,
                            "rev": state.rev,
                            "content": state.content,
                            "opId": op_id,
                        },
                    )
                else:
                    start_idx = client_rev - state.base_rev
                    ops = []
                    for idx in range(start_idx, len(state.ops)):
                        op = state.ops[idx]
                        ops.append(
                            {
                                "rev": state.base_rev + idx + 1,
                                "changeset": op.changeset,
                                "opId": op.op_id,
                                "userId": op.user_id,
                                "cursor": op.cursor,
                            }
                        )
                    rejection = (
                        "op_reject",
                        {
                            "projectId": pid,
                            "fileId": fid,
                            "expectedRev": state.rev,
                            "opId": op_id,
                            "ops": ops,
                        },
                    )
                mutation_db.commit()
            else:
                next_content = _apply_changeset(state.content, changeset)
                if next_content is None:
                    rejection = (
                        "file_sync",
                        {
                            "projectId": pid,
                            "fileId": fid,
                            "rev": state.rev,
                            "content": state.content,
                            "opId": op_id,
                        },
                    )
                    mutation_db.commit()
                else:
                    project_file.content = next_content
                    project_file.rev = state.rev + 1
                    mutation_db.commit()
        except Exception:
            mutation_db.rollback()
            raise
        finally:
            mutation_db.close()

        if rejection is not None:
            if (
                _get_project_socket_session(
                    sid,
                    pid,
                    require_edit=True,
                )
                is not session
            ):
                return
            event, payload = rejection
            await sio.emit(event, payload, room=sid)
            return

        state.content = next_content
        state.ops.append(_FileOp(op_id=op_id, user_id=user_id, changeset=changeset, cursor=cursor))
        state.rev += 1
        _follow_cursors(presence.get(pid, {}), fid, changeset, sid, cursor)

        # Trim op history to avoid unbounded memory growth.
        if len(state.ops) > MAX_FILE_OPS_BUFFER:
            trim = len(state.ops) - MAX_FILE_OPS_BUFFER
            del state.ops[:trim]
            state.base_rev += trim

        new_rev = state.rev

    # Broadcast to collaborators (excluding the sender). Sender gets an explicit ACK.
    await sio.emit(
        "file_op",
        {"projectId": pid, "fileId": fid, "changeset": changeset, "rev": new_rev, "opId": op_id, "userId": user_id, "cursor": cursor},
        room=f"project_{pid}",
        skip_sid=sid,
    )
    await sio.emit("op_ack", {"projectId": pid, "fileId": fid, "opId": op_id, "rev": new_rev}, room=sid)


@sio.event
@_socket_rate_limited
async def sync_file(sid, data):
    if not isinstance(data, dict):
        return
    project_id = data.get("projectId")
    file_id = data.get("fileId")
    from_rev = data.get("fromRev")
    if project_id is None or file_id is None:
        return
    try:
        pid = int(project_id)
        fid = int(file_id)
        from_rev_int = int(from_rev) if from_rev is not None else None
    except (TypeError, ValueError):
        return

    session = _get_project_socket_session(sid, pid)
    if not session:
        return

    db = database.SessionLocal()
    try:
        state = _ensure_file_state(db, pid, fid)
        if not state:
            return
    finally:
        db.close()

    async with _file_locks.hold(fid):
        state = _file_states.get(fid)
        if not state or state.project_id != pid:
            return

        if from_rev_int is None or from_rev_int < state.base_rev or from_rev_int > state.rev:
            await sio.emit(
                "file_sync",
                {"projectId": pid, "fileId": fid, "rev": state.rev, "content": state.content},
                room=sid,
            )
            return

        if from_rev_int == state.rev:
            await sio.emit("file_ops", {"projectId": pid, "fileId": fid, "rev": state.rev, "ops": []}, room=sid)
            return

        start_idx = from_rev_int - state.base_rev
        ops = []
        for idx in range(start_idx, len(state.ops)):
            op = state.ops[idx]
            ops.append(
                {
                    "rev": state.base_rev + idx + 1,
                    "changeset": op.changeset,
                    "opId": op.op_id,
                    "userId": op.user_id,
                    "cursor": op.cursor,
                }
            )
        await sio.emit("file_ops", {"projectId": pid, "fileId": fid, "rev": state.rev, "ops": ops}, room=sid)
