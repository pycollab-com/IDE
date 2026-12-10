"""First-party analytics collection.

Rules: no IP address is stored (only the country it resolves to), no source code,
program output, or file names, and no third parties. Every event name lives in
EVENT_NAMES; client-sent events must also match CLIENT_EVENT_PROPS. The admin
reports in analytics_report.py read only what this module records.
"""

import asyncio
import datetime as dt
import json
import logging
import re
import time
from typing import Any, Callable, Dict, Mapping, Optional, Tuple
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import database, models, schemas
from .auth import get_current_user, get_db, get_optional_user
from .clock import utcnow
from .geo import resolve_country
from .rate_limit import _client_host, _enforce_rate_limit

logger = logging.getLogger("pycollab.analytics")
router = APIRouter()

RAW_RETENTION_DAYS = 400
ANALYTICS_RATE_LIMIT_PER_MINUTE = 120

EVENT_NAMES = frozenset({
    # Accounts
    "signup", "login", "login_failed", "google_signup_started", "account_deleted", "profile_updated",
    # Projects
    "project_created", "project_deleted", "visibility_changed", "share_code_created", "share_joined",
    "collaborator_removed",
    # Realtime (recorded server-side when a session ends)
    "editor_session", "collab_session", "voice_session", "session_chat_sent",
    "remote_hub_shared", "remote_hub_guest_joined",
    # Trust and safety
    "admin_action", "rate_limited",
    # Sent by the browser
    "run_finished", "runtime_loaded", "hub_connected", "hub_program_download",
    "onboarding_step", "onboarding_finished", "outbound_click", "client_error", "search",
})

RUNTIMES = {"pyodide", "pybricks", "spike"}
HUBS = {"pybricks", "spike"}
_IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]{0,63}$")

# Allowed props per browser event: a set is an enum, a type is that type, an int
# is a max string length, "identifier" is a Python-style name (exception classes).
CLIENT_EVENT_PROPS: Dict[str, Dict[str, Any]] = {
    "run_finished": {
        "runtime": RUNTIMES,
        "outcome": {"success", "failed", "interrupted", "timeout", "start_failed"},
        "duration_ms": int,
        "exception": "identifier",
        "used_input": bool,
        "remote": bool,
        "blocks": bool,
    },
    "runtime_loaded": {"runtime": RUNTIMES, "ok": bool, "ms": int},
    "hub_connected": {
        "hub": HUBS,
        "transport": {"usb", "bluetooth", "serial"},
        "ok": bool,
        "hub_type": 40,
        "firmware": 40,
    },
    "hub_program_download": {"hub": HUBS, "ok": bool},
    "onboarding_step": {"step": int, "name": 32},
    "onboarding_finished": {"outcome": {"completed", "skipped"}},
    "outbound_click": {"target": {"github", "linkedin", "instagram"}},
    "client_error": {
        "kind": {"error", "unhandledrejection", "socket_reconnect"},
        "name": "identifier",
        "route": 64,
    },
    "search": {"surface": {"explore", "messages"}},
}
ANONYMOUS_CLIENT_EVENTS = {"outbound_click", "client_error"}

HEARD_FROM_OPTIONS = {
    "search", "youtube", "tiktok", "instagram", "reddit", "linkedin", "x", "discord",
    "friend", "teacher", "robotics", "github", "ai_assistant", "article", "other",
}
ROLE_OPTIONS = {"student", "teacher", "coach", "hobbyist", "professional", "other"}

_LANDING_PATTERNS = (
    (re.compile(r"^/share/[^/]+"), "/share/:code"),
    (re.compile(r"^/users/[^/]+"), "/users/:id"),
    (re.compile(r"^/projects/[^/]+"), "/projects/:id"),
    (re.compile(r"^/messages/.+"), "/messages/:id"),
    (re.compile(r"^/app/.+"), "/app/*"),
)
_SHARE_CODE = re.compile(r"^/share/([0-9a-z]{6})(?:/|$)", re.IGNORECASE)

SEARCH_DOMAINS = ("google.", "bing.com", "duckduckgo.com", "yahoo.", "baidu.com", "yandex.", "ecosia.org", "search.brave.com", "naver.com")
SOCIAL_DOMAINS = (
    "facebook.com", "instagram.com", "t.co", "twitter.com", "x.com", "linkedin.com", "lnkd.in",
    "reddit.com", "youtube.com", "tiktok.com", "discord.com", "whatsapp.com", "threads.net",
    "bsky.app", "pinterest.com",
)
AI_DOMAINS = ("chatgpt.com", "chat.openai.com", "claude.ai", "perplexity.ai", "gemini.google.com", "copilot.microsoft.com")
PAID_MEDIUMS = {"cpc", "ppc", "paid", "paidsocial", "paid_social", "ads", "display"}


# --- Request context -------------------------------------------------------

def parse_user_agent(user_agent: Optional[str]) -> Dict[str, str]:
    ua = user_agent or ""
    if re.search(r"iPad|Tablet", ua) or ("Android" in ua and "Mobile" not in ua):
        device = "tablet"
    elif re.search(r"Mobi|iPhone|iPod|Android", ua):
        device = "mobile"
    else:
        device = "desktop"
    for pattern, name in (
        (r"Edg/", "edge"), (r"OPR/|Opera", "opera"), (r"SamsungBrowser", "samsung"),
        (r"Firefox/|FxiOS", "firefox"), (r"CriOS|Chrome/|Chromium", "chrome"), (r"Safari/", "safari"),
    ):
        if re.search(pattern, ua):
            browser = name
            break
    else:
        browser = "other"
    for pattern, name in (
        (r"Windows", "windows"), (r"iPhone|iPad|iPod", "ios"), (r"Android", "android"),
        (r"CrOS", "chromeos"), (r"Mac OS X|Macintosh", "macos"), (r"Linux", "linux"),
    ):
        if re.search(pattern, ua):
            os_name = name
            break
    else:
        os_name = "other"
    return {
        "device": device,
        "browser": browser,
        "os": os_name,
        "platform": "desktop_app" if "Electron" in ua else "web",
    }


def _context(headers: Mapping[str, str], peer: Optional[str], timezone: Optional[str]) -> Dict[str, Any]:
    country, country_source = resolve_country(headers, peer, timezone)
    return {
        "country": country,
        "country_source": country_source,
        **parse_user_agent(headers.get("user-agent")),
    }


def request_context(request: Request, timezone: Optional[str] = None) -> Dict[str, Any]:
    peer = request.client.host if request.client else None
    return _context(request.headers, peer, timezone)


def socket_context(environ: Mapping[str, Any], timezone: Optional[str] = None) -> Dict[str, Any]:
    headers = {
        key[5:].replace("_", "-").lower(): value
        for key, value in environ.items()
        if key.startswith("HTTP_") and isinstance(value, str)
    }
    client = (environ.get("asgi.scope") or {}).get("client") or (environ.get("REMOTE_ADDR"),)
    return _context(headers, client[0], timezone)


# --- Events ----------------------------------------------------------------

def record_event(
    db: Session,
    name: str,
    *,
    user_id: Optional[int] = None,
    project_id: Optional[int] = None,
    country: Optional[str] = None,
    props: Optional[Dict[str, Any]] = None,
) -> None:
    """Add an event to the caller's transaction."""
    if name not in EVENT_NAMES:
        raise ValueError(f"Unknown analytics event {name!r}")
    db.add(
        models.AnalyticsEvent(
            name=name,
            user_id=user_id,
            project_id=project_id,
            country=country,
            props=json.dumps(props, separators=(",", ":")) if props else None,
        )
    )


def _write_off_loop(write: Callable[[], None]) -> None:
    """Run one of the self-contained writes below. Socket handlers and the
    presence reaper call these hooks on the event loop, where a commit would
    stall every connection, so there the write goes to a worker thread."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        write()
    else:
        loop.run_in_executor(None, write)


def record_event_now(name: str, **kwargs) -> None:
    """Record outside a request transaction (sockets, background tasks). Never raises."""
    _write_off_loop(lambda: _commit_event(name, kwargs))


def _commit_event(name: str, kwargs: Dict[str, Any]) -> None:
    db = database.SessionLocal()
    try:
        record_event(db, name, **kwargs)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to record analytics event %s", name)
    finally:
        db.close()


def _sanitize_client_props(name: str, props: Dict[str, Any]) -> Dict[str, Any]:
    clean = {}
    for key, spec in CLIENT_EVENT_PROPS[name].items():
        value = props.get(key)
        if value is None:
            continue
        if isinstance(spec, set):
            ok = isinstance(value, str) and value in spec
        elif spec is bool:
            ok = isinstance(value, bool)
        elif spec is int:
            ok = type(value) is int and 0 <= value <= 10**9
        elif spec == "identifier":
            ok = isinstance(value, str) and bool(_IDENTIFIER.match(value))
        else:
            ok = isinstance(value, str)
            value = value.strip()[:spec] if ok else value
        if ok:
            clean[key] = value
    return clean


# --- Visits and signup attribution -----------------------------------------

def normalize_landing_path(path: Optional[str]) -> str:
    clean = (path or "/").split("?", 1)[0].split("#", 1)[0].strip().lower() or "/"
    if not clean.startswith("/"):
        clean = "/" + clean
    for pattern, label in _LANDING_PATTERNS:
        if pattern.match(clean):
            return label
    return clean[:64]


def referrer_domain(referrer: Optional[str], own_host: Optional[str]) -> Optional[str]:
    try:
        host = (urlparse((referrer or "").strip()).hostname or "").lower()
    except ValueError:
        return None
    if host.startswith("www."):
        host = host[4:]
    own = (own_host or "").split(":", 1)[0].lower()
    if own.startswith("www."):
        own = own[4:]
    if not host or host == own:
        return None
    return host[:128]


def _utm(value: Optional[str]) -> Optional[str]:
    clean = (value or "").strip().lower()[:64]
    return clean or None


def classify_channel(
    *,
    landing_path: Optional[str],
    referrer_domain: Optional[str],
    utm_source: Optional[str],
    utm_medium: Optional[str],
    invite_project_id: Optional[int],
    referrer_user_id: Optional[int],
) -> str:
    if invite_project_id or landing_path == "/share/:code":
        return "share_link"
    if referrer_user_id:
        return "referral_link"
    if utm_medium in PAID_MEDIUMS:
        return "paid"
    if utm_medium == "email":
        return "email"
    if utm_source or utm_medium:
        return "campaign"
    domain = referrer_domain or ""
    if any(domain == d or domain.endswith("." + d) for d in AI_DOMAINS):
        return "ai_assistant"
    if any(marker in domain for marker in SEARCH_DOMAINS):
        return "organic_search"
    if any(domain == d or domain.endswith("." + d) for d in SOCIAL_DOMAINS):
        return "social"
    if domain:
        return "referral"
    return "direct"


def _first_touch_fields(db: Session, request: Request, touch: schemas.FirstTouch) -> Dict[str, Any]:
    landing_path = normalize_landing_path(touch.landing_path)
    invite_project_id = None
    share_match = _SHARE_CODE.match((touch.landing_path or "").lower())
    if share_match:
        invite_project_id = (
            db.query(models.Project.id).filter(models.Project.share_pin == share_match.group(1)).scalar()
        )
    referrer_user_id = None
    if touch.ref:
        referrer_user_id = (
            db.query(models.User.id).filter(models.User.username == touch.ref.strip().lower()[:32]).scalar()
        )
    return {
        "landing_path": landing_path,
        "referrer_domain": referrer_domain(touch.referrer, request.headers.get("x-forwarded-host") or request.headers.get("host")),
        "utm_source": _utm(touch.utm_source),
        "utm_medium": _utm(touch.utm_medium),
        "utm_campaign": _utm(touch.utm_campaign),
        "invite_project_id": invite_project_id,
        "referrer_user_id": referrer_user_id,
    }


def record_signup(
    db: Session,
    request: Request,
    user: models.User,
    method: str,
    attribution: Optional[schemas.SignupAttribution],
) -> None:
    """Save how `user` found PyCollab. Call after the user is flushed, before commit."""
    attribution = attribution or schemas.SignupAttribution()
    ctx = request_context(request, attribution.timezone)
    first_visit = db.get(models.AnalyticsVisit, attribution.first_visit_id) if attribution.first_visit_id else None
    current_visit = db.get(models.AnalyticsVisit, attribution.visit_id) if attribution.visit_id else None
    source_visit = first_visit or current_visit
    if source_visit is not None:
        touch = {
            "landing_path": source_visit.landing_path,
            "referrer_domain": source_visit.referrer_domain,
            "utm_source": source_visit.utm_source,
            "utm_medium": source_visit.utm_medium,
            "utm_campaign": source_visit.utm_campaign,
            "invite_project_id": source_visit.invite_project_id,
            "referrer_user_id": source_visit.referrer_user_id,
        }
        first_visit_at = source_visit.started_at
    elif attribution.first_touch is not None:
        touch = _first_touch_fields(db, request, attribution.first_touch)
        first_visit_at = None
    else:
        touch = {}
        first_visit_at = None

    referred_by_user_id = touch.get("referrer_user_id")
    if referred_by_user_id is None and touch.get("invite_project_id"):
        referred_by_user_id = (
            db.query(models.Project.owner_id).filter(models.Project.id == touch["invite_project_id"]).scalar()
        )
    channel = classify_channel(
        landing_path=touch.get("landing_path"),
        referrer_domain=touch.get("referrer_domain"),
        utm_source=touch.get("utm_source"),
        utm_medium=touch.get("utm_medium"),
        invite_project_id=touch.get("invite_project_id"),
        referrer_user_id=touch.get("referrer_user_id"),
    )
    platform = "desktop_app" if attribution.platform == "desktop_app" else ctx["platform"]
    db.add(
        models.UserAcquisition(
            user_id=user.id,
            method=method,
            platform=platform,
            country=ctx["country"],
            country_source=ctx["country_source"],
            timezone=(attribution.timezone or None),
            locale=(attribution.locale or None),
            device=ctx["device"],
            browser=ctx["browser"],
            os=ctx["os"],
            first_visit_at=first_visit_at,
            landing_path=touch.get("landing_path"),
            referrer_domain=touch.get("referrer_domain"),
            utm_source=touch.get("utm_source"),
            utm_medium=touch.get("utm_medium"),
            utm_campaign=touch.get("utm_campaign"),
            channel=channel,
            invite_project_id=touch.get("invite_project_id"),
            referred_by_user_id=referred_by_user_id if referred_by_user_id != user.id else None,
        )
    )
    if current_visit is not None and current_visit.user_id is None:
        current_visit.user_id = user.id
        current_visit.converted_at = utcnow()
    record_event(
        db,
        "signup",
        user_id=user.id,
        country=ctx["country"],
        props={"method": method, "platform": platform, "channel": channel},
    )


# Kept without the account when it is deleted: signups so growth stays countable,
# and admin actions so the moderation audit log survives its admin leaving.
ANONYMIZED_ON_DELETE = ("signup", "admin_action")


def purge_user(db: Session, user_id: int) -> None:
    """Drop everything analytics holds about a user being deleted, before the user row."""
    db.query(models.UserAcquisition).filter(models.UserAcquisition.user_id == user_id).delete(synchronize_session=False)
    db.query(models.UserActivity).filter(models.UserActivity.user_id == user_id).delete(synchronize_session=False)
    user_events = db.query(models.AnalyticsEvent).filter(models.AnalyticsEvent.user_id == user_id)
    user_events.filter(models.AnalyticsEvent.name.in_(ANONYMIZED_ON_DELETE)).update(
        {models.AnalyticsEvent.user_id: None}, synchronize_session=False
    )
    user_events.filter(models.AnalyticsEvent.name.notin_(ANONYMIZED_ON_DELETE)).delete(synchronize_session=False)
    db.query(models.AnalyticsVisit).filter(models.AnalyticsVisit.user_id == user_id).update(
        {models.AnalyticsVisit.user_id: None}, synchronize_session=False
    )
    db.query(models.UserAcquisition).filter(models.UserAcquisition.referred_by_user_id == user_id).update(
        {models.UserAcquisition.referred_by_user_id: None}, synchronize_session=False
    )


# --- Activity, realtime sessions, and peaks --------------------------------

_activity_marks: Dict[int, Tuple[dt.datetime, int]] = {}


def note_activity(user_id: int, ctx: Mapping[str, Any], now: Optional[dt.datetime] = None) -> None:
    """Mark the user active this UTC hour (one DB write per user per hour)."""
    now = now or utcnow()
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if _activity_marks.get(user_id) == (day, now.hour):
        return
    _write_off_loop(lambda: _store_activity(user_id, ctx, day, now.hour))


def _store_activity(user_id: int, ctx: Mapping[str, Any], day: dt.datetime, hour: int) -> None:
    db = database.SessionLocal()
    try:
        exists = db.get(models.UserActivity, (user_id, day, hour))
        if exists is None:
            db.add(
                models.UserActivity(
                    user_id=user_id,
                    day=day,
                    hour=hour,
                    country=ctx.get("country"),
                    platform=ctx.get("platform"),
                    device=ctx.get("device"),
                    browser=ctx.get("browser"),
                    os=ctx.get("os"),
                )
            )
            db.commit()
        _activity_marks[user_id] = (day, hour)
    except IntegrityError:
        db.rollback()
        _activity_marks[user_id] = (day, hour)
    except Exception:
        db.rollback()
        logger.exception("Failed to record activity for user %s", user_id)
    finally:
        db.close()


_rooms: Dict[int, Dict[str, Any]] = {}
_voice_joins: Dict[Tuple[int, str], Tuple[float, int]] = {}


def room_joined(project_id: int, user_id: int) -> None:
    room = _rooms.setdefault(project_id, {"started": time.monotonic(), "users": set()})
    room["users"].add(user_id)


def room_emptied(project_id: int) -> None:
    room = _rooms.pop(project_id, None)
    if room is None:
        return
    record_event_now(
        "collab_session",
        project_id=project_id,
        props={"seconds": int(time.monotonic() - room["started"]), "participants": len(room["users"])},
    )


def editor_session_started(session: Dict[str, Any], environ: Mapping[str, Any]) -> None:
    """Called once a project socket is fully accepted; the session dict carries the clock."""
    session["analytics_started"] = time.monotonic()
    session["analytics_country"] = socket_context(environ)["country"]
    room_joined(session["project_id"], session["user_id"])


def editor_session_ended(session: Mapping[str, Any]) -> None:
    started = session.get("analytics_started")
    if started is None:
        return
    record_event_now(
        "editor_session",
        user_id=session.get("user_id"),
        project_id=session.get("project_id"),
        country=session.get("analytics_country"),
        props={"seconds": int(time.monotonic() - started)},
    )


def voice_joined(project_id: int, sid: str, user_id: int) -> None:
    _voice_joins.setdefault((project_id, sid), (time.monotonic(), user_id))


def voice_left(project_id: int, sid: str) -> None:
    joined = _voice_joins.pop((project_id, sid), None)
    if joined is None:
        return
    started, user_id = joined
    record_event_now(
        "voice_session",
        user_id=user_id,
        project_id=project_id,
        props={"seconds": int(time.monotonic() - started)},
    )


_rate_limit_trips: Dict[str, float] = {}
RATE_LIMIT_TRIP_WINDOW_SECONDS = 60.0


def note_rate_limit_trip(key: str) -> None:
    """Record a limiter tripping, once per bucket per minute, by category only (no IP)."""
    now = time.monotonic()
    if now - _rate_limit_trips.get(key, -RATE_LIMIT_TRIP_WINDOW_SECONDS) < RATE_LIMIT_TRIP_WINDOW_SECONDS:
        return
    if len(_rate_limit_trips) > 10000:
        for stale in [k for k, t in _rate_limit_trips.items() if now - t >= RATE_LIMIT_TRIP_WINDOW_SECONDS]:
            del _rate_limit_trips[stale]
    _rate_limit_trips[key] = now
    bucket = re.split(r":(?:ip|identity|user):", key, maxsplit=1)[0]
    record_event_now("rate_limited", props={"bucket": bucket[:64]})


_today_peak: Dict[str, Any] = {"day": None, "values": (0, 0, 0)}


def record_concurrency(online_users: int, editing_users: int, open_projects: int) -> None:
    """Keep the day's peak concurrency; writes only when a new peak is reached."""
    now = utcnow()
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if _today_peak["day"] != day:
        _today_peak.update(day=day, values=(0, 0, 0))
    current = (online_users, editing_users, open_projects)
    best = tuple(max(a, b) for a, b in zip(_today_peak["values"], current))
    if best == _today_peak["values"]:
        return
    _write_off_loop(lambda: _store_peak(day, best))


def _store_peak(day: dt.datetime, best: Tuple[int, int, int]) -> None:
    db = database.SessionLocal()
    try:
        row = db.get(models.AnalyticsDailyPeak, day) or models.AnalyticsDailyPeak(day=day)
        row.online_users, row.editing_users, row.open_projects = (
            max(row.online_users or 0, best[0]),
            max(row.editing_users or 0, best[1]),
            max(row.open_projects or 0, best[2]),
        )
        db.merge(row)
        db.commit()
        _today_peak["values"] = best
    except Exception:
        db.rollback()
        logger.exception("Failed to record peak concurrency")
    finally:
        db.close()


def ensure_collection_started(db: Session) -> None:
    if db.query(models.AnalyticsState.id).first() is None:
        db.add(models.AnalyticsState(id=1))
        db.commit()


def purge_expired(db: Session) -> None:
    cutoff = utcnow() - dt.timedelta(days=RAW_RETENTION_DAYS)
    db.query(models.AnalyticsEvent).filter(models.AnalyticsEvent.created_at < cutoff).delete(synchronize_session=False)
    db.query(models.AnalyticsVisit).filter(models.AnalyticsVisit.started_at < cutoff).delete(synchronize_session=False)
    db.commit()


# --- Routes ----------------------------------------------------------------

def _enforce_analytics_rate_limit(request: Request, bucket: str) -> None:
    _enforce_rate_limit(f"analytics:{bucket}:ip:{_client_host(request)}", ANALYTICS_RATE_LIMIT_PER_MINUTE)


@router.post("/analytics/visits")
def start_visit(body: schemas.VisitStart, request: Request, db: Session = Depends(get_db)):
    _enforce_analytics_rate_limit(request, "visit")
    ctx = request_context(request, body.timezone)
    touch = _first_touch_fields(db, request, body)
    visit = models.AnalyticsVisit(
        **touch,
        country=ctx["country"],
        country_source=ctx["country_source"],
        timezone=body.timezone or None,
        locale=body.locale or None,
        device=ctx["device"],
        browser=ctx["browser"],
        os=ctx["os"],
        platform=ctx["platform"],
    )
    db.add(visit)
    db.commit()
    return {"id": visit.id}


@router.post("/analytics/visits/{visit_id}/register-view", status_code=204)
def visit_viewed_register(visit_id: str, request: Request, db: Session = Depends(get_db)):
    _enforce_analytics_rate_limit(request, "visit")
    visit = db.get(models.AnalyticsVisit, visit_id[:36])
    if visit is not None and visit.register_viewed_at is None:
        visit.register_viewed_at = utcnow()
        db.commit()


@router.post("/analytics/events", status_code=204)
def client_event(
    body: schemas.ClientEvent,
    request: Request,
    db: Session = Depends(get_db),
    current_user: Optional[models.User] = Depends(get_optional_user),
):
    _enforce_analytics_rate_limit(request, "event")
    if body.name not in CLIENT_EVENT_PROPS:
        raise HTTPException(status_code=400, detail="Unknown event")
    if current_user is None and body.name not in ANONYMOUS_CLIENT_EVENTS:
        return
    project_id = None
    if body.project_id is not None:
        project_id = db.query(models.Project.id).filter(models.Project.id == body.project_id).scalar()
    record_event(
        db,
        body.name,
        user_id=current_user.id if current_user else None,
        project_id=project_id,
        country=request_context(request)["country"],
        props=_sanitize_client_props(body.name, body.props),
    )
    db.commit()


@router.post("/users/me/survey", status_code=204)
def answer_signup_survey(
    body: schemas.SignupSurvey,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if body.heard_from is not None and body.heard_from not in HEARD_FROM_OPTIONS:
        raise HTTPException(status_code=400, detail="Unknown answer")
    if body.role is not None and body.role not in ROLE_OPTIONS:
        raise HTTPException(status_code=400, detail="Unknown role")
    row = db.get(models.UserAcquisition, current_user.id)
    if row is None:
        row = models.UserAcquisition(user_id=current_user.id)
        db.add(row)
    row.heard_from = body.heard_from
    other = (body.heard_from_other or "").strip()[:120]
    row.heard_from_other = other if body.heard_from == "other" and other else None
    row.role = body.role
    row.survey_answered_at = utcnow()
    db.commit()
