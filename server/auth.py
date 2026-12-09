import os
import uuid
from datetime import timedelta
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from . import models
from .clock import utcnow
from .database import SessionLocal

_UNSAFE_SECRET_KEYS = {
    "",
    "change-me",
    "super-secret-key-change-me",
    "replace-me",
    "replace-with-a-random-secret",
}


def _load_secret_key() -> str:
    secret_key = os.getenv("SECRET_KEY", "").strip()
    if secret_key.lower() in _UNSAFE_SECRET_KEYS or len(secret_key) < 32:
        raise RuntimeError(
            "SECRET_KEY must be set to a non-default random value of at least 32 characters."
        )
    return secret_key


SECRET_KEY = _load_secret_key()
ALGORITHM = "HS256"
ACCOUNT_INCARNATION_CLAIM = "aid"
TOKEN_VERSION_CLAIM = "tv"
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 256
BANNED_ACCOUNT_DETAIL = "Your account has been banned. Contact support@pycollab.com to appeal."


MAX_TOKEN_LIFETIME_MINUTES = 60 * 24 * 365


def _env_minutes(name: str, default: int) -> int:
    try:
        minutes = max(1, int(os.getenv(name, str(default)).strip()))
    except ValueError:
        return default
    if minutes > MAX_TOKEN_LIFETIME_MINUTES:
        raise RuntimeError(f"{name} must be at most {MAX_TOKEN_LIFETIME_MINUTES} minutes (one year).")
    return minutes


ACCESS_TOKEN_EXPIRE_MINUTES = _env_minutes("ACCESS_TOKEN_EXPIRE_MINUTES", 60 * 24 * 7)
GOOGLE_SIGNUP_TOKEN_EXPIRE_MINUTES = _env_minutes("GOOGLE_SIGNUP_TOKEN_EXPIRE_MINUTES", 15)

# New hashes use Argon2id. PBKDF2 hashes from before the switch still verify
# and are replaced on the account's next password login.
pwd_context = CryptContext(
    schemes=["argon2", "pbkdf2_sha256"],
    deprecated="auto",
)
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")
oauth2_scheme_optional = OAuth2PasswordBearer(tokenUrl="/auth/login", auto_error=False)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def verify_and_upgrade_password(user: models.User, plain_password: str) -> bool:
    """Verify, and re-hash with the current scheme when the stored hash is outdated."""
    verified, upgraded_hash = pwd_context.verify_and_update(plain_password, user.password_hash)
    if verified and upgraded_hash:
        user.password_hash = upgraded_hash
    return verified


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def password_policy_error(password: str) -> Optional[str]:
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters"
    if len(password) > MAX_PASSWORD_LENGTH:
        return f"Password must be at most {MAX_PASSWORD_LENGTH} characters"
    return None


def _canonical_account_incarnation(value: object) -> Optional[str]:
    if not isinstance(value, str):
        return None
    try:
        canonical = str(uuid.UUID(value))
    except (ValueError, AttributeError, TypeError):
        return None
    return canonical if canonical == value else None


def _canonical_user_id(value: object, *, require_string: bool) -> Optional[int]:
    if require_string and not isinstance(value, str):
        return None
    if type(value) is int:
        return value if value > 0 else None
    if not isinstance(value, str):
        return None
    try:
        normalized = int(value)
    except ValueError:
        return None
    if normalized <= 0 or str(normalized) != value:
        return None
    return normalized


def decode_access_token_identity(token: str) -> tuple[dict, int, str]:
    payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    user_id = _canonical_user_id(payload.get("sub"), require_string=True)
    account_incarnation = _canonical_account_incarnation(
        payload.get(ACCOUNT_INCARNATION_CLAIM)
    )
    if user_id is None or account_incarnation is None:
        raise JWTError("Access token is missing or has invalid account identity")
    return payload, user_id, account_incarnation


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    if "sub" in to_encode:
        user_id = _canonical_user_id(to_encode.get("sub"), require_string=False)
        if user_id is None or _canonical_account_incarnation(
            to_encode.get(ACCOUNT_INCARNATION_CLAIM)
        ) is None:
            raise ValueError("User access tokens require a valid immutable account identity")
        # JWT subject must be a string for python-jose.
        to_encode["sub"] = str(user_id)
    expire = utcnow() + (
        expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def create_user_access_token(
    user: models.User,
    *,
    expires_delta: Optional[timedelta] = None,
) -> str:
    account_incarnation = _canonical_account_incarnation(user.account_incarnation)
    if account_incarnation is None:
        raise ValueError("User account incarnation is missing or malformed")
    claims = {
        "sub": user.id,
        ACCOUNT_INCARNATION_CLAIM: account_incarnation,
        TOKEN_VERSION_CLAIM: int(user.token_version or 0),
    }
    return create_access_token(claims, expires_delta=expires_delta)


def create_google_signup_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = utcnow() + (
        expires_delta or timedelta(minutes=GOOGLE_SIGNUP_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": "google_signup"})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def decode_google_signup_token(token: str) -> dict:
    payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    if payload.get("type") != "google_signup":
        raise JWTError("Invalid signup token type")
    return payload


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload, user_id, account_incarnation = decode_access_token_identity(token)
    except JWTError:
        raise credentials_exception

    user = (
        db.query(models.User)
        .filter(
            models.User.id == user_id,
            models.User.account_incarnation == account_incarnation,
        )
        .first()
    )
    if user is None:
        raise credentials_exception
    if payload.get(TOKEN_VERSION_CLAIM, 0) != int(user.token_version or 0):
        raise credentials_exception
    # Impersonation was removed; tokens it minted must not pass as the target user.
    if "impersonator_id" in payload:
        raise credentials_exception
    # Lifecycle fences re-check this version under their write lock.
    user.authenticated_token_version = int(user.token_version or 0)
    if user.is_banned:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=BANNED_ACCOUNT_DETAIL,
        )

    return user


def get_optional_user(
    token: Optional[str] = Depends(oauth2_scheme_optional),
    db: Session = Depends(get_db),
) -> Optional[models.User]:
    if not token:
        return None
    try:
        return get_current_user(token=token, db=db)
    except HTTPException:
        return None
