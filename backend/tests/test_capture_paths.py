"""Pinned capture parents keep byte reads safe while avoiding repeated walks."""

import errno
import os
import threading
import time
from concurrent.futures import Future
from contextlib import contextmanager
from pathlib import Path
from typing import Any, BinaryIO

import pytest

from glitnir.lean import project_snapshot as capture


def test_sibling_reads_reuse_directory_opens(snapshot_paths, monkeypatch):
    """Many sibling files need one ancestor walk, rather than one per file."""
    paths, parent, _ = snapshot_paths
    opened = []
    original = os.open

    def observe(path, flags, *args, **kwargs):
        opened.append(bool(flags & os.O_DIRECTORY))
        return original(path, flags, *args, **kwargs)

    monkeypatch.setattr(capture.os, "open", observe)
    for _ in range(20):
        with os.fdopen(paths.open(parent / "first"), "rb") as stream:
            assert stream.read() == b"first"
    paths.verify()
    assert sum(opened) <= len(parent.parts)
    assert opened.count(False) == 20


@pytest.mark.parametrize("replacement", ["directory", "symlink"])
def test_cached_parent_replacement_is_refused(snapshot_paths, replacement):
    """An open old directory must not hide a changed live path at publication."""
    paths, parent, _ = snapshot_paths
    os.close(paths.open(parent / "first"))
    moved = parent.with_name("moved")
    parent.rename(moved)
    if replacement == "symlink":
        parent.symlink_to(moved, target_is_directory=True)
    else:
        parent.mkdir()
        (parent / "second").write_bytes(b"second")
    with pytest.raises((capture.SnapshotError, OSError)):
        os.close(paths.open(parent / "second"))
        paths.verify()


def test_eviction_keeps_parent_identity(snapshot_paths, monkeypatch):
    """Reopening an evicted parent rejects a new inode at the same path."""
    paths, parent, _ = snapshot_paths
    monkeypatch.setattr(capture, "MAX_CAPTURE_OPEN_DIRECTORIES", 2)
    os.close(paths.open(parent / "first"))
    for number in range(4):
        other = parent.parent / f"other-{number}"
        other.mkdir()
        (other / "file").write_bytes(b"other")
        os.close(paths.open(other / "file"))
        assert len(paths._fds) <= 2
    parent.rename(parent.with_name("moved"))
    parent.mkdir()
    (parent / "first").write_bytes(b"first")
    with pytest.raises(capture.SnapshotError, match="directory"):
        os.close(paths.open(parent / "first"))


def test_unchanged_tree_verifies_after_eviction(snapshot_paths, monkeypatch):
    """The final pass can reopen evicted ancestors without a false mismatch."""
    paths, parent, _ = snapshot_paths
    monkeypatch.setattr(capture, "MAX_CAPTURE_OPEN_DIRECTORIES", 2)
    for number in range(12):
        nested = parent / str(number) / "nested"
        nested.mkdir(parents=True)
        (nested / "file").write_bytes(b"data")
        os.close(paths.open(nested / "file"))
    paths.verify()
    assert len(paths._fds) <= 2


@pytest.mark.parametrize("failure", ["capture", "verify"])
def test_capture_failure_releases_pinned_handles(
    tmp_path, project_snapshot_inputs, monkeypatch, failure
):
    """The capture wrapper unwinds cached handles on work or final-pass errors."""
    root, toolchain, source, artifact, setup = project_snapshot_inputs
    original = capture._CapturePaths.open
    held = set()

    def observe(paths, path):
        fd = original(paths, path)
        held.update(paths._fds.values())
        return fd

    def fail(*args, **kwargs):
        raise capture.SnapshotError("injected failure")

    monkeypatch.setattr(capture._CapturePaths, "open", observe)
    if failure == "capture":
        monkeypatch.setattr(capture, "_store_file", fail)
    else:
        monkeypatch.setattr(capture._CapturePaths, "verify", fail)
    with pytest.raises(capture.SnapshotError, match="injected failure"):
        capture.capture(
            tmp_path / "snapshot", source, setup, toolchain, root, threading.Event()
        )
    assert held
    for fd in held:
        with pytest.raises(OSError) as error:
            os.fstat(fd)
        assert error.value.errno == errno.EBADF


@pytest.mark.parametrize("kind", ["link", "fifo", "directory"])
def test_pinned_input_refuses_nonregular_leaf(snapshot_paths, tmp_path, kind):
    """No-follow/nonblocking opens retain regular-file validation."""
    paths, parent, _ = snapshot_paths
    leaf = parent / "unsafe"
    if kind == "link":
        leaf.symlink_to(parent / "first")
    elif kind == "fifo":
        os.mkfifo(leaf)
    else:
        leaf.mkdir()
    with pytest.raises((capture.SnapshotError, OSError)):
        capture._hash_file(leaf, max_bytes=100, paths=paths)


def test_directory_symlink_is_refused_before_read(snapshot_paths):
    """An initially linked ancestor is never followed by the pinned walker."""
    paths, parent, _ = snapshot_paths
    link = parent.parent / "link"
    link.symlink_to(parent, target_is_directory=True)
    with pytest.raises(OSError):
        os.close(paths.open(link / "first"))


def test_parent_swapped_during_open_is_refused(snapshot_paths, monkeypatch):
    """The descriptor and live binding must agree before it enters the cache."""
    paths, parent, _ = snapshot_paths
    original = os.open

    def swap(path, flags, *args, **kwargs):
        fd = original(path, flags, *args, **kwargs)
        if path == parent.name and flags & os.O_DIRECTORY:
            parent.rename(parent.with_name("moved"))
            parent.mkdir()
        return fd

    monkeypatch.setattr(capture.os, "open", swap)
    with pytest.raises(capture.SnapshotError, match="directory"):
        os.close(paths.open(parent / "first"))


@pytest.mark.parametrize("when", ["read", "verify"])
def test_pinned_walk_honors_cancel(snapshot_paths, when):
    """Cached hits and final revalidation both honor Stop."""
    paths, parent, cancel = snapshot_paths
    os.close(paths.open(parent / "first"))
    cancel.set()
    with pytest.raises(capture.SnapshotError, match="cancelled"):
        if when == "read":
            os.close(paths.open(parent / "first"))
        else:
            paths.verify()


def test_pinned_walk_honors_deadline(snapshot_paths, monkeypatch):
    """Cached reads cannot extend the caller's deadline."""
    paths, parent, _ = snapshot_paths
    os.close(paths.open(parent / "first"))
    monkeypatch.setattr(capture.time, "monotonic", lambda: float("inf"))
    with pytest.raises(capture.SnapshotError, match="timed out"):
        os.close(paths.open(parent / "second"))


def test_pinned_directory_metadata_is_bounded(snapshot_paths, monkeypatch):
    """Eviction bounds descriptors; a separate ceiling bounds remembered paths."""
    paths, parent, _ = snapshot_paths
    monkeypatch.setattr(capture, "MAX_CAPTURE_DIRECTORIES", 1)
    with pytest.raises(capture.SnapshotError, match="directory limit"):
        os.close(paths.open(parent / "first"))


def test_close_releases_all_pinned_descriptors(snapshot_paths):
    """Failure/Stop cleanup closes every cached descriptor and is idempotent."""
    paths, parent, _ = snapshot_paths
    os.close(paths.open(parent / "first"))
    descriptors = list(paths._fds.values())
    paths.close()
    paths.close()
    assert not paths._fds
    for fd in descriptors:
        with pytest.raises(OSError) as error:
            os.fstat(fd)
        assert error.value.errno == errno.EBADF


def test_capture_rechecks_parent_after_last_byte_read(
    tmp_path, project_snapshot_inputs, monkeypatch
):
    """A replaced artifact parent invalidates a capture before it is returned."""
    root, toolchain, source, artifact, setup = project_snapshot_inputs
    parent = root / "dependencies"
    parent.mkdir()
    artifact = artifact.rename(parent / artifact.name)
    setup["importArts"] = {"Dependency": [[str(artifact)]]}
    original = capture._store_file

    def replace_parent(path, *args, **kwargs):
        result = original(path, *args, **kwargs)
        if path == artifact:
            parent.rename(root / "old-dependencies")
            parent.mkdir()
        return result

    monkeypatch.setattr(capture, "_store_file", replace_parent)
    with pytest.raises(capture.SnapshotError, match="directory"):
        capture.capture(
            tmp_path / "snapshot", source, setup, toolchain, root, threading.Event()
        )


def test_pinned_reads_hash_new_file_bytes(snapshot_paths, monkeypatch):
    """Only parent handles are cached; replacing a regular leaf rereads bytes."""
    paths, parent, _ = snapshot_paths
    first = capture._hash_file(parent / "first", max_bytes=100, paths=paths)
    replacement = parent / "replacement"
    replacement.write_bytes(b"new bytes")
    replacement.replace(parent / "first")
    second = capture._hash_file(parent / "first", max_bytes=100, paths=paths)
    paths.verify()
    assert first != second


@pytest.mark.parametrize("kind", ["artifact", "configuration", "toolchain"])
def test_capture_root_guards_resolve_links_on_every_input(
    project_snapshot_inputs, tmp_path, kind
):
    """Cheaper lexical checks still reject all three physical root-escape paths."""
    root, toolchain, source, artifact, setup = project_snapshot_inputs
    outside = tmp_path / "outside"
    outside.write_bytes(b"outside")
    configuration = None
    if kind == "artifact":
        artifact.unlink()
        artifact.symlink_to(outside)
    elif kind == "configuration":
        (root / "config.toml").symlink_to(outside)
        configuration = {"config.toml": "0" * 64}
    else:
        (toolchain / "lib/lean/Escape.olean").symlink_to(outside)
    with pytest.raises(capture.SnapshotError, match="escaped|outside"):
        capture.capture(
            tmp_path / "snapshot",
            source,
            setup,
            toolchain,
            root,
            threading.Event(),
            configuration=configuration,
        )


def _sample(inputs, cancel=None):
    """Compare using the real capture path and the fixture's inert toolchain."""
    project, toolchain, source, _, setup = inputs
    return capture.observation_identity(
        project / "sample",
        source,
        setup,
        toolchain,
        project,
        cancel or threading.Event(),
        configuration={},
        text=source.read_text(),
        deadline=time.monotonic() + 30,
    )


def test_parallel_library_hashes_match_serial(project_snapshot_inputs, monkeypatch):
    """Even a timestamp-preserving library change must invalidate the digest."""
    inputs = project_snapshot_inputs
    library = inputs[1] / "lib/lean/Lean.olean"
    library.write_bytes(b"a" * 2048)
    expected = _sample(inputs)
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1024)
    assert _sample(inputs) == expected
    info = library.stat()
    library.write_bytes(b"b" * info.st_size)
    os.utime(library, ns=(info.st_atime_ns, info.st_mtime_ns))
    assert _sample(inputs) != expected


@pytest.mark.parametrize("fail", [False, True])
def test_parallel_hash_limits(project_snapshot_inputs, monkeypatch, fail):
    """Count even queued files and release all of them after a failed read."""
    inputs = project_snapshot_inputs
    for i in range(12):
        (inputs[1] / "lib" / str(i)).write_bytes(bytes([i]) * 2048)
    expected = _sample(inputs)
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1024)
    original = capture._hash_library
    open_input = capture._open_input
    caller = threading.current_thread()
    workers = set()
    streams = []
    overlap = threading.Barrier(2, timeout=5)

    @contextmanager
    def track(path, *args):
        assert threading.current_thread() is caller
        with open_input(path, *args) as pair:
            if path.parent == inputs[1] / "lib":
                streams.append(pair[0])
                assert sum(not f.closed for f in streams) <= 4
            yield pair

    def observe(stream, *args):
        if fail:
            raise OSError("read failed")
        workers.add(threading.current_thread())
        overlap.wait()
        return original(stream, *args)

    monkeypatch.setattr(capture, "_open_input", track)
    monkeypatch.setattr(capture, "_hash_library", observe)
    if fail:
        with pytest.raises(OSError, match="read failed"):
            _sample(inputs)
        assert len(streams) == 4
    else:
        assert _sample(inputs) == expected
        assert caller not in workers and len(workers) == 2
        assert len(streams) == 12
    assert all(f.closed for f in streams)


@pytest.mark.parametrize("change", ["growth", "shrink", "cancel", "error", "timeout"])
def test_failed_library_read_releases_files(
    project_snapshot_inputs, monkeypatch, change
):
    """Never publish incomplete worker results, including on cancellation."""
    inputs = project_snapshot_inputs
    library = inputs[1] / "lib/lean/Lean.olean"
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1)
    original = capture._hash_library
    streams = []
    cancel = threading.Event()

    def interrupt(stream, size, event, deadline):
        streams.append(stream)
        if change == "cancel":
            cancel.set()
        elif change == "error":
            raise OSError("read failed")
        elif change == "timeout":
            deadline = 0
        else:
            library.write_bytes(b"x" * (size + (1 if change == "growth" else -1)))
        return original(stream, size, event, deadline)

    monkeypatch.setattr(capture, "_hash_library", interrupt)
    with pytest.raises(OSError if change == "error" else capture.SnapshotError):
        _sample(inputs, cancel)
    assert streams and all(f.closed for f in streams)


def test_observer_scans_regular_libraries_through_pinned_parents(
    tmp_path, project_snapshot_inputs, monkeypatch
):
    """Both proof passes read ordinary siblings directly but check link targets."""
    inputs = project_snapshot_inputs
    root, toolchain, source, artifact, setup = inputs
    library = toolchain / "lib/lean/Lean.olean"
    alias = library.with_name("Alias.olean")
    alias.symlink_to(library.name)
    resolve = type(library).resolve
    seen = []

    def counted(path, *args, **kwargs):
        if path in (library, alias):
            seen.append(path)
        return resolve(path, *args, **kwargs)

    monkeypatch.setattr(type(library), "resolve", counted)
    sampled = _sample(inputs)
    snap = capture.capture(
        tmp_path / "run",
        source,
        setup,
        toolchain,
        root,
        threading.Event(),
        library_cache=tmp_path / "links",
    )
    assert snap.environment_identity == sampled
    assert seen == [alias, alias]
    alias.unlink()
    alias.symlink_to(artifact)
    with pytest.raises(capture.SnapshotError, match="outside its installation"):
        _sample(inputs)


def test_proof_capture_parallel_store_miss(
    tmp_path, project_snapshot_inputs, monkeypatch
):
    """New library blobs are published on the owner thread from the hashed bytes."""
    root, toolchain, source, _, setup = project_snapshot_inputs
    library = toolchain / "lib/lean/Lean.olean"
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1)
    original = capture._hash_library
    workers = []

    def observe(*args):
        workers.append(threading.current_thread())
        return original(*args)

    monkeypatch.setattr(capture, "_hash_library", observe)
    snap = capture.capture(
        tmp_path / "run",
        source,
        setup,
        toolchain,
        root,
        threading.Event(),
        library_cache=tmp_path / "links",
    )
    assert workers and threading.current_thread() not in workers
    assert (snap.toolchain / "lib/lean/Lean.olean").read_bytes() == library.read_bytes()
    assert snap.environment_identity == _sample(project_snapshot_inputs)


def test_goal_library_capture(
    tmp_path: Path,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
    request: pytest.FixtureRequest,
) -> None:
    """Match serial inputs and links while rehashing even same-size edits."""
    _, toolchain, source, _, setup = project_snapshot_inputs
    library = toolchain / "lib/lean/Lean.olean"
    library.with_name("Alias.olean").symlink_to(library.name)
    (library.parent / "Init.olean").write_bytes(b"distinct library")
    (library.parent / "Small").write_bytes(b"x")

    def snapshot(name: str) -> capture.ProjectSnapshot:
        """Share only the blob store across independently captured inputs."""
        destination = tmp_path / name
        destination.mkdir()
        with capture.artifact_store.lease(tmp_path / "store", prune=False) as store:
            return capture.capture(
                destination,
                source,
                {**setup, "importArts": {}},
                toolchain,
                None,
                threading.Event(),
                store=store,
            )

    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 8)
    original = capture._hash_library
    workers = []
    second_done = threading.Event()

    def observe(
        stream: BinaryIO, size: int, cancel: threading.Event, deadline: float
    ) -> str:
        """Record worker use on both cold and warm captures."""
        workers.append(threading.current_thread())
        if len(workers) == 1:
            assert second_done.wait(timeout=5)
        digest = original(stream, size, cancel, deadline)
        second_done.set()
        return digest

    monkeypatch.setattr(capture, "_hash_library", observe)
    expected = snapshot("serial")
    assert not workers
    request.getfixturevalue("goal_capture")
    actual = snapshot("goal")
    assert len(workers) == 3 and threading.current_thread() not in workers
    assert actual.identity == expected.identity
    assert actual.environment_identity == expected.environment_identity
    assert list(actual.digests.items()) == list(expected.digests.items())
    assert actual.bytes == expected.bytes
    for path, digest in actual.digests.items():
        if path.startswith("toolchain/lib/"):
            assert (actual.root / path).readlink() == actual.stored(path, digest)
            assert (actual.root / path).read_bytes() == (
                expected.root / path
            ).read_bytes()
    info = library.stat()
    library.write_bytes(b"b" * info.st_size)
    os.utime(library, ns=(info.st_atime_ns, info.st_mtime_ns))
    assert snapshot("changed").identity != expected.identity
    assert (actual.toolchain / "lib/lean/Lean.olean").read_bytes() == b"trusted library"


@pytest.mark.parametrize("failure", ["pressure", "budget", "cache"])
def test_goal_library_guards(
    tmp_path: Path,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
    goal_capture: None,
    failure: str,
) -> None:
    """Fail before publishing a library when a goal guard intervenes."""
    _, toolchain, source, _, setup = project_snapshot_inputs
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1)
    started = threading.Event()
    release = threading.Event()
    original = capture._hash_library

    def pressure() -> int:
        if started.is_set():
            release.set()
            return 4
        return 1

    def hash_library(
        stream: BinaryIO, size: int, cancel: threading.Event, deadline: float
    ) -> str:
        started.set()
        if failure == "pressure":
            assert release.wait(timeout=3)
        return original(stream, size, cancel, deadline)

    monkeypatch.setattr(capture, "_hash_library", hash_library)
    cache = tmp_path / "links"
    cache.mkdir()
    (cache / "sentinel").touch()
    if failure == "pressure":
        monkeypatch.setattr(capture.goal_resources, "_pressure_level", pressure)
    if failure == "budget":
        monkeypatch.setattr(
            capture.goal_resources,
            "SNAPSHOT_BYTES",
            (toolchain / "bin/lean").stat().st_size,
        )
    error = (
        capture.SnapshotError
        if failure == "cache"
        else capture.goal_resources.ResourceLimit
    )
    with pytest.raises(error):
        capture.capture(
            tmp_path / "run",
            source,
            {**setup, "importArts": {}},
            toolchain,
            None,
            threading.Event(),
            library_cache=cache if failure == "cache" else None,
        )
    assert started.is_set() == (failure == "pressure")
    assert (cache / "sentinel").exists()
    assert not (tmp_path / "run/inputs/toolchain/lib").exists()


def test_goal_abort_with_queued_reads(
    snapshot_paths: tuple[capture._CapturePaths, Path, threading.Event],
    monkeypatch: pytest.MonkeyPatch,
    goal_capture: None,
) -> None:
    """Close running and cancelled streams without waiting on cancelled futures."""
    paths, parent, cancel = snapshot_paths
    hashes = capture._LibraryHashes()
    submit = hashes._pool.submit
    wait = capture.wait
    streams = []
    futures = []
    release = threading.Event()
    started = threading.Barrier(3, timeout=5)

    def hold(*args: Any) -> str:
        started.wait()
        assert release.wait(timeout=5)
        return "unused"

    def record(fn: Any, stream: BinaryIO, *args: Any) -> Future[str]:
        streams.append(stream)
        future = submit(hold)
        futures.append(future)
        future.add_done_callback(lambda _: release.set())
        return future

    def bounded(items: list[Future[str]], **kwargs: Any) -> None:
        # A cancelled future removed from the executor queue may never notify wait().
        assert not any(item.cancelled() for item in items)
        wait(items, timeout=5)

    monkeypatch.setattr(hashes._pool, "submit", record)
    monkeypatch.setattr(capture, "wait", bounded)
    try:
        for _ in range(4):
            hashes.submit(
                parent / "first",
                5,
                paths,
                cancel,
                time.monotonic() + 10,
                lambda *_: pytest.fail("unexpected publication"),
            )
        started.wait()
        cancel.set()
    finally:
        hashes.close()
    assert any(item.cancelled() for item in futures)
    assert all(stream.closed for stream in streams)


@pytest.mark.parametrize("goal", [False, True])
def test_cold_library_changed_between_hash_and_publication(
    tmp_path, project_snapshot_inputs, monkeypatch, request, goal
):
    """The owner must reject a second read with different bytes at the same size."""
    root, toolchain, source, _, setup = project_snapshot_inputs
    library = toolchain / "lib/lean/Lean.olean"
    monkeypatch.setattr(capture, "PARALLEL_HASH_BYTES", 1)
    original = capture._hash_library
    add = capture.ArtifactStore.add
    owner = threading.current_thread()
    streams = []

    def swapped(stream, *args):
        streams.append(stream)
        digest = original(stream, *args)
        library.write_bytes(b"z" * library.stat().st_size)
        return digest

    def publish(*args):
        assert threading.current_thread() is owner
        return add(*args)

    monkeypatch.setattr(capture, "_hash_library", swapped)
    monkeypatch.setattr(capture.ArtifactStore, "add", publish)
    if goal:
        request.getfixturevalue("goal_capture")
    with pytest.raises(capture.SnapshotError, match="changed while it was captured"):
        capture.capture(
            tmp_path / "run",
            source,
            {**setup, "importArts": {}} if goal else setup,
            toolchain,
            None if goal else root,
            threading.Event(),
            library_cache=None if goal else tmp_path / "links",
        )
    assert streams and all(stream.closed for stream in streams)


def test_proof_library_directory_alias(tmp_path, project_snapshot_inputs):
    """Allow a linked lib inside the toolchain but never one outside it."""
    root, toolchain, source, _, setup = project_snapshot_inputs
    expected = _sample(project_snapshot_inputs)
    library = toolchain / "lib"
    actual = library.rename(toolchain / "internal")
    library.symlink_to(actual.name, target_is_directory=True)
    assert _sample(project_snapshot_inputs) == expected
    snapshot = capture.capture(
        tmp_path / "run",
        source,
        setup,
        toolchain,
        root,
        threading.Event(),
        library_cache=tmp_path / "links",
    )
    assert snapshot.environment_identity == expected
    library.unlink()
    outside = actual.rename(tmp_path / "external")
    library.symlink_to(outside, target_is_directory=True)
    with pytest.raises(capture.SnapshotError, match="outside its installation"):
        _sample(project_snapshot_inputs)
