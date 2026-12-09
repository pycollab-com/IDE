import asyncio
from contextlib import asynccontextmanager
from typing import Dict, Hashable, List


class KeyedLocks:
    """One asyncio lock per key, kept only while someone holds or waits on it.

    Keys (file and document ids) can be reused after a deletion, so an operation
    still queued on a deleted id must keep excluding new work on the reused id.
    Reference counting gives that guarantee without keeping a lock for every id
    ever touched.
    """

    def __init__(self) -> None:
        self._entries: Dict[Hashable, List] = {}  # key -> [lock, holders + waiters]

    async def acquire(self, key: Hashable) -> None:
        entry = self._entries.setdefault(key, [asyncio.Lock(), 0])
        entry[1] += 1
        try:
            await entry[0].acquire()
        except BaseException:
            self._forget(key, entry)
            raise

    def release(self, key: Hashable) -> None:
        entry = self._entries[key]
        entry[0].release()
        self._forget(key, entry)

    @asynccontextmanager
    async def hold(self, key: Hashable):
        await self.acquire(key)
        try:
            yield
        finally:
            self.release(key)

    def holders(self, key: Hashable) -> int:
        """Tasks holding or waiting for `key`."""
        entry = self._entries.get(key)
        return entry[1] if entry else 0

    def clear(self) -> None:
        self._entries.clear()

    def __contains__(self, key: Hashable) -> bool:
        return key in self._entries

    def _forget(self, key: Hashable, entry: List) -> None:
        entry[1] -= 1
        if entry[1] == 0 and self._entries.get(key) is entry:
            del self._entries[key]
