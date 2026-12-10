import time
import datetime as dt
import logging
from threading import Lock
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import socketio

from . import analytics, models
from .keyed_locks import KeyedLocks
from .realtime_messaging import KeyedBroadcastCoalescer, PresenceManager, TypingManager
from .settings import CORS_ALLOWED_ORIGINS, _env_int

logger = logging.getLogger("pycollab.runtime")


# Presence tracking
presence = {}  # project_id -> {sid: {user_id, name, color, cursor}}
presence_changes: Dict[int, set] = {}  # project_id -> sids whose entry changed since the last flush
voice_rooms: Dict[int, Dict[str, Dict[str, Any]]] = {}  # project_id -> {sid: participant}


def _normalize_cursor_presence(value: Any) -> tuple[bool, Optional[Dict[str, int]]]:
    if value is None:
        return True, None
    if not isinstance(value, dict):
        return False, None
    normalized = {}
    for key in ("from", "to", "fileId"):
        item = value.get(key)
        if isinstance(item, bool) or not isinstance(item, int) or item < 0:
            return False, None
        normalized[key] = min(item, 10_000_000)
    return True, normalized


# --- Messaging realtime state ---
MESSAGING_NAMESPACE = "/messages"

PRESENCE_STALE_SECONDS = 35
TYPING_THROTTLE_SECONDS = 1.0
TYPING_TIMEOUT_SECONDS = 4.0
PROJECT_PRESENCE_BROADCAST_INTERVAL_SECONDS = 0.1
project_presence_broadcaster = KeyedBroadcastCoalescer(
    interval_seconds=PROJECT_PRESENCE_BROADCAST_INTERVAL_SECONDS,
)

MAX_WS_PAYLOAD_BYTES = max(1024, _env_int("MAX_WS_PAYLOAD_BYTES", 200000))

def _socket_origin_allowed(origin, environ) -> bool:
    """The site's own origin always connects; others need CORS_ALLOWED_ORIGINS."""
    if "*" in CORS_ALLOWED_ORIGINS or origin in CORS_ALLOWED_ORIGINS:
        return True
    host = environ.get("HTTP_X_FORWARDED_HOST") or environ.get("HTTP_HOST")
    if not origin or not host:
        return False
    scheme = environ.get("HTTP_X_FORWARDED_PROTO") or environ.get("wsgi.url_scheme", "http")
    return origin == f"{scheme.split(',')[0].strip()}://{host.split(',')[0].strip()}"


# Socket.IO owns connection liveness without an additional app-level ping
# stream. The tighter heartbeat avoids a long false-online editing window while
# leaving enough time for a temporarily busy event loop to recover.
sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=_socket_origin_allowed,
    max_http_buffer_size=MAX_WS_PAYLOAD_BYTES,
    ping_interval=10,
    ping_timeout=10,
)

BLOCK_COLLABORATION_PROTOCOL_VERSION = models.BLOCK_COLLABORATION_PROTOCOL_VERSION
message_presence = PresenceManager(stale_seconds=PRESENCE_STALE_SECONDS)
typing_manager = TypingManager(
    throttle_seconds=TYPING_THROTTLE_SECONDS,
    timeout_seconds=TYPING_TIMEOUT_SECONDS,
)
message_sid_info: Dict[str, Dict[str, Any]] = {}

# --- Realtime collaborative editing state ---

@dataclass
class _FileOp:
    op_id: str
    user_id: int
    changeset: Any
    cursor: Optional[Dict[str, int]] = None
    ts: float = field(default_factory=time.monotonic)


@dataclass
class _FileSyncState:
    project_id: int
    content: str
    project_public_id: Optional[str] = None
    file_created_at: Optional[dt.datetime] = None
    rev: int = 0
    base_rev: int = 0  # revision number of ops[0]
    ops: List[_FileOp] = field(default_factory=list)  # one op per revision increment


_file_states: Dict[int, _FileSyncState] = {}
_file_locks = KeyedLocks()
_sid_info: Dict[str, Dict[str, Any]] = {}  # sid -> {user_id, is_admin, project_id}
_retiring_project_ids: set[int] = set()


@dataclass
class _BlockOp:
    op_id: str
    user_id: int
    revision: int
    events: List[Dict[str, Any]]
    workspace_json: str
    base_hash: str
    result_hash: str
    created_at: Optional[dt.datetime] = None
    replay_bytes: int = 0  # what this op adds to a replay message
    ts: float = field(default_factory=time.monotonic)


@dataclass
class _BlockSyncState:
    project_id: int
    workspace_json: str
    epoch: str
    workspace_hash: str
    protocol_version: int = BLOCK_COLLABORATION_PROTOCOL_VERSION
    rev: int = 0
    base_rev: int = 0
    ops: List[_BlockOp] = field(default_factory=list)
    snapshot_lock: Any = field(default_factory=Lock, repr=False, compare=False)


@dataclass
class _UserBlockCleanup:
    deleted_document_ids: List[int] = field(default_factory=list)
    retired_document_ids: List[int] = field(default_factory=list)
    deleted_file_ids: List[int] = field(default_factory=list)

    @property
    def all_document_ids(self) -> List[int]:
        return list(
            dict.fromkeys(
                self.deleted_document_ids
                + self.retired_document_ids
            )
        )


@dataclass
class _ProjectRealtimeRetirement:
    project_id: int
    sids: List[str]


@dataclass
class _RemoteHubAccessRequest:
    user_id: int
    account_incarnation: str
    user_name: str
    sid: str


@dataclass
class _RemoteHubSession:
    project_id: int
    host_sid: str
    host_user_id: int
    host_user_name: str
    device_name: str = ""
    hub_type: str = ""
    firmware_version: str = ""
    protocol_version: str = ""
    transport: str = ""
    transport_label: str = ""
    hub_running: bool = False
    battery_state: str = "unknown"
    battery_voltage: Optional[int] = None
    battery_percent: Optional[int] = None
    ports: List[Dict[str, Any]] = field(default_factory=list)
    telemetry_available: bool = False
    telemetry_error: str = ""
    max_user_program_size: int = 0
    num_of_slots: int = 0
    selected_slot: int = 0
    warnings: List[str] = field(default_factory=list)
    motion: Optional[Dict[str, Any]] = None
    buttons: List[str] = field(default_factory=list)
    display: Optional[List[int]] = None
    telemetry_updated_at: Optional[int] = None
    runtime_family: str = "pybricks"
    guests: Dict[Tuple[int, str], str] = field(default_factory=dict)
    pending: Dict[Tuple[int, str], _RemoteHubAccessRequest] = field(
        default_factory=dict
    )


_block_states: Dict[int, _BlockSyncState] = {}
_block_locks = KeyedLocks()
_block_publication_locks = KeyedLocks()
_block_publication_project_locks = KeyedLocks()
_remote_hub_sessions: Dict[int, _RemoteHubSession] = {}


def _clear_block_state_caches(document_ids: List[int]) -> None:
    for document_id in document_ids:
        _block_states.pop(document_id, None)


def _clear_file_state_caches(file_ids: List[int]) -> None:
    for file_id in file_ids:
        _file_states.pop(file_id, None)


def _clear_user_block_cleanup_caches(cleanup: _UserBlockCleanup) -> None:
    _clear_block_state_caches(cleanup.deleted_document_ids)
    _clear_block_state_caches(cleanup.retired_document_ids)
    _clear_file_state_caches(cleanup.deleted_file_ids)


def _begin_project_realtime_retirement(
    project_id: int,
) -> _ProjectRealtimeRetirement:
    _retiring_project_ids.add(project_id)
    sids = {
        sid
        for sid, session in list(_sid_info.items())
        if session.get("project_id") == project_id
    }
    sids.update(presence.get(project_id, {}).keys())
    sids.update(voice_rooms.get(project_id, {}).keys())

    remote_session = _remote_hub_sessions.get(project_id)
    if remote_session is not None:
        sids.add(remote_session.host_sid)
        sids.update(
            request.sid
            for request in remote_session.pending.values()
        )

    for sid, session in list(_sid_info.items()):
        if (
            session.get("project_id") == project_id
            and _sid_info.get(sid) is session
        ):
            _sid_info.pop(sid, None)

    presence.pop(project_id, None)
    project_presence_broadcaster.cancel(project_id)
    presence_changes.pop(project_id, None)
    analytics.room_emptied(project_id)
    voice_rooms.pop(project_id, None)
    _remote_hub_sessions.pop(project_id, None)
    return _ProjectRealtimeRetirement(
        project_id=project_id,
        sids=sorted(sids),
    )


async def _disconnect_project_realtime_retirement(
    retirement: _ProjectRealtimeRetirement,
) -> None:
    close_error: Optional[Exception] = None
    try:
        await sio.close_room(f"project_{retirement.project_id}")
    except Exception as exc:
        close_error = exc
        logger.exception(
            "Failed to close retired project room project_id=%s",
            retirement.project_id,
        )

    for sid in retirement.sids:
        try:
            await sio.disconnect(sid)
        except Exception:
            logger.exception(
                "Failed to disconnect retired project socket sid=%s project_id=%s",
                sid,
                retirement.project_id,
            )

    if close_error is not None:
        raise RuntimeError(
            f"Failed to close realtime room for project {retirement.project_id}"
        ) from close_error


def _end_project_realtime_retirement(
    retirement: _ProjectRealtimeRetirement,
) -> None:
    _retiring_project_ids.discard(retirement.project_id)


def _remote_hub_account_key(
    session: Dict[str, Any],
) -> Optional[Tuple[int, str]]:
    user_id = session.get("user_id")
    account_incarnation = session.get("account_incarnation")
    if type(user_id) is not int or not isinstance(account_incarnation, str):
        return None
    return user_id, account_incarnation


def _project_user_sids(
    project_id: int,
    user_id: int,
    account_incarnation: Optional[str] = None,
) -> List[str]:
    return [
        sid
        for sid, info in _sid_info.items()
        if info.get("project_id") == project_id
        and info.get("user_id") == user_id
        and (
            account_incarnation is None
            or _remote_hub_account_key(info)
            == (user_id, account_incarnation)
        )
    ]
