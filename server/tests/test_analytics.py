import asyncio
import datetime as dt
import json
import os
import threading

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["DATABASE_URL"] = "sqlite://"

from server import analytics, analytics_report, auth, models  # noqa: E402
from server.clock import utcnow  # noqa: E402
from server.database import Base  # noqa: E402
from server.main import app  # noqa: E402


engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool, future=True)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


@pytest.fixture
def db():
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client(db):
    def override_get_db():
        yield db

    app.dependency_overrides[auth.get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _user(db, username, **fields):
    user = models.User(username=username, display_name=username, password_hash=auth.get_password_hash("pw"), **fields)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _headers(user):
    return {"Authorization": f"Bearer {auth.create_user_access_token(user)}"}


def _start_collection(db, days_ago):
    db.add(models.AnalyticsState(id=1, collection_started_at=utcnow() - dt.timedelta(days=days_ago)))
    db.commit()


def test_every_audited_metric_is_on_the_admin_page(db):
    _start_collection(db, 3)
    ctx = analytics_report.make_context(db, 30)
    covered = set()
    for _title, builder in analytics_report.SECTIONS.values():
        for block in builder(ctx):
            assert block["status"] in {"backfilled", "snapshot", "live", "collected"}
            covered.update(block["metrics"])
    assert covered == set(range(1, 138))


def test_every_metric_explains_itself(db):
    _start_collection(db, 3)
    for section in analytics_report.SECTIONS:
        for block in analytics_report.build_section(db, section, 30)["blocks"]:
            assert "metrics" not in block
            assert block["description"].strip(), block["title"]
            for item in block.get("items", []):
                assert item["description"].strip(), item["label"]


def test_collected_metrics_never_show_days_before_collection_began(db):
    _start_collection(db, 3)
    old_user = _user(db, "old")
    old_user.created_at = utcnow() - dt.timedelta(days=20)
    db.commit()
    collection_start = (utcnow() - dt.timedelta(days=3)).date().isoformat()

    for section in analytics_report.SECTIONS:
        for block in analytics_report.build_section(db, section, 30)["blocks"]:
            if block["status"] != "collected" or block["kind"] != "series":
                continue
            for series in block["series"]:
                assert all(point[0] >= collection_start for point in series["points"]), (section, block["title"])

    growth = analytics_report.build_section(db, "growth", 30)["blocks"]
    signups = next(b for b in growth if b["title"] == "Signups")
    assert signups["status"] == "backfilled"
    assert signups["series"][0]["points"][0][0] < collection_start


def test_visit_then_signup_records_attribution_and_conversion(client, db):
    visit = client.post(
        "/analytics/visits",
        json={
            "landing_path": "/welcome?utm_source=YouTube",
            "referrer": "https://www.youtube.com/watch?v=x",
            "utm_source": "YouTube",
            "utm_medium": "video",
            "timezone": "Asia/Singapore",
            "locale": "en-SG",
        },
        headers={"cf-ipcountry": "de", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile Safari/604.1"},
    )
    assert visit.status_code == 200
    visit_id = visit.json()["id"]
    assert client.post(f"/analytics/visits/{visit_id}/register-view").status_code == 204

    res = client.post(
        "/auth/register",
        json={
            "username": "newbie",
            "password": "password123",
            "attribution": {"visit_id": visit_id, "first_visit_id": visit_id, "timezone": "Asia/Singapore", "locale": "en-SG"},
        },
    )
    assert res.status_code == 200
    user_id = res.json()["user"]["id"]
    acquisition = db.get(models.UserAcquisition, user_id)
    assert acquisition.method == "password"
    assert acquisition.landing_path == "/welcome"
    assert acquisition.referrer_domain == "youtube.com"
    assert acquisition.utm_source == "youtube"
    assert acquisition.channel == "campaign"
    assert acquisition.timezone == "Asia/Singapore"

    stored_visit = db.get(models.AnalyticsVisit, visit_id)
    assert stored_visit.country == "DE"
    assert stored_visit.country_source == "edge"
    assert stored_visit.device == "mobile"
    assert stored_visit.register_viewed_at is not None
    assert stored_visit.user_id == user_id
    assert stored_visit.converted_at is not None


def test_share_link_signup_is_attributed_to_the_project_owner(client, db):
    owner = _user(db, "owner")
    project = models.Project(name="robots", owner_id=owner.id, share_pin="abc123")
    db.add(project)
    db.commit()

    visit_id = client.post("/analytics/visits", json={"landing_path": "/share/ABC123"}).json()["id"]
    res = client.post(
        "/auth/register",
        json={"username": "friend", "password": "password123", "attribution": {"visit_id": visit_id}},
    )
    acquisition = db.get(models.UserAcquisition, res.json()["user"]["id"])
    assert acquisition.landing_path == "/share/:code"
    assert acquisition.invite_project_id == project.id
    assert acquisition.referred_by_user_id == owner.id
    assert acquisition.channel == "share_link"


def test_no_ip_address_is_stored_anywhere(client, db):
    client.post("/analytics/visits", json={"landing_path": "/"}, headers={"x-forwarded-for": "203.0.113.77"})
    client.post("/auth/register", json={"username": "ipcheck", "password": "password123"}, headers={"x-forwarded-for": "203.0.113.77"})
    for table in inspect(engine).get_table_names():
        for row in db.execute(Base.metadata.tables[table].select()):
            assert "203.0.113.77" not in json.dumps([str(value) for value in row])


def test_client_events_are_validated_and_stripped(client, db):
    user = _user(db, "runner")
    assert client.post("/analytics/events", json={"name": "made_up"}, headers=_headers(user)).status_code == 400

    res = client.post(
        "/analytics/events",
        headers=_headers(user),
        json={
            "name": "run_finished",
            "props": {
                "runtime": "pyodide",
                "outcome": "failed",
                "duration_ms": 120,
                "exception": "ZeroDivisionError",
                "source_code": "print('secret')",
                "used_input": "yes",
            },
        },
    )
    assert res.status_code == 204
    event = db.query(models.AnalyticsEvent).filter_by(name="run_finished").one()
    assert event.user_id == user.id
    assert json.loads(event.props) == {"runtime": "pyodide", "outcome": "failed", "duration_ms": 120, "exception": "ZeroDivisionError"}

    client.post("/analytics/events", json={"name": "run_finished", "props": {"exception": "x = open('/etc')"}}, headers=_headers(user))
    latest = db.query(models.AnalyticsEvent).filter_by(name="run_finished").order_by(models.AnalyticsEvent.id.desc()).first()
    assert latest.props is None


def test_logged_out_clients_can_only_send_anonymous_events(client, db):
    client.post("/analytics/events", json={"name": "run_finished", "props": {"runtime": "pyodide"}})
    client.post("/analytics/events", json={"name": "outbound_click", "props": {"target": "github"}})
    assert [e.name for e in db.query(models.AnalyticsEvent)] == ["outbound_click"]


def test_signup_survey_accepts_known_answers_only(client, db):
    user = _user(db, "surveyed")
    assert client.post("/users/me/survey", json={"heard_from": "billboard"}, headers=_headers(user)).status_code == 400
    res = client.post(
        "/users/me/survey",
        json={"heard_from": "other", "heard_from_other": "  My robotics club  ", "role": "student"},
        headers=_headers(user),
    )
    assert res.status_code == 204
    row = db.get(models.UserAcquisition, user.id)
    assert (row.heard_from, row.heard_from_other, row.role) == ("other", "My robotics club", "student")

    client.post("/users/me/survey", json={"heard_from": "friend", "heard_from_other": "ignored"}, headers=_headers(user))
    db.refresh(row)
    assert (row.heard_from, row.heard_from_other) == ("friend", None)


def test_account_deletion_purges_analytics_but_keeps_an_anonymous_count(client, db):
    user = _user(db, "leaving")
    db.add(models.UserAcquisition(user_id=user.id, method="password"))
    db.add(models.UserActivity(user_id=user.id, day=utcnow().replace(hour=0, minute=0, second=0, microsecond=0), hour=1))
    analytics.record_event(db, "login", user_id=user.id)
    analytics.record_event(db, "signup", user_id=user.id, props={"method": "password"})
    db.commit()

    assert client.delete("/users/me", headers=_headers(user)).status_code == 200
    assert db.query(models.UserAcquisition).count() == 0
    assert db.query(models.UserActivity).count() == 0
    events = {e.name: e for e in db.query(models.AnalyticsEvent)}
    assert sorted(events) == ["account_deleted", "signup"]
    assert all(e.user_id is None for e in events.values())
    assert json.loads(events["account_deleted"].props)["by"] == "self"


def test_admin_actions_feed_the_audit_log(client, db):
    _start_collection(db, 1)
    admin = _user(db, "chief", is_admin=True)
    target = _user(db, "trouble")
    assert client.post(f"/admin/api/users/{target.id}/ban", json={"reason": "spam"}, headers=_headers(admin)).status_code == 200

    safety = client.get("/admin/api/analytics/safety", params={"days": 30}, headers=_headers(admin)).json()
    log = next(b for b in safety["blocks"] if b["title"] == "Admin actions")
    assert log["rows"][0]["action"] == "ban"
    assert log["rows"][0]["target"] == "@trouble"
    reasons = next(b for b in safety["blocks"] if b["title"] == "Ban reasons")
    assert reasons["rows"][0]["label"] == "spam"


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        ({"referrer_domain": "google.com"}, "organic_search"),
        ({"referrer_domain": "chatgpt.com"}, "ai_assistant"),
        ({"referrer_domain": "old.reddit.com"}, "social"),
        ({"referrer_domain": "someblog.dev"}, "referral"),
        ({"utm_medium": "cpc", "referrer_domain": "google.com"}, "paid"),
        ({"utm_source": "newsletter"}, "campaign"),
        ({"referrer_user_id": 4}, "referral_link"),
        ({"landing_path": "/share/:code", "referrer_domain": "google.com"}, "share_link"),
        ({}, "direct"),
    ],
)
def test_channel_classification(kwargs, expected):
    base = {"landing_path": "/welcome", "referrer_domain": None, "utm_source": None, "utm_medium": None,
            "invite_project_id": None, "referrer_user_id": None}
    assert analytics.classify_channel(**{**base, **kwargs}) == expected


def test_user_agent_parsing():
    assert analytics.parse_user_agent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0"
    ) == {"device": "desktop", "browser": "edge", "os": "windows", "platform": "web"}
    assert analytics.parse_user_agent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) PyCollab/1.0 Chrome/130.0 Electron/33.0 Safari/537.36"
    )["platform"] == "desktop_app"
    assert analytics.parse_user_agent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36")["device"] == "mobile"


def test_landing_paths_are_normalized_without_identifiers():
    assert analytics.normalize_landing_path("/share/abc123?x=1") == "/share/:code"
    assert analytics.normalize_landing_path("/users/adam") == "/users/:id"
    assert analytics.normalize_landing_path("/Welcome#top") == "/welcome"


def test_deleting_accounts_keeps_the_audit_log_without_identities(client, db):
    _start_collection(db, 1)
    chief = _user(db, "chief", is_admin=True)
    other_admin = _user(db, "deputy", is_admin=True)
    target = _user(db, "spammer")
    assert client.post(f"/admin/api/users/{target.id}/ban", json={"reason": "spam"}, headers=_headers(other_admin)).status_code == 200
    assert client.delete(f"/admin/api/users/{target.id}", headers=_headers(chief)).status_code == 200
    assert client.delete(f"/admin/api/users/{other_admin.id}", headers=_headers(chief)).status_code == 200

    actions = db.query(models.AnalyticsEvent).filter_by(name="admin_action").all()
    assert sorted(json.loads(a.props)["action"] for a in actions) == ["ban", "delete_user", "delete_user"]
    assert all("spammer" not in (a.props or "") and "deputy" not in (a.props or "") for a in actions)
    ban = next(a for a in actions if json.loads(a.props)["action"] == "ban")
    assert ban.user_id is None


def test_unreadable_geoip_database_falls_back_to_timezone(tmp_path, monkeypatch):
    from server import geo

    broken = tmp_path / "broken.mmdb"
    broken.write_bytes(b"not a database")
    monkeypatch.setattr(geo, "GEOIP_DB_PATH", str(broken))
    geo._geoip_reader.cache_clear()
    try:
        assert geo.resolve_country({"x-real-ip": "8.8.8.8"}, "127.0.0.1", "Asia/Singapore") == ("SG", "timezone")
    finally:
        geo._geoip_reader.cache_clear()


@pytest.mark.asyncio
async def test_socket_hooks_write_off_the_event_loop(db, monkeypatch):
    # Socket handlers call these on the event loop, where a commit would stall every connection.
    loop_thread = threading.get_ident()
    writer_threads = []

    def session_on_writer_thread():
        writer_threads.append(threading.get_ident())
        return TestingSessionLocal()

    monkeypatch.setattr(analytics.database, "SessionLocal", session_on_writer_thread)
    analytics.record_event_now("session_chat_sent")
    for _ in range(100):
        if db.query(models.AnalyticsEvent).filter_by(name="session_chat_sent").count():
            break
        await asyncio.sleep(0.01)

    assert writer_threads and loop_thread not in writer_threads
    assert db.query(models.AnalyticsEvent).filter_by(name="session_chat_sent").count() == 1
