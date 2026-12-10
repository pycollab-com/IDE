"""Access changes revoke live project sockets, which are not re-checked per event."""
import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from server import auth, models
from server.database import Base, SessionLocal, engine
from server.main import app
import server.access as access_module
import server.realtime as realtime_module

Base.metadata.create_all(bind=engine)


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def disconnect(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(realtime_module.sio, "disconnect", mock)
    return mock


def _user(db, *, is_admin=False):
    user = models.User(
        username=f"revocation-{uuid.uuid4().hex[:12]}",
        display_name="Revocation",
        password_hash="unused",
        is_admin=is_admin,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _project(db, owner, *, is_public=False, collaborators=()):
    project = models.Project(name="Revocation project", owner_id=owner.id, is_public=is_public)
    db.add(project)
    db.flush()
    for collaborator in collaborators:
        db.add(models.ProjectCollaborator(project_id=project.id, user_id=collaborator.id))
    db.commit()
    db.refresh(project)
    return project


def _connect(project, user, *, can_edit):
    sid = f"sid-{uuid.uuid4().hex}"
    realtime_module._sid_info[sid] = {
        "user_id": user.id,
        "account_incarnation": user.account_incarnation,
        "is_admin": user.is_admin,
        "project_id": project.id,
        "can_edit": can_edit,
    }
    return sid


def _headers(user):
    return {"Authorization": f"Bearer {auth.create_user_access_token(user)}"}


def _live(sid, project):
    return access_module._get_project_socket_session(sid, project.id) is not None


def test_making_a_project_private_disconnects_its_viewers(db, disconnect):
    owner, viewer = _user(db), _user(db)
    project = _project(db, owner, is_public=True)
    owner_sid = _connect(project, owner, can_edit=True)
    viewer_sid = _connect(project, viewer, can_edit=False)

    response = TestClient(app).patch(f"/projects/{project.id}/visibility", headers=_headers(owner))

    assert response.status_code == 200
    assert response.json()["is_public"] is False
    assert _live(owner_sid, project)
    assert not _live(viewer_sid, project)
    disconnect.assert_awaited_once_with(viewer_sid)


def test_banning_an_owner_disconnects_everyone_from_their_projects(db, disconnect):
    admin, owner, collaborator, viewer = _user(db, is_admin=True), _user(db), _user(db), _user(db, is_admin=True)
    project = _project(db, owner, is_public=True, collaborators=[collaborator])
    collaborator_sid = _connect(project, collaborator, can_edit=True)
    viewer_sid = _connect(project, viewer, can_edit=False)

    response = TestClient(app).post(f"/admin/api/users/{owner.id}/ban", headers=_headers(admin))

    assert response.status_code == 200
    assert not _live(collaborator_sid, project)
    assert not _live(viewer_sid, project)
    disconnect.assert_any_await(collaborator_sid)
    disconnect.assert_any_await(viewer_sid)


def test_removing_a_collaborator_disconnects_only_them(db, disconnect):
    owner, removed, kept = _user(db), _user(db), _user(db)
    project = _project(db, owner, collaborators=[removed, kept])
    removed_sid = _connect(project, removed, can_edit=True)
    kept_sid = _connect(project, kept, can_edit=True)

    response = TestClient(app).delete(
        f"/projects/{project.id}/collaborators/{removed.id}",
        headers=_headers(owner),
    )

    assert response.status_code == 200
    assert not _live(removed_sid, project)
    assert _live(kept_sid, project)
    disconnect.assert_awaited_once_with(removed_sid)
