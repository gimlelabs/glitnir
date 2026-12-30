"""Background reads never borrow currency from pending or obsolete comparisons."""

import io
import json
import subprocess
import threading

import pytest
from conftest import FP

from glitnir.lean import checked_inputs, fingerprint
from glitnir.notebook.check_records import records_path
from glitnir.preview import snapshot as snapshots
from glitnir.service import freshness
from glitnir.service.preview import SourcePreviewService


def test_preview_returns_while_verification_is_blocked(freshness_notebook, monkeypatch):
    """The request returns readable historical proof before the byte scan ends."""
    entered, release = threading.Event(), threading.Event()
    calls = []

    def fingerprint(*args, **kwargs):
        calls.append(threading.current_thread())
        entered.set()
        assert release.wait(5)
        return {"sha256": FP}

    monkeypatch.setattr(snapshots, "environment_fingerprint", fingerprint)
    service = SourcePreviewService(freshness_notebook)
    try:
        pending = service.snapshot(background=True)
        assert entered.wait(2)
        assert not release.is_set()
        [claim] = pending["project_claims"]
        assert claim["status"] == "checked" and claim["current"] is None
        assert pending["preview"]["freshness"]["status"] == "checking"
        service.snapshot(background=True)
        assert len(calls) == 1, "polls must coalesce into the pending comparison"
        release.set()
        service._freshness.wait(5)
        ready = service.snapshot(background=True)
        assert ready["project_claims"][0]["current"] is True
        assert ready["preview"]["freshness"]["status"] == "compared"
        assert all(t is not threading.current_thread() for t in calls)
        assert service.snapshot(background=True)["project_claims"][0]["current"] is None
    finally:
        release.set()
        service.close()


def test_pending_preserves_definite_source_mismatch(freshness_notebook, monkeypatch):
    """Pending environment comparison cannot hide a known changed source prefix."""
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": FP}
    )
    freshness_notebook.write_text("-- changed\n" + freshness_notebook.read_text())
    service = SourcePreviewService(freshness_notebook)
    try:
        [claim] = service.snapshot(background=True)["project_claims"]
        assert claim["current"] is False
    finally:
        service.close()


@pytest.mark.parametrize("payload", ["{", '{"format":"glitnir.project-checks/v9"}'])
def test_background_read_preserves_unreadable_or_future_records(
    freshness_notebook, monkeypatch, payload
):
    """The old-reader guard stays visible and starts no comparison for unknown data."""
    path = records_path(freshness_notebook)
    path.write_text(payload)

    def forbidden(*args, **kwargs):
        raise AssertionError("unreadable records must not request a fingerprint")

    monkeypatch.setattr(snapshots, "environment_fingerprint", forbidden)
    service = SourcePreviewService(freshness_notebook)
    try:
        result = service.snapshot(background=True)
        assert result["records_error"]
        assert result["project_claims"] == []
        assert "freshness" not in result["preview"]
        assert not service._freshness._jobs
        assert path.read_text() == payload
    finally:
        service.close()


@pytest.mark.parametrize("stale_reason", ["carried", "failed_check"])
def test_pending_preserves_carried_claims_and_failed_checks(
    freshness_notebook, monkeypatch, stale_reason
):
    """An incomplete environment comparison cannot erase a definite stale guard."""
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": FP}
    )
    if stale_reason == "carried":
        path = records_path(freshness_notebook)
        records = json.loads(path.read_text())
        records["claims"][0]["fingerprint"] = "e" * 64
        path.write_text(json.dumps(records))
    service = SourcePreviewService(freshness_notebook)
    try:
        if stale_reason == "failed_check":
            from conftest import sha

            service._check = {
                "status": "unavailable",
                "source_sha256": sha(freshness_notebook.read_text()),
                "message": "Independent check unavailable.",
            }
        assert (
            service.snapshot(background=True)["project_claims"][0]["current"] is False
        )
    finally:
        service.close()


def test_completed_comparison_expires_instead_of_granting_old_currency(
    freshness_notebook, monkeypatch
):
    """Resuming an idle client cannot consume a scan from before an input edit."""
    clock = [freshness.time.monotonic()]
    monkeypatch.setattr(freshness.time, "monotonic", lambda: clock[0])
    answer = [FP]
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": answer[0]}
    )
    service = SourcePreviewService(freshness_notebook)
    try:
        service.snapshot(background=True)
        service._freshness.wait(5)
        clock[0] += freshness.DELIVERY_SECONDS + 1
        answer[0] = "e" * 64  # stand-in for a changed toolchain/dependency
        assert service.snapshot(background=True)["project_claims"][0]["current"] is None
        service._freshness.wait(5)
        assert (
            service.snapshot(background=True)["project_claims"][0]["current"] is False
        )
    finally:
        service.close()


@pytest.mark.parametrize("monotonic_delta,wall_delta", [(0, 3600), (0, -3600), (-1, 0)])
def test_suspended_or_rewound_clocks_reject_completed_currency(
    freshness_notebook, monkeypatch, monotonic_delta, wall_delta
):
    """Host sleep or a clock anomaly can reject, never revive, a completed sample."""
    clock = [freshness.time.monotonic(), freshness.time.time()]
    monkeypatch.setattr(freshness.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(freshness.time, "time", lambda: clock[1])
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": FP}
    )
    service = SourcePreviewService(freshness_notebook)
    try:
        service.snapshot(background=True)
        service._freshness.wait(5)
        clock[0] += monotonic_delta
        clock[1] += wall_delta
        assert service.snapshot(background=True)["project_claims"][0]["current"] is None
    finally:
        service.close()


@pytest.mark.parametrize("changed", ["source", "records", "map"])
def test_replaced_generations_discard_completed_comparison(
    freshness_notebook, monkeypatch, changed
):
    """Source and either sidecar invalidate a completion before it is delivered."""
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": FP}
    )
    service = SourcePreviewService(freshness_notebook)
    try:
        service.snapshot(background=True)
        service._freshness.wait(5)
        target = {
            "source": freshness_notebook,
            "records": records_path(freshness_notebook),
            "map": checked_inputs.manifest_path(freshness_notebook),
        }[changed]
        if changed == "source":
            target.write_text("-- changed\n" + target.read_text())
        elif changed == "records":
            target.write_text(target.read_text() + "\n")
        else:
            target.write_text("{}")
        result = service.snapshot(background=True)
        assert result["preview"]["freshness"]["status"] == "checking"
        assert result["project_claims"][0]["current"] is (
            False if changed == "source" else None
        )
    finally:
        service.close()


def test_superseded_scan_cancels_without_overlapping_workers(
    freshness_notebook, monkeypatch
):
    """Only the latest source's result can be delivered after replacement."""
    entered, stopped = threading.Event(), threading.Event()
    calls = []

    def compare(path, text, **options):
        calls.append(text)
        if len(calls) == 1:
            entered.set()
            assert options["cancel"].wait(5)
            stopped.set()
        else:
            assert stopped.is_set()
        return {"sha256": FP}

    monkeypatch.setattr(snapshots, "environment_fingerprint", compare)
    service = SourcePreviewService(freshness_notebook)
    try:
        service.snapshot(background=True)
        assert entered.wait(2)
        freshness_notebook.write_text("-- edit\n" + freshness_notebook.read_text())
        result = service.snapshot(background=True)
        assert result["project_claims"][0]["current"] is False
        service._freshness.wait(5)
        assert len(calls) == 2
        assert (
            service.snapshot(background=True)["project_claims"][0]["current"] is False
        )
    finally:
        service.close()


def test_close_cancels_preliminary_work_and_never_publishes(
    freshness_notebook, monkeypatch
):
    entered = threading.Event()

    def preliminary(*args, **options):
        entered.set()
        assert options["cancel"].wait(5)
        raise ValueError("cancelled")

    monkeypatch.setattr(fingerprint, "preliminary_fingerprint", preliminary)
    service = SourcePreviewService(freshness_notebook)
    service.snapshot(background=True)
    assert entered.wait(2)
    service.close()
    assert not service._freshness._jobs
    assert service._freshness._worker is None
    with pytest.raises(ValueError, match="closed"):
        service.snapshot(background=True)


def test_worker_failure_and_start_failure_remain_unverified(
    freshness_notebook, monkeypatch
):
    def fail(*args, **kwargs):
        raise RuntimeError("could not start")

    for start_failure in (False, True):
        service = SourcePreviewService(freshness_notebook)
        with monkeypatch.context() as patch:
            patch.setattr(
                threading.Thread if start_failure else snapshots,
                "start" if start_failure else "environment_fingerprint",
                fail,
            )
            try:
                service.snapshot(background=True)
                service._freshness.wait(5)
                result = service.snapshot(background=True)
                assert result["preview"]["freshness"]["status"] == "unavailable"
                assert result["project_claims"][0]["current"] is None
                assert result["project_claims"][0]["status"] == "checked"
            finally:
                service.close()


def test_frozen_fingerprints_never_do_new_request_time_work(
    freshness_notebook, monkeypatch
):
    calls = []
    monkeypatch.setattr(
        snapshots,
        "environment_fingerprint",
        lambda *a, **k: calls.append(a) or {"sha256": FP},
    )
    memo = snapshots.Fingerprints(freshness_notebook, freshness_notebook.read_text())
    memo.environment()
    memo.freeze()
    with pytest.raises(ValueError, match="not been compared"):
        memo.environment(("New.Provider",))
    assert len(calls) == 1


def test_distinct_notebooks_are_bounded_and_do_not_cancel_each_other(
    freshness_notebook, monkeypatch
):
    """Main and linked notebooks share one worker without cancelling each other."""
    entered, release = threading.Event(), threading.Event()
    calls = []

    def compare(path, *args, **kwargs):
        calls.append(path)
        entered.set()
        assert release.wait(5)
        return {"sha256": FP}

    monkeypatch.setattr(snapshots, "environment_fingerprint", compare)
    manager = freshness.BackgroundFreshness()
    try:
        text = freshness_notebook.read_text()
        manager.schedule(freshness_notebook, text, {()})
        assert entered.wait(2)
        other = freshness_notebook.with_name("B.lean")
        other.write_text(text)
        manager.schedule(other, text, {()})
        manager.schedule(freshness_notebook, text, {()})
        assert not manager._jobs[freshness_notebook].cancel.is_set()
        release.set()
        manager.wait(5)
        assert calls == [freshness_notebook, other]
        assert manager.take(freshness_notebook, text)[1]["status"] == "compared"
        assert manager.take(other, text)[1]["status"] == "compared"
        assert manager.take(other, text) is None
        for i in range(freshness.MAX_TARGETS + 3):
            manager.schedule(other.with_name(f"N{i}.lean"), text, {()})
        assert len(manager._jobs) <= freshness.MAX_TARGETS
    finally:
        release.set()
        manager.close(freshness.time.monotonic() + 5)


def test_cancelled_git_lock_wait_releases_the_single_worker(
    freshness_notebook, monkeypatch
):
    """A blocked preliminary Git reader exits promptly when superseded."""
    waiting = threading.Event()
    lock = threading.Lock()
    lock.acquire()

    class HeldLock:
        def acquire(self, **kwargs):
            waiting.set()
            return lock.acquire(**kwargs)

    monkeypatch.setattr(fingerprint, "_directory_lock", lambda _: HeldLock())
    cancel = threading.Event()
    errors = []

    def read():
        try:
            fingerprint.git_state(freshness_notebook.parent, None, cancel=cancel)
        except ValueError as error:
            errors.append(str(error))

    worker = threading.Thread(target=read)
    worker.start()
    try:
        assert waiting.wait(2)
        cancel.set()
        worker.join(timeout=2)
        assert not worker.is_alive()
        assert errors == ["Freshness comparison cancelled."]
    finally:
        cancel.set()
        lock.release()
        worker.join(timeout=2)


def test_input_comparison_cancellation_never_matches(checked_input_capture):
    capture, roots, _, _, _ = checked_input_capture
    manifest = capture()
    cancel = threading.Event()
    cancel.set()
    result = checked_inputs.verify(manifest, roots, cancel=cancel)
    assert result["status"] == "unverified" and result["inputs_match"] is None


def test_preliminary_scan_stops_before_walking_after_cancellation(
    freshness_notebook, monkeypatch
):
    def forbidden(*args, **kwargs):
        raise AssertionError("cancelled work must not start a walk")

    monkeypatch.setattr(fingerprint, "describe_project", forbidden)
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(ValueError, match="cancelled"):
        fingerprint.preliminary_fingerprint(
            freshness_notebook, freshness_notebook.read_text(), cancel=cancel
        )


def test_cancelled_git_reaps_group_even_after_leader_exits(
    freshness_notebook, monkeypatch
):
    """An exited leader must not leave a pipe-holding descendant on cancellation."""
    cancel = threading.Event()
    killed = []

    class ExitedLeader:
        pid = 123456789
        returncode = 0
        stdout, stderr = io.BytesIO(), io.BytesIO()

        def communicate(self, timeout):
            cancel.set()
            raise subprocess.TimeoutExpired("git", timeout)

        def poll(self):
            return 0

        def wait(self):
            return 0

    monkeypatch.setattr(fingerprint.subprocess, "Popen", lambda *a, **k: ExitedLeader())
    monkeypatch.setattr(fingerprint.os, "killpg", lambda pid, sig: killed.append(pid))
    with pytest.raises(ValueError, match="cancelled"):
        fingerprint._git_run(["git"], freshness_notebook.parent, {}, 30, cancel)
    assert killed == [ExitedLeader.pid]


@pytest.mark.parametrize("worker", ["_worker", "_freshness_worker"])
def test_preview_defers_scans_during_proof_work(
    freshness_notebook, monkeypatch, worker
):
    """Keep polls unverified during recording and comparison, then resume scanning."""
    monkeypatch.setattr(
        snapshots, "environment_fingerprint", lambda *a, **k: {"sha256": FP}
    )
    service = SourcePreviewService(freshness_notebook)
    try:
        with monkeypatch.context() as patch:
            patch.setattr(service.proof_steps, worker, threading.current_thread())
            pending = service.snapshot(background=True)
            assert pending["project_claims"][0]["current"] is None
            assert pending["preview"]["freshness"]["status"] == "checking"
            assert not service._freshness._jobs
        service.snapshot(background=True)
        service._freshness.wait(5)
        assert service.snapshot(background=True)["project_claims"][0]["current"] is True
    finally:
        service.close()
