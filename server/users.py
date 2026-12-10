from typing import List, Optional

from sqlalchemy import or_, and_, func
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from . import models, schemas
from .accounts import _decode_profile_links, _normalize_username
from .auth import get_current_user, get_db, get_optional_user
from .database import _like_pattern
from .projects import _project_summaries

router = APIRouter()


def _is_blocked(db: Session, user_a_id: int, user_b_id: int) -> bool:
    return (
        db.query(models.Block)
        .filter(
            or_(
                and_(
                    models.Block.blocker_id == user_a_id,
                    models.Block.blocked_id == user_b_id,
                ),
                and_(
                    models.Block.blocker_id == user_b_id,
                    models.Block.blocked_id == user_a_id,
                ),
            )
        )
        .first()
        is not None
    )


def _block_state(db: Session, viewer_id: int, other_id: int) -> str:
    if (
        db.query(models.Block)
        .filter(
            models.Block.blocker_id == viewer_id,
            models.Block.blocked_id == other_id,
        )
        .first()
    ):
        return "blocked_by_me"
    if (
        db.query(models.Block)
        .filter(
            models.Block.blocker_id == other_id,
            models.Block.blocked_id == viewer_id,
        )
        .first()
    ):
        return "blocked_by_them"
    return "none"


def _serialize_user(db: Session, viewer_id: Optional[int], user: models.User) -> schemas.UserOut:
    profile_path = user.profile_picture_path
    links = _decode_profile_links(user.links)
    if viewer_id:
        blocked_by_user = (
            db.query(models.Block)
            .filter(
                models.Block.blocker_id == user.id,
                models.Block.blocked_id == viewer_id,
            )
            .first()
        )
        if blocked_by_user:
            profile_path = None
    return schemas.UserOut(
        id=user.id,
        username=user.username,
        created_at=user.created_at,
        display_name=user.display_name,
        is_admin=user.is_admin,
        is_banned=user.is_banned,
        bio=user.bio,
        description=user.description,
        links=links,
        profile_picture_path=profile_path,
    )


def _serialize_users(db: Session, viewer_id: Optional[int], users: List[models.User]) -> List[schemas.UserOut]:
    if not viewer_id or not users:
        return [_serialize_user(db, None, user) for user in users]
    user_ids = [user.id for user in users]
    blocked_by_ids = {
        block.blocker_id
        for block in db.query(models.Block)
        .filter(
            models.Block.blocked_id == viewer_id,
            models.Block.blocker_id.in_(user_ids),
        )
        .all()
    }
    results = []
    for user in users:
        profile_path = user.profile_picture_path
        links = _decode_profile_links(user.links)
        if user.id in blocked_by_ids:
            profile_path = None
        results.append(
            schemas.UserOut(
                id=user.id,
                username=user.username,
                created_at=user.created_at,
                display_name=user.display_name,
                is_admin=user.is_admin,
                is_banned=user.is_banned,
                bio=user.bio,
                description=user.description,
                links=links,
                profile_picture_path=profile_path,
            )
        )
    return results


def _query_visible_user(db: Session, user_id: int) -> Optional[models.User]:
    return (
        db.query(models.User)
        .filter(models.User.id == user_id, models.User.is_banned == False)
        .first()
    )


def _require_visible_user(db: Session, user_id: int) -> models.User:
    user = _query_visible_user(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.get("/users/search", response_model=List[schemas.UserOut])
def search_users(
    q: str = "",
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    if not q:
        return []
    pattern = _like_pattern(q.strip()[:100])
    users = (
        db.query(models.User)
        .filter(
            models.User.is_banned == False,
            models.User.username.ilike(pattern, escape="\\") | models.User.display_name.ilike(pattern, escape="\\")
        )
        .order_by(models.User.username)
        .limit(20)
        .all()
    )
    return _serialize_users(db, current_user.id if current_user else None, users)

@router.get("/users/by-username/{username}", response_model=schemas.UserOut)
def get_user_profile_by_username(
    username: str,
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    user = (
        db.query(models.User)
        .filter(
            func.lower(models.User.username) == _normalize_username(username),
            models.User.is_banned == False,
        )
        .first()
    )
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return _serialize_user(db, current_user.id if current_user else None, user)


@router.get("/users/{user_id}", response_model=schemas.UserOut)
def get_user_profile(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    user = _require_visible_user(db, user_id)
    return _serialize_user(db, current_user.id if current_user else None, user)

@router.get("/users/{user_id}/stats")
def get_user_stats(user_id: int, db: Session = Depends(get_db)):
    _require_visible_user(db, user_id)
    follower_count = (
        db.query(models.Follow)
        .join(models.User, models.User.id == models.Follow.follower_id)
        .filter(models.Follow.followed_id == user_id, models.User.is_banned == False)
        .count()
    )
    following_count = (
        db.query(models.Follow)
        .join(models.User, models.User.id == models.Follow.followed_id)
        .filter(models.Follow.follower_id == user_id, models.User.is_banned == False)
        .count()
    )
    return {"followers": follower_count, "following": following_count}

@router.get("/users/{user_id}/projects", response_model=List[schemas.ProjectSummaryOut])
def get_user_public_projects(user_id: int, db: Session = Depends(get_db)):
    _require_visible_user(db, user_id)
    # Profile pages only show PUBLIC projects - private projects are managed via Dashboard
    # Admin can view all projects from the Admin Dashboard
    projects = (
        db.query(models.Project)
        .filter(
            models.Project.owner_id == user_id,
            models.Project.is_public == True
        )
        .order_by(models.Project.updated_at.desc())
        .all()
    )
    return _project_summaries(db, projects)

@router.get("/users/{user_id}/followers", response_model=List[schemas.UserOut])
def get_user_followers(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    """Get list of users who follow this user"""
    _require_visible_user(db, user_id)
    followers = db.query(models.User).join(
        models.Follow, models.Follow.follower_id == models.User.id
    ).filter(
        models.Follow.followed_id == user_id,
        models.User.is_banned == False,
    ).all()
    return _serialize_users(db, current_user.id if current_user else None, followers)

@router.get("/users/{user_id}/following", response_model=List[schemas.UserOut])
def get_user_following(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    """Get list of users this user follows"""
    _require_visible_user(db, user_id)
    following = db.query(models.User).join(
        models.Follow, models.Follow.followed_id == models.User.id
    ).filter(
        models.Follow.follower_id == user_id,
        models.User.is_banned == False,
    ).all()
    return _serialize_users(db, current_user.id if current_user else None, following)

@router.post("/users/{user_id}/follow")
def follow_user(user_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot follow yourself")
    
    _require_visible_user(db, user_id)

    if _is_blocked(db, current_user.id, user_id):
        raise HTTPException(status_code=403, detail="Cannot follow while blocked")
        
    existing = db.query(models.Follow).filter(models.Follow.follower_id == current_user.id, models.Follow.followed_id == user_id).first()
    if existing:
        return {"status": "already followed"}
        
    follow = models.Follow(follower_id=current_user.id, followed_id=user_id)
    db.add(follow)
    db.commit()
    return {"status": "followed"}

@router.delete("/users/{user_id}/follow")
def unfollow_user(user_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    _require_visible_user(db, user_id)
    existing = db.query(models.Follow).filter(models.Follow.follower_id == current_user.id, models.Follow.followed_id == user_id).first()
    if existing:
        db.delete(existing)
        db.commit()
    return {"status": "unfollowed"}
