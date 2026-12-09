import asyncio

import pytest

from server.keyed_locks import KeyedLocks


def test_lock_is_dropped_once_idle():
    locks = KeyedLocks()

    async def scenario():
        async with locks.hold(1):
            assert 1 in locks
        assert 1 not in locks

    asyncio.run(scenario())


def test_holder_from_a_deleted_id_still_excludes_work_on_the_reused_id():
    # Ids are reused after deletion; an operation queued on the old file must
    # still serialize with work on the new one.
    locks = KeyedLocks()
    order = []

    async def old_operation(started):
        async with locks.hold(7):
            started.set()
            await asyncio.sleep(0.01)
            order.append("old-done")

    async def new_operation():
        async with locks.hold(7):
            order.append("new-start")

    async def scenario():
        started = asyncio.Event()
        old = asyncio.create_task(old_operation(started))
        await started.wait()
        await asyncio.gather(new_operation(), old)

    asyncio.run(scenario())
    assert order == ["old-done", "new-start"]
    assert 7 not in locks


def test_cancelled_waiter_does_not_leak_its_entry():
    locks = KeyedLocks()

    async def scenario():
        await locks.acquire("doc")
        waiter = asyncio.create_task(locks.acquire("doc"))
        await asyncio.sleep(0)
        assert locks.holders("doc") == 2
        waiter.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiter
        assert locks.holders("doc") == 1
        locks.release("doc")
        assert "doc" not in locks

    asyncio.run(scenario())
