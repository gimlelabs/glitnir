"""Run bounded Lean under the sandbox with only explicit read roots."""

import os
import re
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path

from glitnir.lean import goal_resources
from glitnir.lean.awake import awake
from glitnir.lean.environment import bind_to_parent, kill_and_reap
from glitnir.lean.goal_resources import ResourceLimit
from glitnir.lean.limits import lean_thread_arguments
from glitnir.lean.project_snapshot import SnapshotError
from glitnir.lean.sandbox import confine

OUTPUT_BYTES = 16 * 1024**2
#: Two individually bounded reports, plus their fixed JSON envelope.
PAIRED_OUTPUT_BYTES = 2 * OUTPUT_BYTES + 64
#: What `run_observer` raises when a run reaches its own deadline.
TIMED_OUT = "Project check timed out."
MEMORY_EXHAUSTED = (
    "Lean reached its memory limit of {limit} MB. The limit includes the library "
    "files Lean loads (about 4–5 GB with Mathlib) as well as its working memory. "
    "Raise the glitnir.memoryLimitMb setting and try again."
)
MODULE_BYTES = 256 * 1024**2
STAGE_BYTES = 512 * 1024**2
STAGE_ENTRIES = 4096


class LeanExit(SnapshotError):
    """Lean exited normally with a failing process status."""

    def __init__(self, message: str, code: int) -> None:
        """Keep exit status separate from untrusted compiler text."""
        super().__init__(message)
        self.code = code


def _failure_output(stdout: str, stderr: str) -> str:
    """Retain the first diagnostic header even when its continuation is long."""
    for stream in (stderr, stdout):
        match = re.search(
            r"^.*?:[0-9]+:[0-9]+: error(?:\([\w.]+\))?:", stream, re.MULTILINE
        )
        if match:
            return stream[match.start() : match.start() + 6000]
    return (stderr or stdout)[-6000:]


def _check_stage(root: Path) -> None:
    """Monitor scratch use without following candidate-created symbolic links."""
    total = entries = 0

    def visit(descriptor: int, depth: int) -> None:
        nonlocal total, entries
        if depth > 64:
            raise SnapshotError("Project check exceeded its scratch directory depth.")
        with os.scandir(descriptor) as children:
            for child in children:
                entries += 1
                if entries > STAGE_ENTRIES:
                    raise SnapshotError(
                        "Project check exceeded its scratch file limit."
                    )
                try:
                    info = child.stat(follow_symlinks=False)
                    if stat.S_ISDIR(info.st_mode):
                        nested = os.open(
                            child.name,
                            os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                            dir_fd=descriptor,
                        )
                        try:
                            visit(nested, depth + 1)
                        finally:
                            os.close(nested)
                    elif stat.S_ISREG(info.st_mode):
                        total += info.st_size
                except (FileNotFoundError, NotADirectoryError):
                    continue
                if total > STAGE_BYTES:
                    raise SnapshotError(
                        "Project check exceeded its scratch byte limit."
                    )

    descriptor = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        visit(descriptor, 0)
    finally:
        os.close(descriptor)


def _check_writes(root: Path, standalone: bool) -> None:
    """Keep resource failures separate from Lean source diagnostics."""
    try:
        _check_stage(root)
    except SnapshotError as exc:
        if standalone:
            raise ResourceLimit(str(exc)) from exc
        raise


def _job_rss(rows: bytes, pid: int) -> int:
    """Sum current resident bytes for the verifier and every live descendant."""
    tree: dict[int, list[int]] = {}
    memory: dict[int, int] = {}
    for line in rows.splitlines():
        child, parent, rss = map(int, line.split())
        tree.setdefault(parent, []).append(child)
        memory[child] = 1024 * rss
    if memory.get(pid, 0) <= 0:
        raise ResourceLimit("Missing verifier memory measurement.")
    total = 0
    queue = [pid]
    while queue:
        child = queue.pop()
        total += memory.pop(child)
        queue.extend(tree.get(child, []))
    if total > goal_resources.MEMORY_BYTES:
        raise ResourceLimit("Standalone verification exceeded its memory budget.")
    return total


def goal_memory_bound(parent: int, child: int) -> int:
    """Bound even unsampled peaks in the one-shot macOS goal process.

    At most one Lean process, one supervisor, one caffeinate and one ps run
    concurrently. Seatbelt denies forks. Darwin propagates the largest reaped
    descendant high-water mark to RUSAGE_CHILDREN. Use it for all four slots.
    """
    total = parent + 4 * child
    if min(parent, child) <= 0 or total > goal_resources.MEMORY_BYTES:
        raise ResourceLimit("Missing or excessive standalone memory high-water mark.")
    return total


def goal_high_water() -> int:
    """Require kernel accounting after reaping the job's supervised children."""
    import resource

    goal_resources.check_pressure()
    return goal_memory_bound(
        resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,
    )


def _check_goal_memory() -> None:
    """Sample numeric process metadata only, outside the sandboxed child."""
    try:
        sample = subprocess.check_output(
            ["/bin/ps", "-axo", "pid=,ppid=,rss="],
            timeout=3,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"},
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ResourceLimit("Cannot monitor verifier memory.") from error
    try:
        _job_rss(sample, os.getpid())
    except ResourceLimit:
        raise
    except (ValueError, KeyError) as error:
        raise ResourceLimit("Invalid verifier memory sample.") from error


def run_observer(
    toolchain: Path,
    arguments: list[str],
    *,
    cwd: Path,
    readable: list[Path],
    writable: bool,
    cancel: threading.Event,
    deadline: float,
    on_poll: Callable[[], None] = lambda: None,
    stdout_bytes: int | None = None,
    data: tuple[Path, ...] = (),
    imports: Path | None = None,
) -> str:
    """Run bounded Lean with only explicit read roots and private writable cwd.

    This execution primitive grants no status or immutable-input guarantee.
    The project checker supplies its frozen roots; observations may supply the
    installed toolchain and prepared project as read-only inputs.
    """
    if stdout_bytes is None:
        stdout_bytes = OUTPUT_BYTES
    outer = goal_resources.GOAL_DEADLINE.get()
    if outer is not None:
        deadline = min(deadline, outer)
    limit_error = ResourceLimit if data else SnapshotError
    ceiling = STAGE_BYTES if data else PAIRED_OUTPUT_BYTES
    if type(stdout_bytes) is not int or not 0 < stdout_bytes <= ceiling:
        raise SnapshotError("Project check has an invalid stdout limit.")
    if cancel.is_set():
        raise SnapshotError("Project check cancelled.")
    # All helper source compilation happens with a toolchain-only search path.
    environment = {
        "PATH": f"{toolchain / 'bin'}:/usr/bin:/bin",
        "LEAN_SYSROOT": str(toolchain),
        "LEAN_PATH": str(imports) if imports else "",
        "LEAN_ABORT_ON_PANIC": "1",
        "HOME": "/nonexistent",
        "LANG": "C.UTF-8",
    }
    if data and sys.platform == "darwin":
        goal_resources.check_pressure()
    command = confine(
        [
            str(toolchain / "bin" / arguments[0]),
            *(lean_thread_arguments() if arguments[0] == "lean" else []),
            *arguments[1:],
        ],
        readable=readable,
        writable=[cwd] if writable else [],
        cwd=cwd,
        required=True,
        **({"data": data} if data else {}),
    )
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err, awake():
        streams = ((out, stdout_bytes), (err, OUTPUT_BYTES))
        process = subprocess.Popen(
            command,
            cwd=cwd,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=err,
            start_new_session=True,
            preexec_fn=partial(
                bind_to_parent, os.getpid(), max(MODULE_BYTES, stdout_bytes)
            ),
        )
        next_sample = 0.0
        try:
            while process.poll() is None:
                if data and time.monotonic() >= next_sample:
                    if sys.platform == "darwin":
                        goal_resources.check_pressure()
                    _check_goal_memory()
                    next_sample = time.monotonic() + 0.25
                on_poll()
                if writable:
                    _check_writes(cwd, bool(data))
                if cancel.is_set():
                    raise SnapshotError("Project check cancelled.")
                if time.monotonic() >= deadline:
                    raise limit_error(TIMED_OUT)
                if any(
                    os.fstat(stream.fileno()).st_size > limit
                    for stream, limit in streams
                ):
                    raise limit_error("Project check exceeded its output limit.")
                try:
                    process.wait(timeout=0.05)
                except subprocess.TimeoutExpired:
                    pass
            on_poll()
            if writable:
                _check_writes(cwd, bool(data))
            if cancel.is_set():
                raise SnapshotError("Project check cancelled.")
            if time.monotonic() >= deadline:
                raise limit_error(TIMED_OUT)
            texts = []
            for stream, limit in streams:
                if os.fstat(stream.fileno()).st_size > limit:
                    raise limit_error("Project check exceeded its output limit.")
                stream.seek(0)
                texts.append(
                    stream.read(limit + 1).decode(
                        "utf-8", errors="strict" if data else "replace"
                    )
                )
            if process.returncode != 0:
                memory_limit = next(
                    (a[2:] for a in arguments if re.fullmatch(r"-M\d+", a)), None
                )
                if data and process.returncode in (
                    -signal.SIGXFSZ,
                    128 + signal.SIGXFSZ,
                ):
                    raise ResourceLimit("Standalone file size limit reached.")
                if data and (process.returncode < 0 or process.returncode >= 125):
                    raise ValueError(
                        "Standalone verifier process terminated unexpectedly."
                    )
                if memory_limit and any(
                    "excessive memory consumption detected" in stream
                    for stream in texts
                ):
                    if data:
                        raise ResourceLimit("Standalone Lean memory limit reached.")
                    raise SnapshotError(MEMORY_EXHAUSTED.format(limit=memory_limit))
                output = _failure_output(texts[0], texts[1])
                if ": error: (deterministic) timeout" in output:
                    raise limit_error(TIMED_OUT)
                raise LeanExit(
                    f"{arguments[0]} did not complete successfully "
                    f"(exit {process.returncode}).\n" + output,
                    process.returncode,
                )
            return texts[0]
        finally:
            kill_and_reap(process)
