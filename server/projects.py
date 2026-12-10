import io
import json
import re
import os
import secrets
import zipfile
from typing import Any, Dict, List, Optional

from sqlalchemy import or_, and_, func
from sqlalchemy.exc import IntegrityError
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from . import analytics, models, schemas
from .access import (
    _disconnect_project_socket_sessions,
    _ensure_project_access,
    _fence_authenticated_user_lifecycle,
    _fence_project_mutation_access,
    _project_owner_is_banned,
)
from .auth import get_current_user, get_db, get_optional_user
from .blocks import (
    BLOCK_WORKSPACE_VERSION,
    _create_default_block_document,
    _delete_project_block_operations,
    _initialize_block_document_collaboration,
)
from .clock import utcnow
from .database import _like_pattern
from .project_tree import TREE_SORT_STEP, _ordered_project_folders, _project_tree_payload
from .project_types import (
    PROJECT_TYPE_NORMAL,
    _default_project_editor_mode,
    _project_starter_content,
    _project_supports_blocks,
)
from .rate_limit import _enforce_join_code_rate_limit
from .realtime import (
    _begin_project_realtime_retirement,
    _block_publication_project_locks,
    _clear_block_state_caches,
    _clear_file_state_caches,
    _disconnect_project_realtime_retirement,
    _end_project_realtime_retirement,
)

router = APIRouter()


SHARE_TOKEN_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"
SHARE_TOKEN_LENGTH = 6
SHARE_TOKEN_RE = re.compile(rf"^[{SHARE_TOKEN_ALPHABET}]{{{SHARE_TOKEN_LENGTH}}}$")
MAX_PROJECT_NAME_LENGTH = 100
MAX_PROJECT_DESCRIPTION_LENGTH = 500


def _validate_project_name(raw_name: Optional[str]) -> str:
    name = (raw_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Project name cannot be empty")
    if len(name) > MAX_PROJECT_NAME_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Project name must be {MAX_PROJECT_NAME_LENGTH} characters or less",
        )
    return name


def _validate_project_description(raw_description: Optional[str]) -> Optional[str]:
    if raw_description is None:
        return None
    description = raw_description.strip()
    if len(description) > MAX_PROJECT_DESCRIPTION_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Project description must be {MAX_PROJECT_DESCRIPTION_LENGTH} characters or less",
        )
    return description


def _generate_share_token() -> str:
    return "".join(secrets.choice(SHARE_TOKEN_ALPHABET) for _ in range(SHARE_TOKEN_LENGTH))


def _normalize_share_token(token: Optional[str]) -> Optional[str]:
    if token is None:
        return None
    normalized = token.strip().lower()
    if not SHARE_TOKEN_RE.fullmatch(normalized):
        return None
    return normalized


def _project_collaborator_payloads(db: Session, project_ids: List[int]) -> Dict[int, List[Dict[str, Any]]]:
    collaborators: Dict[int, List[Dict[str, Any]]] = {}
    rows = (
        db.query(models.ProjectCollaborator, models.User.display_name, models.User.username)
        .join(models.User, models.User.id == models.ProjectCollaborator.user_id)
        .filter(models.ProjectCollaborator.project_id.in_(project_ids))
        .order_by(models.ProjectCollaborator.id)
    )
    for collaborator, display_name, username in rows:
        collaborators.setdefault(collaborator.project_id, []).append(
            {
                "user_id": collaborator.user_id,
                "role": collaborator.role,
                "display_name": display_name,
                "username": username,
            }
        )
    return collaborators


def _project_payload(db: Session, project: models.Project) -> Dict[str, Any]:
    owner = db.get(models.User, project.owner_id)
    tree_payload = _project_tree_payload(db, project.id, include_revs=True)
    return {
        "id": project.id,
        "public_id": project.public_id or "",
        "name": project.name,
        "project_type": project.project_type or PROJECT_TYPE_NORMAL,
        "description": project.description,
        "editor_mode": project.editor_mode or _default_project_editor_mode(project.project_type or PROJECT_TYPE_NORMAL),
        "entry_block_document_id": project.entry_block_document_id,
        "owner_id": project.owner_id,
        "owner_name": owner.display_name if owner else "Unknown",
        "owner_username": owner.username if owner else None,
        "is_public": project.is_public,
        "files": tree_payload["files"],
        "folders": tree_payload["folders"],
        "block_documents": tree_payload["blockDocuments"],
        "collaborators": _project_collaborator_payloads(db, [project.id]).get(project.id, []),
    }


def _project_permissions(
    db: Session,
    project: models.Project,
    user: Optional[models.User],
    collaborator_ids: set[int],
) -> Dict[str, bool]:
    owner_is_banned = _project_owner_is_banned(db, project)
    if user is None:
        return {
            "is_owner": False,
            "is_collaborator": False,
            "can_view": bool(project.is_public and not owner_is_banned),
            "can_edit": False,
            "can_manage": False,
            "can_share": False,
            "can_toggle_visibility": False,
        }

    is_owner = project.owner_id == user.id
    is_collaborator = user.id in collaborator_ids
    can_view = bool(not owner_is_banned and (project.is_public or is_owner or is_collaborator))
    can_edit = bool(not owner_is_banned and (is_owner or is_collaborator))
    can_manage = is_owner
    can_share = can_edit
    return {
        "is_owner": is_owner,
        "is_collaborator": is_collaborator,
        "can_view": can_view,
        "can_edit": can_edit,
        "can_manage": can_manage,
        "can_share": can_share,
        "can_toggle_visibility": can_manage,
    }


def _project_payload_for_user(
    db: Session,
    project: models.Project,
    user: Optional[models.User],
) -> Dict[str, Any]:
    payload = _project_payload(db, project)
    collaborator_ids = {entry["user_id"] for entry in payload["collaborators"]}
    payload["permissions"] = _project_permissions(db, project, user, collaborator_ids)
    return payload


@router.get("/projects", response_model=List[schemas.ProjectSummaryOut])
def list_projects(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    projects = (
        db.query(models.Project)
        .join(models.User, models.User.id == models.Project.owner_id)
        .outerjoin(
            models.ProjectCollaborator,
            and_(
                models.ProjectCollaborator.project_id == models.Project.id,
                models.ProjectCollaborator.user_id == current_user.id,
            ),
        )
        .filter(models.User.is_banned == False)
        .filter(
            or_(
                models.Project.owner_id == current_user.id,
                models.ProjectCollaborator.user_id == current_user.id,
            )
        )
        .all()
    )
    return _project_summaries(db, projects, current_user)


@router.post("/projects", response_model=schemas.ProjectOut)
def create_project(project_in: schemas.ProjectCreate, request: Request, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user = _fence_authenticated_user_lifecycle(db, current_user)
    project = models.Project(
        name=_validate_project_name(project_in.name),
        project_type=project_in.project_type,
        editor_mode=_default_project_editor_mode(project_in.project_type),
        description=_validate_project_description(project_in.description),
        owner_id=current_user.id,
        is_public=project_in.is_public,
    )
    db.add(project)
    db.flush()
    if _project_supports_blocks(project.project_type):
        _create_default_block_document(db, project)
    # default file
    default_file = models.ProjectFile(
        project_id=project.id,
        name="main.py",
        content=_project_starter_content(project.project_type),
        sort_order=TREE_SORT_STEP,
    )
    db.add(default_file)
    analytics.record_event(
        db,
        "project_created",
        user_id=current_user.id,
        project_id=project.id,
        country=analytics.request_context(request)["country"],
        props={"type": project.project_type, "source": "user"},
    )
    db.commit()
    db.refresh(project)
    return _project_payload_for_user(db, project, current_user)


def _project_summaries(
    db: Session,
    projects: List[models.Project],
    current_user: Optional[models.User] = None,
) -> List[Dict[str, Any]]:
    """List-view payloads: no file contents, and a fixed number of queries."""
    if not projects:
        return []
    project_ids = [project.id for project in projects]
    owners = {
        user_id: (display_name, username, is_banned)
        for user_id, display_name, username, is_banned in db.query(
            models.User.id, models.User.display_name, models.User.username, models.User.is_banned
        ).filter(models.User.id.in_({project.owner_id for project in projects}))
    }
    file_counts = dict(
        db.query(models.ProjectFile.project_id, func.count(models.ProjectFile.id))
        .filter(models.ProjectFile.project_id.in_(project_ids))
        .group_by(models.ProjectFile.project_id)
        .all()
    )
    collaborators = _project_collaborator_payloads(db, project_ids)

    summaries = []
    for project in projects:
        owner_name, owner_username, owner_banned = owners.get(project.owner_id, ("Unknown", None, False))
        project_collaborators = collaborators.get(project.id, [])
        is_owner = bool(current_user and project.owner_id == current_user.id)
        is_collaborator = bool(
            current_user
            and any(entry["user_id"] == current_user.id for entry in project_collaborators)
        )
        is_member = not owner_banned and (is_owner or is_collaborator)
        summaries.append(
            {
                "id": project.id,
                "public_id": project.public_id or "",
                "name": project.name,
                "project_type": project.project_type or PROJECT_TYPE_NORMAL,
                "description": project.description,
                "editor_mode": project.editor_mode or _default_project_editor_mode(project.project_type or PROJECT_TYPE_NORMAL),
                "owner_id": project.owner_id,
                "owner_name": owner_name,
                "owner_username": owner_username,
                "is_public": project.is_public,
                "file_count": int(file_counts.get(project.id, 0)),
                "collaborators": project_collaborators,
                "permissions": {
                    "is_owner": is_owner,
                    "is_collaborator": is_collaborator,
                    "can_view": not owner_banned and (project.is_public or is_member),
                    "can_edit": is_member,
                    "can_manage": is_owner,
                    "can_share": is_member,
                    "can_toggle_visibility": is_owner,
                },
                "created_at": project.created_at,
                "updated_at": project.updated_at,
            }
        )
    return summaries


@router.get("/projects/explore/all", response_model=List[schemas.ProjectSummaryOut])
def explore_projects(
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    projects = (
        db.query(models.Project)
        .join(models.User, models.User.id == models.Project.owner_id)
        .filter(models.Project.is_public == True)
        .filter(models.User.is_banned == False)
        .order_by(models.Project.updated_at.desc())
        .limit(50)
        .all()
    )
    return _project_summaries(db, projects, current_user)

@router.get("/projects/search", response_model=List[schemas.ProjectSummaryOut])
def search_projects(
    q: str = "",
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    if not q:
        return []
    pattern = _like_pattern(q.strip()[:100])
    projects = (
        db.query(models.Project)
        .join(models.User, models.User.id == models.Project.owner_id)
        .filter(
            models.Project.is_public == True,
            models.User.is_banned == False,
            (models.Project.name.ilike(pattern, escape="\\") | models.Project.description.ilike(pattern, escape="\\"))
        )
        .order_by(models.Project.updated_at.desc())
        .limit(50)
        .all()
    )
    return _project_summaries(db, projects, current_user)


# --- End of specific routes ---
@router.get("/projects/{project_ref}", response_model=schemas.ProjectOut)
def get_project(project_ref: str, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = _ensure_project_access(db, project_ref, current_user)
    return _project_payload_for_user(db, project, current_user)


@router.patch("/projects/{project_id}", response_model=schemas.ProjectOut)
def update_project(project_id: int, project_in: schemas.ProjectUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    if project_in.name is not None:
        project.name = _validate_project_name(project_in.name)
    if project_in.description is not None:
        project.description = _validate_project_description(project_in.description)
    db.commit()
    db.refresh(project)
    return _project_payload_for_user(db, project, current_user)


@router.post("/projects/{project_id}/duplicate", response_model=schemas.ProjectOut)
def duplicate_project(
    project_id: int,
    payload: Optional[schemas.ProjectDuplicateRequest] = None,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, source_project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
        require_write=False,
    )

    default_name = f"{source_project.name[: MAX_PROJECT_NAME_LENGTH - len(' Copy')]} Copy"
    duplicate_name = _validate_project_name((payload.name if payload else None) or default_name)

    duplicated_project = models.Project(
        name=duplicate_name,
        project_type=source_project.project_type or PROJECT_TYPE_NORMAL,
        editor_mode=source_project.editor_mode or _default_project_editor_mode(source_project.project_type or PROJECT_TYPE_NORMAL),
        description=source_project.description,
        owner_id=current_user.id,
        is_public=False,
    )
    db.add(duplicated_project)
    db.flush()

    source_files = (
        db.query(models.ProjectFile)
        .filter(models.ProjectFile.project_id == source_project.id)
        .all()
    )
    for source_file in source_files:
        db.add(
            models.ProjectFile(
                project_id=duplicated_project.id,
                name=source_file.name,
                content=source_file.content or "",
                sort_order=source_file.sort_order or 0,
            )
        )

    source_folders = (
        db.query(models.ProjectFolder)
        .filter(models.ProjectFolder.project_id == source_project.id)
        .all()
    )
    for source_folder in source_folders:
        db.add(
            models.ProjectFolder(
                project_id=duplicated_project.id,
                path=source_folder.path,
                sort_order=source_folder.sort_order or 0,
            )
        )

    source_block_documents = (
        db.query(models.ProjectBlockDocument)
        .filter(models.ProjectBlockDocument.project_id == source_project.id)
        .all()
    )
    duplicated_entry_block_document_id = None
    for source_block_document in source_block_documents:
        source_workspace_json = source_block_document.workspace_json or "{}"
        duplicated_block_document = models.ProjectBlockDocument(
            project_id=duplicated_project.id,
            name=source_block_document.name,
            workspace_version=source_block_document.workspace_version or BLOCK_WORKSPACE_VERSION,
            generated_entry_module=source_block_document.generated_entry_module or "main.py",
        )
        _initialize_block_document_collaboration(duplicated_block_document, source_workspace_json)
        db.add(duplicated_block_document)
        db.flush()
        if source_project.entry_block_document_id == source_block_document.id:
            duplicated_entry_block_document_id = duplicated_block_document.id

    if duplicated_entry_block_document_id is not None:
        duplicated_project.entry_block_document_id = duplicated_entry_block_document_id

    analytics.record_event(
        db,
        "project_created",
        user_id=current_user.id,
        project_id=duplicated_project.id,
        props={"type": duplicated_project.project_type, "source": "duplicate"},
    )
    db.commit()
    db.refresh(duplicated_project)
    return _project_payload_for_user(db, duplicated_project, current_user)


async def _delete_project_under_publication_lock(
    project_id: int,
    current_user: models.User,
    db: Session,
):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
        require_write=False,
    )
    if project.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only owner can delete project")
    analytics.record_event(
        db,
        "project_deleted",
        user_id=current_user.id,
        project_id=project.id,
        props={
            "type": project.project_type,
            "by": "owner" if project.owner_id == current_user.id else "admin",
            "age_days": (utcnow() - project.created_at).days,
        },
    )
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


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async with _block_publication_project_locks.hold(project_id):
        return await _delete_project_under_publication_lock(
            project_id,
            current_user,
            db,
        )


_ARCHIVE_SEGMENT_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _archive_safe_segment(value: str, fallback: str) -> str:
    normalized = _ARCHIVE_SEGMENT_RE.sub("-", (value or "").strip()).strip("._-")
    return normalized or fallback


def _archive_safe_file_parts(
    file_name: str,
    *,
    force_python_extension: bool = True,
) -> List[str]:
    raw_parts = [part for part in re.split(r"[\\/]+", (file_name or "").strip()) if part and part not in {".", ".."}]
    if not raw_parts:
        return ["file.py"]

    safe_parts: List[str] = []
    last_index = len(raw_parts) - 1
    for index, raw_part in enumerate(raw_parts):
        fallback = "file.py" if index == last_index else "folder"
        safe_part = _archive_safe_segment(raw_part, fallback)
        if (
            force_python_extension
            and index == last_index
            and not safe_part.lower().endswith(".py")
        ):
            stem = os.path.splitext(safe_part)[0] or "file"
            safe_part = f"{stem}.py"
        safe_parts.append(safe_part)
    return safe_parts


def _dedupe_archive_path(path: str, used_paths: set[str]) -> str:
    if path not in used_paths:
        used_paths.add(path)
        return path

    stem, ext = os.path.splitext(path)
    suffix = 2
    candidate = f"{stem}-{suffix}{ext}"
    while candidate in used_paths:
        suffix += 1
        candidate = f"{stem}-{suffix}{ext}"
    used_paths.add(candidate)
    return candidate


def _workspace_for_archive(value: Any) -> Dict[str, Any]:
    try:
        workspace = json.loads(value or "{}")
    except (TypeError, ValueError):
        return {}
    return workspace if isinstance(workspace, dict) else {}


@router.get("/projects/{project_id}/export")
def export_project(
    project_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = _ensure_project_access(db, project_id, current_user)
    project_files = (
        db.query(models.ProjectFile)
        .filter(models.ProjectFile.project_id == project_id)
        .order_by(
            models.ProjectFile.sort_order.asc(),
            models.ProjectFile.created_at.asc(),
            models.ProjectFile.id.asc(),
        )
        .all()
    )
    block_documents = (
        db.query(models.ProjectBlockDocument)
        .filter(models.ProjectBlockDocument.project_id == project_id)
        .order_by(
            models.ProjectBlockDocument.created_at.asc(),
            models.ProjectBlockDocument.id.asc(),
        )
        .all()
        if _project_supports_blocks(project)
        else []
    )
    if not project_files and not block_documents:
        raise HTTPException(status_code=400, detail="Project has no files to export")

    archive_buffer = io.BytesIO()
    project_folder = _archive_safe_segment(project.name, f"project-{project.id}")
    manifest_path = f"{project_folder}/pycollab-project.json"
    used_paths: set[str] = {manifest_path}
    with zipfile.ZipFile(archive_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            manifest_path,
            json.dumps(
                {
                    "name": project.name,
                    "projectType": project.project_type,
                    "editorMode": project.editor_mode,
                    "entryBlockDocumentId": project.entry_block_document_id,
                },
                indent=2,
            ),
        )
        for project_file in project_files:
            content = project_file.content or ""
            file_parts = _archive_safe_file_parts(
                project_file.name,
                force_python_extension=False,
            )
            archive_path = _dedupe_archive_path(
                "/".join([project_folder, *file_parts]),
                used_paths,
            )
            archive.writestr(archive_path, content)
        for folder in _ordered_project_folders(db, project_id):
            folder_parts = _archive_safe_file_parts(folder.path, force_python_extension=False)
            folder_path = "/".join([project_folder, *folder_parts]) + "/"
            if folder_path not in used_paths:
                used_paths.add(folder_path)
                archive.writestr(folder_path, "")
        for document in block_documents:
            workspace_json = document.workspace_json or "{}"
            document_name = _archive_safe_segment(document.name, f"blocks-{document.id}")
            archive_path = _dedupe_archive_path(
                f"{project_folder}/blocks/{document_name}.blocks.json",
                used_paths,
            )
            archive.writestr(
                archive_path,
                json.dumps(
                    {
                        "name": document.name,
                        "workspaceVersion": document.workspace_version,
                        "generatedEntryModule": document.generated_entry_module,
                        "isEntry": document.id == project.entry_block_document_id,
                        "workspace": _workspace_for_archive(workspace_json),
                    },
                    indent=2,
                ),
            )

    archive_filename = f"{project_folder}.zip"
    headers = {
        "Content-Disposition": f'attachment; filename="{archive_filename}"',
        "Access-Control-Expose-Headers": "Content-Disposition",
    }
    return Response(
        content=archive_buffer.getvalue(),
        media_type="application/zip",
        headers=headers,
    )


@router.post("/projects/{project_id}/share")
def create_share_token(project_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    project = (
        db.query(models.Project)
        .filter(models.Project.id == project.id)
        .with_for_update()
        .first()
    )
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    share_token = project.share_pin
    if not share_token:
        for _ in range(8):
            candidate = _generate_share_token()
            try:
                with db.begin_nested():
                    project.share_pin = candidate
                    db.flush()
            except IntegrityError:
                continue
            analytics.record_event(db, "share_code_created", user_id=current_user.id, project_id=project.id)
            db.commit()
            share_token = candidate
            break
        if not share_token:
            raise HTTPException(status_code=503, detail="Unable to generate share code")
    return {"token": share_token}


@router.post("/projects/{project_id}/share/rotate")
def rotate_share_token(project_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, project = _fence_project_mutation_access(db, project_id, current_user)
    if project.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the owner can reset the share code")
    for _ in range(8):
        candidate = _generate_share_token()
        try:
            with db.begin_nested():
                project.share_pin = candidate
                db.flush()
        except IntegrityError:
            continue
        analytics.record_event(db, "share_code_created", user_id=current_user.id, project_id=project.id, props={"rotated": True})
        db.commit()
        return {"token": candidate}
    raise HTTPException(status_code=503, detail="Unable to generate share code")


@router.delete("/projects/{project_id}/collaborators/{user_id}")
async def remove_project_collaborator(
    project_id: int,
    user_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Owners remove anyone; a collaborator may remove themselves (leave)."""
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
        require_write=False,
    )
    if project.owner_id != current_user.id and user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the owner can remove collaborators")
    collaborator = (
        db.query(models.ProjectCollaborator)
        .filter(
            models.ProjectCollaborator.project_id == project.id,
            models.ProjectCollaborator.user_id == user_id,
        )
        .first()
    )
    if collaborator is None:
        raise HTTPException(status_code=404, detail="Collaborator not found")
    db.delete(collaborator)
    analytics.record_event(
        db, "collaborator_removed", user_id=current_user.id, project_id=project.id, props={"left": user_id == current_user.id}
    )
    db.commit()
    await _disconnect_project_socket_sessions(
        [project.id],
        lambda session: session.get("user_id") == user_id,
    )
    db.refresh(project)
    return _project_payload_for_user(db, project, current_user)


@router.post("/projects/access/{token}", response_model=schemas.ProjectOut)
def access_via_token(
    token: str,
    request: Request,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _enforce_join_code_rate_limit(request, current_user.id)
    normalized_token = _normalize_share_token(token)
    if not normalized_token:
        raise HTTPException(status_code=404, detail="Project not found")
    current_user = _fence_authenticated_user_lifecycle(db, current_user)
    project = db.query(models.Project).filter(models.Project.share_pin == normalized_token).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if _project_owner_is_banned(db, project):
        raise HTTPException(status_code=404, detail="Project not found")
    # A share code is an invitation to edit, whatever the project's visibility.
    existing = (
        db.query(models.ProjectCollaborator)
        .filter(models.ProjectCollaborator.project_id == project.id, models.ProjectCollaborator.user_id == current_user.id)
        .first()
    )
    if not existing and project.owner_id != current_user.id:
        try:
            with db.begin_nested():
                db.add(
                    models.ProjectCollaborator(
                        project_id=project.id,
                        user_id=current_user.id,
                    )
                )
                db.flush()
            analytics.record_event(
                db,
                "share_joined",
                user_id=current_user.id,
                project_id=project.id,
                country=analytics.request_context(request)["country"],
                props={"owner_id": project.owner_id},
            )
        except IntegrityError:
            pass
        db.commit()
        db.refresh(project)
    return _project_payload_for_user(db, project, current_user)


@router.patch("/projects/{project_id}/visibility", response_model=schemas.ProjectOut)
async def toggle_project_visibility(project_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    if project.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only owner can change visibility")

    project.is_public = not project.is_public
    analytics.record_event(
        db,
        "visibility_changed",
        user_id=current_user.id,
        project_id=project.id,
        props={"public": project.is_public, "by": "owner" if project.owner_id == current_user.id else "admin"},
    )
    db.commit()
    if not project.is_public:
        # Viewers were only allowed in because the project was public.
        await _disconnect_project_socket_sessions(
            [project.id],
            lambda session: not session.get("can_edit"),
        )
    db.refresh(project)
    return _project_payload_for_user(db, project, current_user)
