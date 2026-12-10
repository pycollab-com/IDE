from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, defer

from . import models, schemas
from .access import _fence_project_mutation_access
from .auth import get_current_user, get_db
from .blocks import (
    BLOCK_WORKSPACE_VERSION,
    _delete_block_collaboration_rows,
    _derive_block_entry_module,
    _ensure_block_state,
    _initialize_block_document_collaboration,
    _is_valid_block_workspace_json,
    _project_block_document_payload,
)
from .file_sync import _ensure_file_state, _set_file_content
from .project_types import (
    _block_workspace_starter,
    _ensure_blocks_project,
    _project_supports_blocks,
)
from .realtime import (
    _BlockSyncState,
    _block_locks,
    _block_publication_project_locks,
    _block_states,
    _clear_file_state_caches,
    _file_locks,
    _file_states,
    sio,
)

router = APIRouter()


TREE_SORT_STEP = 1000
PROJECT_TREE_PATH_MAX_LENGTH = 512


def _normalize_tree_path(raw_path: Optional[str], *, allow_empty: bool = False, label: str = "Project path") -> str:
    raw = str(raw_path or "").replace("\\", "/").strip().strip("/")
    if not raw:
        if allow_empty:
            return ""
        raise HTTPException(status_code=400, detail=f"{label} cannot be empty")

    parts: List[str] = []
    for part in raw.split("/"):
        part = part.strip()
        if not part or part in {".", ".."}:
            raise HTTPException(status_code=400, detail=f"Invalid {label.lower()}")
        parts.append(part)

    normalized = "/".join(parts)
    if len(normalized) > PROJECT_TREE_PATH_MAX_LENGTH:
        raise HTTPException(status_code=400, detail=f"{label} is too long")
    return normalized


def _normalize_tree_segment(raw_name: Optional[str], *, label: str) -> str:
    value = str(raw_name or "").replace("\\", "/").strip().strip("/")
    if not value:
        raise HTTPException(status_code=400, detail=f"{label} cannot be empty")
    if "/" in value or value in {".", ".."}:
        raise HTTPException(status_code=400, detail=f"{label} cannot contain folders")
    if len(value) > PROJECT_TREE_PATH_MAX_LENGTH:
        raise HTTPException(status_code=400, detail=f"{label} is too long")
    return value


def _tree_parent_path(path: str) -> str:
    normalized = _normalize_tree_path(path, label="Project path")
    if "/" not in normalized:
        return ""
    return normalized.rsplit("/", 1)[0]


def _tree_base_name(path: str) -> str:
    normalized = _normalize_tree_path(path, label="Project path")
    return normalized.rsplit("/", 1)[-1]


def _join_tree_path(parent_path: Optional[str], name: str) -> str:
    parent = _normalize_tree_path(parent_path, allow_empty=True, label="Parent folder")
    segment = _normalize_tree_segment(name, label="Name")
    return f"{parent}/{segment}" if parent else segment


def _tree_ancestor_paths(path: str) -> List[str]:
    normalized = _normalize_tree_path(path, label="Project path")
    parts = normalized.split("/")
    ancestors: List[str] = []
    for index in range(1, len(parts)):
        ancestors.append("/".join(parts[:index]))
    return ancestors


def _project_files_without_content(db: Session, project_id: int) -> List[models.ProjectFile]:
    """For tree work, which needs names and order but never what's in the files."""
    return (
        db.query(models.ProjectFile)
        .options(defer(models.ProjectFile.content))
        .filter(models.ProjectFile.project_id == project_id)
        .all()
    )


def _occupied_tree_paths(
    db: Session,
    project_id: int,
    *,
    ignore_file_ids: Optional[set[int]] = None,
    ignore_folder_ids: Optional[set[int]] = None,
) -> Dict[str, str]:
    ignore_file_ids = ignore_file_ids or set()
    ignore_folder_ids = ignore_folder_ids or set()
    occupied: Dict[str, str] = {}

    for folder in db.query(models.ProjectFolder).filter(models.ProjectFolder.project_id == project_id).all():
        if folder.id in ignore_folder_ids:
            continue
        folder_path = _normalize_tree_path(folder.path, label="Folder path")
        occupied.setdefault(folder_path.lower(), folder_path)
        for ancestor in _tree_ancestor_paths(folder_path):
            occupied.setdefault(ancestor.lower(), ancestor)

    for project_file in _project_files_without_content(db, project_id):
        if project_file.id in ignore_file_ids:
            continue
        file_path = _normalize_tree_path(project_file.name, label="File path")
        occupied.setdefault(file_path.lower(), file_path)
        for ancestor in _tree_ancestor_paths(file_path):
            occupied.setdefault(ancestor.lower(), ancestor)

    return occupied


def _folder_path_exists(db: Session, project_id: int, folder_path: str) -> bool:
    """True for a stored folder or one implied by a nested file, never for a file."""
    path = _normalize_tree_path(folder_path, allow_empty=True, label="Folder path")
    if not path:
        return True
    files = db.query(models.ProjectFile.name).filter(models.ProjectFile.project_id == project_id)
    folders = db.query(models.ProjectFolder.path).filter(models.ProjectFolder.project_id == project_id)
    folder_paths = set()
    for (stored_path,) in folders:
        folder_paths.add(stored_path.lower())
        folder_paths.update(ancestor.lower() for ancestor in _tree_ancestor_paths(stored_path))
    for (file_name,) in files:
        folder_paths.update(ancestor.lower() for ancestor in _tree_ancestor_paths(file_name))
    return path.lower() in folder_paths


def _canonical_folder_path(db: Session, project_id: int, folder_path: str) -> str:
    path = _normalize_tree_path(folder_path, allow_empty=True, label="Folder path")
    if not path:
        return ""
    occupied = _occupied_tree_paths(db, project_id)
    return occupied.get(path.lower(), path)


def _ensure_parent_folder_exists(db: Session, project_id: int, parent_path: str) -> None:
    if not _folder_path_exists(db, project_id, parent_path):
        raise HTTPException(status_code=404, detail="Parent folder not found")


def _assert_tree_path_available(
    db: Session,
    project_id: int,
    path: str,
    *,
    ignore_file_id: Optional[int] = None,
    ignore_folder_id: Optional[int] = None,
) -> None:
    normalized = _normalize_tree_path(path, label="Project path")
    normalized_key = normalized.lower()
    occupied = _occupied_tree_paths(
        db,
        project_id,
        ignore_file_ids={ignore_file_id} if ignore_file_id is not None else None,
        ignore_folder_ids={ignore_folder_id} if ignore_folder_id is not None else None,
    )
    if normalized_key in occupied:
        raise HTTPException(status_code=409, detail="A file or folder already exists at that path")


def _folder_subtree(
    db: Session,
    project_id: int,
    folder_path: str,
) -> tuple[List[models.ProjectFolder], List[models.ProjectFile]]:
    """Every folder and file inside `folder_path`, matched as a literal prefix."""
    prefix = f"{folder_path}/"
    folders = (
        db.query(models.ProjectFolder)
        .filter(
            models.ProjectFolder.project_id == project_id,
            models.ProjectFolder.path.startswith(prefix, autoescape=True),
        )
        .all()
    )
    files = (
        db.query(models.ProjectFile)
        .options(defer(models.ProjectFile.content))
        .filter(
            models.ProjectFile.project_id == project_id,
            models.ProjectFile.name.startswith(prefix, autoescape=True),
        )
        .all()
    )
    return folders, files


def _move_folder_subtree(
    db: Session,
    project_id: int,
    folder: models.ProjectFolder,
    new_path: str,
) -> None:
    old_path = folder.path
    if old_path == new_path:
        return

    descendant_folders, descendant_files = _folder_subtree(db, project_id, old_path)
    moved_folder_paths = {
        descendant.id: f"{new_path}{descendant.path[len(old_path):]}"
        for descendant in descendant_folders
    }
    moved_file_paths = {
        project_file.id: f"{new_path}{project_file.name[len(old_path):]}"
        for project_file in descendant_files
    }
    next_paths = [new_path, *moved_folder_paths.values(), *moved_file_paths.values()]
    if any(len(path) > PROJECT_TREE_PATH_MAX_LENGTH for path in next_paths):
        raise HTTPException(
            status_code=400,
            detail=f"Paths must be at most {PROJECT_TREE_PATH_MAX_LENGTH} characters",
        )
    occupied_paths = _occupied_tree_paths(
        db,
        project_id,
        ignore_file_ids=set(moved_file_paths),
        ignore_folder_ids={folder.id, *moved_folder_paths},
    )
    if any(path.lower() in occupied_paths for path in next_paths):
        raise HTTPException(status_code=409, detail="A file or folder already exists at that path")

    folder.path = new_path
    for descendant in descendant_folders:
        descendant.path = moved_folder_paths[descendant.id]
    for project_file in descendant_files:
        project_file.name = moved_file_paths[project_file.id]


def _apply_tree_order(
    db: Session,
    project_id: int,
    parent_path: str,
    ordered_siblings: List[schemas.ProjectTreeOrderItem],
) -> None:
    parent = _normalize_tree_path(parent_path, allow_empty=True, label="Target folder")
    files_by_id = {entry.id: entry for entry in _project_files_without_content(db, project_id)}
    folders_by_id = {entry.id: entry for entry in db.query(models.ProjectFolder).filter(models.ProjectFolder.project_id == project_id).all()}

    for index, item in enumerate(ordered_siblings):
        sort_order = (index + 1) * TREE_SORT_STEP
        if item.kind == "file":
            project_file = files_by_id.get(item.id)
            if project_file and _tree_parent_path(project_file.name) == parent:
                project_file.sort_order = sort_order
            continue
        folder = folders_by_id.get(item.id)
        if folder and _tree_parent_path(folder.path) == parent:
            folder.sort_order = sort_order


def _next_tree_sort_order(db: Session, project_id: int, parent_path: str) -> int:
    parent = _normalize_tree_path(parent_path, allow_empty=True, label="Parent folder")
    max_order = 0
    files = _project_files_without_content(db, project_id)
    folders = db.query(models.ProjectFolder).filter(models.ProjectFolder.project_id == project_id).all()
    for project_file in files:
        if _tree_parent_path(project_file.name) == parent:
            max_order = max(max_order, int(project_file.sort_order or 0))
    for folder in folders:
        if _tree_parent_path(folder.path) == parent:
            max_order = max(max_order, int(folder.sort_order or 0))
    return max_order + TREE_SORT_STEP


def _ordered_project_files(db: Session, project_id: int) -> List[models.ProjectFile]:
    return (
        db.query(models.ProjectFile)
        .filter(models.ProjectFile.project_id == project_id)
        .order_by(models.ProjectFile.sort_order.asc(), models.ProjectFile.created_at.asc(), models.ProjectFile.id.asc())
        .all()
    )


def _ordered_project_folders(db: Session, project_id: int) -> List[models.ProjectFolder]:
    return (
        db.query(models.ProjectFolder)
        .filter(models.ProjectFolder.project_id == project_id)
        .order_by(models.ProjectFolder.sort_order.asc(), models.ProjectFolder.path.asc(), models.ProjectFolder.id.asc())
        .all()
    )


def _project_file_payload(project_file: models.ProjectFile, *, include_rev: bool = False) -> Dict[str, Any]:
    state = _file_states.get(project_file.id)
    has_live_state = state is not None and state.project_id == project_file.project_id
    payload = {
        "id": project_file.id,
        "name": project_file.name,
        "content": state.content if has_live_state else (project_file.content or ""),
        "sort_order": int(project_file.sort_order or 0),
    }
    if include_rev:
        payload["rev"] = state.rev if has_live_state else int(project_file.rev or 0)
    return payload


def _project_folder_payload(folder: models.ProjectFolder) -> Dict[str, Any]:
    return {
        "id": folder.id,
        "path": folder.path,
        "sort_order": int(folder.sort_order or 0),
    }


def _project_tree_payload(db: Session, project_id: int, *, include_revs: bool = False) -> Dict[str, Any]:
    project = db.get(models.Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    payload_files = [_project_file_payload(project_file, include_rev=include_revs) for project_file in _ordered_project_files(db, project_id)]
    payload_folders = [_project_folder_payload(folder) for folder in _ordered_project_folders(db, project_id)]
    payload_block_documents: List[Dict[str, Any]] = []
    if _project_supports_blocks(project):
        block_documents = (
            db.query(models.ProjectBlockDocument)
            .filter(models.ProjectBlockDocument.project_id == project_id)
            .order_by(models.ProjectBlockDocument.created_at.asc(), models.ProjectBlockDocument.id.asc())
            .all()
        )
        for block_document in block_documents:
            payload_block_documents.append(
                _project_block_document_payload(
                    block_document,
                    include_rev=include_revs,
                )
            )
    return {
        "files": payload_files,
        "folders": payload_folders,
        "blockDocuments": payload_block_documents,
    }


async def _broadcast_project_tree(db: Session, project_id: int) -> None:
    payload = _project_tree_payload(db, project_id, include_revs=True)
    await sio.emit(
        "project_tree_updated",
        {"projectId": project_id, **payload},
        room=f"project_{project_id}",
    )


@router.post("/projects/{project_id}/files", response_model=schemas.ProjectFileOut)
async def add_file(project_id: int, file_in: schemas.FileCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    parent_path = _normalize_tree_path(file_in.folder_path, allow_empty=True, label="Parent folder")
    if "folder_path" in file_in.model_fields_set:
        _ensure_parent_folder_exists(db, project_id, parent_path)
        parent_path = _canonical_folder_path(db, project_id, parent_path)
        file_path = _join_tree_path(parent_path, file_in.name)
    else:
        file_path = _normalize_tree_path(file_in.name, label="File path")
        parent_path = _tree_parent_path(file_path)
        _ensure_parent_folder_exists(db, project_id, parent_path)
        parent_path = _canonical_folder_path(db, project_id, parent_path)
        file_path = _join_tree_path(parent_path, _tree_base_name(file_path))
    _assert_tree_path_available(db, project_id, file_path)
    sort_order = file_in.sort_order if file_in.sort_order is not None else _next_tree_sort_order(db, project_id, _tree_parent_path(file_path))
    pf = models.ProjectFile(project_id=project_id, name=file_path, content=file_in.content or "", sort_order=sort_order)
    db.add(pf)
    db.commit()
    db.refresh(pf)
    state = _ensure_file_state(db, project_id, pf.id)
    await _broadcast_project_tree(db, project_id)
    return _project_file_payload(pf, include_rev=state is not None)


@router.post("/projects/{project_id}/block-documents", response_model=schemas.ProjectBlockDocumentOut)
async def add_block_document(
    project_id: int,
    document_in: schemas.ProjectBlockDocumentCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    _ensure_blocks_project(project)
    workspace_json = (
        document_in.workspace_json
        if document_in.workspace_json is not None
        else _block_workspace_starter(project)
    )
    if not _is_valid_block_workspace_json(workspace_json):
        raise HTTPException(status_code=400, detail="Invalid block workspace JSON")
    document = models.ProjectBlockDocument(
        project_id=project_id,
        name=document_in.name,
        workspace_version=document_in.workspace_version or BLOCK_WORKSPACE_VERSION,
        generated_entry_module=document_in.generated_entry_module or _derive_block_entry_module(document_in.name),
    )
    _initialize_block_document_collaboration(document, workspace_json)
    db.add(document)
    db.flush()
    if project.entry_block_document_id is None:
        project.entry_block_document_id = document.id
    db.commit()
    db.refresh(document)
    state = _ensure_block_state(db, project_id, document.id)
    await _broadcast_project_tree(db, project_id)
    return _project_block_document_payload(document, include_rev=state is not None)


@router.patch("/projects/{project_id}/files/{file_id}", response_model=schemas.ProjectFileOut)
async def update_file(project_id: int, file_id: int, file_in: schemas.FileUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    async with _file_locks.hold(file_id):
        current_user, _ = _fence_project_mutation_access(
            db,
            project_id,
            current_user,
        )
        pf = db.query(models.ProjectFile).filter(models.ProjectFile.id == file_id, models.ProjectFile.project_id == project_id).first()
        if not pf:
            raise HTTPException(status_code=404, detail="File not found")

        if file_in.name is not None or "folder_path" in file_in.model_fields_set:
            if "folder_path" in file_in.model_fields_set:
                parent_path = _normalize_tree_path(file_in.folder_path, allow_empty=True, label="Parent folder")
                _ensure_parent_folder_exists(db, project_id, parent_path)
                parent_path = _canonical_folder_path(db, project_id, parent_path)
                file_name = _normalize_tree_segment(file_in.name, label="File name") if file_in.name is not None else _tree_base_name(pf.name)
                next_path = _join_tree_path(parent_path, file_name)
            else:
                raw_name = file_in.name or ""
                if "/" in raw_name or "\\" in raw_name:
                    next_path = _normalize_tree_path(raw_name, label="File path")
                    parent_path = _tree_parent_path(next_path)
                    _ensure_parent_folder_exists(db, project_id, parent_path)
                    parent_path = _canonical_folder_path(db, project_id, parent_path)
                    next_path = _join_tree_path(parent_path, _tree_base_name(next_path))
                else:
                    next_path = _join_tree_path(_tree_parent_path(pf.name), raw_name)
            _assert_tree_path_available(db, project_id, next_path, ignore_file_id=pf.id)
            pf.name = next_path

        if file_in.sort_order is not None:
            pf.sort_order = int(file_in.sort_order)

        if file_in.content is not None:
            _set_file_content(pf, file_in.content)
        db.commit()
        db.refresh(pf)
        state = _ensure_file_state(db, project_id, pf.id)
    await _broadcast_project_tree(db, project_id)
    return _project_file_payload(pf, include_rev=state is not None)


@router.delete("/projects/{project_id}/files/{file_id}")
async def delete_file(project_id: int, file_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    pf = db.query(models.ProjectFile).filter(models.ProjectFile.id == file_id, models.ProjectFile.project_id == project_id).first()
    if not pf:
        raise HTTPException(status_code=404, detail="File not found")
    db.delete(pf)
    db.commit()
    _clear_file_state_caches([file_id])
    await _broadcast_project_tree(db, project_id)
    return {"status": "deleted"}


@router.post("/projects/{project_id}/folders", response_model=schemas.ProjectFolderOut)
async def add_folder(
    project_id: int,
    folder_in: schemas.ProjectFolderCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    parent_path = _normalize_tree_path(folder_in.parent_path, allow_empty=True, label="Parent folder")
    _ensure_parent_folder_exists(db, project_id, parent_path)
    parent_path = _canonical_folder_path(db, project_id, parent_path)
    folder_path = _join_tree_path(parent_path, folder_in.name)
    _assert_tree_path_available(db, project_id, folder_path)
    folder = models.ProjectFolder(
        project_id=project_id,
        path=folder_path,
        sort_order=folder_in.sort_order if folder_in.sort_order is not None else _next_tree_sort_order(db, project_id, parent_path),
    )
    db.add(folder)
    db.commit()
    db.refresh(folder)
    await _broadcast_project_tree(db, project_id)
    return folder


@router.patch("/projects/{project_id}/folders/{folder_id}", response_model=schemas.ProjectFolderOut)
async def update_folder(
    project_id: int,
    folder_id: int,
    folder_in: schemas.ProjectFolderUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    folder = db.query(models.ProjectFolder).filter(models.ProjectFolder.id == folder_id, models.ProjectFolder.project_id == project_id).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")

    if folder_in.name is not None or "parent_path" in folder_in.model_fields_set:
        parent_path = (
            _normalize_tree_path(folder_in.parent_path, allow_empty=True, label="Parent folder")
            if "parent_path" in folder_in.model_fields_set
            else _tree_parent_path(folder.path)
        )
        if parent_path == folder.path or parent_path.startswith(f"{folder.path}/"):
            raise HTTPException(status_code=400, detail="A folder cannot be moved into itself")
        _ensure_parent_folder_exists(db, project_id, parent_path)
        parent_path = _canonical_folder_path(db, project_id, parent_path)
        folder_name = _normalize_tree_segment(folder_in.name, label="Folder name") if folder_in.name is not None else _tree_base_name(folder.path)
        next_path = _join_tree_path(parent_path, folder_name)
        _move_folder_subtree(db, project_id, folder, next_path)

    if folder_in.sort_order is not None:
        folder.sort_order = int(folder_in.sort_order)

    db.commit()
    db.refresh(folder)
    await _broadcast_project_tree(db, project_id)
    return folder


@router.delete("/projects/{project_id}/folders/{folder_id}")
async def delete_folder(
    project_id: int,
    folder_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    folder = db.query(models.ProjectFolder).filter(models.ProjectFolder.id == folder_id, models.ProjectFolder.project_id == project_id).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")

    nested_folders, nested_files = _folder_subtree(db, project_id, folder.path)
    deleted_file_ids = [project_file.id for project_file in nested_files]
    for project_file in nested_files:
        db.delete(project_file)
    for nested_folder in nested_folders:
        db.delete(nested_folder)
    db.delete(folder)
    db.commit()
    _clear_file_state_caches(deleted_file_ids)
    await _broadcast_project_tree(db, project_id)
    return {"status": "deleted"}


@router.patch("/projects/{project_id}/tree/move")
async def move_project_tree_item(
    project_id: int,
    move_in: schemas.ProjectTreeMoveRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    target_parent_path = _normalize_tree_path(move_in.target_parent_path, allow_empty=True, label="Target folder")
    _ensure_parent_folder_exists(db, project_id, target_parent_path)
    target_parent_path = _canonical_folder_path(db, project_id, target_parent_path)

    if move_in.kind == "file":
        project_file = db.query(models.ProjectFile).filter(models.ProjectFile.id == move_in.id, models.ProjectFile.project_id == project_id).first()
        if not project_file:
            raise HTTPException(status_code=404, detail="File not found")
        next_path = _join_tree_path(target_parent_path, _tree_base_name(project_file.name))
        _assert_tree_path_available(db, project_id, next_path, ignore_file_id=project_file.id)
        project_file.name = next_path
    else:
        folder = db.query(models.ProjectFolder).filter(models.ProjectFolder.id == move_in.id, models.ProjectFolder.project_id == project_id).first()
        if not folder:
            raise HTTPException(status_code=404, detail="Folder not found")
        if target_parent_path == folder.path or target_parent_path.startswith(f"{folder.path}/"):
            raise HTTPException(status_code=400, detail="A folder cannot be moved into itself")
        next_path = _join_tree_path(target_parent_path, _tree_base_name(folder.path))
        _move_folder_subtree(db, project_id, folder, next_path)

    _apply_tree_order(db, project_id, target_parent_path, move_in.ordered_siblings)
    db.commit()
    await _broadcast_project_tree(db, project_id)
    return _project_tree_payload(db, project_id, include_revs=True)


async def _update_block_document_under_publication_lock(
    project_id: int,
    document_id: int,
    document_in: schemas.ProjectBlockDocumentUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if document_in.workspace_json is not None and not _is_valid_block_workspace_json(document_in.workspace_json):
        raise HTTPException(status_code=400, detail="Invalid block workspace JSON")

    async with _block_locks.hold(document_id):
        current_user, project = _fence_project_mutation_access(
            db,
            project_id,
            current_user,
        )
        _ensure_blocks_project(project)
        document = (
            db.query(models.ProjectBlockDocument)
            .filter(
                models.ProjectBlockDocument.id == document_id,
                models.ProjectBlockDocument.project_id == project_id,
            )
            .first()
        )
        if not document:
            raise HTTPException(status_code=404, detail="Block document not found")
        workspace_replaced = (
            document_in.workspace_json is not None
            and (document.workspace_json or "{}") != document_in.workspace_json
        )
        workspace_version_replaced = (
            document_in.workspace_version is not None
            and document.workspace_version != document_in.workspace_version
        )
        if document_in.name is not None:
            document.name = document_in.name
            if document_in.generated_entry_module is None:
                document.generated_entry_module = _derive_block_entry_module(document_in.name)
        if document_in.generated_entry_module is not None:
            document.generated_entry_module = document_in.generated_entry_module
        if workspace_replaced or workspace_version_replaced:
            next_workspace_json = document_in.workspace_json or document.workspace_json or "{}"
            _delete_block_collaboration_rows(db, [document_id])
            _initialize_block_document_collaboration(document, next_workspace_json)
        elif document_in.workspace_json is not None:
            document.workspace_json = document_in.workspace_json
        if document_in.workspace_version is not None:
            document.workspace_version = document_in.workspace_version
        db.commit()
        db.refresh(document)

        if workspace_replaced or workspace_version_replaced:
            _block_states[document_id] = _BlockSyncState(
                project_id=project_id,
                workspace_json=document.workspace_json or "{}",
                epoch=document.epoch,
                workspace_hash=document.workspace_hash,
                protocol_version=document.protocol_version,
                rev=0,
                base_rev=0,
                ops=[],
            )

    await _broadcast_project_tree(db, project_id)
    return _project_block_document_payload(document, include_rev=True)


@router.patch(
    "/projects/{project_id}/block-documents/{document_id}",
    response_model=schemas.ProjectBlockDocumentOut,
)
async def update_block_document(
    project_id: int,
    document_id: int,
    document_in: schemas.ProjectBlockDocumentUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async with _block_publication_project_locks.hold(project_id):
        return await _update_block_document_under_publication_lock(
            project_id,
            document_id,
            document_in,
            current_user,
            db,
        )


async def _delete_block_document_under_publication_lock(
    project_id: int,
    document_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async with _block_locks.hold(document_id):
        current_user, project = _fence_project_mutation_access(
            db,
            project_id,
            current_user,
        )
        _ensure_blocks_project(project)
        document = (
            db.query(models.ProjectBlockDocument)
            .filter(
                models.ProjectBlockDocument.id == document_id,
                models.ProjectBlockDocument.project_id == project_id,
            )
            .first()
        )
        if not document:
            raise HTTPException(status_code=404, detail="Block document not found")

        if project.entry_block_document_id == document_id:
            replacement = (
                db.query(models.ProjectBlockDocument)
                .filter(
                    models.ProjectBlockDocument.project_id == project_id,
                    models.ProjectBlockDocument.id != document_id,
                )
                .order_by(
                    models.ProjectBlockDocument.created_at.asc(),
                    models.ProjectBlockDocument.id.asc(),
                )
                .first()
            )
            project.entry_block_document_id = replacement.id if replacement else None
            db.flush()

        _delete_block_collaboration_rows(db, [document_id])
        db.delete(document)
        db.flush()
        db.commit()
        _block_states.pop(document_id, None)
    await _broadcast_project_tree(db, project_id)
    return {"status": "deleted"}


@router.delete("/projects/{project_id}/block-documents/{document_id}")
async def delete_block_document(
    project_id: int,
    document_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async with _block_publication_project_locks.hold(project_id):
        return await _delete_block_document_under_publication_lock(
            project_id,
            document_id,
            current_user,
            db,
        )
