"""Serialize short records transactions between cooperating local writers."""

import errno
import fcntl
import os
import stat
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

WAIT_SECONDS = 5.0
POLL_SECONDS = 0.05


def _open_lock(path: Path) -> int:
    """Use exclusive creation to tolerate concurrent first opens on macOS."""
    flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
    for _ in range(16):
        try:
            return os.open(path, flags)
        except FileNotFoundError:
            pass
        try:
            return os.open(path, flags | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
    raise OSError(errno.ENOENT, "The records lock could not be opened")


@contextmanager
def records_transaction(
    notebook: Path,
    *,
    cancel: threading.Event | None = None,
    stop: threading.Event | None = None,
) -> Iterator[None]:
    """Hold a per-notebook advisory lock around reading and replacing records.

    Acquire only for the short read/modify/write phase, never Lean/provider work.
    The five-second acquisition budget is cancellable; it does not bound writes
    or fsync. Every transaction opens its own descriptor so separate services
    in one process also exclude each other. Closing releases the lock, including
    on process exit. Never unlink the lock: future writers must use its inode.

    This coordinates cooperating same-user writers on local filesystems with
    flock support. It does not defend against someone replacing the lock while
    a transaction is running. Readers remain lock-free and may see different
    generations of the separately replaced input map and records.
    """
    deadline = time.monotonic() + WAIT_SECONDS
    cancelled = cancel or threading.Event()
    if cancelled.is_set() or (stop is not None and stop.is_set()):
        raise OSError(errno.ECANCELED, "Saving results was cancelled")
    path = notebook.with_suffix(".glitnir.json")
    lock = path.with_name(f".{path.name}.lock")
    descriptor = _open_lock(lock)
    try:
        info = os.fstat(descriptor)
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != os.getuid()
            or info.st_nlink != 1
        ):
            raise ValueError("The records lock is not a user-owned regular file")
        while True:
            if cancelled.is_set() or (stop is not None and stop.is_set()):
                raise OSError(errno.ECANCELED, "Saving results was cancelled")
            if time.monotonic() >= deadline:
                raise OSError(
                    errno.EBUSY,
                    "Another Glitnir window is saving this notebook; try again",
                )
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                cancelled.wait(min(POLL_SECONDS, max(0.0, deadline - time.monotonic())))
        current = lock.stat(follow_symlinks=False)
        if (
            (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)
            or not stat.S_ISREG(current.st_mode)
            or current.st_uid != os.getuid()
            or current.st_nlink != 1
        ):
            raise ValueError("The records lock changed while waiting")
        if cancelled.is_set() or (stop is not None and stop.is_set()):
            raise OSError(errno.ECANCELED, "Saving results was cancelled")
        yield
    finally:
        os.close(descriptor)
