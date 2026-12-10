import functools
import time
import os
import logging
from ipaddress import ip_address, ip_network
from collections import OrderedDict
from threading import Lock
from dataclasses import dataclass, field
from typing import List, Optional

from fastapi import HTTPException, Request

from .settings import _env_int

logger = logging.getLogger("pycollab.runtime")


RATE_LIMIT_WINDOW_SECONDS = 60.0
RATE_LIMIT_BUCKET_TTL_SECONDS = max(RATE_LIMIT_WINDOW_SECONDS, float(_env_int("RATE_LIMIT_BUCKET_TTL_SECONDS", 300)))
RATE_LIMIT_MAX_BUCKETS = max(1, _env_int("RATE_LIMIT_MAX_BUCKETS", 10000))
AUTH_RATE_LIMIT_PER_MINUTE = _env_int("AUTH_RATE_LIMIT_PER_MINUTE", 10)
JOIN_CODE_RATE_LIMIT_PER_MINUTE = _env_int("JOIN_CODE_RATE_LIMIT_PER_MINUTE", 10)
SOCKET_RATE_LIMIT_PER_SECOND = _env_int("SOCKET_RATE_LIMIT_PER_SECOND", 20)


@dataclass
class _RateLimitBucket:
    window_seconds: float
    timestamps: List[float] = field(default_factory=list)
    last_access: float = 0.0

    def is_idle(self, now: float) -> bool:
        return not self.timestamps or self.timestamps[-1] <= now - self.window_seconds


# Least recently used first.
_RATE_LIMIT_BUCKETS: "OrderedDict[str, _RateLimitBucket]" = OrderedDict()
_RATE_LIMIT_LOCK = Lock()


def _parse_trusted_proxy_networks(raw_value: str) -> tuple:
    networks = []
    for raw_part in (raw_value or "").split(","):
        part = raw_part.strip()
        if not part:
            continue
        try:
            networks.append(ip_network(part, strict=False))
        except ValueError:
            logger.warning("Ignoring invalid trusted proxy CIDR: %s", part)
    return tuple(networks)


TRUSTED_PROXY_NETWORKS = _parse_trusted_proxy_networks(
    ",".join(
        value
        for value in (
            os.getenv("TRUSTED_PROXY_CIDRS", ""),
            os.getenv("TRUSTED_PROXIES", ""),
        )
        if value
    )
)


def _normalize_ip(value: Optional[str]) -> Optional[str]:
    raw_value = (value or "").strip()
    if not raw_value:
        return None
    try:
        return str(ip_address(raw_value))
    except ValueError:
        return None


def _ip_is_trusted(value: Optional[str], trusted_proxy_networks: tuple) -> bool:
    normalized = _normalize_ip(value)
    if normalized is None:
        return False
    parsed = ip_address(normalized)
    return any(parsed in network for network in trusted_proxy_networks)


def _header_value(headers, name: str) -> Optional[str]:
    if not headers:
        return None
    return headers.get(name) or headers.get(name.lower()) or headers.get(name.upper())


def _resolve_client_host(
    headers,
    fallback_host: Optional[str],
    trusted_proxy_networks: Optional[tuple] = None,
) -> str:
    fallback = _normalize_ip(fallback_host) or (fallback_host or "").strip() or "unknown"
    trusted_networks = TRUSTED_PROXY_NETWORKS if trusted_proxy_networks is None else trusted_proxy_networks
    if not trusted_networks or not _ip_is_trusted(fallback, trusted_networks):
        return fallback

    x_forwarded_for = _header_value(headers, "x-forwarded-for") or ""
    forwarded_hosts = [entry.strip() for entry in x_forwarded_for.split(",") if entry.strip()]
    for candidate in reversed(forwarded_hosts):
        normalized_candidate = _normalize_ip(candidate)
        if normalized_candidate and not _ip_is_trusted(normalized_candidate, trusted_networks):
            return normalized_candidate

    x_real_ip = _normalize_ip(_header_value(headers, "x-real-ip"))
    if x_real_ip:
        return x_real_ip

    return fallback


def _client_host(request: Request, trusted_proxy_networks: Optional[tuple] = None) -> str:
    fallback_host = request.client.host if request.client and request.client.host else None
    return _resolve_client_host(request.headers, fallback_host, trusted_proxy_networks)


def _clear_rate_limit_buckets() -> None:
    with _RATE_LIMIT_LOCK:
        _RATE_LIMIT_BUCKETS.clear()


def _evict_rate_limit_buckets(now: float) -> None:
    """Drop the least recently used buckets once past the TTL, or while full and idle.

    A bucket still counting attempts is never dropped: that would reset its limit.
    """
    stale_before = now - RATE_LIMIT_BUCKET_TTL_SECONDS
    while _RATE_LIMIT_BUCKETS:
        key, bucket = next(iter(_RATE_LIMIT_BUCKETS.items()))
        full = len(_RATE_LIMIT_BUCKETS) >= RATE_LIMIT_MAX_BUCKETS
        if bucket.last_access > stale_before and not (full and bucket.is_idle(now)):
            return
        del _RATE_LIMIT_BUCKETS[key]


def _rate_limit_allowed(
    key: str,
    limit_per_minute: int,
    *,
    now: Optional[float] = None,
    window_seconds: float = RATE_LIMIT_WINDOW_SECONDS,
) -> bool:
    """Sliding-window limiter; `limit_per_minute` is the cap per `window_seconds`."""
    if limit_per_minute <= 0:
        return True
    current_time = time.monotonic() if now is None else now
    cutoff = current_time - window_seconds
    with _RATE_LIMIT_LOCK:
        _evict_rate_limit_buckets(current_time)
        bucket = _RATE_LIMIT_BUCKETS.pop(key, None)
        if bucket is None:
            if len(_RATE_LIMIT_BUCKETS) >= RATE_LIMIT_MAX_BUCKETS:
                # Every tracked client is still active; refuse rather than forget one.
                return False
            bucket = _RateLimitBucket(window_seconds)
        _RATE_LIMIT_BUCKETS[key] = bucket
        bucket.last_access = current_time
        bucket.timestamps[:] = [entry for entry in bucket.timestamps if entry > cutoff]
        if len(bucket.timestamps) >= limit_per_minute:
            return False
        bucket.timestamps.append(current_time)
        return True


def _enforce_rate_limit(key: str, limit_per_minute: int) -> None:
    if not _rate_limit_allowed(key, limit_per_minute):
        # Imported here: analytics resolves client IPs through this module.
        from .analytics import note_rate_limit_trip

        note_rate_limit_trip(key)
        raise HTTPException(status_code=429, detail="Rate limit exceeded")


def _socket_rate_limited(handler):
    """Drop events from a connection that exceeds SOCKET_RATE_LIMIT_PER_SECOND.

    Not applied to file_op/blocks_op: those are ack-gated (one in flight per
    client), and silently dropping one would stall the sender.
    """

    @functools.wraps(handler)
    async def wrapper(sid, *args, **kwargs):
        if not _rate_limit_allowed(
            f"socket:{sid}",
            SOCKET_RATE_LIMIT_PER_SECOND,
            window_seconds=1.0,
        ):
            return None
        return await handler(sid, *args, **kwargs)

    return wrapper


def _enforce_auth_rate_limit(request: Request, action: str, identity: Optional[str] = None) -> None:
    host = _client_host(request)
    _enforce_rate_limit(f"auth:{action}:ip:{host}", AUTH_RATE_LIMIT_PER_MINUTE)
    if identity:
        _enforce_rate_limit(
            f"auth:{action}:identity:{identity.strip().lower()}",
            AUTH_RATE_LIMIT_PER_MINUTE,
        )


def _enforce_join_code_rate_limit(request: Request, user_id: Optional[int] = None) -> None:
    host = _client_host(request)
    _enforce_rate_limit(f"join-code:ip:{host}", JOIN_CODE_RATE_LIMIT_PER_MINUTE)
    if user_id is not None:
        _enforce_rate_limit(f"join-code:user:{user_id}", JOIN_CODE_RATE_LIMIT_PER_MINUTE)
