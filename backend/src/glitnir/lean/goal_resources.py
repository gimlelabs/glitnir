"""Private standalone job admission and macOS memory pressure checks."""

import ctypes
import fcntl
import os
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

GOAL_DEADLINE: ContextVar[float | None] = ContextVar("goal_deadline", default=None)
MEMORY_BYTES = 8 * 1024**3
SNAPSHOT_BYTES = 4 * 1024**3


class ResourceLimit(ValueError):
    """Resource exhaustion or missing accounting cannot reject a proof."""


class Busy(ValueError):
    """Another verifier already holds this account's job slot."""


@contextmanager
def job_slot(root: Path) -> Iterator[None]:
    """Lock the private store directory across all scratch paths and scopes."""
    root.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if root.resolve() != root or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError("Unsafe local goal directory.")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise Busy("Another standalone goal check is running.") from error
        yield
    finally:
        os.close(fd)


def _pressure_level() -> int:
    """Read Darwin's dispatch memory pressure level without spawning a child."""
    if sys.platform != "darwin":
        raise ResourceLimit("macOS memory pressure unavailable.")
    value = ctypes.c_uint32()
    size = ctypes.c_size_t(ctypes.sizeof(value))
    try:
        read = ctypes.CDLL(None).sysctlbyname
    except (AttributeError, OSError) as exc:
        raise ResourceLimit("Missing macOS memory pressure API.") from exc
    read.argtypes = [
        ctypes.c_char_p,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_size_t),
        ctypes.c_void_p,
        ctypes.c_size_t,
    ]
    read.restype = ctypes.c_int
    if read(
        b"kern.memorystatus_vm_pressure_level",
        ctypes.byref(value),
        ctypes.byref(size),
        None,
        0,
    ) != 0 or size.value != ctypes.sizeof(value):
        raise ResourceLimit("Cannot read macOS memory pressure.")
    return value.value


def check_pressure() -> None:
    """Only DISPATCH_MEMORYPRESSURE_NORMAL and WARN allow a job to continue."""
    level = _pressure_level()
    if level == 4:
        raise ResourceLimit(
            "Critical macOS memory pressure. Retry when pressure falls."
        )
    if level not in (1, 2):
        raise ResourceLimit("Unknown macOS memory pressure.")
