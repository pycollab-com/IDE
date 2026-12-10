from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from . import models, schemas
from .access import _ensure_project_access, _fence_project_mutation_access
from .auth import get_current_user, get_db
from .clock import utcnow
from .realtime import sio

router = APIRouter()


def _project_task_query(db: Session, project_id: int):
    return (
        db.query(models.ProjectTask)
        .filter(models.ProjectTask.project_id == project_id)
        .order_by(models.ProjectTask.is_done.asc(), models.ProjectTask.created_at.desc(), models.ProjectTask.id.desc())
    )


def _project_task_payload(task: models.ProjectTask) -> Dict[str, Any]:
    return schemas.ProjectTaskOut.model_validate(task).model_dump(mode="json")


def _resolve_task_assignee(
    db: Session,
    project_id: int,
    assignee_user_id: Optional[int],
) -> tuple[Optional[int], Optional[str]]:
    if assignee_user_id is None:
        return None, None

    user = db.query(models.User).filter(models.User.id == assignee_user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Assignee user not found")

    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    is_owner = project.owner_id == user.id
    is_collaborator = (
        db.query(models.ProjectCollaborator)
        .filter(models.ProjectCollaborator.project_id == project_id, models.ProjectCollaborator.user_id == user.id)
        .first()
        is not None
    )
    if not (is_owner or is_collaborator):
        raise HTTPException(status_code=400, detail="Assignee must have project access")

    assignee_name = (user.display_name or user.username).strip() or user.username
    return user.id, assignee_name


@router.get("/projects/{project_id}/tasks", response_model=List[schemas.ProjectTaskOut])
def list_project_tasks(
    project_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _ensure_project_access(db, project_id, current_user)
    return _project_task_query(db, project_id).all()


@router.post("/projects/{project_id}/tasks", response_model=schemas.ProjectTaskOut)
async def create_project_task(
    project_id: int,
    task_in: schemas.ProjectTaskCreate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    content = (task_in.content or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Task content is required")
    if len(content) > 240:
        raise HTTPException(status_code=400, detail="Task content is too long (max 240 characters)")

    actor_name = (current_user.display_name or current_user.username).strip() or current_user.username
    task = models.ProjectTask(
        project_id=project_id,
        content=content,
        is_done=False,
        created_by_user_id=current_user.id,
        created_by_name=actor_name,
    )
    db.add(task)
    db.commit()
    db.refresh(task)

    await sio.emit(
        "task_created",
        {"projectId": project_id, "task": _project_task_payload(task)},
        room=f"project_{project_id}",
    )
    return task


@router.patch("/projects/{project_id}/tasks/{task_id}", response_model=schemas.ProjectTaskOut)
async def update_project_task(
    project_id: int,
    task_id: int,
    task_in: schemas.ProjectTaskUpdate,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    task = (
        db.query(models.ProjectTask)
        .filter(models.ProjectTask.id == task_id, models.ProjectTask.project_id == project_id)
        .first()
    )
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    changed = False
    if task_in.content is not None:
        content = task_in.content.strip()
        if not content:
            raise HTTPException(status_code=400, detail="Task content is required")
        if len(content) > 240:
            raise HTTPException(status_code=400, detail="Task content is too long (max 240 characters)")
        if content != task.content:
            task.content = content
            changed = True

    if task_in.is_done is not None and task_in.is_done != task.is_done:
        changed = True
        task.is_done = task_in.is_done
        if task.is_done:
            task.completed_at = utcnow()
            task.completed_by_user_id = current_user.id
            task.completed_by_name = (current_user.display_name or current_user.username).strip() or current_user.username
        else:
            task.completed_at = None
            task.completed_by_user_id = None
            task.completed_by_name = None

    if "assigned_to_user_id" in task_in.model_fields_set:
        if isinstance(task_in.assigned_to_user_id, bool):
            raise HTTPException(status_code=400, detail="Invalid assignee user id")
        next_assignee_user_id, next_assignee_name = _resolve_task_assignee(
            db,
            project_id,
            task_in.assigned_to_user_id,
        )
        if (
            task.assigned_to_user_id != next_assignee_user_id
            or task.assigned_to_name != next_assignee_name
        ):
            task.assigned_to_user_id = next_assignee_user_id
            task.assigned_to_name = next_assignee_name
            changed = True

    if changed:
        db.commit()
        db.refresh(task)

        await sio.emit(
            "task_updated",
            {"projectId": project_id, "task": _project_task_payload(task)},
            room=f"project_{project_id}",
        )

    return task


@router.delete("/projects/{project_id}/tasks/{task_id}")
async def delete_project_task(
    project_id: int,
    task_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    current_user, _ = _fence_project_mutation_access(
        db,
        project_id,
        current_user,
    )
    task = (
        db.query(models.ProjectTask)
        .filter(models.ProjectTask.id == task_id, models.ProjectTask.project_id == project_id)
        .first()
    )
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    db.delete(task)
    db.commit()

    await sio.emit(
        "task_deleted",
        {"projectId": project_id, "taskId": task_id},
        room=f"project_{project_id}",
    )

    return {"status": "deleted"}
