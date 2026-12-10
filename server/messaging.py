import asyncio
import datetime as dt
import logging
from typing import Any, Dict, List, Optional

import anyio
from sqlalchemy import or_, and_
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from . import analytics, database, models, schemas
from .access import (
    _extract_socket_token,
    _fence_socket_session_lifecycle,
    _fence_user_lifecycle,
    _get_user_from_token,
    _socket_session_active_user,
)
from .auth import get_current_user, get_db
from .clock import utcnow
from .rate_limit import _socket_rate_limited
from .realtime import MESSAGING_NAMESPACE, message_presence, message_sid_info, sio, typing_manager
from .users import (
    _block_state,
    _is_blocked,
    _query_visible_user,
    _require_visible_user,
    _serialize_user,
)

logger = logging.getLogger("pycollab.runtime")
router = APIRouter()


MESSAGE_RATE_LIMIT_PER_MINUTE = 30
REQUEST_RATE_LIMIT_PER_HOUR = 10


def _pair_key(user_a_id: int, user_b_id: int):
    if user_a_id < user_b_id:
        return user_a_id, user_b_id, f"{user_a_id}:{user_b_id}"
    return user_b_id, user_a_id, f"{user_b_id}:{user_a_id}"


def _message_preview(body: str, limit: int = 120) -> str:
    compact = " ".join(body.split())
    return compact[:limit]


def _is_mutual(db: Session, user_a_id: int, user_b_id: int) -> bool:
    follows_ab = (
        db.query(models.Follow)
        .filter(
            models.Follow.follower_id == user_a_id,
            models.Follow.followed_id == user_b_id,
        )
        .first()
    )
    follows_ba = (
        db.query(models.Follow)
        .filter(
            models.Follow.follower_id == user_b_id,
            models.Follow.followed_id == user_a_id,
        )
        .first()
    )
    return bool(follows_ab and follows_ba)


def _enforce_message_rate_limit(db: Session, user_id: int):
    since = utcnow() - dt.timedelta(minutes=1)
    count = (
        db.query(models.Message)
        .filter(
            models.Message.sender_id == user_id,
            models.Message.created_at >= since,
        )
        .count()
    )
    if count >= MESSAGE_RATE_LIMIT_PER_MINUTE:
        raise HTTPException(status_code=429, detail="Message rate limit exceeded")


def _enforce_request_rate_limit(db: Session, user_id: int):
    since = utcnow() - dt.timedelta(hours=1)
    count = (
        db.query(models.Conversation)
        .filter(
            models.Conversation.requester_id == user_id,
            models.Conversation.status == "pending",
            models.Conversation.created_at >= since,
        )
        .count()
    )
    if count >= REQUEST_RATE_LIMIT_PER_HOUR:
        raise HTTPException(status_code=429, detail="Request rate limit exceeded")


def _message_user_room(user_id: int, account_incarnation: str) -> str:
    return f"user_{user_id}_{account_incarnation}"


def _message_user_room_for_user(user: models.User) -> str:
    return _message_user_room(user.id, user.account_incarnation)


def _message_user_room_for_id(db: Session, user_id: int) -> Optional[str]:
    account_incarnation = db.query(models.User.account_incarnation).filter(
        models.User.id == user_id
    ).scalar()
    if not account_incarnation:
        return None
    return _message_user_room(user_id, account_incarnation)


def _message_socket_session(sid: str) -> Optional[Dict[str, Any]]:
    raw_session = message_sid_info.get(sid)
    if not isinstance(raw_session, dict):
        message_sid_info.pop(sid, None)
        return None

    user_id = raw_session.get("user_id")
    account_incarnation = raw_session.get("account_incarnation")
    if not isinstance(user_id, int) or not isinstance(account_incarnation, str):
        message_sid_info.pop(sid, None)
        return None

    db = database.SessionLocal()
    try:
        current = (
            db.query(models.User.id)
            .filter(
                models.User.id == user_id,
                models.User.account_incarnation == account_incarnation,
                models.User.is_banned == False,
            )
            .first()
        )
    finally:
        db.close()
    if current is None:
        message_sid_info.pop(sid, None)
        message_presence.disconnect(user_id, sid, utcnow())
        return None
    return raw_session


def _emit_message_event(event: str, data: dict, room: Optional[str] = None):
    async def emit():
        await sio.emit(event, data, room=room, namespace=MESSAGING_NAMESPACE)

    try:
        asyncio.get_running_loop().create_task(emit())
        return
    except RuntimeError:
        pass
    # Sync routes run in worker threads; hand the emit back to the event loop.
    try:
        anyio.from_thread.run(emit)
    except Exception:
        logger.exception("Failed to emit message event %s", event)


def _emit_message_event_to_user_id(
    db: Session,
    event: str,
    data: dict,
    user_id: int,
) -> None:
    room = _message_user_room_for_id(db, user_id)
    if room is not None:
        _emit_message_event(event, data, room=room)


def _set_presence_row(db: Session, user_id: int, status: str, last_seen_at: dt.datetime):
    row = db.query(models.Presence).filter(models.Presence.user_id == user_id).first()
    if row:
        row.status = status
        row.last_seen_at = last_seen_at
    else:
        db.add(models.Presence(user_id=user_id, status=status, last_seen_at=last_seen_at))


async def _broadcast_presence_update(user_id: int):
    db = database.SessionLocal()
    try:
        presence_row = db.query(models.Presence).filter(models.Presence.user_id == user_id).first()
        if not presence_row:
            return
        conversations = (
            db.query(models.Conversation)
            .filter(
                or_(
                    models.Conversation.user_a_id == user_id,
                    models.Conversation.user_b_id == user_id,
                )
            )
            .all()
        )
        partner_ids = {
            convo.user_b_id if convo.user_a_id == user_id else convo.user_a_id
            for convo in conversations
        }
        if partner_ids:
            blocked_pairs = (
                db.query(models.Block)
                .filter(
                    or_(
                        and_(
                            models.Block.blocker_id == user_id,
                            models.Block.blocked_id.in_(partner_ids),
                        ),
                        and_(
                            models.Block.blocked_id == user_id,
                            models.Block.blocker_id.in_(partner_ids),
                        ),
                    )
                )
                .all()
            )
            blocked_ids = {
                pair.blocked_id if pair.blocker_id == user_id else pair.blocker_id
                for pair in blocked_pairs
            }
            partner_ids.difference_update(blocked_ids)
        room_user_ids = {*partner_ids, user_id}
        room_incarnations = dict(
            db.query(models.User.id, models.User.account_incarnation)
            .filter(models.User.id.in_(room_user_ids))
            .all()
        )
        payload = {
            "user_id": user_id,
            "status": presence_row.status,
            "last_seen_at": presence_row.last_seen_at.isoformat(),
        }
    finally:
        db.close()
    for room_user_id in room_user_ids:
        account_incarnation = room_incarnations.get(room_user_id)
        if not account_incarnation:
            continue
        await sio.emit(
            "presence:update",
            payload,
            room=_message_user_room(room_user_id, account_incarnation),
            namespace=MESSAGING_NAMESPACE,
        )


async def _discard_message_socket_acceptance(
    sid: str,
    session: Dict[str, Any],
    *,
    room_entered: bool,
    presence_registered: bool,
) -> None:
    current_session = message_sid_info.get(sid)
    owns_session = current_session is session
    if not owns_session and current_session is not None:
        return
    if owns_session:
        message_sid_info.pop(sid, None)

    user_id = session.get("user_id")
    account_incarnation = session.get("account_incarnation")
    status_changed = False
    if presence_registered and type(user_id) is int:
        status_changed = message_presence.disconnect(
            user_id,
            sid,
            utcnow(),
        )

    identity_is_current = False
    if (
        presence_registered
        and type(user_id) is int
        and isinstance(account_incarnation, str)
    ):
        cleanup_db = database.SessionLocal()
        try:
            identity_is_current = _fence_user_lifecycle(
                cleanup_db,
                user_id,
                require_active=True,
                account_incarnation=account_incarnation,
            )
            if identity_is_current:
                entry = message_presence.get(user_id)
                status = entry["status"] if entry else "offline"
                _set_presence_row(
                    cleanup_db,
                    user_id,
                    status,
                    utcnow(),
                )
                cleanup_db.commit()
            else:
                cleanup_db.rollback()
        except Exception:
            cleanup_db.rollback()
            logger.warning(
                "Failed to persist messaging acceptance cleanup sid=%s user_id=%s",
                sid,
                user_id,
            )
        finally:
            cleanup_db.close()

    if room_entered and type(user_id) is int and isinstance(account_incarnation, str):
        try:
            await sio.leave_room(
                sid,
                _message_user_room(user_id, account_incarnation),
                namespace=MESSAGING_NAMESPACE,
            )
        except Exception:
            logger.warning(
                "Failed to leave messaging room after rejected acceptance sid=%s user_id=%s",
                sid,
                user_id,
            )

    if status_changed and identity_is_current and type(user_id) is int:
        try:
            await _broadcast_presence_update(user_id)
        except Exception:
            logger.warning(
                "Failed to broadcast messaging presence cleanup sid=%s user_id=%s",
                sid,
                user_id,
            )


@sio.on("connect", namespace=MESSAGING_NAMESPACE)
async def connect_messages(sid, environ, auth=None):
    token = _extract_socket_token(auth)
    user = await _get_user_from_token(token) if token else None
    if user is None:
        return False

    socket_session = {
        "user_id": user.id,
        "account_incarnation": user.account_incarnation,
    }
    message_sid_info[sid] = socket_session

    validation_db = database.SessionLocal()
    try:
        if (
            message_sid_info.get(sid) is not socket_session
            or not _fence_socket_session_lifecycle(
                validation_db,
                socket_session,
            )
            or _socket_session_active_user(validation_db, socket_session) is None
        ):
            validation_db.rollback()
            await _discard_message_socket_acceptance(
                sid,
                socket_session,
                room_entered=False,
                presence_registered=False,
            )
            return False
        validation_db.commit()
    except Exception:
        validation_db.rollback()
        await _discard_message_socket_acceptance(
            sid,
            socket_session,
            room_entered=False,
            presence_registered=False,
        )
        raise
    finally:
        validation_db.close()

    room_entered = False
    presence_registered = False
    try:
        await sio.enter_room(
            sid,
            _message_user_room(user.id, user.account_incarnation),
            namespace=MESSAGING_NAMESPACE,
        )
        room_entered = True
        if message_sid_info.get(sid) is not socket_session:
            await _discard_message_socket_acceptance(
                sid,
                socket_session,
                room_entered=room_entered,
                presence_registered=presence_registered,
            )
            return False

        presence_db = database.SessionLocal()
        try:
            if (
                message_sid_info.get(sid) is not socket_session
                or not _fence_socket_session_lifecycle(
                    presence_db,
                    socket_session,
                )
                or _socket_session_active_user(presence_db, socket_session) is None
            ):
                presence_db.rollback()
                await _discard_message_socket_acceptance(
                    sid,
                    socket_session,
                    room_entered=room_entered,
                    presence_registered=presence_registered,
                )
                return False
            message_presence.connect(user.id, sid)
            presence_registered = True
            _set_presence_row(
                presence_db,
                user.id,
                "online",
                utcnow(),
            )
            presence_db.commit()
        except Exception:
            presence_db.rollback()
            raise
        finally:
            presence_db.close()

        if message_sid_info.get(sid) is not socket_session:
            await _discard_message_socket_acceptance(
                sid,
                socket_session,
                room_entered=room_entered,
                presence_registered=presence_registered,
            )
            return False
        await _broadcast_presence_update(user.id)
        if message_sid_info.get(sid) is not socket_session:
            await _discard_message_socket_acceptance(
                sid,
                socket_session,
                room_entered=room_entered,
                presence_registered=presence_registered,
            )
            return False
        timezone = auth.get("tz") if isinstance(auth, dict) and isinstance(auth.get("tz"), str) else None
        socket_session["analytics"] = analytics.socket_context(environ, timezone[:64] if timezone else None)
        analytics.note_activity(user.id, socket_session["analytics"])
        return True
    except Exception:
        await _discard_message_socket_acceptance(
            sid,
            socket_session,
            room_entered=room_entered,
            presence_registered=presence_registered,
        )
        raise


@sio.on("disconnect", namespace=MESSAGING_NAMESPACE)
async def disconnect_messages(sid):
    session = message_sid_info.get(sid)
    if not isinstance(session, dict):
        return
    user_id = session.get("user_id")
    account_incarnation = session.get("account_incarnation")
    if not isinstance(user_id, int) or not isinstance(account_incarnation, str):
        if message_sid_info.get(sid) is session:
            message_sid_info.pop(sid, None)
        return

    now = utcnow()
    entry = message_presence.get(user_id)
    remaining_sids = (
        entry["sids"] - {sid}
        if entry and isinstance(entry.get("sids"), set)
        else set()
    )
    projected_status = "online" if remaining_sids else "offline"
    db = database.SessionLocal()
    try:
        if (
            message_sid_info.get(sid) is not session
            or not _fence_user_lifecycle(
                db,
                user_id,
                require_active=True,
                account_incarnation=account_incarnation,
            )
        ):
            db.rollback()
            if message_sid_info.get(sid) is session:
                message_sid_info.pop(sid, None)
                message_presence.disconnect(user_id, sid, now)
            return
        _set_presence_row(db, user_id, projected_status, now)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

    if message_sid_info.get(sid) is not session:
        return
    message_sid_info.pop(sid, None)
    status_changed = message_presence.disconnect(user_id, sid, now)
    if status_changed:
        await _broadcast_presence_update(user_id)


@sio.on("presence:heartbeat", namespace=MESSAGING_NAMESPACE)
@_socket_rate_limited
async def presence_heartbeat(sid, data=None):
    message_session = message_sid_info.get(sid)
    user_id = message_session.get("user_id") if isinstance(message_session, dict) else None
    if not isinstance(user_id, int):
        return
    now = utcnow()
    status_changed = False
    db = database.SessionLocal()
    try:
        if (
            message_sid_info.get(sid) is not message_session
            or not _fence_socket_session_lifecycle(db, message_session)
            or _socket_session_active_user(db, message_session) is None
        ):
            if message_sid_info.get(sid) is message_session:
                message_sid_info.pop(sid, None)
                message_presence.disconnect(user_id, sid, now)
            return
        status_changed = message_presence.heartbeat(user_id, now)
        _set_presence_row(db, user_id, "online", now)
        db.commit()
        if message_session.get("analytics"):
            analytics.note_activity(user_id, message_session["analytics"], now)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    if status_changed:
        await _broadcast_presence_update(user_id)


@sio.on("join_conversation", namespace=MESSAGING_NAMESPACE)
@_socket_rate_limited
async def join_conversation(sid, data):
    if not isinstance(data, dict):
        return
    conversation_id = data.get("conversation_id")
    message_session = _message_socket_session(sid)
    user_id = message_session.get("user_id") if message_session else None
    if not conversation_id or not isinstance(user_id, int):
        return
    db = database.SessionLocal()
    try:
        conversation = (
            db.query(models.Conversation)
            .filter(models.Conversation.id == conversation_id)
            .first()
        )
        if not conversation:
            return
        if user_id not in (conversation.user_a_id, conversation.user_b_id):
            return
        other_id = _get_other_user_id(conversation, user_id)
        if _is_blocked(db, user_id, other_id):
            return
    finally:
        db.close()
    await sio.enter_room(sid, f"conversation_{conversation_id}", namespace=MESSAGING_NAMESPACE)


@sio.on("leave_conversation", namespace=MESSAGING_NAMESPACE)
@_socket_rate_limited
async def leave_conversation(sid, data):
    if not isinstance(data, dict):
        return
    conversation_id = data.get("conversation_id")
    if not conversation_id:
        return
    await sio.leave_room(sid, f"conversation_{conversation_id}", namespace=MESSAGING_NAMESPACE)


@sio.on("typing:start", namespace=MESSAGING_NAMESPACE)
@_socket_rate_limited
async def typing_start(sid, data):
    if not isinstance(data, dict):
        return
    conversation_id = data.get("conversation_id")
    message_session = _message_socket_session(sid)
    user_id = message_session.get("user_id") if message_session else None
    if not conversation_id or not isinstance(user_id, int):
        return
    db = database.SessionLocal()
    try:
        conversation = (
            db.query(models.Conversation)
            .filter(models.Conversation.id == conversation_id)
            .first()
        )
        if not conversation:
            return
        if conversation.status != "accepted":
            return
        if user_id not in (conversation.user_a_id, conversation.user_b_id):
            return
        other_id = _get_other_user_id(conversation, user_id)
        if _is_blocked(db, user_id, other_id):
            return
    finally:
        db.close()

    if not typing_manager.should_emit(user_id, conversation_id):
        return
    typing_manager.mark_emit(user_id, conversation_id)
    await sio.emit(
        "typing:start",
        {"conversation_id": conversation_id, "user_id": user_id},
        room=f"conversation_{conversation_id}",
        skip_sid=sid,
        namespace=MESSAGING_NAMESPACE,
    )

    async def _emit_stop():
        await sio.emit(
            "typing:stop",
            {"conversation_id": conversation_id, "user_id": user_id},
            room=f"conversation_{conversation_id}",
            skip_sid=sid,
            namespace=MESSAGING_NAMESPACE,
        )

    await typing_manager.schedule_timeout(user_id, conversation_id, _emit_stop)


@sio.on("typing:stop", namespace=MESSAGING_NAMESPACE)
@_socket_rate_limited
async def typing_stop(sid, data):
    if not isinstance(data, dict):
        return
    conversation_id = data.get("conversation_id")
    message_session = _message_socket_session(sid)
    user_id = message_session.get("user_id") if message_session else None
    if not conversation_id or not isinstance(user_id, int):
        return
    db = database.SessionLocal()
    try:
        conversation = (
            db.query(models.Conversation)
            .filter(models.Conversation.id == conversation_id)
            .first()
        )
        if not conversation or conversation.status != "accepted":
            return
        if user_id not in (conversation.user_a_id, conversation.user_b_id):
            return
        other_id = _get_other_user_id(conversation, user_id)
        if _is_blocked(db, user_id, other_id):
            return
    finally:
        db.close()
    typing_manager.cancel_timeout(user_id, conversation_id)
    await sio.emit(
        "typing:stop",
        {"conversation_id": conversation_id, "user_id": user_id},
        room=f"conversation_{conversation_id}",
        skip_sid=sid,
        namespace=MESSAGING_NAMESPACE,
    )


def _get_other_user_id(conversation: models.Conversation, user_id: int) -> int:
    return conversation.user_b_id if conversation.user_a_id == user_id else conversation.user_a_id


def _get_other_user(db: Session, conversation: models.Conversation, user_id: int) -> models.User:
    other_id = _get_other_user_id(conversation, user_id)
    return db.query(models.User).filter(models.User.id == other_id).first()


def _build_conversation_summary(db: Session, conversation: models.Conversation, user_id: int) -> schemas.ConversationSummary:
    other = _get_other_user(db, conversation, user_id)
    block_state = _block_state(db, user_id, other.id)
    unread_count = (
        db.query(models.Message)
        .filter(
            models.Message.conversation_id == conversation.id,
            models.Message.sender_id != user_id,
            models.Message.read_at.is_(None),
        )
        .count()
    )
    if block_state != "none":
        unread_count = 0
    presence_row = db.query(models.Presence).filter(models.Presence.user_id == other.id).first()
    return schemas.ConversationSummary(
        conversation=schemas.ConversationOut.model_validate(conversation),
        other_user=_serialize_user(db, user_id, other),
        unread_count=unread_count,
        online_status=presence_row.status if presence_row else None,
        last_seen_at=presence_row.last_seen_at if presence_row else None,
        is_request_sent=conversation.status == "pending" and conversation.requester_id == user_id,
        block_state=block_state,
    )


def _build_request_summary(db: Session, conversation: models.Conversation, user_id: int) -> schemas.RequestSummary:
    other = _get_other_user(db, conversation, user_id)
    return schemas.RequestSummary(
        conversation=schemas.ConversationOut.model_validate(conversation),
        other_user=_serialize_user(db, user_id, other),
        preview_message=conversation.last_message_preview,
        last_message_at=conversation.last_message_at,
    )


def _build_conversation_detail(
    db: Session,
    conversation: models.Conversation,
    user_id: int,
    messages: List[models.Message],
) -> schemas.ConversationDetail:
    other = _get_other_user(db, conversation, user_id)
    unread_count = (
        db.query(models.Message)
        .filter(
            models.Message.conversation_id == conversation.id,
            models.Message.sender_id != user_id,
            models.Message.read_at.is_(None),
        )
        .count()
    )
    if conversation.status == "accepted":
        can_send = True
    else:
        sent_count = (
            db.query(models.Message)
            .filter(models.Message.conversation_id == conversation.id)
            .count()
        )
        can_send = conversation.requester_id == user_id and sent_count == 0
    block_state = _block_state(db, user_id, other.id)
    if block_state != "none":
        unread_count = 0
        can_send = False
    return schemas.ConversationDetail(
        conversation=schemas.ConversationOut.model_validate(conversation),
        other_user=_serialize_user(db, user_id, other),
        messages=[schemas.MessageOut.model_validate(m) for m in messages],
        unread_count=unread_count,
        block_state=block_state,
        can_send=can_send,
    )


def _create_message(
    db: Session,
    conversation: models.Conversation,
    sender_id: int,
    body: str,
    client_message_id: Optional[str] = None,
) -> models.Message:
    now = utcnow()
    message = models.Message(
        conversation_id=conversation.id,
        sender_id=sender_id,
        body=body,
        created_at=now,
        delivered_at=now,
        client_message_id=client_message_id,
    )
    conversation.last_message_at = now
    conversation.last_message_preview = _message_preview(body)
    conversation.updated_at = now
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


@router.get("/messages/inbox", response_model=List[schemas.ConversationSummary])
def get_inbox(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    conversations = (
        db.query(models.Conversation)
        .filter(
            or_(
                models.Conversation.user_a_id == current_user.id,
                models.Conversation.user_b_id == current_user.id,
            )
        )
        .all()
    )
    filtered = []
    for convo in conversations:
        if convo.status == "pending" and convo.requester_id != current_user.id:
            continue
        other_id = _get_other_user_id(convo, current_user.id)
        other = _query_visible_user(db, other_id)
        if not other:
            continue
        if _block_state(db, current_user.id, other_id) == "blocked_by_them":
            continue
        filtered.append(convo)
    filtered.sort(
        key=lambda c: c.last_message_at or c.created_at,
        reverse=True,
    )
    return [_build_conversation_summary(db, convo, current_user.id) for convo in filtered]


@router.get("/messages/requests", response_model=List[schemas.RequestSummary])
def get_requests(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    conversations = (
        db.query(models.Conversation)
        .filter(
            models.Conversation.status == "pending",
            or_(
                models.Conversation.user_a_id == current_user.id,
                models.Conversation.user_b_id == current_user.id,
            ),
        )
        .all()
    )
    filtered = []
    for convo in conversations:
        if convo.requester_id == current_user.id:
            continue
        other_id = _get_other_user_id(convo, current_user.id)
        other = _query_visible_user(db, other_id)
        if not other:
            continue
        if _is_blocked(db, current_user.id, other_id):
            continue
        filtered.append(convo)
    filtered.sort(key=lambda c: c.last_message_at or c.created_at, reverse=True)
    return [_build_request_summary(db, convo, current_user.id) for convo in filtered]


@router.get("/messages/conversation/{conversation_id}", response_model=schemas.ConversationDetail)
def get_conversation(
    conversation_id: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = (
        db.query(models.Conversation)
        .filter(models.Conversation.id == conversation_id)
        .first()
    )
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if current_user.id not in (conversation.user_a_id, conversation.user_b_id):
        raise HTTPException(status_code=403, detail="Not a participant")
    other_id = _get_other_user_id(conversation, current_user.id)
    if not _query_visible_user(db, other_id):
        raise HTTPException(status_code=404, detail="Conversation not found")
    block_state = _block_state(db, current_user.id, other_id)
    if block_state == "blocked_by_them":
        raise HTTPException(status_code=403, detail="Messaging disabled")
    if block_state == "blocked_by_me":
        return schemas.ConversationDetail(
            conversation=schemas.ConversationOut.model_validate(conversation),
            other_user=_serialize_user(db, current_user.id, _get_other_user(db, conversation, current_user.id)),
            messages=[],
            unread_count=0,
            block_state=block_state,
            can_send=False,
        )

    messages = (
        db.query(models.Message)
        .filter(models.Message.conversation_id == conversation.id)
        .order_by(models.Message.created_at.asc())
        .all()
    )
    unread = [
        m
        for m in messages
        if m.sender_id != current_user.id and m.read_at is None
    ]
    if unread:
        now = utcnow()
        for message in unread:
            message.read_at = now
        db.commit()

    return _build_conversation_detail(db, conversation, current_user.id, messages)


@router.post("/messages/conversation/start", response_model=schemas.ConversationDetail)
def start_conversation(
    payload: schemas.ConversationStart,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.target_user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot message yourself")
    target = _require_visible_user(db, payload.target_user_id)
    if _is_blocked(db, current_user.id, target.id):
        raise HTTPException(status_code=403, detail="Messaging disabled")

    _, _, pair_key = _pair_key(current_user.id, target.id)
    # Locked like /send, so the pending-request message count can't race it.
    conversation = (
        db.query(models.Conversation)
        .filter(models.Conversation.pair_key == pair_key)
        .with_for_update()
        .first()
    )
    if conversation:
        if current_user.is_admin and conversation.status == "pending":
            conversation.status = "accepted"
            conversation.updated_at = utcnow()
            db.commit()
        if payload.initial_message:
            if conversation.status == "pending" and conversation.requester_id != current_user.id:
                raise HTTPException(status_code=403, detail="Request pending approval")
            if conversation.status == "pending":
                sent_count = (
                    db.query(models.Message)
                    .filter(models.Message.conversation_id == conversation.id)
                    .count()
                )
                if sent_count > 0:
                    raise HTTPException(status_code=403, detail="Request already sent")
            _enforce_message_rate_limit(db, current_user.id)
            message = _create_message(
                db,
                conversation,
                current_user.id,
                payload.initial_message,
            )
            _emit_message_event(
                "message:new",
                {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
                room=f"conversation_{conversation.id}",
            )
            _emit_message_event(
                "message:new",
                {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
                room=_message_user_room_for_user(target),
            )
            _emit_message_event(
                "message:new",
                {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
                room=_message_user_room_for_user(current_user),
            )
        messages = (
            db.query(models.Message)
            .filter(models.Message.conversation_id == conversation.id)
            .order_by(models.Message.created_at.asc())
            .all()
        )
        return _build_conversation_detail(db, conversation, current_user.id, messages)

    status_value = "accepted" if current_user.is_admin or _is_mutual(db, current_user.id, target.id) else "pending"
    if status_value == "pending":
        _enforce_request_rate_limit(db, current_user.id)
    user_a_id, user_b_id, pair_key = _pair_key(current_user.id, target.id)
    conversation = models.Conversation(
        user_a_id=user_a_id,
        user_b_id=user_b_id,
        pair_key=pair_key,
        requester_id=current_user.id,
        status=status_value,
    )
    db.add(conversation)
    db.commit()
    db.refresh(conversation)

    _emit_message_event(
        "conversation:new",
        {"conversation": schemas.ConversationOut.model_validate(conversation).model_dump(mode="json")},
        room=_message_user_room_for_user(current_user),
    )
    _emit_message_event(
        "conversation:new",
        {"conversation": schemas.ConversationOut.model_validate(conversation).model_dump(mode="json")},
        room=_message_user_room_for_user(target),
    )

    if payload.initial_message:
        _enforce_message_rate_limit(db, current_user.id)
        message = _create_message(
            db,
            conversation,
            current_user.id,
            payload.initial_message,
        )
        _emit_message_event(
            "message:new",
            {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
            room=f"conversation_{conversation.id}",
        )
        _emit_message_event(
            "message:new",
            {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
            room=_message_user_room_for_user(target),
        )
        _emit_message_event(
            "message:new",
            {"conversation_id": conversation.id, "message": schemas.MessageOut.model_validate(message).model_dump(mode="json")},
            room=_message_user_room_for_user(current_user),
        )
    messages = (
        db.query(models.Message)
        .filter(models.Message.conversation_id == conversation.id)
        .order_by(models.Message.created_at.asc())
        .all()
    )
    return _build_conversation_detail(db, conversation, current_user.id, messages)


@router.post("/messages/conversation/{conversation_id}/send", response_model=schemas.MessageOut)
def send_message(
    conversation_id: str,
    payload: schemas.MessageSend,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = (
        db.query(models.Conversation)
        .filter(models.Conversation.id == conversation_id)
        .with_for_update()
        .first()
    )
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if current_user.id not in (conversation.user_a_id, conversation.user_b_id):
        raise HTTPException(status_code=403, detail="Not a participant")
    other_id = _get_other_user_id(conversation, current_user.id)
    if _is_blocked(db, current_user.id, other_id):
        raise HTTPException(status_code=403, detail="Messaging disabled")

    if payload.client_message_id:
        existing = (
            db.query(models.Message)
            .filter(
                models.Message.conversation_id == conversation.id,
                models.Message.sender_id == current_user.id,
                models.Message.client_message_id == payload.client_message_id,
            )
            .first()
        )
        if existing:
            return schemas.MessageOut.model_validate(existing)

    if conversation.status == "pending":
        if current_user.is_admin:
            conversation.status = "accepted"
            conversation.updated_at = utcnow()
        elif conversation.requester_id != current_user.id:
            raise HTTPException(status_code=403, detail="Request pending approval")
        else:
            sent_count = (
                db.query(models.Message)
                .filter(models.Message.conversation_id == conversation.id)
                .count()
            )
            if sent_count > 0:
                raise HTTPException(status_code=403, detail="Request already sent")
    _enforce_message_rate_limit(db, current_user.id)

    message = _create_message(
        db,
        conversation,
        current_user.id,
        payload.body,
        payload.client_message_id,
    )
    message_payload = schemas.MessageOut.model_validate(message).model_dump(mode="json")
    _emit_message_event(
        "message:new",
        {"conversation_id": conversation.id, "message": message_payload},
        room=f"conversation_{conversation.id}",
    )
    _emit_message_event_to_user_id(
        db,
        "message:new",
        {"conversation_id": conversation.id, "message": message_payload},
        other_id,
    )
    _emit_message_event(
        "message:new",
        {"conversation_id": conversation.id, "message": message_payload},
        room=_message_user_room_for_user(current_user),
    )
    return message


@router.post("/messages/conversation/{conversation_id}/accept", response_model=schemas.ConversationDetail)
def accept_conversation(
    conversation_id: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = (
        db.query(models.Conversation)
        .filter(models.Conversation.id == conversation_id)
        .first()
    )
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if current_user.id not in (conversation.user_a_id, conversation.user_b_id):
        raise HTTPException(status_code=403, detail="Not a participant")
    other_id = _get_other_user_id(conversation, current_user.id)
    if _is_blocked(db, current_user.id, other_id):
        raise HTTPException(status_code=403, detail="Messaging disabled")
    if conversation.status != "pending":
        raise HTTPException(status_code=400, detail="Conversation already accepted")
    if conversation.requester_id == current_user.id and not current_user.is_admin:
        raise HTTPException(status_code=403, detail="Cannot accept your own request")

    conversation.status = "accepted"
    conversation.updated_at = utcnow()
    db.commit()
    _emit_message_event_to_user_id(
        db,
        "conversation:accepted",
        {"conversation_id": conversation.id},
        other_id,
    )
    _emit_message_event(
        "conversation:accepted",
        {"conversation_id": conversation.id},
        room=_message_user_room_for_user(current_user),
    )
    messages = (
        db.query(models.Message)
        .filter(models.Message.conversation_id == conversation.id)
        .order_by(models.Message.created_at.asc())
        .all()
    )
    return _build_conversation_detail(db, conversation, current_user.id, messages)


@router.post("/messages/conversation/{conversation_id}/decline")
def decline_conversation(
    conversation_id: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = (
        db.query(models.Conversation)
        .filter(models.Conversation.id == conversation_id)
        .first()
    )
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if current_user.id not in (conversation.user_a_id, conversation.user_b_id):
        raise HTTPException(status_code=403, detail="Not a participant")
    if conversation.status != "pending":
        raise HTTPException(status_code=400, detail="Conversation already accepted")
    if conversation.requester_id == current_user.id and not current_user.is_admin:
        raise HTTPException(status_code=403, detail="Cannot decline your own request")
    other_id = _get_other_user_id(conversation, current_user.id)
    if _is_blocked(db, current_user.id, other_id):
        raise HTTPException(status_code=403, detail="Messaging disabled")
    db.delete(conversation)
    db.commit()
    _emit_message_event_to_user_id(
        db,
        "conversation:removed",
        {"conversation_id": conversation_id},
        other_id,
    )
    _emit_message_event(
        "conversation:removed",
        {"conversation_id": conversation_id},
        room=_message_user_room_for_user(current_user),
    )
    return {"status": "declined"}


@router.post("/users/{user_id}/block")
def block_user(
    user_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot block yourself")
    target = db.query(models.User).filter(models.User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if target.is_admin:
        raise HTTPException(status_code=400, detail="Admins cannot be blocked")

    existing = (
        db.query(models.Block)
        .filter(
            models.Block.blocker_id == current_user.id,
            models.Block.blocked_id == user_id,
        )
        .first()
    )
    if existing:
        return {"status": "already blocked"}

    db.add(models.Block(blocker_id=current_user.id, blocked_id=user_id))
    db.query(models.Follow).filter(
        or_(
            and_(
                models.Follow.follower_id == current_user.id,
                models.Follow.followed_id == user_id,
            ),
            and_(
                models.Follow.follower_id == user_id,
                models.Follow.followed_id == current_user.id,
            ),
        )
    ).delete(synchronize_session=False)

    pending_conversations = (
        db.query(models.Conversation)
        .filter(
            models.Conversation.status == "pending",
            or_(
                and_(
                    models.Conversation.user_a_id == current_user.id,
                    models.Conversation.user_b_id == user_id,
                ),
                and_(
                    models.Conversation.user_a_id == user_id,
                    models.Conversation.user_b_id == current_user.id,
                ),
            ),
        )
        .all()
    )
    for convo in pending_conversations:
        db.delete(convo)
    db.commit()
    _emit_message_event_to_user_id(
        db,
        "conversation:blocked",
        {"user_id": current_user.id, "blocked_id": user_id},
        user_id,
    )
    _emit_message_event(
        "conversation:blocked",
        {"user_id": current_user.id, "blocked_id": user_id},
        room=_message_user_room_for_user(current_user),
    )
    return {"status": "blocked"}


@router.post("/users/{user_id}/unblock")
def unblock_user(
    user_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(models.Block)
        .filter(
            models.Block.blocker_id == current_user.id,
            models.Block.blocked_id == user_id,
        )
        .first()
    )
    if not existing:
        return {"status": "not blocked"}
    db.delete(existing)
    db.commit()
    _emit_message_event_to_user_id(
        db,
        "conversation:unblocked",
        {"user_id": current_user.id, "unblocked_id": user_id},
        user_id,
    )
    _emit_message_event(
        "conversation:unblocked",
        {"user_id": current_user.id, "unblocked_id": user_id},
        room=_message_user_room_for_user(current_user),
    )
    return {"status": "unblocked"}
