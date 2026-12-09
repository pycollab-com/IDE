"""Admin analytics reports, rendered generically by client/src/pages/admin/.

Each section is a list of blocks. A block names the audit metrics it answers
(`metrics`, numbered as in docs/admin-analytics-audit.md) and how its data was
obtained (`status`):

- backfilled: computed from tables that predate analytics; surviving rows only,
  because deleted accounts and projects leave no trace.
- snapshot: the current state, with no history.
- live: in-memory realtime state, right now.
- collected: recorded by analytics.py since `since`. Nothing before that date
  is shown, estimated, or filled in.

To add a metric, add a block to a section function. Nothing else changes.
"""

import datetime as dt
import json
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import models
from .clock import utcnow
from .geo import continent_for_country, geoip_database_info
from .realtime import message_presence, presence

E = models.AnalyticsEvent
Acq = models.UserAcquisition

CHANNEL_LABELS = {
    "share_link": "Project share link", "referral_link": "Personal invite link", "paid": "Paid ads",
    "email": "Email", "campaign": "Tagged campaign", "ai_assistant": "AI assistant", "organic_search": "Search engine",
    "social": "Social media", "referral": "Other website", "direct": "Direct / unknown",
}
HEARD_FROM_LABELS = {
    "search": "Search engine", "youtube": "YouTube", "tiktok": "TikTok", "instagram": "Instagram",
    "reddit": "Reddit", "linkedin": "LinkedIn", "x": "X / Twitter", "discord": "Discord",
    "friend": "Friend or classmate", "teacher": "Teacher or school", "robotics": "Robotics team or competition",
    "github": "GitHub", "ai_assistant": "AI assistant", "article": "Blog or article", "other": "Other",
}
ROLE_LABELS = {
    "student": "Student", "teacher": "Teacher", "coach": "Robotics coach or mentor",
    "hobbyist": "Hobbyist", "professional": "Professional developer", "other": "Other",
}
PROJECT_TYPE_LABELS = {"normal": "Python", "pybricks": "Pybricks", "spike": "SPIKE"}
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


@dataclass
class Ctx:
    db: Session
    start: Optional[dt.datetime]  # None means all time
    end: dt.datetime
    bucket: str  # "day" or "week"
    collection_start: dt.datetime

    @property
    def collected_from(self) -> dt.datetime:
        return max(self.start, self.collection_start) if self.start else self.collection_start

    def in_range(self, ts: Optional[dt.datetime]) -> bool:
        return ts is not None and (self.start is None or ts >= self.start)


@dataclass
class Ev:
    created_at: dt.datetime
    user_id: Optional[int]
    project_id: Optional[int]
    country: Optional[str]
    props: Dict[str, Any]


# --- Helpers ---------------------------------------------------------------

def _iso(value: Optional[dt.datetime]) -> Optional[str]:
    return value.date().isoformat() if value else None


def _rate(numerator: float, denominator: float) -> Optional[float]:
    return numerator / denominator if denominator else None


def _median(values: List[float]) -> Optional[float]:
    return statistics.median(values) if values else None


def _bucket_of(ts: dt.datetime, bucket: str) -> dt.date:
    day = ts.date()
    return day if bucket == "day" else day - dt.timedelta(days=day.weekday())


def _timeline(ctx: Ctx, stamps: Iterable[dt.datetime], since: Optional[dt.datetime] = None) -> List[List[Any]]:
    """Bucketed counts from `since` (or the range start) to now; never before `since`."""
    stamps = list(stamps)
    first = ctx.start
    if since is not None:
        first = max(first, since) if first else since
    if first is None:
        first = min(stamps) if stamps else ctx.end
    totals: Counter = Counter(_bucket_of(ts, ctx.bucket) for ts in stamps if ts >= first)
    step = dt.timedelta(days=1 if ctx.bucket == "day" else 7)
    cursor, last = _bucket_of(first, ctx.bucket), _bucket_of(ctx.end, ctx.bucket)
    points = []
    while cursor <= last:
        points.append([cursor.isoformat(), totals.get(cursor, 0)])
        cursor += step
    return points


def _block(kind: str, title: str, description: str, metrics: List[int], status: str, ctx: Ctx, *, since: Optional[dt.datetime] = None, note: Optional[str] = None, **data) -> Dict[str, Any]:
    """`description` says what the metric means; `note` carries a live fact about the data."""
    if status == "collected":
        since = ctx.collection_start
    return {
        "kind": kind, "title": title, "description": description, "metrics": metrics,
        "status": status, "since": _iso(since), "note": note, **data,
    }


def _stat(label: str, value: Any, fmt: str = "number", *, description: str) -> Dict[str, Any]:
    return {"label": label, "value": value, "format": fmt, "description": description}


def _bars(counter: Counter, labels: Optional[Dict[str, str]] = None, limit: int = 12) -> List[Dict[str, Any]]:
    rows = [(key, value) for key, value in counter.most_common() if value]
    shown, rest = rows[:limit], rows[limit:]
    out = [{"key": key, "label": (labels or {}).get(key, key if key is not None else "Unknown"), "value": value} for key, value in shown]
    if rest:
        out.append({"key": None, "label": f"{len(rest)} more", "value": sum(v for _, v in rest)})
    return out


def _events(ctx: Ctx, *names: str) -> List[Ev]:
    rows = (
        ctx.db.query(E.created_at, E.user_id, E.project_id, E.country, E.props)
        .filter(E.name.in_(names), E.created_at >= ctx.collected_from)
        .order_by(E.created_at)
        .all()
    )
    return [Ev(r[0], r[1], r[2], r[3], json.loads(r[4]) if r[4] else {}) for r in rows]


def _signups(ctx: Ctx) -> List[Tuple[models.UserAcquisition, dt.datetime]]:
    """Signups recorded since collection began (they have an acquisition method)."""
    return (
        ctx.db.query(Acq, models.User.created_at)
        .join(models.User, models.User.id == Acq.user_id)
        .filter(Acq.method.isnot(None), models.User.created_at >= ctx.collected_from)
        .all()
    )


def _activity_days(ctx: Ctx) -> Dict[int, set]:
    days: Dict[int, set] = defaultdict(set)
    for user_id, day in ctx.db.query(models.UserActivity.user_id, models.UserActivity.day).distinct():
        days[user_id].add(day.date())
    return days


def _unbounded_retention(cohort: Dict[int, dt.date], active: Dict[int, set], offset: int, today: dt.date) -> Optional[float]:
    """Share of users, old enough to measure, active on day `offset` after signup or later."""
    eligible = [uid for uid, signup in cohort.items() if (today - signup).days >= offset]
    returned = [uid for uid in eligible if any((day - cohort[uid]).days >= offset for day in active.get(uid, ()))]
    return _rate(len(returned), len(eligible))


def _users_by_id(ctx: Ctx, ids: Iterable[int]) -> Dict[int, models.User]:
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    return {u.id: u for u in ctx.db.query(models.User).filter(models.User.id.in_(ids))}


def _user_label(users: Dict[int, models.User], user_id: Optional[int]) -> str:
    user = users.get(user_id)
    return f"@{user.username}" if user else "Deleted account"


def _project_names(ctx: Ctx, ids: Iterable[int]) -> Dict[int, str]:
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    return dict(ctx.db.query(models.Project.id, models.Project.name).filter(models.Project.id.in_(ids)))


# --- Sections --------------------------------------------------------------

def overview(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    today = ctx.end.date()
    active = _activity_days(ctx)
    dau = sum(1 for days in active.values() if today in days)
    wau = sum(1 for days in active.values() if any((today - d).days < 7 for d in days))
    mau = sum(1 for days in active.values() if any((today - d).days < 30 for d in days))
    signup_times = [row[0] for row in db.query(models.User.created_at)]
    project_times = [row[0] for row in db.query(models.Project.created_at)]
    runs = _events(ctx, "run_finished")
    visits = db.query(models.AnalyticsVisit.started_at, models.AnalyticsVisit.converted_at).filter(
        models.AnalyticsVisit.started_at >= ctx.collected_from
    ).all()
    return [
        _block("stats", "Accounts and projects", "Everything that exists today. Deleted accounts and projects aren't counted.", [], "backfilled", ctx, items=[
            _stat("Total users", len(signup_times), description='Accounts that exist now.'),
            _stat("Signups in range", sum(1 for t in signup_times if ctx.in_range(t)), description='Accounts created in the selected range.'),
            _stat("Total projects", len(project_times), description='Projects that exist now.'),
            _stat("Projects created in range", sum(1 for t in project_times if ctx.in_range(t)), description='Projects created in the selected range.'),
        ]),
        _block("stats", "Activity", 'People who had PyCollab open in a browser tab. "Today" starts at midnight UTC.', [], "collected", ctx, items=[
            _stat("Active today", dau, description='Had PyCollab open since midnight UTC.'), _stat("Active, last 7 days", wau, description='Had PyCollab open at least once this week.'), _stat("Active, last 30 days", mau, description='Had PyCollab open at least once this month.'),
            _stat("Online now", sum(1 for e in message_presence.state.values() if e["status"] == "online"), description='Have PyCollab open right now.'),
        ]),
        _block("stats", "Funnel and usage in range", 'Logged-out visits to the site, how many ended in a new account, and code runs, all in the selected range.', [], "collected", ctx, items=[
            _stat("Visits", len(visits), description='Logged-out visits in the range.'),
            _stat("Visits that signed up", sum(1 for v in visits if v[1]), description='Visits that ended in a new account.'),
            _stat("Code runs", len(runs), description='Programs run in the range.'),
        ]),
        _block("series", "Signups", 'New accounts per day, or per week for long ranges. Accounts deleted before analytics began are missing, so early history reads low.', [34], "backfilled", ctx, series=[{"name": "Signups", "points": _timeline(ctx, signup_times)}]),
    ]


def growth(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    users = db.query(
        models.User.id, models.User.created_at, models.User.email_verified, models.User.google_sub,
        models.User.password_set, models.User.bio, models.User.profile_picture_path, models.User.links,
        models.User.description,
    ).all()
    created = sorted(u.created_at for u in users)
    first_signup = created[0] if created else None
    in_range = [t for t in created if ctx.in_range(t)]
    now = ctx.end

    def window_count(days_back_start: int, days_back_end: int) -> int:
        lo, hi = now - dt.timedelta(days=days_back_start), now - dt.timedelta(days=days_back_end)
        return sum(1 for t in created if lo <= t < hi)

    this_week, last_week = window_count(7, 0), window_count(14, 7)
    this_month, last_month = window_count(30, 0), window_count(60, 30)

    cumulative_points = []
    running = sum(1 for t in created if ctx.start and t < ctx.start)
    for day, count in _timeline(ctx, created):
        running += count
        cumulative_points.append([day, running])

    deletions = _events(ctx, "account_deleted")
    # Signup events survive account deletion (anonymized), so accounts created and
    # deleted in the same window count on both sides.
    collected_signups = [e.created_at for e in _events(ctx, "signup")]
    net_points = []
    deleted_by_bucket = dict(_timeline(ctx, [e.created_at for e in deletions], since=ctx.collection_start))
    for day, count in _timeline(ctx, collected_signups, since=ctx.collection_start):
        net_points.append([day, count - deleted_by_bucket.get(day, 0)])

    admin_actions = _events(ctx, "admin_action")
    bans = [e.created_at for e in admin_actions if e.props.get("action") == "ban"]
    unbans = [e.created_at for e in admin_actions if e.props.get("action") == "unban"]

    total = len(users) or None
    first_profile_edit = {}
    for event in _events(ctx, "profile_updated"):
        first_profile_edit.setdefault(event.user_id, event.created_at)
    created_by_id = {u.id: u.created_at for u in users}
    hours_to_edit = [
        (first_profile_edit[uid] - created_by_id[uid]).total_seconds() / 3600
        for uid in first_profile_edit
        if uid in created_by_id and created_by_id[uid] >= ctx.collection_start
    ]
    passkey_users = db.query(func.count(func.distinct(models.UserCredential.user_id))).scalar() or 0

    return [
        _block("series", "Signups", 'New accounts per day, or per week for long ranges. Accounts deleted before analytics began are missing, so early history reads low.', [34], "backfilled", ctx, since=first_signup,
               series=[{"name": "Signups", "points": _timeline(ctx, created)}]),
        _block("series", "Total users over time", 'Running total of accounts that still exist.', [35], "backfilled", ctx, since=first_signup,
               series=[{"name": "Users", "points": cumulative_points}]),
        _block("stats", "Signup growth", 'New accounts in the latest 7 and 30 days, compared with the period just before.', [36], "backfilled", ctx, since=first_signup, items=[
            _stat("Last 7 days", this_week, description='New accounts in the past week.'), _stat("Week over week", _rate(this_week - last_week, last_week), "change", description='Change compared with the week before.'),
            _stat("Last 30 days", this_month, description='New accounts in the past 30 days.'), _stat("Month over month", _rate(this_month - last_month, last_month), "change", description='Change compared with the 30 days before.'),
        ]),
        _block("columns", "Signups by weekday", 'Which days of the week people create accounts.', [37], "backfilled", ctx, since=first_signup,
               rows=[{"key": d, "label": d, "value": c} for d, c in zip(WEEKDAYS, [sum(1 for t in in_range if t.weekday() == i) for i in range(7)])]),
        _block("columns", "Signups by hour (UTC)", 'What time of day people create accounts, in UTC.', [38], "backfilled", ctx, since=first_signup,
               rows=[{"key": h, "label": f"{h:02d}:00", "value": sum(1 for t in in_range if t.hour == h)} for h in range(24)]),
        _block("series", "Account deletions", 'Accounts deleted per day, by their owner or by an admin.', [39], "collected", ctx,
               series=[{"name": "Deleted", "points": _timeline(ctx, [e.created_at for e in deletions], since=ctx.collection_start)}]),
        _block("series", "Net user growth (signups − deletions)", 'New accounts minus deleted accounts. Below zero means more people left than joined.', [40], "collected", ctx,
               series=[{"name": "Net", "points": net_points}]),
        _block("series", "Bans and unbans", 'Moderation actions per day.', [41], "collected", ctx, series=[
            {"name": "Bans", "points": _timeline(ctx, bans, since=ctx.collection_start)},
            {"name": "Unbans", "points": _timeline(ctx, unbans, since=ctx.collection_start)},
        ]),
        _block("stats", "Account security", 'Share of all accounts with a verified email or a passkey.', [42, 43], "snapshot", ctx, items=[
            _stat("Verified email", _rate(sum(1 for u in users if u.email_verified), total), "percent", description='Accounts with an email confirmed through Google.'),
            _stat("Has a passkey", _rate(passkey_users, total), "percent", description='Accounts that can sign in with a passkey.'),
        ]),
        _block("bars", "Sign-in methods on accounts", 'How each existing account can sign in today.', [44], "snapshot", ctx, rows=_bars(Counter(
            "Google and password" if u.google_sub and u.password_set else "Google only" if u.google_sub else "Password only"
            for u in users
        ))),
        _block("bars", "Profile completion", 'Share of all accounts that have filled in each part of their profile.', [45], "snapshot", ctx, format="percent", rows=[
            {"key": k, "label": label, "value": _rate(sum(1 for u in users if getattr(u, k)), total) or 0}
            for k, label in (("bio", "Bio"), ("profile_picture_path", "Picture"), ("links", "Links"), ("description", "About section"))
        ]),
        _block("stats", "Time to first profile edit", 'How soon new users personalise their profile after signing up.', [46], "collected", ctx, items=[
            _stat("Median hours after signup", _median(hours_to_edit), "decimal", description='Half of new users edit their profile sooner than this.'),
            _stat("New users who edited their profile", len(hours_to_edit), description='New users who changed their name, bio, links or picture.'),
        ]),
    ]


def acquisition(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    signups = [acq for acq, _ in _signups(ctx)]
    total = len(signups)
    surveyed = db.query(Acq).filter(Acq.survey_answered_at >= ctx.collected_from).all()
    visits = db.query(models.AnalyticsVisit).filter(models.AnalyticsVisit.started_at >= ctx.collected_from).all()
    converted = [v for v in visits if v.converted_at]
    register_views = [v for v in visits if v.register_viewed_at]

    by_landing: Dict[str, List[int]] = defaultdict(lambda: [0, 0, 0])
    for v in visits:
        row = by_landing[v.landing_path]
        row[0] += 1
        row[1] += 1 if v.register_viewed_at else 0
        row[2] += 1 if v.converted_at else 0

    inviters = Counter(a.referred_by_user_id for a in signups if a.referred_by_user_id)
    inviter_users = _users_by_id(ctx, inviters)

    share_visits = Counter(v.invite_project_id for v in visits if v.invite_project_id)
    share_joins = Counter(e.project_id for e in _events(ctx, "share_joined") if e.project_id)
    share_signups = Counter(a.invite_project_id for a in signups if a.invite_project_id)
    share_projects = set(share_visits) | set(share_joins) | set(share_signups)
    project_names = _project_names(ctx, share_projects)
    share_rows = sorted(
        (
            {"project": project_names.get(pid, "Deleted project"), "visits": share_visits[pid],
             "joins": share_joins[pid], "signups": share_signups[pid]}
            for pid in share_projects
        ),
        key=lambda r: (-r["signups"], -r["joins"], -r["visits"]),
    )[:15]

    active_users = len({
        uid for uid, day in db.query(models.UserActivity.user_id, models.UserActivity.day)
        if day >= ctx.collected_from
    })
    invited = sum(1 for a in signups if a.referred_by_user_id)
    google_started = len(_events(ctx, "google_signup_started"))
    google_done = sum(1 for a in signups if a.method == "google")

    country_channel: Dict[str, Counter] = defaultdict(Counter)
    for a in signups:
        country_channel[a.country or "??"][a.channel or "direct"] += 1
    top_countries = sorted(country_channel, key=lambda c: -sum(country_channel[c].values()))[:10]
    channels_present = sorted({ch for c in top_countries for ch in country_channel[c]})

    def signups_by(attr: str, labels=None) -> List[Dict[str, Any]]:
        return _bars(Counter(getattr(a, attr) for a in signups if getattr(a, attr)), labels)

    return [
        _block("series", "Visits and signups", "Logged-out visits per day, and how many ended in a new account. Browsers that send Do Not Track or Global Privacy Control aren't counted.", [17], "collected", ctx, series=[
            {"name": "Visits", "points": _timeline(ctx, [v.started_at for v in visits], since=ctx.collection_start)},
            {"name": "Visits that signed up", "points": _timeline(ctx, [v.converted_at for v in converted], since=ctx.collection_start)},
        ]),
        _block("funnel", "Visit → register page → account", 'How many visits reach the sign-up page, and how many of those finish signing up.', [17, 18], "collected", ctx, steps=[
            {"label": "Visits", "value": len(visits)},
            {"label": "Opened the register page", "value": len(register_views)},
            {"label": "Signed up", "value": len(converted)},
        ]),
        _block("bars", "Signups by channel", 'Where new users came from, worked out from the link that first brought them here.', [6], "collected", ctx, rows=signups_by("channel", CHANNEL_LABELS)),
        _block("bars", "Signups by referring website", 'The website people clicked through from before signing up.', [1], "collected", ctx, rows=signups_by("referrer_domain")),
        _block("bars", "utm_source", 'The utm_source tag on the link that brought new users here, such as youtube or newsletter. Only links you tag appear.', [2], "collected", ctx, rows=signups_by("utm_source")),
        _block("bars", "utm_medium", 'The utm_medium tag on the link, such as video, email or cpc.', [3], "collected", ctx, rows=signups_by("utm_medium")),
        _block("bars", "utm_campaign", 'The utm_campaign tag on the link, so individual campaigns can be compared.', [4], "collected", ctx, rows=signups_by("utm_campaign")),
        _block("bars", "Signups by first page visited", 'The first PyCollab page new users ever landed on.', [5], "collected", ctx, rows=signups_by("landing_path")),
        _block("table", "Visits and conversion by landing page", 'For each first page: visits, how many reached sign-up, and how many signed up. Includes logged-out profile and Explore visits.', [20, 21], "collected", ctx,
               columns=[{"key": "path", "label": "Landing page"}, {"key": "visits", "label": "Visits"},
                        {"key": "register", "label": "Register page"}, {"key": "signups", "label": "Signups"},
                        {"key": "rate", "label": "Conversion", "format": "percent"}],
               rows=sorted(({"path": p, "visits": r[0], "register": r[1], "signups": r[2], "rate": _rate(r[2], r[0])}
                            for p, r in by_landing.items()), key=lambda r: -r["visits"])[:20]),
        _block("bars", "How did you hear about PyCollab?", 'Answers to the optional question at the start of onboarding.', [7], "collected", ctx,
               rows=_bars(Counter(a.heard_from for a in surveyed if a.heard_from), HEARD_FROM_LABELS),
               note=f"{len(surveyed)} answers so far."),
        _block("table", "\"Other\" answers", 'What people typed when they picked "Somewhere else".', [8], "collected", ctx,
               columns=[{"key": "answer", "label": "Answer"}, {"key": "date", "label": "Date", "format": "date"}],
               rows=[{"answer": a.heard_from_other, "date": _iso(a.survey_answered_at)} for a in surveyed if a.heard_from_other][:50]),
        _block("bars", "Who is signing up", 'What new users said they are, from the optional onboarding question.', [9], "collected", ctx, rows=_bars(Counter(a.role for a in surveyed if a.role), ROLE_LABELS)),
        _block("stats", "Invitations", 'How much growth comes from existing users inviting others.', [10, 13, 14], "collected", ctx, items=[
            _stat("Signups via a project share link", sum(1 for a in signups if a.channel == "share_link"), description="New accounts made after opening a project's share link."),
            _stat("Signups via a personal invite link", sum(1 for a in signups if a.channel == "referral_link"), description="New accounts made from someone's invite link in Settings."),
            _stat("Invited share of signups", _rate(invited, total), "percent", description='New accounts that came from either kind of invite.'),
            _stat("Invited signups per active user (K-factor)", _rate(invited, active_users), "decimal", description='New accounts invited per active user. Above 1 means users bring in more than one person each.'),
        ]),
        _block("table", "Who brings people in", 'Users whose share links or invite links brought in new accounts.', [11], "collected", ctx,
               columns=[{"key": "user", "label": "Inviter"}, {"key": "signups", "label": "Signups brought in"}],
               rows=[{"user": _user_label(inviter_users, uid), "signups": n} for uid, n in inviters.most_common(15)]),
        _block("table", "Share links: visits → joins → signups", 'For each project shared by link: logged-out visits to the link, people who joined, and people who made an account to join.', [12], "collected", ctx,
               columns=[{"key": "project", "label": "Project"}, {"key": "visits", "label": "Logged-out visits"},
                        {"key": "joins", "label": "Joins"}, {"key": "signups", "label": "New accounts"}],
               rows=share_rows),
        _block("bars", "Signup method", 'Whether new users signed up with a password or with Google. For older accounts, see Growth.', [15], "collected", ctx, rows=signups_by("method", {"password": "Password", "google": "Google"})),
        _block("bars", "Signup platform", 'Whether new users signed up on the website or in the desktop app.', [16], "collected", ctx, rows=signups_by("platform", {"web": "Web", "desktop_app": "Desktop app"})),
        _block("stats", "Google sign-ups", 'Sign-ups started with Google, and accounts created with Google, in the range.', [19], "collected", ctx, items=[
            _stat("Started with Google", google_started, description='People who started signing up with Google.'), _stat("Finished", google_done, description='New accounts created with Google. Starts and finishes in a range aren\'t always the same people.'),
        ]),
        _block("bars", "Landing page footer clicks", 'Clicks on the GitHub, LinkedIn and Instagram links at the bottom of the landing page.', [22], "collected", ctx,
               rows=_bars(Counter(e.props.get("target") for e in _events(ctx, "outbound_click")),
                          {"github": "GitHub", "linkedin": "LinkedIn", "instagram": "Instagram"})),
        _block("table", "Signups by country and channel", 'How people in each country found PyCollab.', [23], "collected", ctx,
               columns=[{"key": "country", "label": "Country", "format": "country"}]
               + [{"key": ch, "label": CHANNEL_LABELS.get(ch, ch)} for ch in channels_present],
               rows=[{"country": c, **{ch: country_channel[c][ch] for ch in channels_present}} for c in top_countries]),
    ]


def geography(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    signups = _signups(ctx)
    acqs = [a for a, _ in signups]
    activity = db.query(models.UserActivity.user_id, models.UserActivity.day, models.UserActivity.country).filter(
        models.UserActivity.day >= ctx.collected_from.replace(hour=0, minute=0, second=0, microsecond=0)
    ).all()
    active_by_country: Dict[str, set] = defaultdict(set)
    for uid, _day, country in activity:
        active_by_country[country or "??"].add(uid)

    today = ctx.end.date()
    week_start, last_week_start = today - dt.timedelta(days=6), today - dt.timedelta(days=13)
    this_week, last_week = defaultdict(set), defaultdict(set)
    for uid, day, country in db.query(models.UserActivity.user_id, models.UserActivity.day, models.UserActivity.country):
        d = day.date()
        if d >= week_start:
            this_week[country or "??"].add(uid)
        elif d >= last_week_start:
            last_week[country or "??"].add(uid)

    active = _activity_days(ctx)
    by_country_cohort: Dict[str, Dict[int, dt.date]] = defaultdict(dict)
    for a, created in signups:
        by_country_cohort[a.country or "??"][a.user_id] = created.date()

    sources = Counter(a.country_source or "unknown" for a in acqs)
    geoip_date = geoip_database_info()

    return [
        _block("bars", "Signups by country", 'The country each new user signed up from.', [24], "collected", ctx, label_kind="country",
               rows=_bars(Counter(a.country or "??" for a in acqs), limit=20)),
        _block("bars", "Active users by country", 'People who used PyCollab in the range, by the country they used it from.', [25], "collected", ctx, label_kind="country",
               rows=_bars(Counter({c: len(u) for c, u in active_by_country.items()}), limit=20)),
        _block("bars", "Projects created by country", 'New projects, by the country they were created from.', [26], "collected", ctx, label_kind="country",
               rows=_bars(Counter(e.country or "??" for e in _events(ctx, "project_created")), limit=20)),
        _block("bars", "Code runs by country", 'Programs run, by the country they were run from.', [27], "collected", ctx, label_kind="country",
               rows=_bars(Counter(e.country or "??" for e in _events(ctx, "run_finished")), limit=20)),
        _block("bars", "Signups by continent", 'New users grouped by continent.', [30], "collected", ctx,
               rows=_bars(Counter(continent_for_country(a.country) or "Unknown" for a in acqs))),
        _block("bars", "Browser timezone", "The timezone set in new users' browsers. Helpful when the country is unknown.", [28], "collected", ctx, rows=_bars(Counter(a.timezone for a in acqs if a.timezone), limit=15)),
        _block("bars", "Browser language", "The language new users' browsers are set to.", [29], "collected", ctx, rows=_bars(Counter(a.locale for a in acqs if a.locale), limit=15)),
        _block("table", "Returning users by country", 'Share of new users from each country who came back 7 or more days after signing up.', [31], "collected", ctx,
               columns=[{"key": "country", "label": "Country", "format": "country"}, {"key": "signups", "label": "Signups"},
                        {"key": "d7", "label": "Back after 7+ days", "format": "percent"}],
               rows=sorted(({"country": c, "signups": len(members), "d7": _unbounded_retention(members, active, 7, today)}
                            for c, members in by_country_cohort.items()), key=lambda r: -r["signups"])[:15]),
        _block("stats", "Location coverage", "How each new user's country was worked out. No IP addresses are stored.", [32], "collected", ctx, items=[
            _stat("Signups with a known country", _rate(sum(1 for a in acqs if a.country), len(acqs)), "percent", description='New users whose country could be worked out.'),
            _stat("Located by IP database", _rate(sources["ip"], len(acqs)), "percent", description='Country looked up from the connection, then the address discarded.'),
            _stat("Located by browser timezone", _rate(sources["timezone"], len(acqs)), "percent", description="Country inferred from the browser's timezone setting."),
            _stat("Located by CDN header", _rate(sources["edge"], len(acqs)), "percent", description='Country supplied by a CDN in front of the site.'),
        ], note=(f"IP database: DB-IP Lite, built {geoip_date}. IP geolocation by DB-IP (db-ip.com), CC BY 4.0."
                 if geoip_date else "IP database not loaded on this server; countries come from browser timezones.")),
        _block("table", "Country leaderboard, this week vs last", 'Active users per country in the last 7 days, compared with the 7 days before.', [33], "collected", ctx,
               columns=[{"key": "country", "label": "Country", "format": "country"}, {"key": "now", "label": "Active this week"},
                        {"key": "before", "label": "Last week"}, {"key": "change", "label": "Change", "format": "change"}],
               rows=sorted(({"country": c, "now": len(this_week[c]), "before": len(last_week[c]),
                             "change": _rate(len(this_week[c]) - len(last_week[c]), len(last_week[c]))}
                            for c in set(this_week) | set(last_week)), key=lambda r: -r["now"])[:20]),
    ]


def engagement(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    today = ctx.end.date()
    rows = db.query(models.UserActivity).all()
    days_by_user: Dict[int, set] = defaultdict(set)
    users_by_day: Dict[dt.date, set] = defaultdict(set)
    for r in rows:
        days_by_user[r.user_id].add(r.day.date())
        users_by_day[r.day.date()].add(r.user_id)

    first_day = ctx.collected_from.date()
    dau_points, wau_points, mau_points, stickiness = [], [], [], []
    day = first_day
    while day <= today:
        dau = len(users_by_day.get(day, ()))
        wau = len(set().union(*(users_by_day.get(day - dt.timedelta(days=i), set()) for i in range(7))))
        mau = len(set().union(*(users_by_day.get(day - dt.timedelta(days=i), set()) for i in range(30))))
        dau_points.append([day.isoformat(), dau])
        wau_points.append([day.isoformat(), wau])
        mau_points.append([day.isoformat(), mau])
        stickiness.append(_rate(dau, mau))
        day += dt.timedelta(days=1)

    presence_rows = db.query(models.Presence.last_seen_at, models.User.created_at).join(
        models.User, models.User.id == models.Presence.user_id
    ).all()
    total_users = db.query(func.count(models.User.id)).scalar() or 0
    now = ctx.end

    def seen_within(days: int) -> int:
        return sum(1 for seen, _ in presence_rows if (now - seen).days < days)

    last_seen_buckets = Counter()
    for seen, _ in presence_rows:
        age = (now - seen).days
        last_seen_buckets["Today" if age < 1 else "1–7 days ago" if age < 7 else "7–30 days ago" if age < 30 else "Over 30 days ago"] += 1
    last_seen_buckets["Never seen since presence began"] = total_users - len(presence_rows)

    logins = _events(ctx, "login")
    failed = _events(ctx, "login_failed")
    sessions = _events(ctx, "editor_session")
    editor_seconds = defaultdict(int)
    for s in sessions:
        editor_seconds[s.user_id] += s.props.get("seconds", 0)
    peaks = db.query(models.AnalyticsDailyPeak).filter(models.AnalyticsDailyPeak.day >= ctx.collected_from.replace(hour=0, minute=0, second=0, microsecond=0)).order_by(models.AnalyticsDailyPeak.day).all()

    month_ago = today - dt.timedelta(days=29)
    active_days_30 = Counter()
    for uid, days in days_by_user.items():
        n = sum(1 for d in days if d >= month_ago)
        if n:
            active_days_30["1 day" if n == 1 else "2–3 days" if n <= 3 else "4–7 days" if n <= 7 else "8–14 days" if n <= 14 else "15+ days"] += 1

    timezones = dict(db.query(Acq.user_id, Acq.timezone).filter(Acq.timezone.isnot(None)))
    heat = [[0] * 24 for _ in range(7)]
    for r in rows:
        if r.day < ctx.collected_from.replace(hour=0, minute=0, second=0, microsecond=0):
            continue
        moment = (r.day + dt.timedelta(hours=r.hour)).replace(tzinfo=dt.timezone.utc)
        try:
            moment = moment.astimezone(ZoneInfo(timezones[r.user_id])) if r.user_id in timezones else moment
        except (ZoneInfoNotFoundError, ValueError):
            pass
        heat[moment.weekday()][moment.hour] += 1

    in_range_rows = [r for r in rows if r.day >= ctx.collected_from.replace(hour=0, minute=0, second=0, microsecond=0)]

    def users_by_dimension(attr: str, labels=None) -> List[Dict[str, Any]]:
        dims: Dict[str, set] = defaultdict(set)
        for r in in_range_rows:
            dims[getattr(r, attr) or "unknown"].add(r.user_id)
        return _bars(Counter({k: len(v) for k, v in dims.items()}), labels)

    runs_by_user = Counter(e.user_id for e in _events(ctx, "run_finished"))
    active_days_in_range: Dict[int, set] = defaultdict(set)
    for r in in_range_rows:
        active_days_in_range[r.user_id].add(r.day)
    power = sorted(((uid, len(days)) for uid, days in active_days_in_range.items()), key=lambda item: -item[1])[:15]
    power_users = _users_by_id(ctx, [uid for uid, _ in power])
    live_editors = len({info["user_id"] for room in presence.values() for info in room.values()})

    return [
        _block("series", "Active users", 'People who had PyCollab open on each day, and in the 7 and 30 days up to it.', [47, 48, 49], "collected", ctx, series=[
            {"name": "Daily", "points": dau_points}, {"name": "7-day", "points": wau_points}, {"name": "30-day", "points": mau_points},
        ]),
        _block("stats", "Stickiness", 'Daily active users divided by 30-day active users. Higher means people come back more often: 20% is about one visit every five days.', [50], "collected", ctx, items=[
            _stat("DAU ÷ MAU today", stickiness[-1] if stickiness else None, "percent", description="Today's active users as a share of this month's."),
            _stat("Average over range", _rate(sum(s for s in stickiness if s is not None), sum(1 for s in stickiness if s is not None)), "percent", description='The same ratio averaged over the selected range.'),
        ]),
        _block("stats", "Last seen (all accounts)", "When accounts last had PyCollab open, from each account's most recent heartbeat.", [51, 53, 54], "snapshot", ctx, items=[
            _stat("Seen today", seen_within(1), description='Accounts last seen today.'), _stat("Seen in 7 days", seen_within(7), description='Accounts seen in the past week.'), _stat("Seen in 30 days", seen_within(30), description='Accounts seen in the past 30 days.'),
            _stat("Dormant (not seen 30+ days)", sum(1 for seen, _ in presence_rows if (now - seen).days >= 30), description='Accounts not seen for over a month.'),
            _stat("Last seen on signup day", sum(1 for seen, created in presence_rows if seen.date() == created.date()), description='Accounts never seen again after the day they signed up.'),
        ]),
        _block("bars", "Accounts by last seen", "All accounts grouped by how long ago they were last seen. Each user's last seen is in the Users tab.", [52], "snapshot", ctx, rows=[
            {"key": k, "label": k, "value": last_seen_buckets[k]}
            for k in ("Today", "1–7 days ago", "7–30 days ago", "Over 30 days ago", "Never seen since presence began")
        ]),
        _block("series", "Sign-ins", 'Times people signed in. Sessions last up to a week, so this is fewer than visits.', [55], "collected", ctx, series=[
            {"name": "Sign-ins", "points": _timeline(ctx, [e.created_at for e in logins], since=ctx.collection_start)},
            {"name": "Failed", "points": _timeline(ctx, [e.created_at for e in failed], since=ctx.collection_start)},
        ]),
        _block("bars", "Sign-in method", 'How people signed in.', [56], "collected", ctx, rows=_bars(Counter(e.props.get("method") for e in logins),
               {"password": "Password", "google": "Google", "passkey": "Passkey"})),
        _block("stats", "Failed sign-ins", 'Attempts with a wrong username or password.', [57], "collected", ctx, items=[
            _stat("Failed attempts", len(failed), description='Sign-ins rejected for a wrong username or password.'), _stat("Failure rate", _rate(len(failed), len(failed) + len(logins)), "percent", description='Share of sign-in attempts that failed.'),
        ]),
        _block("bars", "Active days per user, last 30 days", 'On how many different days each active user used PyCollab in the last 30 days.', [58], "collected", ctx, rows=[
            {"key": k, "label": k, "value": active_days_30[k]} for k in ("1 day", "2–3 days", "4–7 days", "8–14 days", "15+ days")
        ]),
        _block("stats", "Time in the editor", 'Time spent with a project open in the editor.', [59], "collected", ctx, items=[
            _stat("Total editor hours", round(sum(editor_seconds.values()) / 3600, 1), "decimal", description='Combined time everyone spent in the editor.'),
            _stat("Median minutes per active editor", _median([s / 60 for s in editor_seconds.values()]), "decimal", description='Half of editors spent less than this in the editor.'),
            _stat("Editor sessions", len(sessions), description='Times someone opened a project in the editor.'),
        ]),
        _block("series", "Daily peak concurrency", 'The most people online, in an editor, and projects open at once each day. Days without a point had no samples.', [60], "collected", ctx, series=[
            {"name": "Online", "points": [[p.day.date().isoformat(), p.online_users] for p in peaks]},
            {"name": "In an editor", "points": [[p.day.date().isoformat(), p.editing_users] for p in peaks]},
            {"name": "Open projects", "points": [[p.day.date().isoformat(), p.open_projects] for p in peaks]},
        ]),
        _block("stats", "Right now", 'Live counts from the server.', [61, 62], "live", ctx, items=[
            _stat("Users in an editor", live_editors, description='People with a project open right now.'), _stat("Projects open", len(presence), description='Projects open in at least one browser right now.'),
        ]),
        _block("heatmap", "When people are active (their local time)", "Active hours by weekday and hour in each user's own timezone, or UTC when it's unknown. Darker means busier.", [63], "collected", ctx, rows=WEEKDAYS, cells=heat),
        _block("bars", "Web vs desktop app", 'Active users on the website compared with the desktop app.', [64], "collected", ctx, rows=users_by_dimension("platform", {"web": "Web", "desktop_app": "Desktop app"})),
        _block("bars", "Device", 'Active users by type of device.', [65], "collected", ctx, rows=users_by_dimension("device")),
        _block("bars", "Browser", 'Active users by browser.', [66], "collected", ctx, rows=users_by_dimension("browser")),
        _block("bars", "Operating system", 'Active users by operating system.', [67], "collected", ctx, rows=users_by_dimension("os")),
        _block("table", "Most active users", 'Users who were active on the most days in the range.', [68], "collected", ctx,
               columns=[{"key": "user", "label": "User"}, {"key": "days", "label": "Active days"}, {"key": "runs", "label": "Runs"}],
               rows=[{"user": _user_label(power_users, uid), "days": days, "runs": runs_by_user[uid]} for uid, days in power]),
    ]


def _legacy_actions(db: Session) -> Dict[int, List[dt.datetime]]:
    """User-attributed timestamps that predate analytics, for backfilled retention."""
    sources = (
        (models.Project.owner_id, models.Project.created_at),
        (models.ProjectBlockOperationTombstone.user_id, models.ProjectBlockOperationTombstone.created_at),
        (models.ProjectTask.created_by_user_id, models.ProjectTask.created_at),
        (models.ProjectSnapshot.created_by_user_id, models.ProjectSnapshot.created_at),
        (models.Message.sender_id, models.Message.created_at),
        (models.Follow.follower_id, models.Follow.created_at),
        (models.ProjectCollaborator.user_id, models.ProjectCollaborator.created_at),
    )
    actions: Dict[int, List[dt.datetime]] = defaultdict(list)
    for user_col, time_col in sources:
        for user_id, ts in db.query(user_col, time_col):
            actions[user_id].append(ts)
    return actions


def _cohort_grid(signup_dates: Dict[int, dt.date], active: Dict[int, set], today: dt.date, weeks: int = 8, cohorts: int = 12) -> Dict[str, Any]:
    by_week: Dict[dt.date, List[int]] = defaultdict(list)
    for uid, signup in signup_dates.items():
        by_week[signup - dt.timedelta(days=signup.weekday())].append(uid)
    rows = []
    for week in sorted(by_week)[-cohorts:]:
        members = by_week[week]
        cells = []
        for k in range(weeks):
            lo = week + dt.timedelta(days=7 * k)
            if lo > today:
                cells.append(None)
                continue
            hi = lo + dt.timedelta(days=7)
            returned = sum(1 for uid in members if any(lo <= d < hi for d in active.get(uid, ())))
            cells.append(returned / len(members))
        rows.append({"cohort": week.isoformat(), "size": len(members), "cells": cells})
    return {"periods": [f"Week {k}" for k in range(weeks)], "rows": rows}


def retention(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    today = ctx.end.date()
    signups = _signups(ctx)
    cohort = {a.user_id: created.date() for a, created in signups}
    active = _activity_days(ctx)

    def retention_table(key: Callable[[models.UserAcquisition], Optional[str]], labels: Dict[str, str], title: str, description: str, metric: int):
        groups: Dict[str, Dict[int, dt.date]] = defaultdict(dict)
        for a, created in signups:
            groups[key(a) or "unknown"][a.user_id] = created.date()
        return _block("table", title, description, [metric], "collected", ctx,
                      columns=[{"key": "group", "label": "Group"}, {"key": "size", "label": "Signups"},
                               {"key": "d1", "label": "Day 1+", "format": "percent"},
                               {"key": "d7", "label": "Day 7+", "format": "percent"},
                               {"key": "d30", "label": "Day 30+", "format": "percent"}],
                      rows=sorted(({"group": labels.get(g, g), "size": len(m),
                                    "d1": _unbounded_retention(m, active, 1, today),
                                    "d7": _unbounded_retention(m, active, 7, today),
                                    "d30": _unbounded_retention(m, active, 30, today)} for g, m in groups.items()),
                                  key=lambda r: -r["size"]))

    first_project_type = {}
    for event in _events(ctx, "project_created"):
        if event.props.get("source") != "admin":
            first_project_type.setdefault(event.user_id, event.props.get("type"))

    recent, previous = today - dt.timedelta(days=30), today - dt.timedelta(days=60)
    churned = sum(1 for days in active.values() if any(previous <= d < recent for d in days) and not any(d >= recent for d in days))
    resurrected = 0
    for days in active.values():
        ordered = sorted(days)
        for before, after in zip(ordered, ordered[1:]):
            if after >= today - dt.timedelta(days=6) and (after - before).days >= 30:
                resurrected += 1
                break

    legacy = _legacy_actions(db)
    legacy_active = {uid: {ts.date() for ts in stamps} for uid, stamps in legacy.items()}
    legacy_signups = {uid: created.date() for uid, created in db.query(models.User.id, models.User.created_at)}
    first_signup = db.query(func.min(models.User.created_at)).scalar()

    return [
        _block("stats", "Returning users (unbounded)", 'Share of new users who came back on or after day 1, 7 and 30. Only users who signed up long enough ago count.', [69, 70, 71], "collected", ctx, items=[
            _stat("Day 1+", _unbounded_retention(cohort, active, 1, today), "percent", description='Came back on day 1 after signing up, or later.'),
            _stat("Day 7+", _unbounded_retention(cohort, active, 7, today), "percent", description='Came back on day 7 or later.'),
            _stat("Day 30+", _unbounded_retention(cohort, active, 30, today), "percent", description='Came back on day 30 or later.'),
        ]),
        _block("cohort", "Weekly signup cohorts", 'Each row is a week of new users; each column is the share of them active that many weeks later.', [72], "collected", ctx, **_cohort_grid(cohort, active, today)),
        retention_table(lambda a: a.channel, CHANNEL_LABELS, "Retention by channel", 'Share of new users who came back, by how they found PyCollab.', 73),
        retention_table(lambda a: a.heard_from, HEARD_FROM_LABELS, "Retention by \"how did you hear\"", 'Share of new users who came back, by their onboarding answer.', 74),
        retention_table(lambda a: a.method, {"password": "Password", "google": "Google"}, "Retention by signup method", 'Share of new users who came back, by how they signed up.', 75),
        retention_table(lambda a: first_project_type.get(a.user_id), PROJECT_TYPE_LABELS, "Retention by first project type", 'Share of new users who came back, by the type of their first project.', 76),
        _block("stats", "Churn and comebacks", 'Users who stopped coming, and users who came back after a long break.', [77, 78], "collected", ctx, items=[
            _stat("Churned (active 30–60 days ago, not since)", churned, description="Users active last month who haven't been back."),
            _stat("Resurrected this week (after 30+ days away)", resurrected, description='Users back this week after a month or more away.'),
        ]),
        _block("cohort", "Weekly cohorts from recorded actions (since launch)", "The same grid back to launch, using actions PyCollab already stored (projects, block edits, tasks, checkpoints, messages, follows, joins). Text edits and visits weren't recorded, so this understates retention.", [79], "backfilled", ctx,
               since=first_signup,
               **_cohort_grid(legacy_signups, legacy_active, today)),
    ]


def activation(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    signups = _signups(ctx)
    cohort = {a.user_id: created for a, created in signups}
    steps = _events(ctx, "onboarding_step")
    finished = _events(ctx, "onboarding_finished")
    step_users: Dict[Tuple[int, str], set] = defaultdict(set)
    for e in steps:
        step_users[(e.props.get("step", 0), e.props.get("name", "?"))].add(e.user_id)

    def first_by_user(events: List[Ev]) -> Dict[int, dt.datetime]:
        out: Dict[int, dt.datetime] = {}
        for e in events:
            if e.user_id is not None:
                out.setdefault(e.user_id, e.created_at)
        return out

    first_run = first_by_user(_events(ctx, "run_finished"))
    first_share = first_by_user(_events(ctx, "share_code_created"))
    first_created = first_by_user([e for e in _events(ctx, "project_created") if e.props.get("source") != "admin"])
    run_hours = [(first_run[u] - t).total_seconds() / 3600 for u, t in cohort.items() if u in first_run]
    activated = [u for u, t in cohort.items()
                 if u in first_run and u in first_created
                 and first_run[u] - t <= dt.timedelta(days=7) and first_created[u] - t <= dt.timedelta(days=7)]
    eligible_7d = [u for u, t in cohort.items() if ctx.end - t >= dt.timedelta(days=7)]

    users = dict(db.query(models.User.id, models.User.created_at))
    first_project: Dict[int, Tuple[dt.datetime, int]] = {}
    for owner_id, created, pid in db.query(models.Project.owner_id, models.Project.created_at, models.Project.id).order_by(models.Project.created_at):
        first_project.setdefault(owner_id, (created, pid))
    in_range_users = {u: t for u, t in users.items() if ctx.in_range(t)}
    project_hours = [(first_project[u][0] - t).total_seconds() / 3600 for u, t in in_range_users.items() if u in first_project]
    collaborating = {u for (u,) in db.query(models.ProjectCollaborator.user_id)} | {
        owner for (owner,) in db.query(models.Project.owner_id).join(
            models.ProjectCollaborator, models.ProjectCollaborator.project_id == models.Project.id)
    }
    edited_projects = {pid for (pid,) in db.query(models.ProjectFile.project_id).filter(models.ProjectFile.rev > 0)} | {
        pid for (pid,) in db.query(models.ProjectBlockDocument.project_id).filter(models.ProjectBlockDocument.revision > 0)
    }
    first_untouched = sum(1 for u, (_, pid) in first_project.items() if pid not in edited_projects)

    ordered_steps = sorted(step_users)
    return [
        _block("funnel", "Signup → onboarding", 'How many new users started and finished onboarding.', [80], "collected", ctx, steps=[
            {"label": "Signed up", "value": len(cohort)},
            {"label": "Started onboarding", "value": len({e.user_id for e in steps})},
            {"label": "Finished onboarding", "value": len({e.user_id for e in finished})},
        ]),
        _block("funnel", "Onboarding drop-off by step", 'How many users reached each onboarding screen.', [81], "collected", ctx,
               steps=[{"label": f"{step + 1}. {name}", "value": len(step_users[(step, name)])} for step, name in ordered_steps]),
        _block("bars", "Onboarding outcome", 'Whether users finished the tour or skipped it.', [82], "collected", ctx,
               rows=_bars(Counter(e.props.get("outcome") for e in finished), {"completed": "Completed", "skipped": "Skipped"})),
        _block("stats", "First project (all accounts in range)", 'Whether accounts created in the range made a project, and how quickly. Someone who deleted their only project counts as having none.', [83, 84, 90, 91], "backfilled", ctx,
               since=min(users.values(), default=None), items=[
            _stat("Created a project", _rate(sum(1 for u in in_range_users if u in first_project), len(in_range_users)), "percent", description='Share of accounts in the range that created a project.'),
            _stat("Median hours to first project", _median(project_hours), "decimal", description='Half of new users made their first project sooner than this.'),
            _stat("Accounts with no projects", sum(1 for u in users if u not in first_project), description='Accounts that own no projects.'),
            _stat("First project never edited", first_untouched, description='Accounts whose first project was never changed from the starter code.'),
        ]),
        _block("stats", "First run", 'Whether new users ran code, and how quickly.', [85, 86], "collected", ctx, items=[
            _stat("New users who ran code", _rate(len(run_hours), len(cohort)), "percent", description='Share of new users who ran a program.'),
            _stat("Median hours to first run", _median(run_hours), "decimal", description='Half of new users ran code sooner than this.'),
        ]),
        _block("stats", "Collaboration and sharing", "Accounts created in the range that joined someone's project, or had someone join theirs.", [87], "backfilled", ctx, since=min(users.values(), default=None), items=[
            _stat("Accounts in range that collaborated", _rate(sum(1 for u in in_range_users if u in collaborating), len(in_range_users)), "percent", description="Joined someone's project, or had someone join theirs."),
        ]),
        _block("stats", "Sharing", 'Whether new users shared a project.', [88], "collected", ctx, items=[
            _stat("New users who created a share code", _rate(sum(1 for u in cohort if u in first_share), len(cohort)), "percent", description='Share of new users who generated a share code.'),
        ]),
        _block("stats", "Activation", 'New users who created a project and ran code within their first week.', [89], "collected", ctx, items=[
            _stat("Created a project and ran code within 7 days", _rate(sum(1 for u in activated if u in eligible_7d), len(eligible_7d)), "percent", description='Share of new users who were properly up and running in their first week.'),
            _stat("Signups old enough to measure", len(eligible_7d), description='New users who signed up at least 7 days ago.'),
        ]),
    ]


def projects(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    rows = db.query(models.Project.id, models.Project.created_at, models.Project.project_type, models.Project.editor_mode,
                    models.Project.is_public, models.Project.owner_id, models.Project.share_pin).all()
    first = min((r.created_at for r in rows), default=None)
    file_stats = db.query(
        models.ProjectFile.project_id,
        func.count(models.ProjectFile.id),
        func.coalesce(func.sum(func.length(models.ProjectFile.content) - func.length(func.replace(models.ProjectFile.content, "\n", ""))), 0),
        func.coalesce(func.sum(models.ProjectFile.rev), 0),
        func.max(models.ProjectFile.updated_at),
    ).group_by(models.ProjectFile.project_id).all()
    files = {pid: (count, lines, revs, updated) for pid, count, lines, revs, updated in file_stats}
    block_updates = dict(db.query(models.ProjectBlockDocument.project_id, func.max(models.ProjectBlockDocument.updated_at)).group_by(models.ProjectBlockDocument.project_id))
    block_revisions = dict(db.query(models.ProjectBlockDocument.project_id, func.max(models.ProjectBlockDocument.revision)).group_by(models.ProjectBlockDocument.project_id))
    collaborators = Counter(pid for (pid,) in db.query(models.ProjectCollaborator.project_id))
    owners = Counter(r.owner_id for r in rows)
    user_count = db.query(func.count(models.User.id)).scalar() or 0
    now = ctx.end

    def last_edit(pid: int) -> Optional[dt.datetime]:
        stamps = [s for s in (files.get(pid, (0, 0, 0, None))[3], block_updates.get(pid)) if s]
        return max(stamps) if stamps else None

    untouched = [r.id for r in rows if files.get(r.id, (0, 0, 0, None))[2] == 0 and not block_revisions.get(r.id)]
    ops_by_project = Counter()
    for (pid,) in db.query(models.ProjectBlockDocument.project_id).join(
        models.ProjectBlockOperationTombstone, models.ProjectBlockOperationTombstone.document_id == models.ProjectBlockDocument.id
    ):
        ops_by_project[pid] += 1
    activity_score = Counter({r.id: files.get(r.id, (0, 0, 0, None))[2] + ops_by_project[r.id] for r in rows})
    names = _project_names(ctx, [pid for pid, _ in activity_score.most_common(10)])
    tasks = db.query(models.ProjectTask.created_at, models.ProjectTask.completed_at, models.ProjectTask.is_done).all()
    task_first = min((t.created_at for t in tasks), default=None)
    snapshots = [t for (t,) in db.query(models.ProjectSnapshot.created_at)]
    block_ops = [t for (t,) in db.query(models.ProjectBlockOperationTombstone.created_at)]
    joins = [t for (t,) in db.query(models.ProjectCollaborator.created_at)]
    created_in_range = [r for r in rows if ctx.in_range(r.created_at)]

    def distribution(values: Iterable[int], edges: List[Tuple[str, Callable[[int], bool]]]) -> List[Dict[str, Any]]:
        values = list(values)
        return [{"key": label, "label": label, "value": sum(1 for v in values if test(v))} for label, test in edges]

    return [
        _block("series", "Projects created", 'New projects per day, by type. Projects since deleted are missing.', [92, 93], "backfilled", ctx, since=first, series=[
            {"name": PROJECT_TYPE_LABELS[t], "points": _timeline(ctx, [r.created_at for r in rows if r.project_type == t])}
            for t in ("normal", "pybricks", "spike")
        ]),
        _block("bars", "Editor mode", 'Projects created in the range that use text or blocks.', [94], "backfilled", ctx, since=first,
               rows=_bars(Counter(r.editor_mode for r in created_in_range), {"text": "Text", "blocks": "Blocks"})),
        _block("bars", "Visibility", 'All projects, public and private.', [95], "snapshot", ctx, rows=_bars(Counter("Public" if r.is_public else "Private" for r in rows))),
        _block("bars", "Projects per user", 'How many projects each account owns.', [96], "snapshot", ctx, rows=distribution(
            [owners.get(uid, 0) for (uid,) in db.query(models.User.id)],
            [("0", lambda v: v == 0), ("1", lambda v: v == 1), ("2–3", lambda v: 2 <= v <= 3), ("4–10", lambda v: 4 <= v <= 10), ("11+", lambda v: v > 10)],
        ), note=f"Across {user_count} accounts."),
        _block("bars", "Files per project", 'How many files each project has.', [97], "snapshot", ctx, rows=distribution(
            [files.get(r.id, (0,))[0] for r in rows],
            [("1", lambda v: v <= 1), ("2–3", lambda v: 2 <= v <= 3), ("4–10", lambda v: 4 <= v <= 10), ("11+", lambda v: v > 10)],
        )),
        _block("bars", "Lines of code per project", 'Project size in lines. Only line counts are used; no code is read.', [98], "snapshot", ctx, rows=distribution(
            [files.get(r.id, (0, 0))[1] for r in rows],
            [("Under 10", lambda v: v < 10), ("10–49", lambda v: 10 <= v < 50), ("50–199", lambda v: 50 <= v < 200),
             ("200–999", lambda v: 200 <= v < 1000), ("1,000+", lambda v: v >= 1000)],
        )),
        _block("stats", "Project health", 'How many projects are being worked on, and how many are shared.', [99, 100, 101, 108], "snapshot", ctx, items=[
            _stat("Edited in the last 7 days", sum(1 for r in rows if (e := last_edit(r.id)) and now - e < dt.timedelta(days=7)), description='Projects changed this week.'),
            _stat("Edited in the last 30 days", sum(1 for r in rows if (e := last_edit(r.id)) and now - e < dt.timedelta(days=30)), description='Projects changed this month.'),
            _stat("Never edited after creation", len(untouched), description='Projects still exactly as they were created.'),
            _stat("Have collaborators", _rate(len(collaborators), len(rows)), "percent", description='Share of projects with at least one collaborator.'),
            _stat("Live share codes", sum(1 for r in rows if r.share_pin), description='Projects that currently have a share code.'),
        ]),
        _block("bars", "Collaborators per project", 'How many people each project is shared with.', [102], "snapshot", ctx, rows=distribution(
            [collaborators.get(r.id, 0) for r in rows],
            [("None", lambda v: v == 0), ("1", lambda v: v == 1), ("2–3", lambda v: 2 <= v <= 3), ("4+", lambda v: v >= 4)],
        )),
        _block("series", "Projects deleted", 'Projects deleted per day, by their owner or by an admin.', [103], "collected", ctx,
               series=[{"name": "Deleted", "points": _timeline(ctx, [e.created_at for e in _events(ctx, "project_deleted")], since=ctx.collection_start)}]),
        _block("table", "Most edited projects", 'Projects with the most recorded edits (text revisions plus block edits).', [104], "backfilled", ctx, since=first,
               columns=[{"key": "project", "label": "Project"}, {"key": "edits", "label": "Edits recorded"}],
               rows=[{"project": names.get(pid, "?"), "edits": n} for pid, n in activity_score.most_common(10) if n]),
        _block("series", "Tasks", 'Tasks created and completed in projects.', [105], "backfilled", ctx, since=task_first, series=[
            {"name": "Created", "points": _timeline(ctx, [t.created_at for t in tasks])},
            {"name": "Completed", "points": _timeline(ctx, [t.completed_at for t in tasks if t.completed_at])},
        ], note=f"Completion rate, all time: {round(100 * (_rate(sum(1 for t in tasks if t.is_done), len(tasks)) or 0))}%."),
        _block("series", "Checkpoints created", 'Checkpoints saved in projects.', [106], "backfilled", ctx, since=min(snapshots, default=None),
               series=[{"name": "Checkpoints", "points": _timeline(ctx, snapshots)}]),
        _block("series", "Block edits", 'Edits in block-based projects. Very old history may be trimmed.', [107], "backfilled", ctx, since=min(block_ops, default=None),
               series=[{"name": "Block operations", "points": _timeline(ctx, block_ops)}]),
        _block("series", "Share-code joins", 'People joining projects with a share code. Collaborators who were later removed are missing.', [109], "backfilled", ctx, since=min(joins, default=None),
               series=[{"name": "Joins", "points": _timeline(ctx, joins)}]),
        _block("series", "Visibility changes", 'Projects made public or private.', [110], "collected", ctx, series=[
            {"name": "Made public", "points": _timeline(ctx, [e.created_at for e in _events(ctx, "visibility_changed") if e.props.get("public")], since=ctx.collection_start)},
            {"name": "Made private", "points": _timeline(ctx, [e.created_at for e in _events(ctx, "visibility_changed") if not e.props.get("public")], since=ctx.collection_start)},
        ]),
    ]


def execution(ctx: Ctx) -> List[Dict[str, Any]]:
    runs = _events(ctx, "run_finished")
    loads = _events(ctx, "runtime_loaded")
    hubs = _events(ctx, "hub_connected")
    downloads = _events(ctx, "hub_program_download")
    shared = _events(ctx, "remote_hub_shared")
    guests = _events(ctx, "remote_hub_guest_joined")
    active_users = len({uid for uid, day in ctx.db.query(models.UserActivity.user_id, models.UserActivity.day) if day >= ctx.collected_from.replace(hour=0, minute=0, second=0, microsecond=0)})

    def duration_bucket(ms: int) -> str:
        s = ms / 1000
        return "Under 1s" if s < 1 else "1–5s" if s < 5 else "5–30s" if s < 30 else "30s–2m" if s < 120 else "Over 2m"

    load_rows = []
    for runtime in ("pyodide", "pybricks", "spike"):
        subset = [e for e in loads if e.props.get("runtime") == runtime]
        ok = [e.props.get("ms", 0) for e in subset if e.props.get("ok")]
        load_rows.append({"runtime": runtime, "loads": len(subset), "median": _median(ok) and round(_median(ok) / 1000, 2),
                          "failed": _rate(len(subset) - len(ok), len(subset))})
    hub_ok = [e for e in hubs if e.props.get("ok")]
    return [
        _block("series", "Code runs", 'Programs run, by runtime.', [111], "collected", ctx, series=[
            {"name": {"pyodide": "Python", "pybricks": "Pybricks", "spike": "SPIKE"}[r],
             "points": _timeline(ctx, [e.created_at for e in runs if e.props.get("runtime") == r], since=ctx.collection_start)}
            for r in ("pyodide", "pybricks", "spike")
        ]),
        _block("stats", "Run volume", 'How much code people run.', [112, 116], "collected", ctx, items=[
            _stat("Runs", len(runs), description='Programs run in the range.'), _stat("Runs per active user", _rate(len(runs), active_users), "decimal", description='Average runs per person who used PyCollab in the range.'),
            _stat("Runs that asked for input()", _rate(sum(1 for e in runs if e.props.get("used_input")), len(runs)), "percent", description='Share of runs where the program asked the user to type something.'),
        ]),
        _block("bars", "Run outcome", 'How runs ended.', [113], "collected", ctx, rows=_bars(Counter(e.props.get("outcome") for e in runs), {
            "success": "Success", "failed": "Error", "interrupted": "Stopped", "timeout": "Timed out", "start_failed": "Failed to start",
        })),
        _block("bars", "Most common exceptions", "The errors people hit most. Only the exception's name is sent; code and output never leave the browser.", [114], "collected", ctx,
               rows=_bars(Counter(e.props.get("exception") for e in runs if e.props.get("exception")), limit=15)),
        _block("bars", "Run duration", 'How long runs take.', [115], "collected", ctx, rows=[
            {"key": b, "label": b, "value": sum(1 for e in runs if "duration_ms" in e.props and duration_bucket(e.props["duration_ms"]) == b)}
            for b in ("Under 1s", "1–5s", "5–30s", "30s–2m", "Over 2m")
        ]),
        _block("table", "Runtime load", 'How long the Python or robot runtime takes to start in the browser, and how often it fails to.', [117], "collected", ctx,
               columns=[{"key": "runtime", "label": "Runtime"}, {"key": "loads", "label": "Loads"},
                        {"key": "median", "label": "Median seconds", "format": "decimal"}, {"key": "failed", "label": "Failed", "format": "percent"}],
               rows=load_rows),
        _block("series", "Hub connections", 'Successful connections to LEGO hubs.', [118], "collected", ctx, series=[
            {"name": h.title(), "points": _timeline(ctx, [e.created_at for e in hub_ok if e.props.get("hub") == h], since=ctx.collection_start)}
            for h in ("pybricks", "spike")
        ]),
        _block("stats", "Hubs", 'How well connecting to and running code on LEGO hubs works.', [119, 121, 122], "collected", ctx, items=[
            _stat("Connection failure rate", _rate(len(hubs) - len(hub_ok), len(hubs)), "percent", description='Share of hub connection attempts that failed.'),
            _stat("Program downloads", len(downloads), description='Times a program was sent to a hub.'),
            _stat("Download success", _rate(sum(1 for e in downloads if e.props.get("ok")), len(downloads)), "percent", description='Share of hub downloads that worked.'),
            _stat("Hubs shared remotely", len(shared), description='Times someone shared their connected hub with collaborators.'),
            _stat("Remote guests approved", len(guests), description="Collaborators allowed to run code on someone else's hub."),
        ]),
        _block("bars", "Hub type and firmware", 'The hub models and firmware versions people connect.', [120], "collected", ctx,
               rows=_bars(Counter(f"{e.props.get('hub_type') or e.props.get('hub')} · {e.props.get('firmware') or '?'}" for e in hub_ok))),
    ]


def community(ctx: Ctx) -> List[Dict[str, Any]]:
    db = ctx.db
    collab = _events(ctx, "collab_session")
    voice = _events(ctx, "voice_session")
    follows = [t for (t,) in db.query(models.Follow.created_at)]
    messages = db.query(models.Message.created_at, models.Message.read_at).all()
    statuses = Counter(s for (s,) in db.query(models.Conversation.status))
    read_minutes = [(r - c).total_seconds() / 60 for c, r in messages if r and ctx.in_range(c)]
    blocks = [t for (t,) in db.query(models.Block.created_at)]
    return [
        _block("series", "Multi-user editing sessions", 'Sessions where two or more people had the same project open at once.', [123], "collected", ctx, series=[
            {"name": "2+ people", "points": _timeline(ctx, [e.created_at for e in collab if e.props.get("participants", 0) >= 2], since=ctx.collection_start)},
        ]),
        _block("bars", "People per editing session", 'How many people were in each editing session.', [124], "collected", ctx, rows=[
            {"key": k, "label": label, "value": sum(1 for e in collab if test(e.props.get("participants", 0)))}
            for k, label, test in (("1", "1", lambda n: n == 1), ("2", "2", lambda n: n == 2), ("3-4", "3–4", lambda n: 3 <= n <= 4), ("5+", "5+", lambda n: n >= 5))
        ]),
        _block("series", "Session chat messages", 'Messages sent in project chats.', [125], "collected", ctx,
               series=[{"name": "Messages", "points": _timeline(ctx, [e.created_at for e in _events(ctx, "session_chat_sent")], since=ctx.collection_start)}]),
        _block("stats", "Voice", 'Voice calls inside projects.', [126], "collected", ctx, items=[
            _stat("Voice joins", len(voice), description='Times someone joined a voice call.'),
            _stat("Voice minutes", round(sum(e.props.get("seconds", 0) for e in voice) / 60, 1), "decimal", description='Total time spent in voice calls.'),
        ]),
        _block("series", "Follows", 'Users following each other.', [127], "backfilled", ctx, since=min(follows, default=None),
               series=[{"name": "Follows", "points": _timeline(ctx, follows)}],
               note=f"Before {_iso(ctx.collection_start)}, this includes follows forced by admins, which can't be told apart."),
        _block("series", "Direct messages", 'Direct messages sent per day.', [128], "backfilled", ctx, since=min((m[0] for m in messages), default=None),
               series=[{"name": "Messages", "points": _timeline(ctx, [m[0] for m in messages])}]),
        _block("stats", "Conversations", "Message requests, and how quickly messages are read. Declined requests are deleted, so they aren't counted.", [129, 130], "backfilled", ctx, items=[
            _stat("Accepted", statuses.get("accepted", 0), description='Message requests that were accepted.'), _stat("Pending", statuses.get("pending", 0), description='Message requests still waiting for a reply.'),
            _stat("Accepted share", _rate(statuses.get("accepted", 0), sum(statuses.values())), "percent", description='Share of existing requests that were accepted.'),
            _stat("Median minutes until read", _median(read_minutes), "decimal", description='Half of messages are read sooner than this.'),
        ]),
        _block("series", "User blocks", 'Times users blocked someone.', [131], "backfilled", ctx, since=min(blocks, default=None),
               series=[{"name": "Blocks", "points": _timeline(ctx, blocks)}]),
        _block("bars", "Searches", 'Searches on Explore and in Messages.', [132], "collected", ctx,
               rows=_bars(Counter(e.props.get("surface") for e in _events(ctx, "search")), {"explore": "Explore", "messages": "Messages"})),
    ]


def safety(ctx: Ctx) -> List[Dict[str, Any]]:
    actions = _events(ctx, "admin_action")
    admins = _users_by_id(ctx, [e.user_id for e in actions] + [e.props.get("target_user_id") for e in actions])
    actions_by_admin = Counter(e.user_id for e in actions)
    rate_limited = _events(ctx, "rate_limited")
    errors = _events(ctx, "client_error")
    return [
        _block("table", "Admin actions", 'Everything admins did: bans, deletions, edits, promotions and projects created for users.', [133], "collected", ctx,
               columns=[{"key": "when", "label": "When", "format": "datetime"}, {"key": "admin", "label": "Admin"},
                        {"key": "action", "label": "Action"}, {"key": "target", "label": "Target"}, {"key": "detail", "label": "Detail"}],
               rows=[{"when": e.created_at.isoformat(), "admin": _user_label(admins, e.user_id), "action": e.props.get("action"),
                      "target": (_user_label(admins, e.props["target_user_id"]) if e.props.get("target_user_id")
                                 else f"Project #{e.props['target_project_id']}" if e.props.get("target_project_id") else ""),
                      "detail": e.props.get("detail") or ""}
                     for e in reversed(actions)][:200]),
        _block("table", "Actions by admin", 'How many actions each admin took.', [134], "collected", ctx,
               columns=[{"key": "admin", "label": "Admin"}, {"key": "count", "label": "Actions"}],
               rows=[{"admin": _user_label(admins, uid), "count": n} for uid, n in actions_by_admin.most_common()]),
        _block("bars", "Ban reasons", 'The reasons admins gave when banning.', [135], "collected", ctx,
               rows=_bars(Counter((e.props.get("detail") or "No reason given") for e in actions if e.props.get("action") == "ban"))),
        _block("bars", "Rate limits tripped", 'Times a client hit a rate limit, by limit. Counted at most once per client per minute.', [136], "collected", ctx, rows=_bars(Counter(e.props.get("bucket") for e in rate_limited))),
        _block("series", "Client errors", "Errors in the PyCollab app in people's browsers.", [137], "collected", ctx, series=[
            {"name": k, "points": _timeline(ctx, [e.created_at for e in errors if e.props.get("kind") == k], since=ctx.collection_start)}
            for k in ("error", "unhandledrejection", "socket_reconnect")
        ]),
        _block("bars", "Most common client errors", 'The app errors that happen most, and where.', [137], "collected", ctx,
               rows=_bars(Counter(f"{e.props.get('name') or e.props.get('kind')} on {e.props.get('route') or '?'}" for e in errors), limit=15)),
    ]


SECTIONS: Dict[str, Tuple[str, Callable[[Ctx], List[Dict[str, Any]]]]] = {
    "overview": ("Overview", overview),
    "growth": ("Growth", growth),
    "acquisition": ("Acquisition", acquisition),
    "geography": ("Geography", geography),
    "engagement": ("Engagement", engagement),
    "retention": ("Retention", retention),
    "activation": ("Activation", activation),
    "projects": ("Projects", projects),
    "execution": ("Code & robots", execution),
    "community": ("Community", community),
    "safety": ("Trust & safety", safety),
}


def make_context(db: Session, days: int) -> Ctx:
    end = utcnow()
    state = db.query(models.AnalyticsState).first()
    return Ctx(
        db=db,
        start=end - dt.timedelta(days=days) if days else None,
        end=end,
        bucket="day" if days and days <= 90 else "week",
        collection_start=state.collection_started_at if state else end,
    )


def build_section(db: Session, section: str, days: int) -> Dict[str, Any]:
    title, builder = SECTIONS[section]
    ctx = make_context(db, days)
    return {
        "section": section,
        "title": title,
        "days": days,
        "collection_started_at": _iso(ctx.collection_start),
        # Metric numbers tie blocks to the audit and its coverage test; the page doesn't show them.
        "blocks": [{k: v for k, v in block.items() if k != "metrics"} for block in builder(ctx)],
    }
