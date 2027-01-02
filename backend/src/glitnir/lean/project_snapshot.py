"""Bounded snapshots of project-checker inputs, linked to the artifact store.

A snapshot is a private directory tree for one check. Each toolchain file and
compiled input in it is a symbolic link to the immutable file in the artifact
store (`artifact_store`) whose name is the SHA-256 of the bytes hashed while
capturing: toolchain files in the shared toolchain namespace, the project's in
its own. The ``lean`` executable, which the loader locates its libraries from,
and the checked source are new private files. The project's sources and
configuration are hashed into the snapshot's identity and not kept. No snapshot
entry is a hard link.
"""

import dataclasses
import fcntl
import hashlib
import json
import os
import re
import stat
import tempfile
import threading
import time
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import ExitStack, closing, contextmanager, suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO, Callable, Iterator
from uuid import uuid4

from glitnir.lean import artifact_store, goal_resources
from glitnir.lean.artifact_store import ArtifactStore, StoreError
from glitnir.lean.artifacts import map_artifacts
from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.limits import check_seconds
from glitnir.lean.paths import is_relative_path, relative_path
from glitnir.lean.project import read_regular

# Snapshots link to stored files rather than copying them, and the store keeps
# its own size and free-space budget; a whole-Mathlib project with large
# dependency modules passes 8 GiB.
MAX_SNAPSHOT_BYTES = 32 * 1024**3
# Full Mathlib plus additional source packages can exceed 100,000 selected
# records even within the byte/traversal budgets. Keep metadata readers aligned.
MAX_SNAPSHOT_FILES = 150_000
# Source trees can contain many unselected documentation files. Traversal has
# its own bound; only selected inputs count against MAX_SNAPSHOT_FILES.
MAX_TRAVERSAL_ENTRIES = 500_000
# Parent handles are private to one capture; identities survive LRU eviction.
MAX_CAPTURE_OPEN_DIRECTORIES = 32
MAX_CAPTURE_DIRECTORIES = MAX_TRAVERSAL_ENTRIES
MAX_FILE_BYTES = 1024**3
PARALLEL_HASH_BYTES = 1024**2
#: Inputs up to this size are hashed and, when new, stored from one read.
BUFFERED_BYTES = 64 * 1024**2
# Checks, views and evidence runs share one slot; a refusal says nothing
# about the notebook.
SLOT_BUSY = "Another Lean run is in progress; retry when it finishes."
_MODULE = re.compile(r"[A-Za-z_][A-Za-z_0-9']*(?:\.[A-Za-z_][A-Za-z_0-9']*)*\Z")


class SnapshotError(ValueError):
    """The checker could not capture a bounded environment."""


class _CapturePaths:
    """Pin bounded input parents for one capture and verify their live bindings.

    Every component is opened without following links. Eviction retains its
    identity, and a final child-before-parent pass detects replacements hidden
    by still-open handles. Files are always opened and hashed afresh.
    """

    def __init__(self, deadline: float, cancel: threading.Event) -> None:
        """Own at most the directory-handle limit until ``close``."""
        self._deadline = deadline
        self._cancel = cancel
        self._next_pressure = 0.0
        self._fds: OrderedDict[Path, int] = OrderedDict()
        self._identities: dict[Path, tuple[int, int, int]] = {}

    def _check(self) -> None:
        if self._cancel.is_set():
            raise SnapshotError("Project check cancelled while preparing inputs.")
        now = time.monotonic()
        if now >= self._deadline:
            raise SnapshotError("Preparing the project snapshot timed out.")
        if (
            goal_resources.GOAL_DEADLINE.get() is not None
            and now >= self._next_pressure
        ):
            goal_resources.check_pressure()
            self._next_pressure = now + 0.25

    @staticmethod
    def _identity(info: os.stat_result) -> tuple[int, int, int]:
        return info.st_dev, info.st_ino, info.st_mode

    def directory(self, path: Path) -> int:
        """Open a no-follow parent once; reject replacements after eviction."""
        self._check()
        path = path.absolute()
        if path in self._fds:
            self._fds.move_to_end(path)
            return self._fds[path]
        missing = []
        ancestor = path
        while ancestor not in self._fds:
            self._check()
            missing.append(ancestor)
            if ancestor.parent == ancestor:
                break
            ancestor = ancestor.parent
        parent = self._fds.get(ancestor)
        if parent is not None:
            self._fds.move_to_end(ancestor)
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        for selected in reversed(missing):
            self._check()
            name = selected.anchor if parent is None else selected.name
            fd = os.open(name, flags, dir_fd=parent)
            try:
                identity = self._identity(os.fstat(fd))
                current = os.stat(name, dir_fd=parent, follow_symlinks=False)
                if identity != self._identity(
                    current
                ) or identity != self._identities.get(selected, identity):
                    raise SnapshotError("An input directory changed during capture.")
                if (
                    selected not in self._identities
                    and len(self._identities) >= MAX_CAPTURE_DIRECTORIES
                ):
                    raise SnapshotError(
                        "Snapshot capture exceeded its directory limit."
                    )
                self._identities[selected] = identity
                self._fds[selected] = fd
            except BaseException:
                os.close(fd)
                raise
            while len(self._fds) > MAX_CAPTURE_OPEN_DIRECTORIES:
                _, expired = self._fds.popitem(last=False)
                os.close(expired)
            parent = fd
        return self._fds[path]

    def open(self, path: Path) -> int:
        """Open a fresh leaf through its pinned parent without following links."""
        return os.open(
            path.name,
            os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW,
            dir_fd=self.directory(path.parent),
        )

    def verify(self) -> None:
        """Revalidate child bindings before their ancestors before publication."""
        for path, identity in reversed(list(self._identities.items())):
            self._check()
            parent = None if path.parent == path else self.directory(path.parent)
            current = os.stat(
                path.anchor if parent is None else path.name,
                dir_fd=parent,
                follow_symlinks=False,
            )
            if identity != self._identity(current):
                raise SnapshotError("An input directory changed during capture.")

    def close(self) -> None:
        """Release all owned handles after success, cancellation or failure."""
        while self._fds:
            _, fd = self._fds.popitem()
            os.close(fd)


#: What a caller waiting for a busy slot reports.
SLOT_WAITING = "Waiting for another Lean run to finish."
SLOT_WAIT_CANCELLED = "Waiting for another Lean run was cancelled."
SLOT_WAIT_TIMED_OUT = "Waiting for another Lean run timed out."
#: Seconds between attempts to take a busy slot while waiting for it.
_SLOT_POLL_SECONDS = 0.25


@dataclass
class _LeanJob:
    id: str
    kind: str
    source: Path
    stop: threading.Event | None
    detail: str
    running: bool = False

    def status(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "detail": self.detail,
            "file": self.source.name.encode("utf-8", "replace").decode(),
            "state": (
                "stopping"
                if self.stop is not None and self.stop.is_set()
                else "running" if self.running else "waiting"
            ),
            "can_stop": self.stop is not None and not self.stop.is_set(),
        }


_JOBS: dict[str, _LeanJob] = {}
_JOBS_LOCK = threading.Lock()


def lean_jobs() -> list[dict[str, Any]]:
    """List this process's running and waiting Lean jobs."""
    with _JOBS_LOCK:
        return [job.status() for job in _JOBS.values()]


def cancel_lean_job(identity: str) -> bool:
    """Request cancellation of exactly the listed job, if still present."""
    with _JOBS_LOCK:
        job = _JOBS.get(identity)
        if job is None or job.stop is None:
            return False
        job.stop.set()
        return True


@contextmanager
def _track_job(
    spec: tuple[str, Path] | None, stop: threading.Event | None, detail: str
) -> Iterator[_LeanJob | None]:
    if spec is None:
        yield None
        return
    job = _LeanJob(
        uuid4().hex, *spec, stop, detail[:300].encode("utf-8", "replace").decode()
    )
    with _JOBS_LOCK:
        _JOBS[job.id] = job
    try:
        yield job
    finally:
        with _JOBS_LOCK:
            del _JOBS[job.id]


def _slot_path() -> Path:
    return Path(tempfile.gettempdir()) / f"glitnir-project-check-{os.getuid()}.lock"


def _freshness_slot_path() -> Path:
    return Path(tempfile.gettempdir()) / f"glitnir-proof-freshness-{os.getuid()}.lock"


def _activity_path() -> Path:
    return _slot_path().with_suffix(".activity")


def _private_activity_file(fd: int) -> bool:
    info = os.fstat(fd)
    return (
        stat.S_ISREG(info.st_mode)
        and info.st_uid == os.getuid()
        and info.st_nlink == 1
        and not info.st_mode & 0o077
    )


def active_lean_job() -> dict[str, Any] | None:
    """Report the current published slot holder without touching the Lean lock."""
    try:
        fd = os.open(_activity_path(), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            if not _private_activity_file(fd):
                return None
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                job = json.loads(os.pread(fd, 4096, 0))
                kind, file = job["kind"], job["file"]
                if isinstance(kind, str) and isinstance(file, str):
                    return {
                        "kind": kind,
                        "detail": job.get("detail", ""),
                        "file": file.encode("utf-8", "replace").decode(),
                        "same_process": job["pid"] == os.getpid(),
                        "owner_pid": job["pid"],
                        "id": job.get("id"),
                        "can_stop": job.get("can_stop") is True,
                    }
        finally:
            os.close(fd)
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


@contextmanager
def _publish_lean_job(job: _LeanJob | None) -> Iterator[None]:
    """Publish advisory metadata while the execution slot is held."""
    fd = -1
    try:
        if job is not None:
            with suppress(OSError):
                fd = artifact_store.open_lock_file(_activity_path())
                if _private_activity_file(fd):
                    # Only the execution-slot owner writes here. Clear stale
                    # bytes before locking so they cannot be seen as a new job.
                    os.ftruncate(fd, 0)
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    payload = {**job.status(), "pid": os.getpid()}
                    os.pwrite(fd, json.dumps(payload, ensure_ascii=False).encode(), 0)
        yield
    finally:
        if fd >= 0:
            os.close(fd)


@contextmanager
def snapshot_slot(
    *,
    cancel: threading.Event | None = None,
    deadline: float | None = None,
    waiting: Callable[[], None] | None = None,
    job: tuple[str, Path] | None = None,
    job_detail: str = "",
    stop: threading.Event | None = None,
) -> Iterator[None]:
    """Serialize expensive checks across backend processes in this user temp area.

    Without `cancel`, a busy slot is refused at once with `SLOT_BUSY`. With it,
    the caller waits for the slot: `waiting` is called once if it is busy, and
    the wait ends when the slot is free, when `cancel` is set
    (`SLOT_WAIT_CANCELLED`) or at the `time.monotonic` `deadline`, by default
    the check time limit from now (`SLOT_WAIT_TIMED_OUT`).
    """
    fd = artifact_store.open_lock_file(_slot_path())
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            raise SnapshotError(
                "The project-check lock is not a user-owned regular file."
            )
        if deadline is None:
            deadline = time.monotonic() + check_seconds()
        with _track_job(job, stop, job_detail) as activity:
            told = False
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError as error:
                    if cancel is None:
                        raise SnapshotError(SLOT_BUSY) from error
                if not told and waiting is not None:
                    waiting()
                told = True
                if cancel.wait(
                    max(0.0, min(_SLOT_POLL_SECONDS, deadline - time.monotonic()))
                ):
                    raise SnapshotError(SLOT_WAIT_CANCELLED)
                if time.monotonic() >= deadline:
                    raise SnapshotError(SLOT_WAIT_TIMED_OUT)
            if activity is not None:
                with _JOBS_LOCK:
                    activity.running = True
            with _publish_lean_job(activity):
                yield
    finally:
        os.close(fd)


@contextmanager
def freshness_slot(*, cancel: threading.Event, deadline: float) -> Iterator[None]:
    """Limit input comparisons across previews without occupying the Lean slot."""
    fd = artifact_store.open_lock_file(_freshness_slot_path())
    try:
        if not _private_activity_file(fd):
            raise SnapshotError(
                "The proof freshness lock is not a private user-owned regular file."
            )
        while True:
            if cancel.is_set():
                raise SnapshotError("Proof input comparison cancelled.")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise SnapshotError("Proof input comparison timed out.")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                cancel.wait(min(_SLOT_POLL_SECONDS, remaining))
        yield
    finally:
        os.close(fd)


def _open_regular(path: Path) -> int:
    """Open through directory descriptors, refusing links in every component."""
    absolute = path.absolute()
    directory = os.open(absolute.anchor, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for component in absolute.parts[1:-1]:
            child = os.open(
                component,
                os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                dir_fd=directory,
            )
            os.close(directory)
            directory = child
        return os.open(
            absolute.name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=directory
        )
    finally:
        os.close(directory)


@contextmanager
def _open_input(
    source: Path, max_bytes: int, paths: _CapturePaths | None = None
) -> Iterator[tuple[BinaryIO, int]]:
    """Open a bounded regular input without following links; yield it and its mode."""
    fd = _open_regular(source) if paths is None else paths.open(source)
    with os.fdopen(fd, "rb") as incoming:
        info = os.fstat(incoming.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise SnapshotError("Snapshot input is not a regular file.")
        if info.st_size > max_bytes:
            raise SnapshotError("Snapshot file exceeds its byte limit.")
        yield incoming, info.st_mode


def _blocks(
    incoming: BinaryIO,
    max_bytes: int,
    cancel: threading.Event | None,
    deadline: float | None,
) -> Iterator[bytes]:
    """Read at most ``max_bytes``, checking cancellation and the deadline."""
    total = 0
    while True:
        if cancel is not None and cancel.is_set():
            raise SnapshotError("Project check cancelled while preparing inputs.")
        if deadline is not None and time.monotonic() >= deadline:
            raise SnapshotError("Preparing the project snapshot timed out.")
        block = incoming.read(min(1024 * 1024, max_bytes - total + 1))
        if not block:
            return
        total += len(block)
        if total > max_bytes:
            raise SnapshotError("Snapshot file exceeds its byte limit.")
        yield block


def copy_file(
    source: Path,
    target: Path,
    *,
    max_bytes: int,
    cancel: threading.Event | None = None,
    deadline: float | None = None,
    paths: _CapturePaths | None = None,
) -> str:
    """Copy a bounded regular descriptor into a new inode and hash copied bytes."""
    with _open_input(source, max_bytes, paths) as (incoming, mode):
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with target.open("xb") as output:
            for block in _blocks(incoming, max_bytes, cancel, deadline):
                output.write(block)
                digest.update(block)
        target.chmod(0o500 if mode & 0o111 else 0o400)
    return digest.hexdigest()


def _hash_file(
    source: Path,
    *,
    max_bytes: int,
    cancel: threading.Event | None = None,
    deadline: float | None = None,
    paths: _CapturePaths | None = None,
) -> tuple[str, int]:
    """Return the SHA-256 and size of a bounded regular file's bytes."""
    with _open_input(source, max_bytes, paths) as (incoming, _mode):
        digest = hashlib.sha256()
        size = 0
        for block in _blocks(incoming, max_bytes, cancel, deadline):
            digest.update(block)
            size += len(block)
    return digest.hexdigest(), size


def _hash_library(
    incoming: BinaryIO, size: int, cancel: threading.Event, deadline: float
) -> str:
    """Hash the already-open file within its reserved byte budget."""
    digest = hashlib.sha256()
    read = 0
    for block in _blocks(incoming, size, cancel, deadline):
        digest.update(block)
        read += len(block)
    if read != size:
        raise SnapshotError("Library size changed during proof comparison.")
    return digest.hexdigest()


class _LibraryHashes:
    """Overlap large library reads. Only the caller touches paths and records."""

    def __init__(self) -> None:
        self._pool = ThreadPoolExecutor(max_workers=2)
        self._pending: deque[tuple[ExitStack, Callable[[], None]]] = deque()

    def submit(
        self,
        source: Path,
        size: int,
        paths: _CapturePaths,
        cancel: threading.Event,
        deadline: float,
        publish: Callable[[BinaryIO, str], None],
    ) -> None:
        """Reserve one of four open files before submitting a read."""
        if len(self._pending) >= 4:
            self._collect()
        with ExitStack() as stack:
            incoming, _ = stack.enter_context(_open_input(source, size, paths))
            future = self._pool.submit(_hash_library, incoming, size, cancel, deadline)

            def collect() -> None:
                """Keep pressure checks live while waiting for a goal read."""
                if goal_resources.GOAL_DEADLINE.get() is not None:
                    try:
                        while not future.done():
                            wait([future], timeout=0.25)
                            paths._check()
                    finally:
                        # Keep this stream open on failure. close() separately
                        # joins the pool before releasing queued streams.
                        if not future.done():
                            wait([future])
                publish(incoming, future.result())

            self._pending.append((stack.pop_all(), collect))

    def _collect(self) -> None:
        """Publish the oldest result or propagate its exception."""
        stack, publish = self._pending.popleft()
        with stack:
            publish()

    def finish(self) -> None:
        """Join every read before sampling project artifacts."""
        while self._pending:
            self._collect()

    def close(self) -> None:
        """On error, stop queued work and join active reads before closing files."""
        self._pool.shutdown(wait=True, cancel_futures=True)
        with ExitStack() as cleanup:
            while self._pending:
                stack, _ = self._pending.popleft()
                cleanup.enter_context(stack)


def _store_file(
    source: Path,
    store: ArtifactStore,
    namespace: str,
    *,
    max_bytes: int,
    cancel: threading.Event | None = None,
    deadline: float | None = None,
    paths: _CapturePaths | None = None,
) -> tuple[str, int]:
    """Hash a bounded regular file and keep exactly those bytes in the store.

    Returns:
        The SHA-256 of the bytes read and their number. The stored file with
        that name holds exactly those bytes.
    """
    with _open_input(source, max_bytes, paths) as (incoming, _mode):
        digest = hashlib.sha256()
        kept: list[bytes] | None = []
        size = 0
        for block in _blocks(incoming, max_bytes, cancel, deadline):
            digest.update(block)
            size += len(block)
            if kept is not None and size <= BUFFERED_BYTES:
                kept.append(block)
            else:
                kept = None
    name = digest.hexdigest()
    if not store.contains(namespace, name, size):
        if kept is not None:
            store.add(namespace, name, kept)
        else:
            # A large input is read again rather than held in memory; the
            # store publishes those bytes only if they hash to the same name.
            with _open_input(source, max_bytes, paths) as (incoming, _mode):
                store.add(
                    namespace, name, _blocks(incoming, max_bytes, cancel, deadline)
                )
    return name, size


@contextmanager
def artifact_lease(scratch: Path) -> Iterator[ArtifactStore]:
    """Hold the user's artifact store for one check, or one in ``scratch``.

    The lease must stay open while any process may read the snapshot.
    """
    directory = artifact_store.store_directory()
    try:
        with artifact_store.lease(
            directory if directory is not None else scratch / "store"
        ) as store:
            yield store
    except StoreError as error:
        raise SnapshotError(str(error)) from error


def module_path(name: str) -> Path:
    """Map supported ordinary module names without accepting path syntax."""
    if not _MODULE.fullmatch(name):
        raise SnapshotError("This module name is not supported by the project checker.")
    return Path(*name.split("."))


@dataclass(frozen=True)
class ProjectSnapshot:
    """The exact files used by one isolated check, with a domain-separated identity.

    ``digests`` maps each captured file, relative to ``root``, to the SHA-256
    of its bytes. Entries under ``sources/`` and ``resolution-inputs/`` are
    hashed only and do not exist. Every other entry but ``toolchain/bin/lean``
    and ``Source.lean`` is a symbolic link to `stored` of its digest. ``stores``
    maps the first component of such entries to the store namespace holding
    their files; a sandbox reads exactly those directories.
    ``identity`` includes the observed source; ``environment_identity`` omits
    that source while retaining imported artifacts and other project inputs.
    """

    root: Path
    toolchain: Path
    artifacts: Path
    source: Path
    setup: dict[str, Any]
    identity: str
    bytes: int
    files: int
    digests: dict[str, str] = dataclasses.field(default_factory=dict)
    stores: dict[str, Path] = dataclasses.field(default_factory=dict)
    environment_identity: str = ""
    originals: dict[str, Path] = dataclasses.field(default_factory=dict)
    input_roots: dict[str, Path] = dataclasses.field(default_factory=dict)

    def stored(self, relative: str, digest: str) -> Path | None:
        """Return the stored file the entry ``relative`` with ``digest`` links to."""
        namespace = self.stores.get(relative.split("/", 1)[0])
        if namespace is None:
            return None
        return namespace / digest[:2] / digest


def capture(
    destination: Path,
    source: Path,
    setup: dict[str, Any],
    toolchain: Path,
    project: Path | None,
    cancel: threading.Event,
    *,
    configuration: dict[str, str | None] | None = None,
    text: str | None = None,
    store: ArtifactStore | None = None,
    deadline: float | None = None,
    library_cache: Path | None = None,
) -> ProjectSnapshot:
    """Capture inputs before any project elaborator may execute.

    Each input is hashed and linked to its stored file in ``store``, a lease
    the caller holds for as long as the snapshot is used. Without one, the
    snapshot gets a private store under ``destination``, never pruned, since
    the snapshot is used after this returns. ``deadline`` is an optional
    monotonic deadline shared with a caller's other observation phases.
    """
    try:
        if store is None:
            with artifact_store.lease(destination / "store", prune=False) as private:
                return _capture(
                    destination,
                    source,
                    setup,
                    toolchain,
                    project,
                    cancel,
                    configuration,
                    text,
                    private,
                    deadline,
                    library_cache,
                )
        return _capture(
            destination,
            source,
            setup,
            toolchain,
            project,
            cancel,
            configuration,
            text,
            store,
            deadline,
            library_cache,
        )
    except StoreError as error:
        raise SnapshotError(str(error)) from error


def _capture(
    destination: Path,
    source: Path,
    setup: dict[str, Any],
    toolchain: Path,
    project: Path | None,
    cancel: threading.Event,
    configuration: dict[str, str | None] | None,
    text: str | None,
    store: ArtifactStore,
    request_deadline: float | None,
    library_cache: Path | None,
) -> ProjectSnapshot:
    """Capture into ``destination``, linking every input to ``store``."""
    started = time.monotonic()
    # Copying a whole-Mathlib project takes minutes; share the check's limit.
    deadline = started + check_seconds()
    if request_deadline is not None:
        deadline = min(deadline, request_deadline)
    with ExitStack() as stack:
        paths = stack.enter_context(closing(_CapturePaths(deadline, cancel)))
        # Goals share the bounded hash workers with proof observation, but
        # always construct a fresh library tree under their private snapshot.
        goal = project is None and goal_resources.GOAL_DEADLINE.get() is not None
        if goal and library_cache is not None:
            raise SnapshotError("Standalone goals require a fresh library tree.")
        hashes = (
            stack.enter_context(closing(_LibraryHashes()))
            if library_cache is not None or goal
            else None
        )
        snapshot = _capture_inputs(
            destination,
            source,
            setup,
            toolchain,
            project,
            cancel,
            configuration,
            text,
            store,
            deadline,
            paths,
            library_cache,
            goal=goal,
            hashes=hashes,
        )
        paths.verify()
        assert isinstance(snapshot, ProjectSnapshot)
        return snapshot


def observation_identity(
    destination: Path,
    source: Path,
    setup: dict[str, Any],
    toolchain: Path,
    project: Path,
    cancel: threading.Event,
    *,
    configuration: dict[str, str | None],
    text: str,
    deadline: float,
) -> str:
    """Resample all inputs without storing files or creating a runnable tree."""
    deadline = min(deadline, time.monotonic() + check_seconds())
    with (
        closing(_CapturePaths(deadline, cancel)) as paths,
        closing(_LibraryHashes()) as hashes,
    ):
        identity = _capture_inputs(
            destination,
            source,
            setup,
            toolchain,
            project,
            cancel,
            configuration,
            text,
            None,
            deadline,
            paths,
            hashes=hashes,
        )
        paths.verify()
        assert isinstance(identity, str)
        return identity


def _matching_libraries(
    cache: Path, links: dict[str, Path], cancel: threading.Event, deadline: float
) -> bool:
    """Require the exact tree of links to this lease's validated toolchain blobs."""
    directories = set()
    for name in links:
        parent = os.path.dirname(name)
        while parent and parent not in directories:
            directories.add(parent)
            parent = os.path.dirname(parent)
    pending = [""]
    found = 0
    while pending:
        parent = pending.pop()
        with os.scandir(cache / parent) as entries:
            for entry in entries:
                if cancel.is_set() or time.monotonic() >= deadline:
                    raise SnapshotError(
                        "Proof library comparison cancelled or timed out."
                    )
                name = os.path.join(parent, entry.name)
                if entry.is_dir(follow_symlinks=False) and name in directories:
                    pending.append(name)
                elif (
                    entry.is_symlink()
                    and name in links
                    and os.readlink(entry.path) == str(links[name])
                ):
                    found += 1
                else:
                    return False
    return found == len(links)


def _capture_inputs(
    destination: Path,
    source: Path,
    setup: dict[str, Any],
    toolchain: Path,
    project: Path | None,
    cancel: threading.Event,
    configuration: dict[str, str | None] | None,
    text: str | None,
    store: ArtifactStore | None,
    deadline: float,
    paths: _CapturePaths,
    library_cache: Path | None = None,
    *,
    goal: bool = False,
    hashes: _LibraryHashes | None = None,
) -> ProjectSnapshot | str:
    """Capture inputs, or only their observation identity if store is None."""
    frozen = destination / "inputs"
    if store is not None:
        frozen.mkdir()
    namespaces = {
        "toolchain": artifact_store.TOOLCHAIN,
        "artifacts": (
            artifact_store.TOOLCHAIN
            if project is None
            else artifact_store.project_namespace(project)
        ),
    }
    namespaces["native"] = namespaces["artifacts"]
    # A linked lib root needs full resolution of each target. Only ordinary
    # directories can use the pinned, no-follow parent walk.
    pinned_libraries = hashes is not None and not (toolchain / "lib").is_symlink()
    library_links: dict[str, Path] = {}
    copied_toolchain = frozen / "toolchain"
    artifacts = frozen / "artifacts"
    if store is not None:
        artifacts.mkdir()
    records: dict[str, str] = {}
    originals: dict[str, Path] = {}
    total = 0
    budget = (
        min(MAX_SNAPSHOT_BYTES, goal_resources.SNAPSHOT_BYTES)
        if goal
        else MAX_SNAPSHOT_BYTES
    )
    library_dirs: set[Path] = set()

    def link(target: Path, blob: Path, library: bool) -> None:
        """Publish on the owner thread, deferring only reusable tree links."""
        if library and library_cache is not None:
            library_links[str(relative_path(target, copied_toolchain / "lib"))] = blob
            return
        parent = target.parent
        if not goal or not library or parent not in library_dirs:
            parent.mkdir(parents=True, exist_ok=True)
            if goal and library:
                library_dirs.add(parent)
        target.symlink_to(blob)

    def copy(
        original: Path,
        target: Path,
        *,
        kept: str = "stored",
        selected: Path | None = None,
        toolchain_library: bool = False,
    ) -> None:
        """Link ``target`` to the stored bytes of ``original``.

        ``kept`` is ``"private"`` to copy them instead, or ``"hashed"`` to
        only record their digest under ``target``'s name.
        """
        nonlocal total
        roots = (toolchain,) if project is None else (toolchain, project)
        info = None
        if pinned_libraries and toolchain_library:
            # These names come from scandir under the toolchain. Pin every
            # parent without following links and open the leaf with O_NOFOLLOW.
            # Only a link itself requires a full target resolution.
            if ".." in original.parts or not is_relative_path(original, toolchain):
                raise SnapshotError(
                    "A toolchain library points outside its installation."
                )
            info = os.stat(
                original.name,
                dir_fd=paths.directory(original.parent),
                follow_symlinks=False,
            )
            if stat.S_ISLNK(info.st_mode):
                info = None
        resolved = original.resolve() if info is None else original
        if toolchain_library:
            if info is None and not is_relative_path(resolved, toolchain):
                raise SnapshotError(
                    "A toolchain library points outside its installation."
                )
            selected, original = original, resolved
        elif not any(is_relative_path(resolved, root) for root in roots):
            raise SnapshotError(
                "Snapshot input escaped the selected project/toolchain."
            )
        if len(records) >= MAX_SNAPSHOT_FILES:
            raise SnapshotError("Project snapshot exceeds its file-count limit.")
        # Name the aggregate limit when it is the one reached; reading below
        # still enforces both limits on the bytes actually read.
        expected_size = (info if info is not None else original.stat()).st_size
        if goal and total + expected_size > goal_resources.SNAPSHOT_BYTES:
            raise goal_resources.ResourceLimit(
                "Standalone toolchain snapshot exceeds its budget."
            )
        if total + expected_size > MAX_SNAPSHOT_BYTES:
            raise SnapshotError(
                "Project snapshot exceeds its byte limit "
                f"({MAX_SNAPSHOT_BYTES // 1024**3} GiB)."
            )
        limit = min(MAX_FILE_BYTES, budget - total)
        relative = str(relative_path(target, frozen))
        if (
            hashes is not None
            and toolchain_library
            and PARALLEL_HASH_BYTES <= expected_size <= limit
        ):
            # Reserve both limits immediately. finish() replaces this placeholder
            # with a digest only after reading exactly the reserved bytes.
            def publish(incoming: BinaryIO, digest: str) -> None:
                if store is not None:
                    # Only the owner thread touches the lease. On a cold miss
                    # add() rehashes the same open stream before publication.
                    namespace = artifact_store.TOOLCHAIN
                    if not store.contains(namespace, digest, expected_size):
                        incoming.seek(0)
                        store.add(
                            namespace,
                            digest,
                            _blocks(incoming, expected_size, cancel, deadline),
                        )
                    link(target, store.path(namespace, digest), library=True)
                records[relative] = digest

            hashes.submit(original, expected_size, paths, cancel, deadline, publish)
            size = expected_size
            digest = ""
        elif kept == "private" and store is not None:
            digest = copy_file(
                original,
                target,
                max_bytes=limit,
                cancel=cancel,
                deadline=deadline,
                paths=paths,
            )
            size = target.stat().st_size
        elif kept == "hashed" or store is None:
            digest, size = _hash_file(
                original,
                max_bytes=limit,
                cancel=cancel,
                deadline=deadline,
                paths=paths,
            )
        else:
            namespace = namespaces[relative.split("/", 1)[0]]
            digest, size = _store_file(
                original,
                store,
                namespace,
                max_bytes=limit,
                cancel=cancel,
                deadline=deadline,
                paths=paths,
            )
            link(target, store.path(namespace, digest), toolchain_library)
        total += size
        records[relative] = digest
        originals[relative] = selected if selected is not None else original

    for name, expected in (configuration or {}).items():
        relative = Path(name)
        if project is None or relative.is_absolute() or ".." in relative.parts:
            raise SnapshotError("Invalid prepared configuration path.")
        original = project / relative
        if not is_relative_path(original.resolve(), project):
            raise SnapshotError("Prepared configuration escaped the project.")
        target = frozen / "resolution-inputs" / relative
        if expected is None:
            try:
                read_regular(original)
            except FileNotFoundError:
                records[str(target.relative_to(frozen))] = "absent"
                originals[str(target.relative_to(frozen))] = original
            else:
                raise SnapshotError(
                    "Prepared package inputs changed; retry inspection."
                )
        else:
            copy(original, target, kept="hashed")
            if records[str(target.relative_to(frozen))] != expected:
                raise SnapshotError(
                    "Prepared package inputs changed; retry inspection."
                )

    # Selected installed Lean is trusted code. Stored files identify it and
    # prevent project/source mutations from changing what later processes load.
    # The loader finds Lean's libraries relative to the executable's real path,
    # so the executable itself is a private copy.
    for executable in ("lean",):
        copy(
            toolchain / "bin" / executable,
            copied_toolchain / "bin" / executable,
            kept="private",
        )
    for original in _walk_files(toolchain / "lib", cancel, deadline):
        if original.suffix in (".a", ".ilean", ".tbd"):
            continue
        copy(
            original,
            copied_toolchain / relative_path(original, toolchain),
            toolchain_library=True,
        )
    if hashes is not None:
        hashes.finish()
    if library_cache is not None and library_links:
        library_root = copied_toolchain / "lib"
        if os.path.lexists(library_cache):
            # Reject extra entries, including directories and links outside the store.
            if stat.S_ISDIR(library_cache.lstat().st_mode) and _matching_libraries(
                library_cache, library_links, cancel, deadline
            ):
                library_cache.rename(library_root)
            else:
                library_cache.rename(destination / "discarded-libraries")
        if not library_root.exists():
            for name, blob in library_links.items():
                if cancel.is_set() or time.monotonic() >= deadline:
                    raise SnapshotError(
                        "Proof library preparation cancelled or timed out."
                    )
                target = library_root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.symlink_to(blob)
    rewritten = json.loads(json.dumps(setup))
    for module, artifact_paths in setup["importArts"].items():
        if (
            (toolchain / "lib/lean" / module_path(module))
            .with_suffix(".olean")
            .exists()
        ):
            raise SnapshotError(
                "A project artifact shadows a trusted toolchain module."
            )
        base = artifacts / module_path(module)

        def captured(name: str, suffix: str) -> str:
            original = Path(name)
            if not original.is_absolute():
                if project is None:
                    raise SnapshotError("Relative artifact without a project.")
                original = project / original
            target = Path(str(base) + suffix)
            copy(original.resolve(), target, selected=original)
            return str(target)

        rewritten["importArts"][module] = map_artifacts(artifact_paths, captured)
    for field in ("plugins", "dynlibs"):
        rewritten[field] = []
        for index, item in enumerate(setup[field]):
            name = item["path"] if isinstance(item, dict) else item
            original = Path(name)
            if not original.is_absolute():
                if project is None:
                    raise SnapshotError("Relative plugin without a project.")
                original = project / original
            target = frozen / "native" / field / str(index) / original.name
            copy(original.resolve(), target, selected=original)
            rewritten[field].append(
                {**item, "path": str(target)} if isinstance(item, dict) else str(target)
            )
    if project is not None:
        for original in _walk_files(project, cancel, deadline):
            if original.suffix == ".lean" or original.name in (
                "lakefile.toml",
                "lean-toolchain",
                "lake-manifest.json",
            ):
                copy(
                    original,
                    frozen / "sources" / original.relative_to(project),
                    kept="hashed",
                )
    if len(records) >= MAX_SNAPSHOT_FILES:
        raise SnapshotError("Project snapshot exceeds its file-count limit.")
    saved = frozen / "Source.lean"
    # The preview and checker both use LF-normalized UTF-8 source.
    if text is None:
        text = read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
    source_size = len(text.encode())
    if goal and total + source_size > goal_resources.SNAPSHOT_BYTES:
        raise goal_resources.ResourceLimit(
            "Standalone toolchain snapshot exceeds its budget."
        )
    if total + source_size > MAX_SNAPSHOT_BYTES:
        raise SnapshotError("Project snapshot exceeds its byte limit.")
    if store is not None:
        saved.write_text(text)
        saved.chmod(0o400)
        total += saved.stat().st_size
        records["Source.lean"] = hashlib.sha256(saved.read_bytes()).hexdigest()
    # Snapshot paths are fresh for each run; canonical identities use relative paths.
    encoded = json.dumps(rewritten, sort_keys=True).replace(str(frozen), "$SNAPSHOT")
    observed_source_records = {"Source.lean"}
    if project is not None:
        observed_source_records.add(
            str(Path("sources") / source.resolve().relative_to(project.resolve()))
        )
    environment_records = {
        name: digest
        for name, digest in records.items()
        if name not in observed_source_records
    }
    environment_identity = hashlib.sha256(
        b"glitnir.observation-environment/v1\0"
        + encoded.encode()
        + json.dumps(environment_records, sort_keys=True).encode()
    ).hexdigest()
    if store is None:
        return environment_identity
    identity = hashlib.sha256(
        b"glitnir.project-environment/v1\0"
        + encoded.encode()
        + json.dumps(records, sort_keys=True).encode()
    ).hexdigest()
    return ProjectSnapshot(
        frozen,
        copied_toolchain,
        artifacts,
        saved,
        rewritten,
        identity,
        total,
        len(records),
        dict(records),
        {section: store.namespace(name) for section, name in namespaces.items()},
        environment_identity=environment_identity,
        originals=originals,
        input_roots={
            "toolchain": toolchain,
            **({"project": project} if project is not None else {}),
        },
    )


def _walk_files(root: Path, cancel: threading.Event, deadline: float) -> Iterator[Path]:
    """Bound directory traversal too, including files not selected for copying."""
    pending = [root]
    visited = 0
    while pending:
        with os.scandir(pending.pop()) as entries:
            for entry in entries:
                visited += 1
                if visited > MAX_TRAVERSAL_ENTRIES:
                    raise SnapshotError(
                        "Project snapshot traversal exceeds its file limit."
                    )
                if cancel.is_set():
                    raise SnapshotError(
                        "Project check cancelled while preparing inputs."
                    )
                if time.monotonic() >= deadline:
                    raise SnapshotError("Preparing the project snapshot timed out.")
                if entry.is_dir(follow_symlinks=False):
                    ignored = entry.name in (
                        ".git",
                        ".venv",
                        "node_modules",
                        "__pycache__",
                    )
                    # Compiled inputs come from Lake's exact artifact map.
                    lake_build = (
                        entry.name == "build"
                        and Path(entry.path).parent.name == ".lake"
                    )
                    if not ignored and not lake_build:
                        pending.append(Path(entry.path))
                else:
                    yield Path(entry.path)
