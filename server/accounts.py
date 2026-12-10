import base64
import json
import re
import uuid
import os
import secrets
import logging
from urllib.parse import urlparse, urlunparse
from typing import Any, Dict, List, Optional

from sqlalchemy import or_, func
from sqlalchemy.exc import IntegrityError
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session
from webauthn import options_to_json
from webauthn.helpers import base64url_to_bytes

from . import analytics, auth, google_oauth, models, passkey as passkey_module, schemas
from .access import (
    _disconnect_revoked_user_socket_sessions,
    _disconnect_user_socket_sessions,
    _fence_user_for_deletion,
    _fence_user_lifecycle,
    _revoke_user_socket_sessions,
)
from .auth import get_current_user, get_db
from .blocks import _delete_project_block_operations, _retire_block_collaboration_actor
from .clock import utcnow
from .rate_limit import _enforce_auth_rate_limit
from .realtime import (
    _UserBlockCleanup,
    _begin_project_realtime_retirement,
    _clear_user_block_cleanup_caches,
    _disconnect_project_realtime_retirement,
    _end_project_realtime_retirement,
)
from .settings import PROFILE_PICTURES_DIR, _env_int

logger = logging.getLogger("pycollab.runtime")
router = APIRouter()


USERNAME_RE = re.compile(r"^[a-z0-9]{1,32}$")
MAX_DISPLAY_NAME_LENGTH = 50
MAX_BIO_LENGTH = 500


def _normalize_username(username: str) -> str:
    return username.strip().lower()


def _validate_username(raw_username: Optional[str]) -> str:
    username = _normalize_username(raw_username or "")
    if not USERNAME_RE.match(username):
        raise HTTPException(
            status_code=400,
            detail="Username must be 1-32 characters of letters (a-z) and/or numbers (0-9)",
        )
    return username


def _username_taken(db: Session, username: str, *, exclude_user_id: Optional[int] = None) -> bool:
    query = db.query(models.User.id).filter(func.lower(models.User.username) == username)
    if exclude_user_id is not None:
        query = query.filter(models.User.id != exclude_user_id)
    return query.first() is not None


def _validate_password(password: str) -> None:
    error = auth.password_policy_error(password or "")
    if error:
        raise HTTPException(status_code=400, detail=error)


def _validate_display_name(raw_name: Optional[str], *, fallback: str) -> str:
    name = (raw_name or "").strip() or fallback
    if len(name) > MAX_DISPLAY_NAME_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Display name must be {MAX_DISPLAY_NAME_LENGTH} characters or less",
        )
    return name


MAX_PROFILE_LINKS = 20
MAX_PROFILE_DESCRIPTION_LENGTH = 300
MAX_PROFILE_LINK_LENGTH = 300
_URL_SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
_MAILTO_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _normalize_profile_description(description: str) -> Optional[str]:
    trimmed = description.strip()
    if not trimmed:
        return None
    if len(trimmed) > MAX_PROFILE_DESCRIPTION_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Bio must be {MAX_PROFILE_DESCRIPTION_LENGTH} characters or less",
        )
    return trimmed


def _normalize_profile_link(link: str) -> str:
    trimmed = link.strip()
    if not trimmed:
        raise HTTPException(status_code=400, detail="Profile links cannot be empty")
    if re.search(r"\s", trimmed):
        raise HTTPException(status_code=400, detail="Profile links cannot contain spaces")
    if len(trimmed) > MAX_PROFILE_LINK_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Profile links must be {MAX_PROFILE_LINK_LENGTH} characters or less",
        )
    candidate = trimmed if _URL_SCHEME_RE.match(trimmed) else f"https://{trimmed}"
    parsed = urlparse(candidate)
    scheme = parsed.scheme.lower()
    if scheme in {"http", "https"}:
        if not parsed.netloc:
            raise HTTPException(status_code=400, detail="Profile links must be valid HTTP(S) or mailto URLs")
        normalized_path = "" if parsed.path in {"", "/"} else parsed.path
        return urlunparse((scheme, parsed.netloc.lower(), normalized_path, "", parsed.query, parsed.fragment))
    if scheme == "mailto":
        email = parsed.path.strip().lower()
        if not _MAILTO_RE.match(email):
            raise HTTPException(status_code=400, detail="Profile links must be valid HTTP(S) or mailto URLs")
        return f"mailto:{email}"
    raise HTTPException(status_code=400, detail="Profile links must be valid HTTP(S) or mailto URLs")


def _normalize_profile_links(links: List[str]) -> List[str]:
    normalized: List[str] = []
    seen = set()
    for raw_link in links:
        if not isinstance(raw_link, str):
            raise HTTPException(status_code=400, detail="Profile links must be strings")
        if not raw_link.strip():
            continue
        canonical = _normalize_profile_link(raw_link)
        dedupe_key = canonical.lower()
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        normalized.append(canonical)
        if len(normalized) > MAX_PROFILE_LINKS:
            raise HTTPException(
                status_code=400,
                detail=f"Profile links cannot exceed {MAX_PROFILE_LINKS} entries",
            )
    return normalized


def _decode_profile_links(raw_links: Optional[str]) -> List[str]:
    if not raw_links:
        return []
    try:
        payload = json.loads(raw_links)
    except Exception:
        return []
    if not isinstance(payload, list):
        return []
    links: List[str] = []
    seen = set()
    for item in payload:
        if not isinstance(item, str):
            continue
        trimmed = item.strip()
        if not trimmed:
            continue
        key = trimmed.lower()
        if key in seen:
            continue
        seen.add(key)
        links.append(trimmed)
        if len(links) >= MAX_PROFILE_LINKS:
            break
    return links


DEFAULT_GOOGLE_OAUTH_CLIENT_ID = "673654005602-gecd1ltp10rttmh177k0onqignmcofag.apps.googleusercontent.com"


def _get_google_client_id() -> str:
    return os.getenv("GOOGLE_OAUTH_CLIENT_ID", DEFAULT_GOOGLE_OAUTH_CLIENT_ID).strip()


def _verify_google_claims(id_token: str) -> Dict[str, Any]:
    google_client_id = _get_google_client_id()
    if not google_client_id:
        raise HTTPException(status_code=501, detail="Google OAuth is not configured")

    try:
        claims = google_oauth.verify_google_id_token(id_token, google_client_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    email = (claims.get("email") or "").strip().lower()
    google_sub = str(claims.get("google_sub") or "").strip()
    email_verified = bool(claims.get("email_verified"))
    if not email_verified or not email:
        raise HTTPException(status_code=400, detail="Google email is not verified")
    if not google_sub:
        raise HTTPException(status_code=400, detail="Google token missing subject")

    claims["email"] = email
    claims["google_sub"] = google_sub
    claims["email_verified"] = email_verified
    return claims


def _delete_user_dependencies(db: Session, user_id: int) -> _UserBlockCleanup:
    if not _fence_user_lifecycle(db, user_id, require_active=False):
        raise RuntimeError(f"Cannot delete missing user {user_id}")

    # Clean up conversations and messages first to satisfy FK constraints.
    conversation_ids = [
        cid
        for (cid,) in (
            db.query(models.Conversation.id)
            .filter(
                or_(
                    models.Conversation.user_a_id == user_id,
                    models.Conversation.user_b_id == user_id,
                    models.Conversation.requester_id == user_id,
                )
            )
            .all()
        )
    ]
    if conversation_ids:
        db.query(models.Message).filter(models.Message.conversation_id.in_(conversation_ids)).delete(
            synchronize_session=False
        )
        db.query(models.Conversation).filter(models.Conversation.id.in_(conversation_ids)).delete(
            synchronize_session=False
        )

    # Defensive cleanup if any user-authored messages exist outside removed conversations.
    db.query(models.Message).filter(models.Message.sender_id == user_id).delete(synchronize_session=False)

    owned_project_ids = [
        pid for (pid,) in db.query(models.Project.id).filter(models.Project.owner_id == user_id).all()
    ]
    retired_block_document_ids = _retire_block_collaboration_actor(
        db,
        user_id,
        excluded_project_ids=owned_project_ids,
    )
    owned_block_document_ids: List[int] = []
    owned_file_ids: List[int] = []
    if owned_project_ids:
        owned_file_ids = [
            file_id
            for (file_id,) in db.query(models.ProjectFile.id).filter(
                models.ProjectFile.project_id.in_(owned_project_ids)
            ).all()
        ]
        db.query(models.Project).filter(models.Project.id.in_(owned_project_ids)).update(
            {models.Project.entry_block_document_id: None},
            synchronize_session=False,
        )
        owned_block_document_ids = _delete_project_block_operations(db, owned_project_ids)
        db.query(models.ProjectBlockDocument).filter(
            models.ProjectBlockDocument.project_id.in_(owned_project_ids)
        ).delete(synchronize_session=False)
        snapshot_ids = [
            sid
            for (sid,) in db.query(models.ProjectSnapshot.id).filter(
                models.ProjectSnapshot.project_id.in_(owned_project_ids)
            ).all()
        ]
        if snapshot_ids:
            db.query(models.ProjectSnapshotBlockDocument).filter(
                models.ProjectSnapshotBlockDocument.snapshot_id.in_(snapshot_ids)
            ).delete(synchronize_session=False)
            db.query(models.ProjectSnapshotFile).filter(
                models.ProjectSnapshotFile.snapshot_id.in_(snapshot_ids)
            ).delete(synchronize_session=False)
        db.query(models.ProjectSnapshot).filter(
            models.ProjectSnapshot.project_id.in_(owned_project_ids)
        ).delete(synchronize_session=False)
        db.query(models.ProjectTask).filter(
            models.ProjectTask.project_id.in_(owned_project_ids)
        ).delete(synchronize_session=False)
        db.query(models.ProjectCollaborator).filter(
            models.ProjectCollaborator.project_id.in_(owned_project_ids)
        ).delete(synchronize_session=False)
        db.query(models.ProjectFile).filter(models.ProjectFile.project_id.in_(owned_project_ids)).delete(
            synchronize_session=False
        )
        db.query(models.ProjectFolder).filter(
            models.ProjectFolder.project_id.in_(owned_project_ids)
        ).delete(synchronize_session=False)
        db.query(models.Project).filter(models.Project.id.in_(owned_project_ids)).delete(
            synchronize_session=False
        )

    # Remove collaborator rows where the user is not owner.
    db.query(models.ProjectCollaborator).filter(
        models.ProjectCollaborator.user_id == user_id
    ).delete(synchronize_session=False)

    db.query(models.Follow).filter(
        or_(models.Follow.follower_id == user_id, models.Follow.followed_id == user_id)
    ).delete(synchronize_session=False)
    db.query(models.Block).filter(
        or_(models.Block.blocker_id == user_id, models.Block.blocked_id == user_id)
    ).delete(synchronize_session=False)
    db.query(models.Presence).filter(models.Presence.user_id == user_id).delete(synchronize_session=False)
    db.query(models.UserCredential).filter(models.UserCredential.user_id == user_id).delete(
        synchronize_session=False
    )
    return _UserBlockCleanup(
        deleted_document_ids=list(dict.fromkeys(owned_block_document_ids)),
        retired_document_ids=list(dict.fromkeys(retired_block_document_ids)),
        deleted_file_ids=list(dict.fromkeys(owned_file_ids)),
    )


def _delete_user_account(db: Session, user: models.User, *, deleted_by: str = "self") -> _UserBlockCleanup:
    cleanup = _delete_user_dependencies(db, user.id)
    analytics.purge_user(db, user.id)
    # Only the fact and the account's age survive, so churn stays countable.
    analytics.record_event(
        db,
        "account_deleted",
        props={"by": deleted_by, "age_days": (utcnow() - user.created_at).days if user.created_at else None},
    )
    db.delete(user)
    return cleanup


@router.post("/auth/register", response_model=schemas.TokenResponse)
def register(request: Request, user_in: schemas.UserCreate, db: Session = Depends(get_db)):
    _enforce_auth_rate_limit(request, "register")
    username = _validate_username(user_in.username)
    _validate_password(user_in.password)
    display_name = _validate_display_name(user_in.display_name, fallback=username)
    if _username_taken(db, username):
        raise HTTPException(status_code=400, detail="Username already registered")
    user = models.User(
        username=username,
        password_hash=auth.get_password_hash(user_in.password),
        display_name=display_name,
    )
    db.add(user)
    try:
        db.flush()
        analytics.record_signup(db, request, user, "password", user_in.attribution)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Username already registered")
    db.refresh(user)
    token = auth.create_user_access_token(user)
    return schemas.TokenResponse(access_token=token, user=user)


@router.post("/auth/login", response_model=schemas.TokenResponse)
def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    username = _normalize_username(form_data.username)
    _enforce_auth_rate_limit(request, "login", username)
    user = (
        db.query(models.User)
        .filter(func.lower(models.User.username) == username)
        .first()
    )
    country = analytics.request_context(request)["country"]
    if not user or not auth.verify_and_upgrade_password(user, form_data.password):
        analytics.record_event(db, "login_failed", country=country, props={"method": "password"})
        db.commit()
        raise HTTPException(status_code=400, detail="Incorrect username or password")
    analytics.record_event(db, "login", user_id=user.id, country=country, props={"method": "password"})
    db.commit()
    token = auth.create_user_access_token(user)
    return schemas.TokenResponse(access_token=token, user=user)


def _sync_google_email(db: Session, user: models.User, email: str) -> None:
    """The Google subject is the stable identity; follow the account's current email."""
    if user.email != email:
        email_owner = (
            db.query(models.User.id)
            .filter(models.User.email == email, models.User.id != user.id)
            .first()
        )
        if email_owner is not None:
            raise HTTPException(status_code=409, detail="Email is already in use by another account")
        user.email = email
    user.email_verified = True
    db.commit()
    db.refresh(user)


@router.post("/auth/google/start", response_model=schemas.GoogleAuthStartResponse)
def google_auth_start(
    request: Request,
    body: schemas.GoogleAuthStartRequest,
    db: Session = Depends(get_db),
):
    _enforce_auth_rate_limit(request, "google-start")
    claims = _verify_google_claims(body.id_token)
    email = claims["email"]
    google_sub = claims["google_sub"]

    country = analytics.request_context(request)["country"]
    existing_by_sub = db.query(models.User).filter(models.User.google_sub == google_sub).first()
    if existing_by_sub:
        analytics.record_event(db, "login", user_id=existing_by_sub.id, country=country, props={"method": "google"})
        _sync_google_email(db, existing_by_sub, email)
        token = auth.create_user_access_token(existing_by_sub)
        return schemas.GoogleAuthStartResponse(
            status="authenticated",
            access_token=token,
            token_type="bearer",
            user=existing_by_sub,
        )

    existing_by_email = db.query(models.User).filter(models.User.email == email).first()
    if existing_by_email:
        if existing_by_email.google_sub == google_sub:
            existing_by_email.email_verified = True
            analytics.record_event(db, "login", user_id=existing_by_email.id, country=country, props={"method": "google"})
            db.commit()
            db.refresh(existing_by_email)
            token = auth.create_user_access_token(existing_by_email)
            return schemas.GoogleAuthStartResponse(
                status="authenticated",
                access_token=token,
                token_type="bearer",
                user=existing_by_email,
            )
        raise HTTPException(
            status_code=409,
            detail="Email is already in use. Log in to that account and verify with Google in Settings.",
        )

    analytics.record_event(db, "google_signup_started", country=country)
    db.commit()
    signup_token = auth.create_google_signup_token(
        {
            "email": email,
            "google_sub": google_sub,
            "suggested_username": claims.get("suggested_username") or "user",
            "suggested_display_name": claims.get("suggested_display_name") or "User",
        }
    )
    return schemas.GoogleAuthStartResponse(
        status="needs_profile",
        signup_token=signup_token,
        suggested_username=claims.get("suggested_username") or "user",
        suggested_display_name=claims.get("suggested_display_name") or "User",
    )


@router.post("/auth/google/complete-signup", response_model=schemas.TokenResponse)
def google_complete_signup(
    request: Request,
    body: schemas.GoogleSignupCompleteRequest,
    db: Session = Depends(get_db),
):
    _enforce_auth_rate_limit(request, "google-complete")
    try:
        payload = auth.decode_google_signup_token(body.signup_token)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid or expired signup token")

    email = (payload.get("email") or "").strip().lower()
    google_sub = str(payload.get("google_sub") or "").strip()
    if not email or not google_sub:
        raise HTTPException(status_code=400, detail="Invalid signup token payload")

    username = _validate_username(body.username)

    existing_by_sub = db.query(models.User).filter(models.User.google_sub == google_sub).first()
    if existing_by_sub:
        # A retried signup: the token's claims may be stale, so only sign in.
        token = auth.create_user_access_token(existing_by_sub)
        return schemas.TokenResponse(access_token=token, user=existing_by_sub)

    existing_by_email = db.query(models.User).filter(models.User.email == email).first()
    if existing_by_email:
        if existing_by_email.google_sub == google_sub:
            existing_by_email.email_verified = True
            db.commit()
            db.refresh(existing_by_email)
            token = auth.create_user_access_token(existing_by_email)
            return schemas.TokenResponse(access_token=token, user=existing_by_email)
        raise HTTPException(
            status_code=409,
            detail="Email is already in use. Log in to that account and verify with Google in Settings.",
        )

    if _username_taken(db, username):
        raise HTTPException(status_code=400, detail="Username already registered")

    user = models.User(
        username=username,
        display_name=_validate_display_name(body.display_name, fallback=username),
        password_hash=auth.get_password_hash(secrets.token_urlsafe(48)),
        password_set=False,
        email=email,
        email_verified=True,
        google_sub=google_sub,
    )
    db.add(user)
    try:
        db.flush()
        analytics.record_signup(db, request, user, "google", body.attribution)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Unable to complete signup")
    db.refresh(user)

    token = auth.create_user_access_token(user)
    return schemas.TokenResponse(access_token=token, user=user)


@router.post("/auth/passkey/register/options")
def passkey_register_options(
    request: Request,
    body: schemas.PasskeyRegisterStart = schemas.PasskeyRegisterStart(),
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing_creds = (
        db.query(models.UserCredential)
        .filter(models.UserCredential.user_id == current_user.id)
        .all()
    )
    existing_ids = [c.credential_id for c in existing_creds]
    options = passkey_module.create_registration_options(
        user_id=current_user.id,
        username=current_user.username,
        display_name=current_user.display_name,
        existing_credential_ids=existing_ids,
        request_host=request.headers.get("host"),
    )
    return json.loads(options_to_json(options))


@router.post("/auth/passkey/register/complete")
def passkey_register_complete(
    request: Request,
    request_body: dict,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        verified = passkey_module.verify_registration(
            user_id=current_user.id,
            credential_json=json.dumps(request_body),
            request_host=request.headers.get("host"),
            request_origin=request.headers.get("origin"),
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    device_name = str(request_body.get("device_name", "Passkey"))[:64] or "Passkey"
    cred = models.UserCredential(
        user_id=current_user.id,
        credential_id=verified.credential_id,
        public_key=verified.credential_public_key,
        sign_count=verified.sign_count,
        device_name=device_name,
    )
    db.add(cred)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="This passkey is already registered")
    db.refresh(cred)
    return {"status": "ok", "credential_id": cred.id}


@router.post("/auth/passkey/login/options")
def passkey_login_options(request: Request):
    _enforce_auth_rate_limit(request, "passkey-options")
    # For discoverable credentials (passkeys), we don't need allow_credentials
    options = passkey_module.create_authentication_options(
        credential_ids=[],
        request_host=request.headers.get("host"),
    )
    return json.loads(options_to_json(options))


@router.post("/auth/passkey/login/complete", response_model=schemas.TokenResponse)
def passkey_login_complete(request: Request, request_body: dict, db: Session = Depends(get_db)):
    _enforce_auth_rate_limit(request, "passkey-complete")
    raw_id = request_body.get("rawId") or request_body.get("id", "")
    try:
        cred_id_bytes = base64url_to_bytes(raw_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid credential")

    stored = (
        db.query(models.UserCredential)
        .filter(models.UserCredential.credential_id == cred_id_bytes)
        .first()
    )
    if not stored:
        raise HTTPException(status_code=400, detail="Credential not recognized")

    # Extract challenge from clientDataJSON to look up stored challenge
    client_data_b64 = request_body.get("response", {}).get("clientDataJSON", "")
    try:
        client_data = json.loads(base64.urlsafe_b64decode(client_data_b64 + "=="))
        challenge_from_client = client_data.get("challenge", "")
        # Convert base64url challenge to hex for lookup
        challenge_bytes = base64url_to_bytes(challenge_from_client)
        challenge_hex = challenge_bytes.hex()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid credential data")

    try:
        verification = passkey_module.verify_authentication(
            credential_json=json.dumps(request_body),
            challenge_hex=challenge_hex,
            credential_public_key=stored.public_key,
            credential_current_sign_count=stored.sign_count,
            request_host=request.headers.get("host"),
            request_origin=request.headers.get("origin"),
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    # Update sign count
    stored.sign_count = verification.new_sign_count
    db.commit()

    user = db.query(models.User).filter(models.User.id == stored.user_id).first()
    if not user:
        raise HTTPException(status_code=400, detail="User not found")
    analytics.record_event(
        db, "login", user_id=user.id, country=analytics.request_context(request)["country"], props={"method": "passkey"}
    )
    db.commit()
    token = auth.create_user_access_token(user)
    return schemas.TokenResponse(access_token=token, user=user)


@router.get("/auth/passkey/credentials", response_model=List[schemas.PasskeyCredentialOut])
def list_passkey_credentials(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    creds = (
        db.query(models.UserCredential)
        .filter(models.UserCredential.user_id == current_user.id)
        .order_by(models.UserCredential.created_at.desc())
        .all()
    )
    return creds


@router.delete("/auth/passkey/credentials/{credential_id}")
def delete_passkey_credential(
    credential_id: str,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    cred = (
        db.query(models.UserCredential)
        .filter(
            models.UserCredential.id == credential_id,
            models.UserCredential.user_id == current_user.id,
        )
        .first()
    )
    if not cred:
        raise HTTPException(status_code=404, detail="Credential not found")
    db.delete(cred)
    db.commit()
    return {"status": "ok"}


def _to_user_me_out(user: models.User) -> schemas.UserMeOut:
    links = _decode_profile_links(user.links)
    return schemas.UserMeOut(
        id=user.id,
        username=user.username,
        created_at=user.created_at,
        display_name=user.display_name,
        is_admin=user.is_admin,
        is_banned=user.is_banned,
        bio=user.bio,
        description=user.description,
        links=links,
        profile_picture_path=user.profile_picture_path,
        email=user.email,
        email_verified=bool(user.email_verified),
        has_google=bool(user.google_sub),
        password_set=bool(user.password_set),
    )


@router.get("/users/me", response_model=schemas.UserMeOut)
def get_me(current_user: models.User = Depends(get_current_user)):
    return _to_user_me_out(current_user)


@router.patch("/users/me", response_model=schemas.UserMeOut)
def update_me(user_in: schemas.UserUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user_in.display_name is not None:
        current_user.display_name = _validate_display_name(
            user_in.display_name,
            fallback=current_user.username,
        )
    if user_in.bio is not None:
        bio = user_in.bio.strip()
        if len(bio) > MAX_BIO_LENGTH:
            raise HTTPException(status_code=400, detail=f"Bio must be {MAX_BIO_LENGTH} characters or less")
        current_user.bio = bio or None
    if user_in.description is not None:
        current_user.description = _normalize_profile_description(user_in.description)
    if user_in.links is not None:
        normalized_links = _normalize_profile_links(user_in.links)
        current_user.links = json.dumps(normalized_links) if normalized_links else None
    if user_in.username is not None:
        username = _validate_username(user_in.username)
        if username != current_user.username:
            if _username_taken(db, username, exclude_user_id=current_user.id):
                raise HTTPException(status_code=400, detail="Username already taken")
            current_user.username = username

    if user_in.email is not None:
        normalized_email = user_in.email.strip().lower()
        if normalized_email == "":
            current_user.email = None
            current_user.email_verified = False
            # Google-only accounts have no password, so their Google link is
            # their only way back in.
            if current_user.password_set:
                current_user.google_sub = None
        elif normalized_email != (current_user.email or "").strip().lower():
            raise HTTPException(
                status_code=400,
                detail="Email updates require Google verification in Settings.",
            )

    profile_fields = [
        field for field in ("display_name", "bio", "description", "links") if getattr(user_in, field) is not None
    ]
    if profile_fields:
        analytics.record_event(db, "profile_updated", user_id=current_user.id, props={"fields": ",".join(profile_fields)})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Username already taken")
    db.refresh(current_user)
    return _to_user_me_out(current_user)


async def _revoke_user_tokens(db: Session, user: models.User) -> None:
    """Invalidate every issued access token for `user` and drop its live sockets."""
    # Increment in SQL so concurrent revocations each count.
    user.token_version = models.User.token_version + 1
    db.commit()
    db.refresh(user)
    await _disconnect_user_socket_sessions(user.id, user.account_incarnation)


@router.post("/users/me/password", response_model=schemas.TokenResponse)
async def change_my_password(
    request: Request,
    body: schemas.PasswordChange,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _enforce_auth_rate_limit(request, "password-change", str(current_user.id))
    if current_user.password_set and not auth.verify_password(
        body.current_password or "",
        current_user.password_hash,
    ):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    _validate_password(body.new_password)
    current_user.password_hash = auth.get_password_hash(body.new_password)
    current_user.password_set = True
    await _revoke_user_tokens(db, current_user)
    token = auth.create_user_access_token(current_user)
    return schemas.TokenResponse(access_token=token, user=current_user)


@router.post("/auth/logout-all")
async def logout_all_sessions(
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    await _revoke_user_tokens(db, current_user)
    return {"status": "ok"}


@router.post("/users/me/email/verify/google", response_model=schemas.UserMeOut)
def verify_my_email_with_google(
    body: schemas.GoogleEmailVerifyRequest,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    claims = _verify_google_claims(body.id_token)
    email = claims["email"]
    google_sub = claims["google_sub"]

    existing_email = (
        db.query(models.User)
        .filter(models.User.email == email, models.User.id != current_user.id)
        .first()
    )
    if existing_email:
        raise HTTPException(status_code=400, detail="Email already taken")

    existing_google_sub = (
        db.query(models.User)
        .filter(models.User.google_sub == google_sub, models.User.id != current_user.id)
        .first()
    )
    if existing_google_sub:
        raise HTTPException(status_code=409, detail="Google account is already linked to another user")

    if current_user.google_sub and current_user.google_sub != google_sub:
        raise HTTPException(status_code=409, detail="Your account is already linked to a different Google account")

    current_user.email = email
    current_user.email_verified = True
    current_user.google_sub = google_sub
    db.commit()
    db.refresh(current_user)
    return _to_user_me_out(current_user)

MAX_PROFILE_PICTURE_BYTES = max(1, _env_int("MAX_PROFILE_PICTURE_BYTES", 5 * 1024 * 1024))
_IMAGE_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", ".png"),
    (b"\xff\xd8\xff", ".jpg"),
    (b"GIF87a", ".gif"),
    (b"GIF89a", ".gif"),
)


def _sniff_image_extension(header: bytes) -> Optional[str]:
    for signature, extension in _IMAGE_SIGNATURES:
        if header.startswith(signature):
            return extension
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return ".webp"
    return None


def _remove_profile_picture_file(picture_path: Optional[str]) -> None:
    if not picture_path or not picture_path.startswith("/uploads/profile_pictures/"):
        return
    old_file = os.path.join(PROFILE_PICTURES_DIR, os.path.basename(picture_path))
    try:
        if os.path.isfile(old_file):
            os.remove(old_file)
    except OSError:
        logger.warning("Failed to remove profile picture: %s", old_file)


@router.put("/users/me/picture", response_model=schemas.UserMeOut)
def upload_profile_picture(file: UploadFile = File(...), current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    content = file.file.read(MAX_PROFILE_PICTURE_BYTES + 1)
    if len(content) > MAX_PROFILE_PICTURE_BYTES:
        limit_mb = MAX_PROFILE_PICTURE_BYTES / (1024 * 1024)
        raise HTTPException(status_code=400, detail=f"File too large (max {limit_mb:g} MB)")
    # Trust the bytes, not the client's filename or content type.
    ext = _sniff_image_extension(content[:16])
    if ext is None:
        raise HTTPException(status_code=400, detail="Unsupported image format (use PNG, JPEG, GIF or WebP)")

    os.makedirs(PROFILE_PICTURES_DIR, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{ext}"
    with open(os.path.join(PROFILE_PICTURES_DIR, filename), "wb") as f:
        f.write(content)

    _remove_profile_picture_file(current_user.profile_picture_path)
    current_user.profile_picture_path = f"/uploads/profile_pictures/{filename}"
    analytics.record_event(db, "profile_updated", user_id=current_user.id, props={"fields": "picture"})
    db.commit()
    db.refresh(current_user)
    return _to_user_me_out(current_user)

async def _delete_account(db: Session, user: models.User, *, deleted_by: str) -> None:
    """Delete `user` and everything it owns, closing its projects' and its own sockets."""
    user_id = user.id
    owned_project_ids = [
        project_id
        for (project_id,) in db.query(models.Project.id).filter(
            models.Project.owner_id == user_id
        ).all()
    ]
    retirements = [
        _begin_project_realtime_retirement(project_id)
        for project_id in owned_project_ids
    ]
    project_sids: List[str] = []
    message_sids: List[str] = []
    try:
        for retirement in retirements:
            await _disconnect_project_realtime_retirement(retirement)
        project_sids, message_sids = _revoke_user_socket_sessions(
            user_id,
            user.account_incarnation,
        )
        picture_path = user.profile_picture_path
        cleanup = _delete_user_account(db, user, deleted_by=deleted_by)
        db.commit()
    except Exception:
        db.rollback()
        # The account survives but its sessions are already revoked: disconnect
        # them so the clients reconnect and authenticate again.
        await _disconnect_revoked_user_socket_sessions(user_id, project_sids, message_sids)
        raise
    finally:
        for retirement in retirements:
            _end_project_realtime_retirement(retirement)
    _remove_profile_picture_file(picture_path)
    _clear_user_block_cleanup_caches(cleanup)
    await _disconnect_revoked_user_socket_sessions(user_id, project_sids, message_sids)


@router.delete("/users/me")
async def delete_me(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    user_id = current_user.id
    user = _fence_user_for_deletion(db, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    await _delete_account(db, user, deleted_by="self")
    return {"status": "deleted"}
