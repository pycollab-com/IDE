import asyncio
import datetime as dt

from .clock import utcnow
import logging
import time


logger = logging.getLogger("pycollab.realtime")


class KeyedBroadcastCoalescer:
    """Limit high-frequency broadcasts to one trailing update per interval and key."""

    def __init__(self, interval_seconds: float = 0.1):
        self.interval_seconds = max(0.0, interval_seconds)
        self._callbacks = {}
        self._dirty = set()
        self._tasks = {}

    def schedule(self, key, callback):
        self._callbacks[key] = callback
        self._dirty.add(key)
        task = self._tasks.get(key)
        if task and not task.done():
            return task

        task = asyncio.create_task(self._run(key))
        self._tasks[key] = task
        return task

    async def _run(self, key):
        current_task = asyncio.current_task()
        try:
            while key in self._dirty:
                await asyncio.sleep(self.interval_seconds)
                self._dirty.discard(key)
                callback = self._callbacks.get(key)
                if not callback:
                    return
                try:
                    result = callback()
                    if asyncio.iscoroutine(result):
                        await result
                except Exception:
                    # A later update may already be dirty; keep the worker alive
                    # so that update is not lost after a transient emit failure.
                    logger.exception("Coalesced broadcast failed for key %r", key)
        except asyncio.CancelledError:
            return
        finally:
            # cancel() may be followed immediately by schedule(). Only the
            # currently registered worker may clean up the key's new state.
            if self._tasks.get(key) is current_task:
                self._dirty.discard(key)
                self._callbacks.pop(key, None)
                self._tasks.pop(key, None)

    def cancel(self, key) -> None:
        self._dirty.discard(key)
        self._callbacks.pop(key, None)
        task = self._tasks.pop(key, None)
        if task:
            task.cancel()


class PresenceManager:
    def __init__(self, stale_seconds: int = 35):
        self.stale_seconds = stale_seconds
        self.state = {}

    def connect(self, user_id: int, sid: str, now: dt.datetime | None = None) -> bool:
        now = now or utcnow()
        entry = self.state.setdefault(
            user_id,
            {"sids": set(), "last_seen_at": now, "status": "offline"},
        )
        entry["sids"].add(sid)
        entry["last_seen_at"] = now
        changed = entry["status"] != "online"
        entry["status"] = "online"
        return changed

    def heartbeat(self, user_id: int, now: dt.datetime | None = None) -> bool:
        now = now or utcnow()
        entry = self.state.setdefault(
            user_id,
            {"sids": set(), "last_seen_at": now, "status": "offline"},
        )
        entry["last_seen_at"] = now
        changed = entry["status"] != "online"
        entry["status"] = "online"
        return changed

    def disconnect(self, user_id: int, sid: str, now: dt.datetime | None = None) -> bool:
        now = now or utcnow()
        entry = self.state.get(user_id)
        if not entry:
            return False
        entry["sids"].discard(sid)
        entry["last_seen_at"] = now
        if entry["sids"]:
            return False
        changed = entry["status"] != "offline"
        entry["status"] = "offline"
        return changed

    def reap_stale(self, now: dt.datetime | None = None) -> list[int]:
        now = now or utcnow()
        changed = []
        for user_id, entry in self.state.items():
            if entry["status"] != "online":
                continue
            if (now - entry["last_seen_at"]).total_seconds() > self.stale_seconds:
                entry["status"] = "offline"
                changed.append(user_id)
        forgotten = [
            user_id
            for user_id, entry in self.state.items()
            if not entry["sids"]
            and entry["status"] == "offline"
            and (now - entry["last_seen_at"]).total_seconds() > self.stale_seconds
        ]
        for user_id in forgotten:
            self.state.pop(user_id, None)
        return changed

    def get(self, user_id: int):
        return self.state.get(user_id)


class TypingManager:
    def __init__(self, throttle_seconds: float = 1.0, timeout_seconds: float = 4.0):
        self.throttle_seconds = throttle_seconds
        self.timeout_seconds = timeout_seconds
        self.last_emit = {}
        self.timeout_tasks = {}

    def should_emit(self, user_id: int, conversation_id: str, now: float | None = None) -> bool:
        if now is None:
            now = time.monotonic()
        key = (user_id, conversation_id)
        last = self.last_emit.get(key)
        return last is None or (now - last) >= self.throttle_seconds

    def mark_emit(self, user_id: int, conversation_id: str, now: float | None = None) -> None:
        if now is None:
            now = time.monotonic()
        self.last_emit[(user_id, conversation_id)] = now

    async def schedule_timeout(self, user_id: int, conversation_id: str, emit_stop):
        key = (user_id, conversation_id)
        existing = self.timeout_tasks.get(key)
        if existing:
            existing.cancel()

        async def _task():
            try:
                await asyncio.sleep(self.timeout_seconds)
                result = emit_stop()
                if asyncio.iscoroutine(result):
                    await result
            except asyncio.CancelledError:
                return
            finally:
                # A cancelled task finishes after its replacement is registered;
                # only the registered task may clear the slot.
                if self.timeout_tasks.get(key) is task:
                    self.timeout_tasks.pop(key, None)
                    self.last_emit.pop(key, None)

        task = asyncio.create_task(_task())
        self.timeout_tasks[key] = task
        return task

    def cancel_timeout(self, user_id: int, conversation_id: str) -> None:
        key = (user_id, conversation_id)
        task = self.timeout_tasks.pop(key, None)
        if task:
            task.cancel()
