"""Bounded, cancellable fingerprint work for nonblocking notebook reads."""

import os
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from glitnir.lean.checked_inputs import manifest_path
from glitnir.notebook.check_records import records_path
from glitnir.preview.snapshot import Fingerprints, FreshnessSummary

MAX_TARGETS = 4
# Age only rejects a completion; it never establishes an input match.
DELIVERY_SECONDS = 2.0
CHECKING = "Checking freshness in the background."


def _stamp(path: Path) -> tuple[object, ...]:
    """Use local metadata only to reject replaced source/sidecar generations."""
    try:
        info = os.lstat(path)
    except OSError as error:
        return (type(error).__name__, error.errno)
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
        info.st_nlink,
    )


def _key(path: Path, text: str) -> tuple[object, ...]:
    return (
        path,
        text,
        *(_stamp(p) for p in (path, records_path(path), manifest_path(path))),
    )


@dataclass
class _Job:
    """One queued or completed generation, owned by the manager lock."""

    path: Path
    text: str
    key: tuple[object, ...]
    imports: frozenset[tuple[str, ...]]
    cancel: threading.Event = field(default_factory=threading.Event)
    result: Fingerprints | None = None
    summary: FreshnessSummary | None = None
    finished: float | None = None
    finished_wall: float | None = None


class BackgroundFreshness:
    """One worker and at most four targets; completed samples are delivered once."""

    def __init__(self) -> None:
        """Start idle without reading inputs or starting threads."""
        self._lock = threading.Lock()
        self._jobs: OrderedDict[Path, _Job] = OrderedDict()
        self._worker: threading.Thread | None = None
        self._closed = False

    def take(
        self, path: Path, text: str
    ) -> tuple[Fingerprints | None, FreshnessSummary] | None:
        """Consume a recent matching completion; never reuse an old Current sample."""
        key = _key(path, text)
        with self._lock:
            job = self._jobs.get(path)
            if job is None or self._closed:
                return None
            expired = False
            if job.finished is not None:
                expired = (
                    job.finished_wall is None
                    or not 0 <= time.monotonic() - job.finished <= DELIVERY_SECONDS
                    or not 0 <= time.time() - job.finished_wall <= DELIVERY_SECONDS
                )
            if job.key != key or expired:
                job.cancel.set()
                del self._jobs[path]
                return None
            if job.summary is None:
                return None
            del self._jobs[path]
            return job.result, job.summary.copy()

    def schedule(self, path: Path, text: str, imports: set[tuple[str, ...]]) -> None:
        """Coalesce pending polls and replace only a superseded target's work."""
        key, requested = _key(path, text), frozenset(imports)
        with self._lock:
            if self._closed:
                return
            old = self._jobs.get(path)
            if old is not None and old.key == key and old.imports == requested:
                return
            if old is not None:
                old.cancel.set()
                del self._jobs[path]
            while len(self._jobs) >= MAX_TARGETS:
                _, expired = self._jobs.popitem(last=False)
                expired.cancel.set()
            self._jobs[path] = _Job(path, text, key, requested)
            if self._worker is None:
                self._worker = threading.Thread(
                    target=self._work, name="glitnir-freshness", daemon=True
                )
                try:
                    self._worker.start()
                except RuntimeError as error:
                    self._worker = None
                    job = self._jobs[path]
                    job.finished = time.monotonic()
                    job.finished_wall = time.time()
                    job.summary = {
                        "status": "unavailable",
                        "message": f"Freshness comparison could not start: {error}",
                    }

    def _work(self) -> None:
        """Compute fingerprints only; never invoke rendering or provider callbacks."""
        while True:
            with self._lock:
                job = next((j for j in self._jobs.values() if j.summary is None), None)
                if self._closed or job is None:
                    self._worker = None
                    return
            result = None
            summary: FreshnessSummary
            try:
                result = Fingerprints(job.path, job.text, cancel=job.cancel)
                for imports in sorted(job.imports):
                    result.environment(imports)
                result.freeze()
                summary = {
                    "status": "compared",
                    "message": "Freshness comparison completed.",
                    "compared_at": datetime.now(timezone.utc).isoformat(),
                }
            except Exception as error:
                result = None
                summary = {
                    "status": "unavailable",
                    "message": f"Freshness could not be verified: {error}",
                }
            with self._lock:
                if (
                    not self._closed
                    and not job.cancel.is_set()
                    and self._jobs.get(job.path) is job
                ):
                    job.result, job.summary = result, summary
                    job.finished = time.monotonic()
                    job.finished_wall = time.time()

    def wait(self, timeout: float) -> None:
        """Join outside the manager lock so cancellation/publication can finish."""
        with self._lock:
            worker = self._worker
        if worker is not None:
            worker.join(timeout=max(0.0, timeout))

    def close(self, deadline: float) -> None:
        """Cancel every generation and wait only within the service close budget."""
        with self._lock:
            self._closed = True
            for job in self._jobs.values():
                job.cancel.set()
            self._jobs.clear()
        self.wait(deadline - time.monotonic())
