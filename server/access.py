import logging
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from . import auth, database, models
from .clock import utcnow
from .project_types import _project_supports_blocks
from .realtime import (
    MESSAGING_NAMESPACE,
    _retiring_project_ids,
    _sid_info,
    message_presence,
    message_sid_info,
    sio,
)

logger = logging.getLogger("pycollab.runtime")


def _revoke_user_socket_sessions(
    user_id: int,
    account_incarnation: str,
) -> tuple[List[str], List[str]]:
    def matches_identity(session: Dict[str, Any]) -> bool:
        return (
            session.get("user_id") == user_id
            and session.get("account_incarnation") == account_incarnation
        )

    project_sids: List[str] = []
    for sid, session in _sid_info.items():
        if not matches_identity(session):
            continue
        session["can_edit"] = False
        session["is_banned"] = True
        project_sids.append(sid)

    message_sids = [
        sid
        for sid, session in message_sid_info.items()
        if matches_identity(session)
    ]
    revoked_at = utcnow()
    for sid in message_sids:
        revoked_session = message_sid_info.pop(sid, None)
        effective_user_id = (
            revoked_session.get("user_id")
            if isinstance(revoked_session, dict)
            else None
        )
        if type(effective_user_id) is int:
            message_presence.disconnect(effective_user_id, sid, revoked_at)
    return project_sids, message_sids


async def _disconnect_revoked_user_socket_sessions(
    user_id: int,
    project_sids: List[str],
    message_sids: List[str],
) -> None:
    for sid in project_sids:
        try:
            await sio.disconnect(sid)
        except Exception:
            logger.warning(
                "Failed to disconnect revoked project socket sid=%s user_id=%s",
                sid,
                user_id,
            )

    for sid in message_sids:
        try:
            await sio.disconnect(sid, namespace=MESSAGING_NAMESPACE)
        except Exception:
            logger.warning(
                "Failed to disconnect revoked message socket sid=%s user_id=%s",
                sid,
                user_id,
            )


async def _disconnect_user_socket_sessions(
    user_id: int,
    account_incarnation: str,
) -> None:
    project_sids, message_sids = _revoke_user_socket_sessions(
        user_id,
        account_incarnation,
    )
    await _disconnect_revoked_user_socket_sessions(
        user_id,
        project_sids,
        message_sids,
    )


def _project_owner_is_banned(db: Session, project: models.Project) -> bool:
    owner = db.query(models.User).filter(models.User.id == project.owner_id).first()
    return bool(owner and owner.is_banned)


def _fence_user_lifecycle(
    db: Session,
    user_id: int,
    *,
    require_active: bool,
    account_incarnation: Optional[str] = None,
) -> bool:
    query = db.query(models.User).filter(models.User.id == user_id)
    if account_incarnation is not None:
        query = query.filter(
            models.User.account_incarnation == account_incarnation
        )
    if require_active:
        query = query.filter(models.User.is_banned == False)
    updated = query.update(
        {models.User.is_banned: models.User.is_banned},
        synchronize_session=False,
    )
    return updated == 1


def _fence_socket_session_lifecycle(
    db: Session,
    session: Dict[str, Any],
) -> bool:
    user_id = session.get("user_id")
    account_incarnation = session.get("account_incarnation")
    if type(user_id) is not int:
        return False
    if account_incarnation is not None and not isinstance(
        account_incarnation,
        str,
    ):
        return False
    return _fence_user_lifecycle(
        db,
        user_id,
        require_active=True,
        account_incarnation=account_incarnation,
    )


def _fence_authenticated_user_lifecycle(
    db: Session,
    user: models.User,
    *,
    require_admin: bool = False,
) -> models.User:
    session = {
        "user_id": user.id,
        "account_incarnation": user.account_incarnation,
    }
    authenticated_token_version = user.authenticated_token_version

    # Authentication already opened a read transaction. Restart with lifecycle
    # fences as the first database mutations so revocation and the request commit
    # have a deterministic order on both SQLite and PostgreSQL.
    db.rollback()
    if not _fence_socket_session_lifecycle(db, session):
        matching_user = (
            db.query(models.User)
            .filter(
                models.User.id == session["user_id"],
                models.User.account_incarnation
                == session["account_incarnation"],
            )
            .first()
        )
        if matching_user is not None and matching_user.is_banned:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=auth.BANNED_ACCOUNT_DETAIL,
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    current_user = (
        db.query(models.User)
        .filter(
            models.User.id == session["user_id"],
            models.User.account_incarnation == session["account_incarnation"],
            models.User.token_version == authenticated_token_version,
            models.User.is_banned == False,
        )
        .first()
    )
    if current_user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if require_admin and not current_user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required",
        )
    return current_user


def _fence_user_for_deletion(
    db: Session,
    user_id: int,
) -> Optional[models.User]:
    # Authentication dependencies have already opened a read transaction. End it
    # before the no-op update so SQLite can wait for an earlier writer instead
    # of deadlocking while upgrading a stale read transaction.
    db.rollback()
    if not _fence_user_lifecycle(db, user_id, require_active=False):
        return None
    return db.query(models.User).filter(models.User.id == user_id).first()


def _fence_admin_user_mutation(
    db: Session,
    current_user: models.User,
    target_user_id: int,
) -> tuple[Optional[models.User], Optional[models.User]]:
    # Read the authenticated identity before the rollback expires it.
    admin_user_id = current_user.id
    admin_account_incarnation = current_user.account_incarnation
    admin_token_version = current_user.authenticated_token_version
    target_before_fence = (
        db.query(models.User)
        .filter(models.User.id == target_user_id)
        .first()
    )
    target_account_incarnation = (
        target_before_fence.account_incarnation
        if target_before_fence is not None
        else None
    )

    db.rollback()
    identity_requirements = {
        (admin_user_id, admin_account_incarnation): True,
    }
    if target_account_incarnation is not None:
        target_identity = (target_user_id, target_account_incarnation)
        identity_requirements[target_identity] = (
            identity_requirements.get(target_identity, False)
        )

    for identity in sorted(
        identity_requirements,
        key=lambda item: (item[0], item[1] or ""),
    ):
        user_id, account_incarnation = identity
        if not _fence_user_lifecycle(
            db,
            user_id,
            require_active=identity_requirements[identity],
            account_incarnation=account_incarnation,
        ):
            return None, None

    admin_user = (
        db.query(models.User)
        .filter(
            models.User.id == admin_user_id,
            models.User.account_incarnation == admin_account_incarnation,
            models.User.token_version == admin_token_version,
            models.User.is_admin == True,
            models.User.is_banned == False,
        )
        .first()
    )
    if admin_user is None:
        return None, None

    target_user = None
    if target_account_incarnation is not None:
        target_user = (
            db.query(models.User)
            .filter(
                models.User.id == target_user_id,
                models.User.account_incarnation
                == target_account_incarnation,
            )
            .first()
        )
    return admin_user, target_user


def _block_actor_can_edit_project(
    db: Session,
    user_id: int,
    project_id: int,
    *,
    account_incarnation: Optional[str] = None,
    acquire_lifecycle_fence: bool = False,
) -> bool:
    if acquire_lifecycle_fence and not _fence_user_lifecycle(
        db,
        user_id,
        require_active=True,
        account_incarnation=account_incarnation,
    ):
        return False

    user_query = db.query(models.User).filter(
        models.User.id == user_id,
        models.User.is_banned == False,
    )
    if account_incarnation is not None:
        user_query = user_query.filter(
            models.User.account_incarnation == account_incarnation
        )
    user = user_query.first()
    if user is None:
        return False

    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project is None:
        return False
    if _project_owner_is_banned(db, project):
        return False
    if project.owner_id == user_id:
        return True
    return (
        db.query(models.ProjectCollaborator)
        .filter(
            models.ProjectCollaborator.project_id == project_id,
            models.ProjectCollaborator.user_id == user_id,
        )
        .first()
        is not None
    )


def _get_project_socket_session(
    sid: str,
    project_id: int,
    *,
    require_edit: bool = False,
) -> Optional[Dict[str, Any]]:
    if project_id in _retiring_project_ids:
        return None
    session = _sid_info.get(sid)
    if not session or session.get("project_id") != project_id:
        return None
    if session.get("is_banned"):
        return None
    if require_edit and not session.get("can_edit"):
        return None

    # Re-check the account and its project access on every event, so bans,
    # deletions and removed collaborators take effect on live sockets.
    account_incarnation = session.get("account_incarnation")
    user_id = session.get("user_id")
    if not isinstance(user_id, int) or not isinstance(account_incarnation, str):
        return None
    if require_edit:
        authorized = _user_can_edit_project(user_id, project_id, account_incarnation)
    else:
        authorized = _user_can_access_project(user_id, project_id, account_incarnation)
    if not authorized:
        session["can_edit"] = False
        return None
    return session


def _project_socket_session_is_current(
    sid: str,
    project_id: int,
    user_id: int,
    expected_session: Dict[str, Any],
) -> bool:
    current_session = _get_project_socket_session(
        sid,
        project_id,
        require_edit=True,
    )
    return bool(
        current_session is expected_session
        and current_session.get("user_id") == user_id
    )


def _get_robotics_project_socket_session(
    sid: str,
    project_id: int,
    *,
    require_edit: bool = False,
) -> Optional[Dict[str, Any]]:
    session = _get_project_socket_session(sid, project_id, require_edit=require_edit)
    if not session or not _project_supports_blocks(session.get("project_type")):
        return None
    return session


def _get_project_by_ref(db: Session, project_ref: int | str) -> Optional[models.Project]:
    normalized_ref = str(project_ref).strip()
    if not normalized_ref:
        return None
    project = db.query(models.Project).filter(models.Project.public_id == normalized_ref).first()
    if project is not None:
        return project
    if normalized_ref.isdigit():
        return db.query(models.Project).filter(models.Project.id == int(normalized_ref)).first()
    return None


def _ensure_project_access(db: Session, project_ref: int | str, user: models.User, require_write: bool = False) -> models.Project:
    project = _get_project_by_ref(db, project_ref)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    if _project_owner_is_banned(db, project):
        raise HTTPException(status_code=404, detail="Project not found")

    project_id = project.id
    is_owner = project.owner_id == user.id
    is_collab = (
        db.query(models.ProjectCollaborator)
        .filter(models.ProjectCollaborator.project_id == project_id, models.ProjectCollaborator.user_id == user.id)
        .first()
        is not None
    )

    # If write is required, must be owner or collaborator
    if require_write:
        if not (is_owner or is_collab):
            raise HTTPException(status_code=403, detail="Write permissions required")
        return project
        
    # If read/run (no write), public is okay
    if project.is_public and not (is_owner or is_collab):
        return project # Allowed read-only

    if not (is_owner or is_collab):
        raise HTTPException(status_code=403, detail="Not allowed")
    return project


def _fence_project_mutation_access(
    db: Session,
    project_ref: int | str,
    user: models.User,
    *,
    require_write: bool = True,
) -> tuple[models.User, models.Project]:
    current_user = _fence_authenticated_user_lifecycle(db, user)
    project = _ensure_project_access(
        db,
        project_ref,
        current_user,
        require_write=require_write,
    )
    return current_user, project


async def _get_user_from_token(token: str):
    db = database.SessionLocal()
    try:
        return auth.get_current_user(token=token, db=db)
    except Exception:
        return None
    finally:
        db.close()


def _user_can_access_project(
    user_id: int,
    project_id: int,
    account_incarnation: Optional[str] = None,
) -> bool:
    db = database.SessionLocal()
    try:
        user_query = db.query(models.User).filter(
            models.User.id == user_id,
            models.User.is_banned == False,
        )
        if account_incarnation is not None:
            user_query = user_query.filter(
                models.User.account_incarnation == account_incarnation
            )
        user = user_query.first()
        if user is None:
            return False
        project = db.query(models.Project).filter(models.Project.id == project_id).first()
        if not project:
            return False
        if _project_owner_is_banned(db, project):
            return False
        if project.owner_id == user_id:
            return True
        collab = (
            db.query(models.ProjectCollaborator)
            .filter(
                models.ProjectCollaborator.project_id == project_id,
                models.ProjectCollaborator.user_id == user_id,
            )
            .first()
        )
        if collab:
            return True
        return bool(project.is_public)
    finally:
        db.close()


def _user_can_edit_project(
    user_id: int,
    project_id: int,
    account_incarnation: Optional[str] = None,
) -> bool:
    db = database.SessionLocal()
    try:
        user_query = db.query(models.User).filter(
            models.User.id == user_id,
            models.User.is_banned == False,
        )
        if account_incarnation is not None:
            user_query = user_query.filter(
                models.User.account_incarnation == account_incarnation
            )
        user = user_query.first()
        if user is None:
            return False
        project = db.query(models.Project).filter(models.Project.id == project_id).first()
        if not project:
            return False
        if _project_owner_is_banned(db, project):
            return False
        if project.owner_id == user_id:
            return True
        collab = (
            db.query(models.ProjectCollaborator)
            .filter(
                models.ProjectCollaborator.project_id == project_id,
                models.ProjectCollaborator.user_id == user_id,
            )
            .first()
        )
        return collab is not None
    finally:
        db.close()


def _extract_socket_token(auth_payload) -> Optional[str]:
    # Tokens travel in the handshake payload, never the URL, so they stay out of access logs.
    if isinstance(auth_payload, dict):
        token = auth_payload.get("token")
        if isinstance(token, str) and token:
            return token
    return None


def _socket_session_active_user(
    db: Session,
    session: Dict[str, Any],
) -> Optional[models.User]:
    user_id = session.get("user_id")
    account_incarnation = session.get("account_incarnation")
    if type(user_id) is not int:
        return None
    if account_incarnation is not None and not isinstance(
        account_incarnation,
        str,
    ):
        return None

    query = db.query(models.User).filter(
        models.User.id == user_id,
        models.User.is_banned == False,
    )
    if account_incarnation is not None:
        query = query.filter(
            models.User.account_incarnation == account_incarnation
        )
    return query.first()
