import asyncio
import hashlib
import json
import re
import time
import logging
from typing import Any, Dict, List, Optional

from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from . import database, models
from .access import _get_project_socket_session, _project_socket_session_is_current
from .database import DATABASE_URL
from .project_types import _block_workspace_starter, _project_supports_blocks
from .rate_limit import _socket_rate_limited
from .realtime import (
    BLOCK_COLLABORATION_PROTOCOL_VERSION,
    MAX_WS_PAYLOAD_BYTES,
    _BlockOp,
    _BlockSyncState,
    _block_locks,
    _block_publication_locks,
    _block_publication_project_locks,
    _block_states,
    _sid_info,
    sio,
)

logger = logging.getLogger("pycollab.runtime")


MAX_BLOCK_EVENT_BYTES = min(MAX_WS_PAYLOAD_BYTES, 64 * 1024)
MAX_BLOCK_OP_ID_LENGTH = 128
BLOCK_WORKSPACE_HASH_PATTERN = re.compile(r"^[0-9a-f]{64}$")
DEFAULT_BLOCK_DOCUMENT_NAME = "Blocks"
BLOCK_WORKSPACE_VERSION = 1
MAX_BLOCK_OPS_BUFFER = 2000  # per document, before block sync falls back to a snapshot
MAX_BLOCK_REPLAY_BYTES = 1_000_000  # each op carries the whole workspace; past this, send one snapshot
MAX_BLOCK_DEDUP_TOMBSTONES = 20000  # longer-lived operation IDs, independent of replay retention
BLOCK_PUBLICATION_RETRY_SECONDS = 5.0


def _reject_nonstandard_json_constant(value: str):
    raise ValueError(f"Invalid JSON constant: {value}")


def _is_valid_block_workspace_json(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        if len(value.encode("utf-8")) > MAX_WS_PAYLOAD_BYTES:
            return False
        payload = json.loads(value, parse_constant=_reject_nonstandard_json_constant)
    except (TypeError, ValueError, OverflowError, RecursionError, UnicodeError):
        return False
    return isinstance(payload, dict)


def _is_valid_block_event(event: Any) -> bool:
    if not isinstance(event, dict):
        return False
    event_type = event.get("type")
    return event == {} or (isinstance(event_type, str) and bool(event_type.strip()))


def _normalize_block_events(events: Any, legacy_event: Any = None) -> Optional[List[Dict[str, Any]]]:
    if events is None:
        events = [legacy_event] if legacy_event is not None else None
    if not isinstance(events, list) or not events or not all(_is_valid_block_event(event) for event in events):
        return None
    try:
        encoded = json.dumps(events, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError, OverflowError, RecursionError, UnicodeError):
        return None
    if len(encoded) > MAX_BLOCK_EVENT_BYTES:
        return None
    return events


def _block_workspace_hash(workspace_json: str) -> str:
    return hashlib.sha256((workspace_json or "{}").encode("utf-8")).hexdigest()


def _block_operation_payload_hash(
    *,
    protocol_version: int,
    epoch: str,
    base_revision: int,
    base_hash: str,
    events: List[Dict[str, Any]],
    workspace_json: str,
) -> str:
    payload = json.dumps(
        {
            "protocolVersion": protocol_version,
            "epoch": epoch,
            "baseRev": base_revision,
            "baseHash": base_hash,
            "events": events,
            "workspaceJson": workspace_json,
        },
        allow_nan=False,
        ensure_ascii=False,
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _initialize_block_document_collaboration(
    document: models.ProjectBlockDocument,
    workspace_json: str,
) -> None:
    document.workspace_json = workspace_json or "{}"
    document.epoch = models.generate_block_document_epoch()
    document.revision = 0
    document.base_revision = 0
    document.workspace_hash = _block_workspace_hash(document.workspace_json)
    document.protocol_version = BLOCK_COLLABORATION_PROTOCOL_VERSION


def _block_state_snapshot(state: _BlockSyncState) -> tuple[str, int]:
    with state.snapshot_lock:
        return state.workspace_json, state.rev


def _delete_block_collaboration_rows(db: Session, document_ids: List[int]) -> None:
    if not document_ids:
        return
    db.query(models.ProjectBlockOperation).filter(
        models.ProjectBlockOperation.document_id.in_(document_ids)
    ).delete(synchronize_session=False)
    db.query(models.ProjectBlockOperationTombstone).filter(
        models.ProjectBlockOperationTombstone.document_id.in_(document_ids)
    ).delete(synchronize_session=False)
    db.query(models.ProjectBlockOperationPublication).filter(
        models.ProjectBlockOperationPublication.document_id.in_(document_ids)
    ).delete(synchronize_session=False)


def _delete_project_block_operations(db: Session, project_ids: List[int]) -> List[int]:
    if not project_ids:
        return []
    document_ids = [
        document_id
        for (document_id,) in db.query(models.ProjectBlockDocument.id).filter(
            models.ProjectBlockDocument.project_id.in_(project_ids)
        ).all()
    ]
    _delete_block_collaboration_rows(db, document_ids)
    return document_ids


def _retire_block_collaboration_actor(
    db: Session,
    user_id: int,
    *,
    excluded_project_ids: Optional[List[int]] = None,
) -> List[int]:
    authored_document_ids = {
        document_id
        for (document_id,) in db.query(models.ProjectBlockOperation.document_id)
        .filter(models.ProjectBlockOperation.user_id == user_id)
        .all()
    }
    authored_document_ids.update(
        document_id
        for (document_id,) in db.query(models.ProjectBlockOperationTombstone.document_id)
        .filter(models.ProjectBlockOperationTombstone.user_id == user_id)
        .all()
    )
    if not authored_document_ids:
        return []

    query = db.query(models.ProjectBlockDocument).filter(
        models.ProjectBlockDocument.id.in_(authored_document_ids)
    )
    if excluded_project_ids:
        query = query.filter(
            ~models.ProjectBlockDocument.project_id.in_(excluded_project_ids)
        )
    documents = query.all()
    document_ids = [document.id for document in documents]
    if not document_ids:
        return []

    db.query(models.ProjectBlockDocument).filter(
        models.ProjectBlockDocument.id.in_(document_ids)
    ).update(
        {
            models.ProjectBlockDocument.base_revision:
                models.ProjectBlockDocument.revision,
        },
        synchronize_session=False,
    )
    db.query(models.ProjectBlockOperation).filter(
        models.ProjectBlockOperation.document_id.in_(document_ids)
    ).delete(synchronize_session=False)
    db.query(models.ProjectBlockOperationTombstone).filter(
        models.ProjectBlockOperationTombstone.document_id.in_(document_ids),
        models.ProjectBlockOperationTombstone.user_id == user_id,
    ).delete(synchronize_session=False)
    return document_ids


def _block_state_metadata(state: _BlockSyncState) -> Dict[str, Any]:
    return {
        "epoch": state.epoch,
        "rev": state.rev,
        "baseRev": state.base_rev,
        "workspaceHash": state.workspace_hash,
        "protocolVersion": state.protocol_version,
    }


def _block_snapshot_payload(
    state: _BlockSyncState,
    project_id: int,
    document_id: int,
    *,
    op_id: Optional[str] = None,
) -> Dict[str, Any]:
    payload = {
        "projectId": project_id,
        "documentId": document_id,
        **_block_state_metadata(state),
        "workspaceJson": state.workspace_json,
    }
    if op_id is not None:
        payload["opId"] = op_id
    return payload


def _is_sqlite_busy_error(exc: OperationalError) -> bool:
    if not DATABASE_URL.startswith("sqlite"):
        return False
    original = getattr(exc, "orig", exc)
    error_code = getattr(original, "sqlite_errorcode", None)
    if isinstance(error_code, int) and error_code & 0xFF in {5, 6}:
        return True
    message = str(original).lower()
    return any(
        marker in message
        for marker in (
            "database is locked",
            "database table is locked",
            "database schema is locked",
        )
    )


def _block_outcome_after_sqlite_contention(
    project_id: int,
    document_id: int,
    user_id: int,
    op_id: str,
    payload_hash: Optional[str],
    *,
    sid: Optional[str] = None,
    expected_session: Optional[Dict[str, Any]] = None,
    attempts: int = 3,
) -> Optional[tuple[str, Dict[str, Any]]]:
    for attempt in range(attempts):
        if expected_session is not None and (
            sid is None
            or not _project_socket_session_is_current(
                sid,
                project_id,
                user_id,
                expected_session,
            )
        ):
            return None

        db = database.SessionLocal()
        try:
            _block_states.pop(document_id, None)
            if expected_session is None:
                state = _ensure_block_state(db, project_id, document_id)
            else:
                state = _ensure_block_state(
                    db,
                    project_id,
                    document_id,
                    commit_repairs=False,
                )
            if state is None:
                return None
            if expected_session is not None and not _project_socket_session_is_current(
                sid,
                project_id,
                user_id,
                expected_session,
            ):
                return None
            outcome = (
                _block_tombstone_outcome(
                    db,
                    state,
                    project_id,
                    document_id,
                    user_id,
                    op_id,
                    payload_hash,
                )
                if payload_hash is not None
                else None
            ) or (
                "blocks_snapshot",
                _block_snapshot_payload(
                    state,
                    project_id,
                    document_id,
                    op_id=op_id,
                ),
            )
            if expected_session is not None:
                db.commit()
            return outcome
        except OperationalError as exc:
            db.rollback()
            _block_states.pop(document_id, None)
            if not _is_sqlite_busy_error(exc) or attempt + 1 >= attempts:
                return None
            time.sleep(0.01 * (attempt + 1))
        finally:
            db.close()
    return None


def _block_tombstone_outcome(
    db: Session,
    state: _BlockSyncState,
    project_id: int,
    document_id: int,
    user_id: int,
    op_id: str,
    payload_hash: str,
) -> Optional[tuple[str, Dict[str, Any]]]:
    tombstone = (
        db.query(models.ProjectBlockOperationTombstone)
        .filter(
            models.ProjectBlockOperationTombstone.document_id == document_id,
            models.ProjectBlockOperationTombstone.epoch == state.epoch,
            models.ProjectBlockOperationTombstone.user_id == user_id,
            models.ProjectBlockOperationTombstone.op_id == op_id,
        )
        .first()
    )
    if tombstone is None:
        return None
    if tombstone.payload_hash != payload_hash:
        return (
            "blocks_snapshot",
            _block_snapshot_payload(state, project_id, document_id, op_id=op_id),
        )
    return (
        "blocks_op_ack",
        {
            "projectId": project_id,
            "documentId": document_id,
            "opId": op_id,
            "epoch": tombstone.epoch,
            "rev": tombstone.revision,
            "baseRev": tombstone.base_revision,
            "workspaceHash": tombstone.result_hash,
            "protocolVersion": tombstone.protocol_version,
        },
    )


def _block_hash_at_revision(state: _BlockSyncState, revision: int) -> Optional[str]:
    if revision == state.rev:
        return state.workspace_hash
    for op in state.ops:
        if op.revision == revision + 1:
            return op.base_hash
    return None


def _block_ops_payload(state: _BlockSyncState, from_rev: int) -> List[Dict[str, Any]]:
    return [
        {
            "epoch": state.epoch,
            "rev": op.revision,
            "baseRev": op.revision - 1,
            "baseHash": op.base_hash,
            "workspaceHash": op.result_hash,
            "protocolVersion": state.protocol_version,
            "events": op.events,
            "event": op.events[-1],
            "opId": op.op_id,
            "userId": op.user_id,
            "workspaceJson": op.workspace_json,
        }
        for op in state.ops
        if op.revision > from_rev
    ]


def _block_op_replay_bytes(events: List[Dict[str, Any]], workspace_json: str) -> int:
    # The workspace is escaped again inside the message; events go out twice
    # (`events` and the legacy `event`).
    return len(json.dumps(workspace_json)) + 2 * len(json.dumps(events)) + 256


def _block_ops_fit_replay(state: _BlockSyncState, from_rev: int) -> bool:
    return sum(op.replay_bytes for op in state.ops if op.revision > from_rev) <= MAX_BLOCK_REPLAY_BYTES


def _replayable_suffix(ops: List[_BlockOp]) -> List[_BlockOp]:
    """The newest ops one replay can carry. Older ones are only ever replaced
    by a snapshot, so they aren't kept, in memory or in the database."""
    kept: List[_BlockOp] = []
    budget = MAX_BLOCK_REPLAY_BYTES
    for op in reversed(ops):
        if len(kept) == MAX_BLOCK_OPS_BUFFER or op.replay_bytes > budget:
            break
        budget -= op.replay_bytes
        kept.append(op)
    return kept[::-1]


def _next_block_publication(project_id: int, document_id: int) -> Optional[tuple[int, str, int, Dict[str, Any]]]:
    """The document's oldest unsent publication as (id, epoch, revision, payload),
    discarding any left over from an earlier epoch; None when there's nothing to send."""
    db = database.SessionLocal()
    try:
        while True:
            publication = (
                db.query(models.ProjectBlockOperationPublication)
                .filter(models.ProjectBlockOperationPublication.document_id == document_id)
                .order_by(models.ProjectBlockOperationPublication.revision.asc())
                .first()
            )
            if publication is None:
                return None
            publication_id = publication.id
            publication_epoch = publication.epoch
            publication_revision = publication.revision
            publication_payload_json = publication.payload_json
            current_document = (
                db.query(
                    models.ProjectBlockDocument.project_id,
                    models.ProjectBlockDocument.epoch,
                )
                .filter(models.ProjectBlockDocument.id == document_id)
                .first()
            )
            if (
                current_document is None
                or current_document.project_id != project_id
                or current_document.epoch != publication_epoch
            ):
                db.query(models.ProjectBlockOperationPublication).filter(
                    models.ProjectBlockOperationPublication.id == publication_id,
                    models.ProjectBlockOperationPublication.document_id == document_id,
                    models.ProjectBlockOperationPublication.epoch == publication_epoch,
                    models.ProjectBlockOperationPublication.revision == publication_revision,
                ).delete(synchronize_session=False)
                db.commit()
                logger.warning(
                    "Discarded stale block publication document=%s epoch=%s revision=%s",
                    document_id,
                    publication_epoch,
                    publication_revision,
                )
                continue
            try:
                payload = json.loads(publication_payload_json)
            except (TypeError, ValueError, RecursionError):
                logger.error(
                    "Invalid block publication payload document=%s revision=%s",
                    document_id,
                    publication_revision,
                )
                return None
            if not isinstance(payload, dict):
                logger.error(
                    "Invalid block publication object document=%s revision=%s",
                    document_id,
                    publication_revision,
                )
                return None
            if (
                payload.get("projectId") != project_id
                or payload.get("documentId") != document_id
                or payload.get("epoch") != publication_epoch
                or payload.get("rev") != publication_revision
            ):
                logger.error(
                    "Mismatched block publication payload document=%s revision=%s",
                    document_id,
                    publication_revision,
                )
                return None
            return publication_id, publication_epoch, publication_revision, payload
    finally:
        db.close()


def _clear_block_publication(document_id: int, publication_id: int, epoch: str, revision: int) -> bool:
    db = database.SessionLocal()
    try:
        deleted = (
            db.query(models.ProjectBlockOperationPublication)
            .filter(
                models.ProjectBlockOperationPublication.id == publication_id,
                models.ProjectBlockOperationPublication.document_id == document_id,
                models.ProjectBlockOperationPublication.epoch == epoch,
                models.ProjectBlockOperationPublication.revision == revision,
            )
            .delete(synchronize_session=False)
        )
        db.commit()
        return bool(deleted)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


async def _drain_block_operation_publications_under_project_lock(
    project_id: int,
    document_id: int,
) -> int:
    # Database work runs in threads; only the emit happens on the event loop.
    published = 0
    async with _block_publication_locks.hold(document_id):
        while True:
            publication = await asyncio.to_thread(_next_block_publication, project_id, document_id)
            if publication is None:
                return published
            publication_id, epoch, revision, payload = publication
            try:
                await sio.emit(
                    "blocks_op",
                    payload,
                    room=f"project_{project_id}",
                )
            except Exception:
                logger.exception(
                    "Failed to publish committed block operation document=%s revision=%s",
                    document_id,
                    revision,
                )
                return published
            try:
                if await asyncio.to_thread(_clear_block_publication, document_id, publication_id, epoch, revision):
                    published += 1
            except Exception:
                logger.exception(
                    "Failed to clear block publication document=%s revision=%s",
                    document_id,
                    revision,
                )
                return published


async def _drain_block_operation_publications(
    project_id: int,
    document_id: int,
) -> int:
    async with _block_publication_project_locks.hold(project_id):
        return await _drain_block_operation_publications_under_project_lock(
            project_id,
            document_id,
        )


def _documents_with_pending_publications(project_id: int) -> List[int]:
    db = database.SessionLocal()
    try:
        return [
            document_id
            for (document_id,) in (
                db.query(models.ProjectBlockOperationPublication.document_id)
                .join(
                    models.ProjectBlockDocument,
                    models.ProjectBlockDocument.id
                    == models.ProjectBlockOperationPublication.document_id,
                )
                .filter(models.ProjectBlockDocument.project_id == project_id)
                .distinct()
                .all()
            )
        ]
    finally:
        db.close()


async def _drain_project_block_operation_publications(project_id: int) -> int:
    document_ids = await asyncio.to_thread(_documents_with_pending_publications, project_id)
    published = 0
    for document_id in document_ids:
        published += await _drain_block_operation_publications(
            project_id,
            document_id,
        )
    return published


def _ensure_block_state(
    db: Session,
    project_id: int,
    document_id: int,
    *,
    commit_repairs: bool = True,
) -> Optional[_BlockSyncState]:
    state = _block_states.get(document_id)
    if state and state.project_id == project_id:
        # Reuse the cache only while it matches the durable row; another writer
        # (REST update, restore, a failed commit) may have moved the document on.
        durable = (
            db.query(
                models.ProjectBlockDocument.epoch,
                models.ProjectBlockDocument.revision,
                models.ProjectBlockDocument.base_revision,
                models.ProjectBlockDocument.workspace_hash,
            )
            .filter(
                models.ProjectBlockDocument.id == document_id,
                models.ProjectBlockDocument.project_id == project_id,
            )
            .first()
        )
        if durable is not None and tuple(durable) == (
            state.epoch,
            state.rev,
            state.base_rev,
            state.workspace_hash,
        ):
            return state

    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if not project or not _project_supports_blocks(project):
        return None

    doc = (
        db.query(models.ProjectBlockDocument)
        .filter(
            models.ProjectBlockDocument.id == document_id,
            models.ProjectBlockDocument.project_id == project_id,
        )
        .first()
    )
    if not doc:
        return None

    workspace_json = doc.workspace_json or "{}"
    workspace_hash = _block_workspace_hash(workspace_json)
    epoch = doc.epoch or models.generate_block_document_epoch()
    revision = max(0, int(doc.revision or 0))
    base_revision = max(0, min(int(doc.base_revision or 0), revision))
    protocol_version = int(doc.protocol_version or BLOCK_COLLABORATION_PROTOCOL_VERSION)
    integrity_mismatch = bool(doc.workspace_hash and doc.workspace_hash != workspace_hash)
    if integrity_mismatch:
        _delete_block_collaboration_rows(db, [document_id])
        epoch = models.generate_block_document_epoch()
        revision = 0
        base_revision = 0
    operations = (
        db.query(models.ProjectBlockOperation)
        .filter(
            models.ProjectBlockOperation.document_id == document_id,
            models.ProjectBlockOperation.epoch == epoch,
            models.ProjectBlockOperation.revision > base_revision,
            models.ProjectBlockOperation.revision <= revision,
        )
        .order_by(models.ProjectBlockOperation.revision.asc())
        .all()
    )
    ops: List[_BlockOp] = []
    for operation in operations:
        try:
            events = json.loads(operation.events_json)
        except (TypeError, ValueError, RecursionError):
            events = None
        if not isinstance(events, list) or not events:
            continue
        ops.append(
            _BlockOp(
                op_id=operation.op_id,
                user_id=operation.user_id,
                revision=operation.revision,
                events=events,
                workspace_json=operation.result_workspace_json,
                base_hash=operation.base_hash,
                result_hash=operation.result_hash,
                created_at=operation.created_at,
                replay_bytes=_block_op_replay_bytes(events, operation.result_workspace_json),
            )
        )

    # Replay must cover every revision after base_revision. Keep only the
    # unbroken run ending at the current revision; clients older than that
    # get a snapshot instead of a replay with a hole in it.
    contiguous: List[_BlockOp] = []
    for op in reversed(ops):
        if op.revision != revision - len(contiguous):
            break
        contiguous.append(op)
    ops = _replayable_suffix(contiguous[::-1])
    base_revision = revision - len(ops)

    if (
        doc.epoch != epoch
        or doc.workspace_hash != workspace_hash
        or doc.revision != revision
        or doc.base_revision != base_revision
        or doc.protocol_version != protocol_version
    ):
        doc.epoch = epoch
        doc.workspace_hash = workspace_hash
        doc.revision = revision
        doc.base_revision = base_revision
        doc.protocol_version = protocol_version
        if commit_repairs:
            db.commit()
        else:
            db.flush()

    state = _BlockSyncState(
        project_id=project_id,
        workspace_json=workspace_json,
        epoch=epoch,
        workspace_hash=workspace_hash,
        protocol_version=protocol_version,
        rev=revision,
        base_rev=base_revision,
        ops=ops,
    )
    _block_states[document_id] = state
    return state


def _project_block_document_payload(
    document: models.ProjectBlockDocument,
    *,
    include_rev: bool = False,
) -> Dict[str, Any]:
    workspace_json = document.workspace_json or "{}"
    epoch = document.epoch or models.generate_block_document_epoch()
    rev = max(0, int(document.revision or 0))
    base_rev = max(0, min(int(document.base_revision or 0), rev))
    workspace_hash = document.workspace_hash or _block_workspace_hash(workspace_json)
    protocol_version = int(document.protocol_version or BLOCK_COLLABORATION_PROTOCOL_VERSION)
    state = _block_states.get(document.id)
    if state and state.project_id == document.project_id:
        workspace_json, rev = _block_state_snapshot(state)
        epoch = state.epoch
        base_rev = state.base_rev
        workspace_hash = state.workspace_hash
        protocol_version = state.protocol_version

    payload = {
        "id": document.id,
        "name": document.name,
        "workspace_json": workspace_json,
        "workspace_version": document.workspace_version or BLOCK_WORKSPACE_VERSION,
        "generated_entry_module": document.generated_entry_module or "main.py",
        "epoch": epoch,
        "rev": rev,
        "base_rev": base_rev,
        "workspace_hash": workspace_hash,
        "protocol_version": protocol_version,
    }
    return payload


def _derive_block_entry_module(name: Optional[str], fallback: str = "main.py") -> str:
    raw_name = (name or "").strip().lower()
    stem = re.sub(r"[^a-z0-9._-]+", "_", raw_name).strip("._-")
    if not stem:
        return fallback
    if stem.endswith(".py"):
        return stem
    return f"{stem}.py"


def _create_default_block_document(db: Session, project: models.Project) -> models.ProjectBlockDocument:
    workspace_json = _block_workspace_starter(project)
    block_document = models.ProjectBlockDocument(
        project_id=project.id,
        name=DEFAULT_BLOCK_DOCUMENT_NAME,
        workspace_version=BLOCK_WORKSPACE_VERSION,
        generated_entry_module="main.py",
    )
    _initialize_block_document_collaboration(block_document, workspace_json)
    db.add(block_document)
    db.flush()
    project.entry_block_document_id = block_document.id
    return block_document


@sio.event
async def blocks_op(sid, data):
    if not isinstance(data, dict):
        return

    project_id = data.get("projectId")
    document_id = data.get("documentId")
    base_rev = data.get("baseRev")
    op_id = data.get("opId")
    events = _normalize_block_events(data.get("events"), data.get("event"))
    workspace_json = data.get("workspaceJson")
    client_epoch = data.get("epoch")
    client_base_hash = data.get("baseHash")

    if project_id is None or document_id is None or base_rev is None or op_id is None:
        return
    if isinstance(base_rev, bool) or not isinstance(base_rev, int):
        return

    try:
        pid = int(project_id)
        did = int(document_id)
    except (TypeError, ValueError):
        return
    client_rev = base_rev

    if pid <= 0 or did <= 0 or client_rev < 0:
        return
    if not isinstance(op_id, str) or not op_id.strip() or len(op_id) > MAX_BLOCK_OP_ID_LENGTH:
        return
    identity_valid = bool(
        isinstance(client_epoch, str)
        and client_epoch.strip()
        and isinstance(client_base_hash, str)
        and BLOCK_WORKSPACE_HASH_PATTERN.fullmatch(client_base_hash)
    )
    if events is None or not _is_valid_block_workspace_json(workspace_json):
        return

    session = _get_project_socket_session(sid, pid, require_edit=True)
    if not session:
        return

    user_id = int(session["user_id"])

    def apply_operation() -> Optional[tuple[str, Dict[str, Any]]]:
        db = database.SessionLocal()
        outcome: Optional[tuple[str, Dict[str, Any]]] = None
        payload_hash: Optional[str] = None
        try:
            if not _project_socket_session_is_current(
                sid,
                pid,
                user_id,
                session,
            ):
                return

            state = _ensure_block_state(
                db,
                pid,
                did,
                commit_repairs=False,
            )
            if not state:
                return

            events_json = json.dumps(
                events,
                allow_nan=False,
                ensure_ascii=False,
                separators=(",", ":"),
                sort_keys=True,
            )
            result_hash = _block_workspace_hash(workspace_json)
            if identity_valid:
                payload_hash = _block_operation_payload_hash(
                    protocol_version=state.protocol_version,
                    epoch=client_epoch,
                    base_revision=client_rev,
                    base_hash=client_base_hash,
                    events=events,
                    workspace_json=workspace_json,
                )

            if not identity_valid:
                outcome = ("blocks_snapshot", _block_snapshot_payload(state, pid, did, op_id=op_id))
            elif client_epoch == state.epoch and client_rev == state.rev:
                # Not a retry: a retried op is behind the revision its first
                # attempt produced. A reused op id still trips the tombstone's
                # unique constraint, which resolves it like a retry.
                outcome = None
            else:
                outcome = _block_tombstone_outcome(
                    db,
                    state,
                    pid,
                    did,
                    user_id,
                    op_id,
                    payload_hash,
                )

            if outcome is not None:
                pass
            elif client_epoch != state.epoch:
                outcome = ("blocks_snapshot", _block_snapshot_payload(state, pid, did, op_id=op_id))
            elif client_rev < state.base_rev or client_rev > state.rev:
                outcome = ("blocks_snapshot", _block_snapshot_payload(state, pid, did, op_id=op_id))
            elif client_base_hash != _block_hash_at_revision(state, client_rev):
                outcome = ("blocks_snapshot", _block_snapshot_payload(state, pid, did, op_id=op_id))
            elif client_rev != state.rev:
                if _block_ops_fit_replay(state, client_rev):
                    outcome = (
                        "blocks_op_reject",
                        {
                            "projectId": pid,
                            "documentId": did,
                            "expectedRev": state.rev,
                            "opId": op_id,
                            **_block_state_metadata(state),
                            "ops": _block_ops_payload(state, client_rev),
                        },
                    )
                else:
                    outcome = ("blocks_snapshot", _block_snapshot_payload(state, pid, did, op_id=op_id))
            else:
                next_revision = state.rev + 1
                base_hash = state.workspace_hash
                publication_payload = {
                    "projectId": pid,
                    "documentId": did,
                    "epoch": state.epoch,
                    "baseRev": next_revision - 1,
                    "baseHash": base_hash,
                    "workspaceHash": result_hash,
                    "protocolVersion": state.protocol_version,
                    "events": events,
                    "event": events[-1],
                    "rev": next_revision,
                    "opId": op_id,
                    "userId": user_id,
                    "workspaceJson": workspace_json,
                }
                operation = models.ProjectBlockOperation(
                    document_id=did,
                    epoch=state.epoch,
                    revision=next_revision,
                    user_id=user_id,
                    op_id=op_id,
                    events_json=events_json,
                    result_workspace_json=workspace_json,
                    base_hash=base_hash,
                    result_hash=result_hash,
                )
                tombstone = models.ProjectBlockOperationTombstone(
                    document_id=did,
                    epoch=state.epoch,
                    revision=next_revision,
                    base_revision=state.rev,
                    user_id=user_id,
                    op_id=op_id,
                    payload_hash=payload_hash,
                    base_hash=base_hash,
                    result_hash=result_hash,
                    protocol_version=state.protocol_version,
                )
                publication = models.ProjectBlockOperationPublication(
                    document_id=did,
                    epoch=state.epoch,
                    revision=next_revision,
                    payload_json=json.dumps(
                        publication_payload,
                        allow_nan=False,
                        ensure_ascii=False,
                        separators=(",", ":"),
                        sort_keys=True,
                    ),
                )
                db.add_all([operation, tombstone, publication])
                db.flush()
                op = _BlockOp(
                    op_id=op_id,
                    user_id=user_id,
                    revision=next_revision,
                    events=events,
                    workspace_json=workspace_json,
                    base_hash=base_hash,
                    result_hash=result_hash,
                    created_at=operation.created_at,
                    replay_bytes=_block_op_replay_bytes(events, workspace_json),
                )
                retained_ops = _replayable_suffix([*state.ops, op])
                next_base_revision = retained_ops[0].revision - 1 if retained_ops else next_revision
                updated = (
                    db.query(models.ProjectBlockDocument)
                    .filter(
                        models.ProjectBlockDocument.id == did,
                        models.ProjectBlockDocument.project_id == pid,
                        models.ProjectBlockDocument.epoch == state.epoch,
                        models.ProjectBlockDocument.revision == state.rev,
                        models.ProjectBlockDocument.base_revision == state.base_rev,
                        models.ProjectBlockDocument.workspace_hash == state.workspace_hash,
                    )
                    .update(
                        {
                            models.ProjectBlockDocument.workspace_json: workspace_json,
                            models.ProjectBlockDocument.workspace_version: BLOCK_WORKSPACE_VERSION,
                            models.ProjectBlockDocument.revision: next_revision,
                            models.ProjectBlockDocument.base_revision: next_base_revision,
                            models.ProjectBlockDocument.workspace_hash: result_hash,
                            models.ProjectBlockDocument.protocol_version: state.protocol_version,
                        },
                        synchronize_session=False,
                    )
                )
                if updated != 1:
                    db.rollback()
                    _block_states.pop(did, None)
                    outcome = _block_outcome_after_sqlite_contention(
                        pid,
                        did,
                        user_id,
                        op_id,
                        payload_hash,
                        sid=sid,
                        expected_session=session,
                        attempts=1,
                    )
                else:
                    if next_base_revision > state.base_rev:
                        db.query(models.ProjectBlockOperation).filter(
                            models.ProjectBlockOperation.document_id == did,
                            models.ProjectBlockOperation.epoch == state.epoch,
                            models.ProjectBlockOperation.revision <= next_base_revision,
                        ).delete(synchronize_session=False)
                    dedup_floor = max(0, next_revision - MAX_BLOCK_DEDUP_TOMBSTONES)
                    if dedup_floor > 0:
                        db.query(models.ProjectBlockOperationTombstone).filter(
                            models.ProjectBlockOperationTombstone.document_id == did,
                            models.ProjectBlockOperationTombstone.epoch == state.epoch,
                            models.ProjectBlockOperationTombstone.revision <= dedup_floor,
                        ).delete(synchronize_session=False)
                    db.commit()
                    with state.snapshot_lock:
                        state.workspace_json = workspace_json
                        state.workspace_hash = result_hash
                        state.rev = next_revision
                        state.base_rev = next_base_revision
                        state.ops = retained_ops
                    outcome = ("accepted", publication_payload)

            if (
                outcome is not None
                and outcome[0] != "accepted"
                and db.in_transaction()
            ):
                db.commit()
        except IntegrityError:
            db.rollback()
            _block_states.pop(did, None)
            outcome = _block_outcome_after_sqlite_contention(
                pid,
                did,
                user_id,
                op_id,
                payload_hash,
                sid=sid,
                expected_session=session,
                attempts=1,
            )
        except OperationalError as exc:
            db.rollback()
            _block_states.pop(did, None)
            if not _is_sqlite_busy_error(exc):
                logger.exception("Failed to persist block operation document=%s op=%s", did, op_id)
                return
            logger.warning(
                "SQLite block operation contention document=%s op=%s; returning canonical state",
                did,
                op_id,
            )
            outcome = _block_outcome_after_sqlite_contention(
                pid,
                did,
                user_id,
                op_id,
                payload_hash,
                sid=sid,
                expected_session=session,
            )
        except Exception:
            db.rollback()
            _block_states.pop(did, None)
            logger.exception("Failed to persist block operation document=%s op=%s", did, op_id)
            return
        finally:
            db.close()
        return outcome

    # The database work runs in a thread, holding the document's lock, so one
    # collaborator's edit doesn't stall every other socket on the server.
    async with _block_locks.hold(did):
        outcome = await asyncio.to_thread(apply_operation)

    if not outcome:
        return
    outcome_event, outcome_payload = outcome
    if outcome_event != "accepted":
        if outcome_event == "blocks_op_ack":
            await _drain_block_operation_publications(pid, did)
        if not _project_socket_session_is_current(
            sid,
            pid,
            user_id,
            session,
        ):
            return
        try:
            await sio.emit(outcome_event, outcome_payload, room=sid)
        except Exception:
            logger.exception(
                "Failed to send block operation outcome document=%s op=%s event=%s",
                did,
                op_id,
                outcome_event,
            )
        return

    await _drain_block_operation_publications(pid, did)
    if not _project_socket_session_is_current(
        sid,
        pid,
        user_id,
        session,
    ):
        return
    try:
        await sio.emit(
            "blocks_op_ack",
            {
                "projectId": pid,
                "documentId": did,
                "opId": op_id,
                "epoch": outcome_payload["epoch"],
                "rev": outcome_payload["rev"],
                "baseRev": outcome_payload["baseRev"],
                "workspaceHash": outcome_payload["workspaceHash"],
                "protocolVersion": outcome_payload["protocolVersion"],
            },
            room=sid,
        )
    except Exception:
        logger.exception(
            "Failed to acknowledge committed block operation document=%s op=%s",
            did,
            op_id,
        )


@sio.event
@_socket_rate_limited
async def blocks_sync_request(sid, data):
    if not isinstance(data, dict):
        return

    project_id = data.get("projectId")
    document_id = data.get("documentId")
    from_rev = data.get("fromRev")
    client_epoch = data.get("epoch")
    client_hash = data.get("workspaceHash")
    if project_id is None or document_id is None:
        return
    try:
        pid = int(project_id)
        did = int(document_id)
        from_rev_int = int(from_rev) if from_rev is not None else None
    except (TypeError, ValueError):
        return
    if pid <= 0 or did <= 0 or (from_rev_int is not None and from_rev_int < 0):
        return
    if client_epoch is not None and not isinstance(client_epoch, str):
        return
    if client_hash is not None and not isinstance(client_hash, str):
        return

    session = _get_project_socket_session(sid, pid)
    if not session:
        return

    def build_response() -> Optional[tuple[str, Dict[str, Any]]]:
        db = database.SessionLocal()
        previous_state = _block_states.get(did)
        reloaded_state = False
        response: Optional[tuple[str, Dict[str, Any]]] = None
        try:
            reloaded_state = True
            state = _ensure_block_state(
                db,
                pid,
                did,
                commit_repairs=False,
            )
            if not state:
                return
            epoch_mismatch = client_epoch is not None and client_epoch != state.epoch
            expected_hash = (
                _block_hash_at_revision(state, from_rev_int)
                if from_rev_int is not None
                and state.base_rev <= from_rev_int <= state.rev
                else None
            )
            hash_mismatch = client_hash is not None and client_hash != expected_hash
            if (
                epoch_mismatch
                or hash_mismatch
                or from_rev_int is None
                or from_rev_int < state.base_rev
                or from_rev_int > state.rev
            ):
                response = ("blocks_snapshot", _block_snapshot_payload(state, pid, did))
            else:
                if _block_ops_fit_replay(state, from_rev_int):
                    response = (
                        "blocks_ops",
                        {
                            "projectId": pid,
                            "documentId": did,
                            **_block_state_metadata(state),
                            "ops": _block_ops_payload(state, from_rev_int),
                        },
                    )
                else:
                    response = ("blocks_snapshot", _block_snapshot_payload(state, pid, did))
            db.commit()
        except Exception:
            db.rollback()
            if reloaded_state:
                _block_states.pop(did, None)
                if previous_state is not None:
                    _block_states[did] = previous_state
            raise
        finally:
            db.close()
        return response

    async with _block_locks.hold(did):
        if _sid_info.get(sid) is not session:
            return
        response = await asyncio.to_thread(build_response)

    if _get_project_socket_session(sid, pid) is not session:
        return
    await _drain_block_operation_publications(pid, did)
    if _get_project_socket_session(sid, pid) is not session:
        return
    if response:
        response_event, response_payload = response
        await sio.emit(response_event, response_payload, room=sid)
