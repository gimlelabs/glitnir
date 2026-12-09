"""Independent notebook writers preserve each other's saved results."""

import errno
import fcntl
import os
import threading

import pytest
from conftest import (
    EVIDENCE_TEXT,
    FP,
    evidence_service,
    evidence_sha,
    fake_result,
    settle,
)

from glitnir.notebook import records_lock
from glitnir.notebook.check_records import (
    load_records,
    records_from_check,
    save_records,
    saved_evidence,
)
from glitnir.notebook.records_lock import records_transaction
from glitnir.service import preview as source_preview
from glitnir.service import runs as source_runs
from glitnir.service.preview import SourcePreviewService


def test_check_and_other_window_evidence_save_preserve_both_results(
    tmp_path, monkeypatch, patch_fingerprint
):
    """A check must not overwrite evidence another window saves concurrently."""
    evidence, _ = evidence_service(tmp_path, monkeypatch)
    patch_fingerprint(lambda *args: {"sha256": FP})
    save_records(
        evidence.path,
        records_from_check(EVIDENCE_TEXT, fake_result(evidence_sha()), FP),
    )
    check = SourcePreviewService(evidence.path)
    check_read = threading.Event()
    release_check = threading.Event()
    evidence_progress = threading.Event()
    read = source_preview.load_records
    save = source_runs.save_records
    flock = fcntl.flock

    def paused_read(path):
        records = read(path)
        check_read.set()
        assert release_check.wait(10), "check writer was not released"
        return records

    def evidence_saved(*args, **kwargs):
        save(*args, **kwargs)
        evidence_progress.set()

    def contended(descriptor, operation):
        try:
            return flock(descriptor, operation)
        except BlockingIOError:
            # The fixed writer waits before reading; the old writer instead
            # reaches evidence_saved. Either event makes the ordering explicit.
            evidence_progress.set()
            raise

    monkeypatch.setattr(source_preview, "load_records", paused_read)
    monkeypatch.setattr(source_runs, "save_records", evidence_saved)
    monkeypatch.setattr(fcntl, "flock", contended)
    monkeypatch.setattr(
        source_preview, "check_project", lambda *a, **k: fake_result(evidence_sha())
    )
    try:
        check.check(evidence_sha())
        assert check_read.wait(5), "check did not reach its records read"
        key = evidence.run_evidence(evidence_sha(), 4)
        assert evidence_progress.wait(5), "evidence writer did not reach saving"
        release_check.set()
        settle(check)
        settle(evidence)
        assert check._check["message"] == "ok"
        records = load_records(evidence.path)
        assert records is not None and records["claims"], check._check
        assert key in saved_evidence(records)
    finally:
        release_check.set()
        check.close()
        evidence.close()


def test_real_process_writers_preserve_both_updates(
    tmp_path, held_records_transaction, monkeypatch
):
    """Processes serialize their read/modify/write and retain unknown sections."""
    source = tmp_path / "A.lean"
    source.write_text(EVIDENCE_TEXT)
    monkeypatch.setattr(records_lock, "WAIT_SECONDS", 0.01)
    with held_records_transaction(source, write=True):
        with pytest.raises(OSError) as error:
            with records_transaction(source):
                pytest.fail("entered another process's transaction")
        assert error.value.errno == errno.EBUSY
    with records_transaction(source):
        records = load_records(source)
        assert records is not None
        records["writer_notes"]["parent"] = True
        save_records(source, records)
    assert load_records(source)["writer_notes"] == {"child": True, "parent": True}


def test_killed_writer_releases_the_same_lock_file(tmp_path, held_records_transaction):
    source = tmp_path / "A.lean"
    lock = tmp_path / ".A.glitnir.json.lock"
    with held_records_transaction(source) as process:
        inode = lock.stat().st_ino
        process.kill()
        process.wait(timeout=5)
    with records_transaction(source):
        assert lock.stat().st_ino == inode


def test_linked_folder_uses_the_same_lock(
    tmp_path, held_records_transaction, monkeypatch
):
    parent = tmp_path / "project"
    parent.mkdir()
    linked = tmp_path / "linked"
    linked.symlink_to(parent, target_is_directory=True)
    monkeypatch.setattr(records_lock, "WAIT_SECONDS", 0.01)
    with held_records_transaction(parent / "A.lean"):
        with pytest.raises(OSError, match="Another Glitnir window"):
            with records_transaction(linked / "A.lean"):
                pytest.fail("linked directory bypassed the transaction")


def test_different_notebooks_do_not_block_each_other(tmp_path):
    with records_transaction(tmp_path / "A.lean"):
        with records_transaction(tmp_path / "B.lean"):
            pass


@pytest.mark.parametrize("event_name", ["cancel", "stop"])
def test_wait_is_cancellable_without_entering(
    tmp_path, held_records_transaction, monkeypatch, event_name
):
    source = tmp_path / "A.lean"
    stopped = threading.Event()
    flock = fcntl.flock

    def cancel_on_contention(*args):
        try:
            return flock(*args)
        except BlockingIOError:
            stopped.set()
            raise

    with held_records_transaction(source):
        monkeypatch.setattr(fcntl, "flock", cancel_on_contention)
        with pytest.raises(OSError) as error:
            with records_transaction(source, **{event_name: stopped}):
                pytest.fail("a cancelled writer entered")
        assert error.value.errno == errno.ECANCELED
        assert not source.with_suffix(".glitnir.json").exists()


@pytest.mark.parametrize("kind", ["symlink", "hardlink", "directory", "fifo"])
def test_unsafe_locks_leave_the_target_untouched(tmp_path, kind):
    source = tmp_path / "A.lean"
    lock = tmp_path / ".A.glitnir.json.lock"
    target = tmp_path / "kept"
    target.write_bytes(b"kept bytes")
    if kind == "symlink":
        lock.symlink_to(target)
    elif kind == "hardlink":
        os.link(target, lock)
    elif kind == "directory":
        lock.mkdir()
    else:
        os.mkfifo(lock)
    with pytest.raises((OSError, ValueError)):
        with records_transaction(source):
            pytest.fail("unsafe lock admitted a writer")
    assert target.read_bytes() == b"kept bytes"


def test_exception_releases_descriptors_and_keeps_lock(tmp_path, monkeypatch):
    opened = []
    original = records_lock.os.open

    def tracked(*args, **kwargs):
        descriptor = original(*args, **kwargs)
        opened.append(descriptor)
        return descriptor

    monkeypatch.setattr(records_lock.os, "open", tracked)
    with pytest.raises(RuntimeError, match="test failure"):
        with records_transaction(tmp_path / "A.lean"):
            raise RuntimeError("test failure")
    for descriptor in opened:
        with pytest.raises(OSError):
            os.fstat(descriptor)
    with records_transaction(tmp_path / "A.lean"):
        pass


def test_concurrent_first_creation_retries_without_bare_create(tmp_path, monkeypatch):
    original = records_lock.os.open
    raced = False

    def competing_create(path, flags, *args, **kwargs):
        nonlocal raced
        if flags & os.O_CREAT:
            assert flags & os.O_EXCL
            if not raced:
                raced = True
                os.close(original(path, flags, *args, **kwargs))
                raise FileExistsError(errno.EEXIST, "another writer created the lock")
        return original(path, flags, *args, **kwargs)

    monkeypatch.setattr(records_lock.os, "open", competing_create)
    with records_transaction(tmp_path / "A.lean"):
        assert raced


def test_lock_replacement_while_waiting_refuses_the_transaction(tmp_path, monkeypatch):
    source = tmp_path / "A.lean"
    lock = tmp_path / ".A.glitnir.json.lock"
    entered = threading.Event()
    errors = []
    flock = fcntl.flock

    def replace_when_contended(*args):
        try:
            return flock(*args)
        except BlockingIOError:
            lock.unlink()
            lock.touch(mode=0o600)
            entered.set()
            raise

    def contender():
        try:
            with records_transaction(source):
                errors.append("entered")
        except (OSError, ValueError) as error:
            errors.append(str(error))

    with records_transaction(source):
        monkeypatch.setattr(fcntl, "flock", replace_when_contended)
        writer = threading.Thread(target=contender)
        writer.start()
        assert entered.wait(5)
    writer.join(5)
    assert not writer.is_alive()
    assert errors == ["The records lock changed while waiting"]


def test_foreign_owned_lock_is_refused(tmp_path, monkeypatch):
    owner = os.getuid()
    monkeypatch.setattr(records_lock.os, "getuid", lambda: owner + 1)
    with pytest.raises(ValueError, match="user-owned regular file"):
        with records_transaction(tmp_path / "A.lean"):
            pytest.fail("entered a foreign-owned lock")


def test_source_changed_during_contention_preserves_records_and_input_map(
    tmp_path, monkeypatch, patch_fingerprint, held_records_transaction
):
    service, _ = evidence_service(tmp_path, monkeypatch)
    patch_fingerprint(lambda *args: {"sha256": FP})
    save_records(
        service.path, records_from_check(EVIDENCE_TEXT, fake_result(evidence_sha()), FP)
    )
    sidecar = service.path.with_suffix(".glitnir.json")
    before = sidecar.read_bytes()
    input_map = service.path.with_suffix(".glitnir-inputs.json")
    input_map.write_bytes(b"existing input map")
    blocked = threading.Event()
    flock = fcntl.flock

    def contended(*args):
        try:
            return flock(*args)
        except BlockingIOError:
            blocked.set()
            raise

    monkeypatch.setattr(fcntl, "flock", contended)
    monkeypatch.setattr(
        source_preview, "check_project", lambda *a, **k: fake_result(evidence_sha())
    )
    try:
        with held_records_transaction(service.path):
            service.check(evidence_sha())
            assert blocked.wait(5)
            service.path.write_text(EVIDENCE_TEXT + "-- changed\n")
        settle(service)
        assert "source changed before saving" in service._check["message"]
        assert sidecar.read_bytes() == before
        assert input_map.read_bytes() == b"existing input map"
    finally:
        service.close()


def test_evidence_save_timeout_does_not_report_provider_crash(
    tmp_path, monkeypatch, held_records_transaction
):
    service, _ = evidence_service(tmp_path, monkeypatch)
    monkeypatch.setattr(records_lock, "WAIT_SECONDS", 0.01)
    try:
        with held_records_transaction(service.path):
            key = service.run_evidence(evidence_sha(), 4)
            settle(service)
            card = next(c for c in service.snapshot()["evidence"] if c["key"] == key)
            assert "Evidence could not be saved" in card["run_error"]
            assert "Another Glitnir window" in card["run_error"]
            assert not service.path.with_suffix(".glitnir.json").exists()
    finally:
        service.close()
