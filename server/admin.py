from typing import Optional

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from . import analytics, analytics_report, models, schemas
from .access import (
    _disconnect_project_socket_sessions,
    _disconnect_user_socket_sessions,
    _fence_admin_user_mutation,
    _fence_authenticated_user_lifecycle,
)
from .accounts import (
    _delete_account,
    _username_taken,
    _validate_display_name,
    _validate_username,
)
from .auth import get_current_user, get_db
from .blocks import _create_default_block_document, _delete_project_block_operations
from .clock import utcnow
from .database import _like_pattern
from .project_tree import TREE_SORT_STEP
from .project_types import (
    _default_project_editor_mode,
    _project_starter_content,
    _project_supports_blocks,
)
from .projects import _project_payload_for_user, _validate_project_name
from .realtime import (
    _begin_project_realtime_retirement,
    _block_publication_project_locks,
    _clear_block_state_caches,
    _clear_file_state_caches,
    _disconnect_project_realtime_retirement,
    _end_project_realtime_retirement,
)

router = APIRouter()

ANALYTICS_RANGES = {7, 30, 90, 365, 0}
MAX_PAGE_SIZE = 100


def _set_user_banned_state(db: Session, user: models.User, *, is_banned: bool) -> models.User:
    if is_banned and user.is_admin:
        raise HTTPException(status_code=400, detail="Admins cannot be banned")
    if user.is_banned == is_banned:
        return user

    user.is_banned = is_banned
    if is_banned:
        db.query(models.Project).filter(models.Project.owner_id == user.id).update(
            {
                models.Project.is_public: False,
                models.Project.share_pin: None,
            },
            synchronize_session=False,
        )
        db.query(models.Presence).filter(models.Presence.user_id == user.id).delete(
            synchronize_session=False
        )
    db.flush()
    return user


async def _disconnect_banned_owner_projects(db: Session, owner_id: int) -> None:
    """A banned owner's projects close to everyone."""
    project_ids = [
        project_id
        for (project_id,) in db.query(models.Project.id).filter(models.Project.owner_id == owner_id)
    ]
    await _disconnect_project_socket_sessions(project_ids, lambda session: True)


def _record_admin_action(
    db: Session,
    admin: models.User,
    action: str,
    *,
    target_user_id: Optional[int] = None,
    target_project_id: Optional[int] = None,
    detail: Optional[str] = None,
) -> None:
    props = {"action": action, "target_user_id": target_user_id, "target_project_id": target_project_id, "detail": detail}
    analytics.record_event(db, "admin_action", user_id=admin.id, props={k: v for k, v in props.items() if v is not None})


def check_admin(user: models.User = Depends(get_current_user)):
    # Non-admins get the same answer as for a route that doesn't exist.
    if not user.is_admin:
        raise HTTPException(status_code=404, detail="Not Found")
    return user


@router.get("/admin/api/analytics/{section}")
def admin_analytics(
    section: str,
    days: int = 90,
    current_user: models.User = Depends(check_admin),
    db: Session = Depends(get_db),
):
    if section not in analytics_report.SECTIONS:
        raise HTTPException(status_code=404, detail="Unknown section")
    if days not in ANALYTICS_RANGES:
        raise HTTPException(status_code=400, detail="Unsupported range")
    return analytics_report.build_section(db, section, days)


_USER_FILTERS = {
    "all": None,
    "members": (models.User.is_admin == False) & (models.User.is_banned == False),  # noqa: E712
    "admins": models.User.is_admin == True,  # noqa: E712
    "banned": models.User.is_banned == True,  # noqa: E712
}


@router.get("/admin/api/users", response_model=schemas.AdminUserPage)
def admin_list_users(
    q: str = "",
    filter: str = "all",
    sort: str = "created-desc",
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    current_user: models.User = Depends(check_admin),
    db: Session = Depends(get_db),
):
    if filter not in _USER_FILTERS:
        raise HTTPException(status_code=400, detail="Unknown filter")
    project_counts = (
        db.query(models.Project.owner_id.label("owner_id"), func.count(models.Project.id).label("n"))
        .group_by(models.Project.owner_id)
        .subquery()
    )
    query = (
        db.query(models.User, project_counts.c.n, models.Presence, models.UserAcquisition)
        .outerjoin(project_counts, project_counts.c.owner_id == models.User.id)
        .outerjoin(models.Presence, models.Presence.user_id == models.User.id)
        .outerjoin(models.UserAcquisition, models.UserAcquisition.user_id == models.User.id)
    )
    if _USER_FILTERS[filter] is not None:
        query = query.filter(_USER_FILTERS[filter])
    term = q.strip()[:100]
    if term:
        pattern = _like_pattern(term)
        conditions = [
            models.User.username.ilike(pattern, escape="\\"),
            models.User.display_name.ilike(pattern, escape="\\"),
            models.User.email.ilike(pattern, escape="\\"),
        ]
        if term.isdigit():
            conditions.append(models.User.id == int(term))
        query = query.filter(or_(*conditions))
    order = {
        "created-desc": models.User.created_at.desc(),
        "created-asc": models.User.created_at.asc(),
        "name-asc": func.lower(models.User.display_name).asc(),
        "name-desc": func.lower(models.User.display_name).desc(),
        "last-seen-desc": models.Presence.last_seen_at.desc().nulls_last(),
        "projects-desc": func.coalesce(project_counts.c.n, 0).desc(),
    }.get(sort)
    if order is None:
        raise HTTPException(status_code=400, detail="Unknown sort")
    total = query.count()
    rows = query.order_by(order, models.User.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    passkeys = dict(
        db.query(models.UserCredential.user_id, func.count(models.UserCredential.id))
        .filter(models.UserCredential.user_id.in_([user.id for user, *_ in rows]))
        .group_by(models.UserCredential.user_id)
    )
    items = [
        schemas.AdminUserOut(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
            created_at=user.created_at,
            is_admin=user.is_admin,
            is_banned=user.is_banned,
            profile_picture_path=user.profile_picture_path,
            email=user.email,
            email_verified=user.email_verified,
            has_password=user.password_set,
            has_google=user.google_sub is not None,
            passkeys=passkeys.get(user.id, 0),
            project_count=project_count or 0,
            last_seen_at=presence_row.last_seen_at if presence_row else None,
            online=bool(presence_row and presence_row.status == "online"),
            country=acquisition.country if acquisition else None,
            channel=analytics_report.CHANNEL_LABELS.get(acquisition.channel) if acquisition else None,
            referrer_domain=acquisition.referrer_domain if acquisition else None,
            signup_method=acquisition.method if acquisition else None,
            signup_platform=acquisition.platform if acquisition else None,
            heard_from=analytics_report.HEARD_FROM_LABELS.get(acquisition.heard_from) if acquisition else None,
            heard_from_other=acquisition.heard_from_other if acquisition else None,
            role=analytics_report.ROLE_LABELS.get(acquisition.role) if acquisition else None,
        )
        for user, project_count, presence_row, acquisition in rows
    ]
    counts = {
        name: db.query(func.count(models.User.id)).filter(*( [condition] if condition is not None else [])).scalar() or 0
        for name, condition in _USER_FILTERS.items()
    }
    return schemas.AdminUserPage(items=items, total=total, counts=counts)


@router.patch("/admin/api/users/{user_id}", response_model=schemas.UserOut)
async def admin_update_user(user_id: int, user_in: schemas.AdminUserUpdate, current_user: models.User = Depends(check_admin), db: Session = Depends(get_db)):
    current_user_id = current_user.id
    requesting_admin, user = _fence_admin_user_mutation(db, current_user, user_id)
    if requesting_admin is None:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    should_disconnect = False
    changed = []
    if user_in.is_admin is not None and user_in.is_admin != user.is_admin:
        if user.id == current_user_id:
            raise HTTPException(status_code=400, detail="Cannot change your own admin status")
        should_disconnect = user.is_admin and not user_in.is_admin
        user.is_admin = user_in.is_admin
        _record_admin_action(db, requesting_admin, "promote" if user.is_admin else "demote", target_user_id=user.id)
    if user_in.username is not None and user_in.username != user.username:
        username = _validate_username(user_in.username)
        if _username_taken(db, username, exclude_user_id=user.id):
            raise HTTPException(status_code=400, detail="Username already taken")
        user.username = username
        changed.append("username")
    if user_in.display_name is not None and user_in.display_name != user.display_name:
        user.display_name = _validate_display_name(user_in.display_name, fallback=user.username)
        changed.append("display name")
    if user_in.is_banned is not None and user_in.is_banned != user.is_banned:
        _set_user_banned_state(db, user, is_banned=user_in.is_banned)
        should_disconnect = should_disconnect or user_in.is_banned
        _record_admin_action(db, requesting_admin, "ban" if user_in.is_banned else "unban", target_user_id=user.id)
    if changed:
        _record_admin_action(db, requesting_admin, "edit_user", target_user_id=user.id, detail=", ".join(changed))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Username already taken")
    db.refresh(user)
    if should_disconnect:
        await _disconnect_user_socket_sessions(
            user.id,
            user.account_incarnation,
        )
    if user_in.is_banned:
        await _disconnect_banned_owner_projects(db, user.id)
    return user


@router.post("/admin/api/users/{user_id}/ban", response_model=schemas.UserOut)
async def admin_ban_user(
    user_id: int,
    body: Optional[schemas.AdminBanRequest] = None,
    current_user: models.User = Depends(check_admin),
    db: Session = Depends(get_db),
):
    current_user_id = current_user.id
    if user_id == current_user_id:
        raise HTTPException(status_code=400, detail="Cannot ban your own account")
    requesting_admin, user = _fence_admin_user_mutation(db, current_user, user_id)
    if requesting_admin is None:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not user.is_banned:
        _set_user_banned_state(db, user, is_banned=True)
        reason = (body.reason or "").strip() if body else ""
        _record_admin_action(db, requesting_admin, "ban", target_user_id=user.id, detail=reason or None)
    db.commit()
    db.refresh(user)
    await _disconnect_user_socket_sessions(
        user.id,
        user.account_incarnation,
    )
    await _disconnect_banned_owner_projects(db, user.id)
    return user


@router.post("/admin/api/users/{user_id}/unban", response_model=schemas.UserOut)
async def admin_unban_user(user_id: int, current_user: models.User = Depends(check_admin), db: Session = Depends(get_db)):
    requesting_admin, user = _fence_admin_user_mutation(db, current_user, user_id)
    if requesting_admin is None:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.is_banned:
        _set_user_banned_state(db, user, is_banned=False)
        _record_admin_action(db, requesting_admin, "unban", target_user_id=user.id)
    db.commit()
    db.refresh(user)
    return user


@router.delete("/admin/api/users/{user_id}")
async def admin_delete_user(user_id: int, current_user: models.User = Depends(check_admin), db: Session = Depends(get_db)):
    current_user_id = current_user.id
    if user_id == current_user_id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account from admin panel")
    requesting_admin, user = _fence_admin_user_mutation(db, current_user, user_id)
    if requesting_admin is None:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    # The deleted account's identity isn't kept, only that an admin deleted one.
    _record_admin_action(db, requesting_admin, "delete_user")
    await _delete_account(db, user, deleted_by="admin")
    return {"status": "deleted"}


_PROJECT_FILTERS = {
    "all": None,
    "public": models.Project.is_public == True,  # noqa: E712
    "private": models.Project.is_public == False,  # noqa: E712
    "normal": models.Project.project_type == "normal",
    "pybricks": models.Project.project_type == "pybricks",
    "spike": models.Project.project_type == "spike",
}


def _admin_project_row(project, owner, file_count, collaborator_count) -> dict:
    return dict(
        id=project.id,
        public_id=project.public_id,
        name=project.name,
        project_type=project.project_type,
        editor_mode=project.editor_mode,
        owner_id=project.owner_id,
        owner_username=owner.username if owner else None,
        owner_display_name=owner.display_name if owner else None,
        is_public=project.is_public,
        file_count=file_count or 0,
        collaborator_count=collaborator_count or 0,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _project_count_subqueries(db: Session):
    files = (
        db.query(models.ProjectFile.project_id.label("project_id"), func.count(models.ProjectFile.id).label("n"))
        .group_by(models.ProjectFile.project_id)
        .subquery()
    )
    collaborators = (
        db.query(models.ProjectCollaborator.project_id.label("project_id"), func.count(models.ProjectCollaborator.id).label("n"))
        .group_by(models.ProjectCollaborator.project_id)
        .subquery()
    )
    return files, collaborators


@router.get("/admin/api/projects", response_model=schemas.AdminProjectPage)
def admin_list_projects(
    q: str = "",
    filter: str = "all",
    sort: str = "created-desc",
    owner_id: Optional[int] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=MAX_PAGE_SIZE),
    current_user: models.User = Depends(check_admin),
    db: Session = Depends(get_db),
):
    if filter not in _PROJECT_FILTERS:
        raise HTTPException(status_code=400, detail="Unknown filter")
    files, collaborators = _project_count_subqueries(db)
    query = (
        db.query(models.Project, models.User, files.c.n, collaborators.c.n)
        .outerjoin(models.User, models.User.id == models.Project.owner_id)
        .outerjoin(files, files.c.project_id == models.Project.id)
        .outerjoin(collaborators, collaborators.c.project_id == models.Project.id)
    )
    if _PROJECT_FILTERS[filter] is not None:
        query = query.filter(_PROJECT_FILTERS[filter])
    if owner_id is not None:
        query = query.filter(models.Project.owner_id == owner_id)
    term = q.strip()[:100]
    if term:
        pattern = _like_pattern(term)
        conditions = [
            models.Project.name.ilike(pattern, escape="\\"),
            models.Project.public_id.ilike(pattern, escape="\\"),
            models.User.username.ilike(pattern, escape="\\"),
        ]
        if term.isdigit():
            conditions.append(models.Project.id == int(term))
        query = query.filter(or_(*conditions))
    order = {
        "created-desc": models.Project.created_at.desc(),
        "created-asc": models.Project.created_at.asc(),
        "updated-desc": models.Project.updated_at.desc(),
        "name-asc": func.lower(models.Project.name).asc(),
        "name-desc": func.lower(models.Project.name).desc(),
        "files-desc": func.coalesce(files.c.n, 0).desc(),
    }.get(sort)
    if order is None:
        raise HTTPException(status_code=400, detail="Unknown sort")
    total = query.count()
    rows = query.order_by(order, models.Project.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    counts = {
        name: db.query(func.count(models.Project.id)).filter(*([condition] if condition is not None else [])).scalar() or 0
        for name, condition in _PROJECT_FILTERS.items()
    }
    return schemas.AdminProjectPage(
        items=[schemas.AdminProjectRow(**_admin_project_row(*row)) for row in rows],
        total=total,
        counts=counts,
    )


@router.get("/admin/api/projects/{project_id}", response_model=schemas.AdminProjectDetail)
def admin_get_project(project_id: int, current_user: models.User = Depends(check_admin), db: Session = Depends(get_db)):
    """Metadata only: admins have no access to what is inside a user's project."""
    files_count, collaborators_count = _project_count_subqueries(db)
    row = (
        db.query(models.Project, models.User, files_count.c.n, collaborators_count.c.n)
        .outerjoin(models.User, models.User.id == models.Project.owner_id)
        .outerjoin(files_count, files_count.c.project_id == models.Project.id)
        .outerjoin(collaborators_count, collaborators_count.c.project_id == models.Project.id)
        .filter(models.Project.id == project_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    project = row[0]
    collaborators = (
        db.query(models.ProjectCollaborator, models.User)
        .join(models.User, models.User.id == models.ProjectCollaborator.user_id)
        .filter(models.ProjectCollaborator.project_id == project_id)
        .order_by(models.ProjectCollaborator.created_at)
        .all()
    )
    return schemas.AdminProjectDetail(
        **_admin_project_row(*row),
        description=project.description,
        has_share_code=project.share_pin is not None,
        collaborators=[
            schemas.AdminProjectCollaborator(
                user_id=user.id, username=user.username, display_name=user.display_name,
                role=collaborator.role, joined_at=collaborator.created_at,
            )
            for collaborator, user in collaborators
        ],
    )


async def _admin_delete_project_under_publication_lock(
    project_id: int,
    current_user: models.User,
    db: Session,
):
    current_user = _fence_authenticated_user_lifecycle(
        db,
        current_user,
        require_admin=True,
    )
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    analytics.record_event(
        db,
        "project_deleted",
        user_id=current_user.id,
        project_id=project.id,
        props={"type": project.project_type, "by": "admin", "age_days": (utcnow() - project.created_at).days},
    )
    _record_admin_action(db, current_user, "delete_project", target_project_id=project.id, detail=project.name)
    document_ids = _delete_project_block_operations(db, [project_id])
    file_ids = [
        file_id
        for (file_id,) in db.query(models.ProjectFile.id).filter(
            models.ProjectFile.project_id == project_id
        ).all()
    ]
    retirement = _begin_project_realtime_retirement(project_id)
    try:
        await _disconnect_project_realtime_retirement(retirement)
        db.delete(project)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        _end_project_realtime_retirement(retirement)
    _clear_block_state_caches(document_ids)
    _clear_file_state_caches(file_ids)
    return {"status": "deleted"}


@router.delete("/admin/api/projects/{project_id}")
async def admin_delete_project(
    project_id: int,
    current_user: models.User = Depends(check_admin),
    db: Session = Depends(get_db),
):
    async with _block_publication_project_locks.hold(project_id):
        return await _admin_delete_project_under_publication_lock(
            project_id,
            current_user,
            db,
        )


@router.post("/admin/api/force/project", response_model=schemas.ProjectOut)
def admin_create_project_for_user(user_id: int, project_in: schemas.ProjectCreate, current_user: models.User = Depends(check_admin), db: Session = Depends(get_db)):
    requesting_admin, target_user = _fence_admin_user_mutation(db, current_user, user_id)
    if requesting_admin is None:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    if target_user is None:
        raise HTTPException(status_code=404, detail="User not found")
    project_name = _validate_project_name(project_in.name)

    project = models.Project(
        name=project_name,
        project_type=project_in.project_type,
        editor_mode=_default_project_editor_mode(project_in.project_type),
        owner_id=target_user.id,
        is_public=project_in.is_public,
        description=project_in.description,
    )
    db.add(project)
    db.flush()
    if _project_supports_blocks(project.project_type):
        _create_default_block_document(db, project)

    default_file = models.ProjectFile(
        project_id=project.id,
        name="main.py",
        content=_project_starter_content(project.project_type),
        sort_order=TREE_SORT_STEP,
    )
    db.add(default_file)
    analytics.record_event(
        db, "project_created", user_id=target_user.id, project_id=project.id,
        props={"type": project.project_type, "source": "admin"},
    )
    _record_admin_action(db, requesting_admin, "create_project", target_user_id=target_user.id, target_project_id=project.id)
    db.commit()
    db.refresh(project)
    return _project_payload_for_user(db, project, requesting_admin)
