import io
import json
import zipfile
from typing import Any, Dict, List, Optional

from sqlalchemy import func
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from . import database, models, schemas
from .access import _ensure_project_access, _fence_project_mutation_access
from .auth import get_current_user, get_db
from .blocks import (
    BLOCK_WORKSPACE_VERSION,
    _delete_block_collaboration_rows,
    _ensure_block_state,
    _initialize_block_document_collaboration,
    _project_block_document_payload,
)
from .clock import utcnow
from .file_sync import _file_state_from_row, _file_state_matches_row, _set_file_content
from .project_tree import _ordered_project_folders, _project_folder_payload
from .project_types import _project_supports_blocks
from .projects import (
    _archive_safe_file_parts,
    _archive_safe_segment,
    _dedupe_archive_path,
    _workspace_for_archive,
)
from .realtime import (
    _block_publication_project_locks,
    _block_states,
    _file_locks,
    _file_states,
    sio,
)
from .tasks import _project_task_payload

router = APIRouter()


def _project_snapshot_query(db: Session, project_id: int):
    return (
        db.query(models.ProjectSnapshot)
        .filter(models.ProjectSnapshot.project_id == project_id)
        .order_by(models.ProjectSnapshot.created_at.desc(), models.ProjectSnapshot.id.desc())
    )


def _project_snapshot_payload(
    snapshot: models.ProjectSnapshot,
    *,
    file_count: Optional[int] = None,
    block_document_count: Optional[int] = None,
) -> Dict[str, Any]:
    return {
        "id": snapshot.id,
        "project_id": snapshot.project_id,
        "name": snapshot.name,
        "created_by_user_id": snapshot.created_by_user_id,
        "created_by_name": snapshot.created_by_name,
        "created_at": snapshot.created_at.isoformat() if snapshot.created_at else None,
        "file_count": len(snapshot.files or []) if file_count is None else file_count,
        "block_document_count": (
            len(snapshot.block_documents or [])
            if block_document_count is None
            else block_document_count
        ),
    }


def _count_by_snapshot(db: Session, model, snapshot_ids: List[int]) -> Dict[int, int]:
    if not snapshot_ids:
        return {}
    return dict(
        db.query(model.snapshot_id, func.count(model.id))
        .filter(model.snapshot_id.in_(snapshot_ids))
        .group_by(model.snapshot_id)
        .all()
    )


def _normalize_snapshot_name(name: Optional[str], fallback: Optional[str] = None) -> str:
    snapshot_name = (name or "").strip()
    if not snapshot_name:
        snapshot_name = (fallback or "").strip()
    if not snapshot_name:
        snapshot_name = f"Checkpoint {utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')}"
    if len(snapshot_name) > 120:
        raise HTTPException(status_code=400, detail="Snapshot name is too long (max 120 characters)")
    return snapshot_name


def _default_restore_safety_snapshot_name(snapshot_name: str) -> str:
    prefix = "Before restoring checkpoint: "
    suffix = (snapshot_name or "checkpoint").strip() or "checkpoint"
    max_suffix_length = max(1, 120 - len(prefix))
    trimmed_suffix = suffix[:max_suffix_length].rstrip() or "checkpoint"
    return f"{prefix}{trimmed_suffix}"


def _load_project_snapshot(db: Session, project_id: int, snapshot_id: int) -> models.ProjectSnapshot:
    snapshot = (
        db.query(models.ProjectSnapshot)
        .filter(models.ProjectSnapshot.project_id == project_id, models.ProjectSnapshot.id == snapshot_id)
        .first()
    )
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    return snapshot


def _load_snapshot_files(db: Session, snapshot_id: int) -> List[models.ProjectSnapshotFile]:
    return (
        db.query(models.ProjectSnapshotFile)
        .filter(models.ProjectSnapshotFile.snapshot_id == snapshot_id)
        .order_by(models.ProjectSnapshotFile.file_name.asc(), models.ProjectSnapshotFile.id.asc())
        .all()
    )


def _load_snapshot_block_documents(
    db: Session,
    snapshot_id: int,
) -> List[models.ProjectSnapshotBlockDocument]:
    return (
        db.query(models.ProjectSnapshotBlockDocument)
        .filter(models.ProjectSnapshotBlockDocument.snapshot_id == snapshot_id)
        .order_by(
            models.ProjectSnapshotBlockDocument.created_at.asc(),
            models.ProjectSnapshotBlockDocument.id.asc(),
        )
        .all()
    )


def _load_project_files_by_name(db: Session, project_id: int) -> Dict[str, models.ProjectFile]:
    return {
        project_file.name: project_file
        for project_file in db.query(models.ProjectFile).filter(models.ProjectFile.project_id == project_id).all()
    }


def _load_project_block_documents_by_name(
    db: Session,
    project_id: int,
) -> Dict[str, models.ProjectBlockDocument]:
    return {
        document.name: document
        for document in (
            db.query(models.ProjectBlockDocument)
            .filter(models.ProjectBlockDocument.project_id == project_id)
            .all()
        )
    }


def _build_snapshot_diff_files(
    snapshot_files: List[models.ProjectSnapshotFile],
    current_files: Dict[str, models.ProjectFile],
) -> tuple[List[Dict[str, Any]], int]:
    status_rank = {"modified": 0, "deleted": 1, "added": 2, "unchanged": 3}
    snapshot_files_by_name = {snapshot_file.file_name: snapshot_file for snapshot_file in snapshot_files}
    entries: List[Dict[str, Any]] = []
    changed_file_count = 0

    for file_name in sorted(set(snapshot_files_by_name.keys()) | set(current_files.keys()), key=lambda value: value.lower()):
        snapshot_file = snapshot_files_by_name.get(file_name)
        current_file = current_files.get(file_name)
        snapshot_content = snapshot_file.content or "" if snapshot_file else ""
        current_content = current_file.content or "" if current_file else ""

        if snapshot_file and current_file:
            status_name = "unchanged" if snapshot_content == current_content else "modified"
        elif snapshot_file:
            status_name = "deleted"
        else:
            status_name = "added"

        if status_name != "unchanged":
            changed_file_count += 1

        entries.append(
            {
                "file_name": file_name,
                "status": status_name,
                "current_file_id": current_file.id if current_file else None,
                "snapshot_content": snapshot_content,
                "current_content": current_content,
            }
        )

    entries.sort(key=lambda entry: (status_rank.get(entry["status"], 99), entry["file_name"].lower(), entry["file_name"]))
    return entries, changed_file_count


def _build_snapshot_diff_block_documents(
    snapshot_documents: List[models.ProjectSnapshotBlockDocument],
    current_documents: Dict[str, models.ProjectBlockDocument],
    current_entry_document_id: Optional[int],
) -> tuple[List[Dict[str, Any]], int]:
    status_rank = {"modified": 0, "deleted": 1, "added": 2, "unchanged": 3}
    snapshot_by_name = {document.name: document for document in snapshot_documents}
    entries: List[Dict[str, Any]] = []
    changed_count = 0

    for name in sorted(set(snapshot_by_name) | set(current_documents), key=str.lower):
        snapshot_document = snapshot_by_name.get(name)
        current_document = current_documents.get(name)
        snapshot_workspace = snapshot_document.workspace_json if snapshot_document else "{}"
        current_workspace = "{}"
        if current_document:
            state = _block_states.get(current_document.id)
            current_workspace = (
                state.workspace_json
                if state and state.project_id == current_document.project_id
                else (current_document.workspace_json or "{}")
            )
        snapshot_module = (
            snapshot_document.generated_entry_module if snapshot_document else "main.py"
        )
        current_module = (
            current_document.generated_entry_module if current_document else "main.py"
        )
        snapshot_is_entry = bool(snapshot_document and snapshot_document.is_entry)
        current_is_entry = bool(
            current_document and current_document.id == current_entry_document_id
        )

        if snapshot_document and current_document:
            unchanged = (
                snapshot_workspace == current_workspace
                and snapshot_module == current_module
                and snapshot_is_entry == current_is_entry
            )
            status_name = "unchanged" if unchanged else "modified"
        elif snapshot_document:
            status_name = "deleted"
        else:
            status_name = "added"
        if status_name != "unchanged":
            changed_count += 1

        entries.append(
            {
                "name": name,
                "status": status_name,
                "current_document_id": current_document.id if current_document else None,
                "snapshot_workspace_json": snapshot_workspace,
                "current_workspace_json": current_workspace,
                "snapshot_generated_entry_module": snapshot_module,
                "current_generated_entry_module": current_module,
                "snapshot_is_entry": snapshot_is_entry,
                "current_is_entry": current_is_entry,
            }
        )

    entries.sort(
        key=lambda entry: (
            status_rank.get(entry["status"], 99),
            entry["name"].lower(),
            entry["name"],
        )
    )
    return entries, changed_count


def _create_project_snapshot_record(
    db: Session,
    project_id: int,
    *,
    actor: models.User,
    snapshot_name: str,
) -> models.ProjectSnapshot:
    project_files = (
        db.query(models.ProjectFile)
        .filter(models.ProjectFile.project_id == project_id)
        .order_by(models.ProjectFile.sort_order.asc(), models.ProjectFile.created_at.asc(), models.ProjectFile.id.asc())
        .all()
    )
    actor_name = (actor.display_name or actor.username).strip() or actor.username
    snapshot = models.ProjectSnapshot(
        project_id=project_id,
        name=snapshot_name,
        created_by_user_id=actor.id,
        created_by_name=actor_name,
    )
    db.add(snapshot)
    db.flush()

    for project_file in project_files:
        db.add(
            models.ProjectSnapshotFile(
                snapshot_id=snapshot.id,
                file_name=project_file.name,
                content=project_file.content or "",
            )
        )

    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project and _project_supports_blocks(project):
        block_documents = (
            db.query(models.ProjectBlockDocument)
            .filter(models.ProjectBlockDocument.project_id == project_id)
            .order_by(
                models.ProjectBlockDocument.created_at.asc(),
                models.ProjectBlockDocument.id.asc(),
            )
            .all()
        )
        for document in block_documents:
            db.add(
                models.ProjectSnapshotBlockDocument(
                    snapshot_id=snapshot.id,
                    name=document.name,
                    workspace_json=document.workspace_json or "{}",
                    workspace_version=document.workspace_version or BLOCK_WORKSPACE_VERSION,
                    generated_entry_module=document.generated_entry_module or "main.py",
                    is_entry=document.id == project.entry_block_document_id,
                )
            )
    return snapshot


@router.get("/projects/{project_id}/snapshots", response_model=List[schemas.ProjectSnapshotOut])
def list_project_snapshots(
    project_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_project_access(db, project_id, current_user, require_write=True)
    snapshots = _project_snapshot_query(db, project_id).all()
    snapshot_ids = [snapshot.id for snapshot in snapshots]
    file_counts = _count_by_snapshot(db, models.ProjectSnapshotFile, snapshot_ids)
    block_counts = _count_by_snapshot(db, models.ProjectSnapshotBlockDocument, snapshot_ids)
    return [
        _project_snapshot_payload(
            snapshot,
            file_count=file_counts.get(snapshot.id, 0),
            block_document_count=block_counts.get(snapshot.id, 0),
        )
        for snapshot in snapshots
    ]


@router.get("/projects/{project_id}/snapshots/{snapshot_id}/inspect", response_model=schemas.ProjectSnapshotInspectOut)
def inspect_project_snapshot(
    project_id: int,
    snapshot_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_project_access(db, project_id, current_user, require_write=True)
    snapshot = _load_project_snapshot(db, project_id, snapshot_id)
    snapshot_files = _load_snapshot_files(db, snapshot.id)
    current_files = _load_project_files_by_name(db, project_id)
    diff_files, changed_file_count = _build_snapshot_diff_files(snapshot_files, current_files)
    snapshot_documents = _load_snapshot_block_documents(db, snapshot.id)
    current_documents = _load_project_block_documents_by_name(db, project_id)
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    diff_documents, changed_document_count = _build_snapshot_diff_block_documents(
        snapshot_documents,
        current_documents,
        project.entry_block_document_id if project else None,
    )
    return {
        "snapshot": _project_snapshot_payload(snapshot),
        "files": diff_files,
        "changed_file_count": changed_file_count,
        "block_documents": diff_documents,
        "changed_block_document_count": changed_document_count,
    }


@router.get("/projects/{project_id}/snapshots/{snapshot_id}/export")
def export_project_snapshot(
    project_id: int,
    snapshot_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = _ensure_project_access(db, project_id, current_user, require_write=True)
    snapshot = _load_project_snapshot(db, project_id, snapshot_id)

    python_files = [
        snapshot_file
        for snapshot_file in _load_snapshot_files(db, snapshot.id)
        if snapshot_file.file_name.lower().endswith(".py")
    ]
    block_documents = _load_snapshot_block_documents(db, snapshot.id)
    if not python_files and not block_documents:
        raise HTTPException(status_code=400, detail="Checkpoint has no files to export")

    archive_buffer = io.BytesIO()
    used_paths: set[str] = set()
    project_folder = _archive_safe_segment(project.name, "project")
    snapshot_folder = _archive_safe_segment(snapshot.name, f"checkpoint-{snapshot.id}")

    with zipfile.ZipFile(archive_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for snapshot_file in python_files:
            file_parts = _archive_safe_file_parts(snapshot_file.file_name)
            archive_path = "/".join([project_folder, snapshot_folder, *file_parts])
            archive_path = _dedupe_archive_path(archive_path, used_paths)
            archive.writestr(archive_path, snapshot_file.content or "")
        for document in block_documents:
            document_name = _archive_safe_segment(document.name, f"blocks-{document.id}")
            archive_path = "/".join(
                [project_folder, snapshot_folder, "blocks", f"{document_name}.blocks.json"]
            )
            archive_path = _dedupe_archive_path(archive_path, used_paths)
            archive.writestr(
                archive_path,
                json.dumps(
                    {
                        "name": document.name,
                        "workspaceVersion": document.workspace_version,
                        "generatedEntryModule": document.generated_entry_module,
                        "isEntry": document.is_entry,
                        "workspace": _workspace_for_archive(document.workspace_json),
                    },
                    indent=2,
                ),
            )

    archive_filename = f"{project_folder}-{snapshot_folder}.zip"
    headers = {
        "Content-Disposition": f'attachment; filename="{archive_filename}"',
        "Access-Control-Expose-Headers": "Content-Disposition",
    }
    return Response(content=archive_buffer.getvalue(), media_type="application/zip", headers=headers)


@router.post("/projects/{project_id}/snapshots", response_model=schemas.ProjectSnapshotOut)
async def create_project_snapshot(
    project_id: int,
    body: schemas.ProjectSnapshotCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    snapshot_name = _normalize_snapshot_name(body.name)
    snapshot = _create_project_snapshot_record(db, project_id, actor=current_user, snapshot_name=snapshot_name)
    db.commit()
    db.refresh(snapshot)

    payload = _project_snapshot_payload(snapshot)
    await sio.emit("snapshot_created", {"projectId": project_id, "snapshot": payload}, room=f"project_{project_id}")
    return payload


async def _restore_project_snapshot_under_publication_lock(
    project_id: int,
    snapshot_id: int,
    body: Optional[schemas.ProjectSnapshotRestoreRequest] = None,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, project = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    request = body or schemas.ProjectSnapshotRestoreRequest()
    snapshot = _load_project_snapshot(db, project_id, snapshot_id)
    snapshot_files = _load_snapshot_files(db, snapshot.id)
    snapshot_block_documents = _load_snapshot_block_documents(db, snapshot.id)
    if not snapshot_files and not snapshot_block_documents:
        raise HTTPException(status_code=400, detail="Snapshot has no files or block documents")

    snapshot_files_by_name = {snapshot_file.file_name: snapshot_file for snapshot_file in snapshot_files}
    existing_files = _load_project_files_by_name(db, project_id)
    selected_file_names = request.file_names
    is_partial_restore = bool(selected_file_names)
    restore_scope = "partial" if is_partial_restore else "full"

    if is_partial_restore:
        missing_targets = [
            file_name
            for file_name in selected_file_names
            if file_name not in snapshot_files_by_name and file_name not in existing_files
        ]
        if missing_targets:
            raise HTTPException(status_code=400, detail="One or more selected files are no longer available")
        delete_file_names = [
            file_name
            for file_name in selected_file_names
            if file_name not in snapshot_files_by_name and file_name in existing_files
        ]
        if delete_file_names and not request.allow_added_file_deletions:
            raise HTTPException(status_code=400, detail="Deletion confirmation required for added files")
        restore_files = [snapshot_files_by_name[file_name] for file_name in selected_file_names if file_name in snapshot_files_by_name]
    else:
        delete_file_names = [file_name for file_name in existing_files.keys() if file_name not in snapshot_files_by_name]
        restore_files = snapshot_files

    safety_snapshot = None
    if request.create_safety_snapshot:
        requested_safety_name = request.safety_snapshot_name
        safety_snapshot_name = _normalize_snapshot_name(
            requested_safety_name,
            _default_restore_safety_snapshot_name(snapshot.name),
        )
        safety_snapshot = _create_project_snapshot_record(
            db,
            project_id,
            actor=current_user,
            snapshot_name=safety_snapshot_name,
        )

    removed_count = 0
    restored_file_names: List[str] = []
    deleted_file_ids: List[int] = []
    for file_name in delete_file_names:
        project_file = existing_files.get(file_name)
        if project_file is None:
            continue
        deleted_file_ids.append(project_file.id)
        db.delete(project_file)
        existing_files.pop(file_name, None)
        removed_count += 1
        restored_file_names.append(file_name)

    touched: List[models.ProjectFile] = []
    for snapshot_file in restore_files:
        existing = existing_files.get(snapshot_file.file_name)
        if existing is None:
            existing = models.ProjectFile(
                project_id=project_id,
                name=snapshot_file.file_name,
                content=snapshot_file.content or "",
            )
            db.add(existing)
            db.flush()
            existing_files[snapshot_file.file_name] = existing
            touched.append(existing)
            restored_file_names.append(snapshot_file.file_name)
            continue

        if _set_file_content(existing, snapshot_file.content or ""):
            touched.append(existing)
            restored_file_names.append(snapshot_file.file_name)

    updated_block_documents = 0
    if not is_partial_restore:
        current_block_documents = _load_project_block_documents_by_name(db, project_id)
        snapshot_block_documents_by_name = {
            document.name: document for document in snapshot_block_documents
        }
        project.entry_block_document_id = None
        db.flush()

        for name, document in list(current_block_documents.items()):
            if name in snapshot_block_documents_by_name:
                continue
            _block_states.pop(document.id, None)
            _delete_block_collaboration_rows(db, [document.id])
            db.delete(document)
            current_block_documents.pop(name, None)
            updated_block_documents += 1

        restored_entry_document_id = None
        for snapshot_document in snapshot_block_documents:
            next_workspace_json = snapshot_document.workspace_json or "{}"
            next_workspace_version = snapshot_document.workspace_version or BLOCK_WORKSPACE_VERSION
            next_generated_entry_module = snapshot_document.generated_entry_module or "main.py"
            document = current_block_documents.get(snapshot_document.name)
            if document is None:
                document = models.ProjectBlockDocument(
                    project_id=project_id,
                    name=snapshot_document.name,
                    workspace_version=next_workspace_version,
                    generated_entry_module=next_generated_entry_module,
                )
                _initialize_block_document_collaboration(document, next_workspace_json)
                db.add(document)
                db.flush()
                current_block_documents[document.name] = document
                changed = True
            else:
                workspace_changed = (
                    (document.workspace_json or "{}") != next_workspace_json
                    or document.workspace_version != next_workspace_version
                )
                changed = workspace_changed or (
                    (document.generated_entry_module or "main.py") != next_generated_entry_module
                )
                if workspace_changed:
                    _delete_block_collaboration_rows(db, [document.id])
                    _initialize_block_document_collaboration(document, next_workspace_json)
                else:
                    document.workspace_json = next_workspace_json
                document.workspace_version = next_workspace_version
                document.generated_entry_module = next_generated_entry_module

            _block_states.pop(document.id, None)
            if changed:
                updated_block_documents += 1
            if snapshot_document.is_entry:
                restored_entry_document_id = document.id

        if restored_entry_document_id is None and snapshot_block_documents:
            restored_entry_document_id = current_block_documents[
                snapshot_block_documents[0].name
            ].id
        project.entry_block_document_id = restored_entry_document_id

    db.flush()
    db.commit()
    db.refresh(snapshot)
    safety_snapshot_payload = None
    if safety_snapshot is not None:
        db.refresh(safety_snapshot)
        safety_snapshot_payload = _project_snapshot_payload(safety_snapshot)

    file_identity_db = database.SessionLocal()
    try:
        project_public_id = (
            file_identity_db.query(models.Project.public_id)
            .filter(models.Project.id == project_id)
            .scalar()
        )
        current_file_ids = [
            file_id
            for (file_id,) in (
                file_identity_db.query(models.ProjectFile.id)
                .filter(models.ProjectFile.project_id == project_id)
                .all()
            )
        ]
    finally:
        file_identity_db.close()
    if not project_public_id:
        raise HTTPException(status_code=404, detail="Project not found")

    payload_files = []
    synchronized_file_ids = sorted(set(current_file_ids) | set(deleted_file_ids))
    for file_id in synchronized_file_ids:
        async with _file_locks.hold(file_id):
            file_db = database.SessionLocal()
            try:
                project_file = (
                    file_db.query(models.ProjectFile)
                    .filter(
                        models.ProjectFile.id == file_id,
                        models.ProjectFile.project_id == project_id,
                    )
                    .first()
                )
                if project_file is None:
                    _file_states.pop(file_id, None)
                    continue

                state = _file_states.get(file_id)
                if not _file_state_matches_row(state, project_file, project_public_id):
                    state = _file_state_from_row(project_file, project_public_id)

                payload_files.append(
                    {
                        "id": project_file.id,
                        "name": project_file.name,
                        "content": state.content,
                        "sort_order": project_file.sort_order or 0,
                        "rev": state.rev,
                        "_created_at": project_file.created_at,
                    }
                )
            finally:
                file_db.close()

    payload_files.sort(
        key=lambda project_file: (
            project_file["sort_order"],
            project_file["_created_at"],
            project_file["id"],
        )
    )
    for project_file in payload_files:
        project_file.pop("_created_at", None)

    # Broadcast the full room state so all collaborators get identical file lists/content.
    tasks = (
        db.query(models.ProjectTask)
        .filter(models.ProjectTask.project_id == project_id)
        .order_by(models.ProjectTask.is_done.asc(), models.ProjectTask.created_at.desc(), models.ProjectTask.id.desc())
        .all()
    )
    payload_folders = [_project_folder_payload(folder) for folder in _ordered_project_folders(db, project_id)]
    payload_block_documents = []
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project and _project_supports_blocks(project):
        block_documents = (
            db.query(models.ProjectBlockDocument)
            .filter(models.ProjectBlockDocument.project_id == project_id)
            .order_by(models.ProjectBlockDocument.created_at.asc(), models.ProjectBlockDocument.id.asc())
            .all()
        )
        for block_document in block_documents:
            _ensure_block_state(db, project_id, block_document.id)
            payload_block_documents.append(_project_block_document_payload(block_document, include_rev=True))
    payload_tasks = [_project_task_payload(task) for task in tasks]
    if safety_snapshot_payload is not None:
        await sio.emit(
            "snapshot_created",
            {"projectId": project_id, "snapshot": safety_snapshot_payload},
            room=f"project_{project_id}",
        )
    await sio.emit(
        "project_state",
        {"projectId": project_id, "files": payload_files, "folders": payload_folders, "blockDocuments": payload_block_documents, "tasks": payload_tasks},
        room=f"project_{project_id}",
    )

    await sio.emit(
        "snapshot_restored",
        {
            "projectId": project_id,
            "snapshot": _project_snapshot_payload(snapshot),
            "updatedFiles": len(touched) + removed_count,
            "updatedBlockDocuments": updated_block_documents,
            "restoreScope": restore_scope,
            "restoredFileNames": restored_file_names,
            "restoredByUserId": current_user.id,
            "restoredByName": (current_user.display_name or current_user.username).strip() or current_user.username,
        },
        room=f"project_{project_id}",
    )

    return {
        "status": "restored",
        "updated_files": len(touched) + removed_count,
        "updated_block_documents": updated_block_documents,
        "snapshot_id": snapshot.id,
        "restore_scope": restore_scope,
        "restored_file_names": restored_file_names,
        "safety_snapshot": safety_snapshot_payload,
    }


@router.post("/projects/{project_id}/snapshots/{snapshot_id}/restore", response_model=schemas.ProjectSnapshotRestoreOut)
async def restore_project_snapshot(
    project_id: int,
    snapshot_id: int,
    body: Optional[schemas.ProjectSnapshotRestoreRequest] = None,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    async with _block_publication_project_locks.hold(project_id):
        return await _restore_project_snapshot_under_publication_lock(
            project_id,
            snapshot_id,
            body,
            current_user,
            db,
        )


@router.delete("/projects/{project_id}/snapshots/{snapshot_id}")
async def delete_project_snapshot(
    project_id: int,
    snapshot_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    snapshot = (
        db.query(models.ProjectSnapshot)
        .filter(models.ProjectSnapshot.id == snapshot_id, models.ProjectSnapshot.project_id == project_id)
        .first()
    )
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    project = db.get(models.Project, project_id)
    if not (
        project.owner_id == current_user.id
        or snapshot.created_by_user_id == current_user.id
    ):
        raise HTTPException(status_code=403, detail="Only the project owner or the checkpoint's creator can delete it")
    db.delete(snapshot)
    db.commit()

    await sio.emit(
        "snapshot_deleted",
        {"projectId": project_id, "snapshotId": snapshot_id},
        room=f"project_{project_id}",
    )

    return {"status": "deleted"}
