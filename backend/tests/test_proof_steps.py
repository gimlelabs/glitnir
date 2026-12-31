"""Editor proof observation lifecycle is explicit, cancellable and read-only."""

import hashlib
import shutil
import threading

import pytest
from conftest import COMPAT, settle

from glitnir.service.proof_steps import ProofSteps


def test_saved_proof_steps_survive_reopen_without_rerunning_lean(tmp_path, monkeypatch):
    """A new preview reads recorded goals only after source validation."""
    from glitnir.lean.proof_trace import producer_identity
    from glitnir.notebook.proof_observations import observation_path
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    start = source.read_bytes().index(b"trivial")
    calls = []

    def observe(_path, **_options):
        calls.append(1)
        return {
            "status": "ready",
            "nodes": [
                {
                    "start": start,
                    "end": start + 7,
                    "parent": None,
                    "before": ["⊢ True"],
                    "after": [],
                    "declaration": "t",
                    "kind": "tactic",
                }
            ],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        }

    monkeypatch.setattr(proof_steps, "trace_file", observe)
    first = ProofSteps(source)
    try:
        first.start(digest)
        first._worker.join(timeout=2)
        assert observation_path(source).is_file()
        assert first._result["saved"] is True
    finally:
        first.close()

    second = ProofSteps(source)
    try:
        pending = second.snapshot()
        assert pending["freshness"]["status"] == "checking"
        assert pending["nodes"] == []
        second._freshness_worker.join(timeout=2)
        resumed = second.snapshot()
        assert resumed["saved"] is True
        assert resumed["freshness"]["status"] == "unverified"
        assert resumed["nodes"][0]["text"] == "trivial"
        checking_again = second.snapshot()
        assert checking_again["freshness"]["status"] == "checking"
        assert checking_again["nodes"] == []
        second._freshness_worker.join(timeout=2)
        assert second.snapshot()["nodes"][0]["text"] == "trivial"
        assert calls == [1]
    finally:
        second.close()


@pytest.mark.parametrize(
    "change", [{"glitnir_version": "0.1.0"}, {"observer_sha256": "0" * 64}]
)
def test_old_recorder_is_reported_before_polling(tmp_path, monkeypatch, change):
    """Show can request a new recording without disclosing old goals."""
    from glitnir.lean.proof_trace import producer_identity
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial")
    saved = {
        "id": "previous",
        "status": "ready",
        "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "producer": {**producer_identity(), **change},
        "environment": {},
        "created": "earlier",
        "nodes": [{"text": "old goal"}],
    }
    monkeypatch.setattr(proof_steps, "load_observation", lambda _: saved)
    steps = ProofSteps(source)
    try:
        result = steps.snapshot()
        assert result["freshness"]["status"] == "stale"
        assert result["freshness"]["reason"] == "recorder_changed"
        assert result["nodes"] == []
        assert steps._freshness_worker is None
        assert steps._worker is None
    finally:
        steps.close()


def test_saved_goals_hide_when_source_changes_and_recover_if_restored(
    tmp_path, monkeypatch
):
    """A changed source never receives raw saved goals from the trace endpoint."""
    from glitnir.lean.proof_trace import producer_identity
    from glitnir.notebook.proof_observations import save_observation

    source = tmp_path / "A.lean"
    original = "theorem t : True := by\n  trivial\n"
    source.write_text(original)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    start = source.read_bytes().index(b"trivial")
    save_observation(
        source,
        {
            "id": "a" * 32,
            "status": "ready",
            "source_sha256": digest,
            "nodes": [
                {
                    "start": start,
                    "end": start + 7,
                    "parent": None,
                    "before": ["⊢ True"],
                    "after": [],
                    "declaration": "t",
                    "kind": "tactic",
                }
            ],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        },
    )
    service = ProofSteps(source)
    try:
        assert service.snapshot()["freshness"]["status"] == "checking"
        service._freshness_worker.join(timeout=2)
        current = service.snapshot()
        assert current["freshness"]["status"] == "unverified"
        assert current["nodes"][0]["text"] == "trivial"
        source.write_text("theorem t : True := by\n  exact True.intro\n")
        assert service.snapshot()["nodes"] == []
        service._freshness_worker.join(timeout=2)
        stale = service.snapshot()
        assert stale["freshness"]["status"] == "stale"
        assert stale["nodes"] == []
        source.write_text(original)
        assert service.snapshot()["freshness"]["status"] == "checking"
        service._freshness_worker.join(timeout=2)
        restored = service.snapshot()
        assert restored["freshness"]["status"] == "unverified"
        assert restored["nodes"][0]["text"] == "trivial"
    finally:
        service.close()


def test_save_failure_keeps_observation_in_memory(tmp_path, monkeypatch):
    """Read-only notebooks still show goals and explain that saving failed."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()

    def fail(*_args):
        raise OSError("read-only directory")

    monkeypatch.setattr(
        proof_steps,
        "trace_file",
        lambda *_a, **_k: {
            "status": "ready",
            "nodes": [],
            "errors": [],
            "warnings": [],
        },
    )
    monkeypatch.setattr(proof_steps, "save_observation", fail)
    service = ProofSteps(source)
    try:
        service.start(digest)
        service._worker.join(timeout=2)
        assert service._result["status"] == "ready"
        assert "read-only directory" in service._result["save_error"]
    finally:
        service.close()


def test_cancel_after_recording_finishes_does_not_erase_a_saved_result(
    tmp_path, monkeypatch
):
    """The saving phase has a clear boundary after which Cancel is too late."""
    from glitnir.lean.proof_trace import producer_identity
    from glitnir.notebook.proof_observations import observation_path
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    entered, release = threading.Event(), threading.Event()
    actual_save = proof_steps.save_observation

    def delayed(*args, **kwargs):
        entered.set()
        release.wait(3)
        return actual_save(*args, **kwargs)

    monkeypatch.setattr(
        proof_steps,
        "trace_file",
        lambda *_args, **_options: {
            "status": "ready",
            "nodes": [],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        },
    )
    monkeypatch.setattr(proof_steps, "save_observation", delayed)
    service = ProofSteps(source)
    try:
        service.start(digest)
        assert entered.wait(2)
        assert service.snapshot()["status"] == "saving"
        service.cancel()
        release.set()
        service._worker.join(timeout=2)
        assert service.snapshot()["status"] == "ready"
        assert observation_path(source).is_file()
    finally:
        release.set()
        service.close()


def test_malformed_saved_goals_never_reach_the_preview(tmp_path, monkeypatch):
    """Matching provenance cannot turn malformed on-disk nodes into UI data."""
    import json

    from glitnir.lean.proof_trace import producer_identity
    from glitnir.notebook.proof_observations import observation_path, save_observation

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    save_observation(
        source,
        {
            "id": "a" * 32,
            "status": "ready",
            "source_sha256": digest,
            "nodes": [],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        },
    )
    saved = json.loads(observation_path(source).read_text())
    saved["observation"]["nodes"] = [{"start": -1}]
    saved["observation_sha256"] = hashlib.sha256(
        json.dumps(
            saved["observation"],
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    observation_path(source).write_text(json.dumps(saved))
    service = ProofSteps(source)
    try:
        assert service.snapshot()["nodes"] == []
        service._freshness_worker.join(timeout=2)
        answer = service.snapshot()
        assert answer["nodes"] == []
        assert answer["status"] == "unavailable"
        assert "invalid" in answer["message"]
    finally:
        service.close()


def test_a_foreign_recorder_observation_leaves_the_preview_idle(tmp_path):
    """An observation from a later recorder contract shows no goals and no error.

    The editor treats it as it treats any sidecar it cannot load: idle, with
    no comparison started, so it is never called invalid.
    """
    project = tmp_path / "glitnir-0.2.3"
    shutil.copytree(COMPAT / "records" / "glitnir-0.2.3", project)
    foreign = COMPAT / "derived/foreign-recorder-0.2.3/Compat.glitnir-observations.json"
    shutil.copyfile(foreign, project / foreign.name)
    service = ProofSteps(project / "Compat.lean")
    try:
        assert service.snapshot() == {"status": "idle", "nodes": []}
        assert service._freshness_worker is None
        with pytest.raises(ValueError, match="different proof recorder"):
            service.start("a" * 64)
        assert (project / foreign.name).read_bytes() == foreign.read_bytes()
    finally:
        service.close()


def test_trace_worker_stays_idle_until_requested_and_cancels(tmp_path, monkeypatch):
    """Cancellation clears observations and blocks overlapping workers."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    entered, release = threading.Event(), threading.Event()
    calls = []

    def observe(path, **options):
        calls.append((path, options))
        entered.set()
        release.wait(3)
        return {"status": "ready", "nodes": [{"id": 0}]}

    monkeypatch.setattr(proof_steps, "trace_file", observe)
    service = ProofSteps(source, timeout_ms=42_000)
    try:
        assert service.snapshot() == {"status": "idle", "nodes": []}
        assert not calls
        first = service.start(digest)
        assert entered.wait(2)
        assert first["status"] == "running"
        with pytest.raises(ValueError, match="running"):
            service.start(digest)
        service.cancel()
        assert calls[0][1]["cancel"].is_set()
        assert calls[0][1]["timeout_ms"] == 42_000
    finally:
        release.set()
        service.close()
    result = service.snapshot()
    assert result["id"] == first["id"]
    assert result["status"] == "cancelled"
    assert result["nodes"] == []
    assert not source.with_suffix(".forseti.json").exists()
    assert not source.with_suffix(".glitnir.json").exists()
    with pytest.raises(ValueError, match="closed"):
        service.start(digest)


def test_failed_trace_unblocks_refresh(tmp_path, monkeypatch):
    """Unexpected worker failures reach the user instead of staying busy."""
    from glitnir.service import proof_steps

    def fail(*args, **kwargs):
        raise RuntimeError("fixture failure")

    monkeypatch.setattr(proof_steps, "trace_file", fail)
    service = ProofSteps(tmp_path / "A.lean")
    with pytest.raises(ValueError, match="sha256"):
        service.start("bad")
    service.start("a" * 64)
    service.close()
    assert service.snapshot()["status"] in ("unavailable", "cancelled")


def test_finished_trace_is_compared_off_request_thread_and_cancelled_on_close(
    tmp_path, monkeypatch
):
    """A slow comparison does not hold an HTTP read or survive preview close."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    entered, release = threading.Event(), threading.Event()
    calls = []

    def observe(_path, **_options):
        return {"status": "ready", "nodes": [{"id": 0}]}

    def freshness(_path, _trace, **options):
        calls.append(options["cancel"])
        entered.set()
        release.wait(3)
        return {"status": "matched"}

    monkeypatch.setattr(proof_steps, "trace_file", observe)
    monkeypatch.setattr(proof_steps, "trace_freshness", freshness)
    service = ProofSteps(source)
    try:
        service.start(digest)
        assert service._worker is not None
        service._worker.join(timeout=2)
        assert not service._worker.is_alive()
        assert service.snapshot()["freshness"]["status"] == "checking"
        assert entered.wait(2)
        assert service.snapshot()["freshness"]["status"] == "checking"
        service.close()
        assert calls[0].is_set()
    finally:
        release.set()
        service.close()


def test_finished_trace_comparison_restarts_after_result_is_read(tmp_path, monkeypatch):
    """A past match cannot be reused for a later trace request."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    statuses = iter(("matched", "stale", "matched"))

    monkeypatch.setattr(
        proof_steps,
        "trace_file",
        lambda *_args, **_options: {
            "status": "ready",
            "nodes": [{"id": 0, "before": ["⊢ True"], "after": []}],
            "explanations": [{"authored_id": "step"}],
        },
    )
    monkeypatch.setattr(
        proof_steps,
        "trace_freshness",
        lambda *_args, **_options: {"status": next(statuses)},
    )
    service = ProofSteps(source)
    try:
        service.start(digest)
        service._worker.join(timeout=2)
        checking = service.snapshot()
        assert checking["freshness"]["status"] == "checking"
        assert checking["nodes"] == []
        assert checking["explanations"] == []
        service._freshness_worker.join(timeout=2)
        matched = service.snapshot()
        assert matched["freshness"]["status"] == "matched"
        assert matched["nodes"][0]["before"] == ["⊢ True"]
        checking_again = service.snapshot()
        assert checking_again["freshness"]["status"] == "checking"
        assert checking_again["nodes"] == []
        service._freshness_worker.join(timeout=2)
        stale = service.snapshot()
        assert stale["freshness"]["status"] == "stale"
        assert stale["nodes"] == []
        assert stale["explanations"] == []
        assert service.snapshot()["freshness"]["status"] == "checking"
        service._freshness_worker.join(timeout=2)
        restored = service.snapshot()
        assert restored["freshness"]["status"] == "matched"
        assert restored["nodes"][0]["before"] == ["⊢ True"]
    finally:
        service.close()


@pytest.mark.parametrize("source_change", ["removed", "invalid_utf8"])
def test_unavailable_source_withholds_memory_goals_and_restores_them(
    tmp_path, monkeypatch, source_change
):
    """An unreadable source never exposes an older in-memory observation."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    original = b"theorem t : True := by trivial\n"
    source.write_bytes(original)
    digest = hashlib.sha256(original).hexdigest()
    monkeypatch.setattr(
        proof_steps,
        "trace_file",
        lambda *_args, **_options: {
            "status": "ready",
            "nodes": [{"id": 0, "before": ["⊢ True"], "after": []}],
        },
    )
    monkeypatch.setattr(
        proof_steps,
        "trace_freshness",
        lambda *_args, **_options: {
            "status": "unavailable",
            "message": "Project inputs unavailable.",
        },
    )
    service = ProofSteps(source)
    try:
        service.start(digest)
        service._worker.join(timeout=2)
        if source_change == "removed":
            source.unlink()
        else:
            source.write_bytes(b"\xff")
        assert service.snapshot()["nodes"] == []
        service._freshness_worker.join(timeout=2)
        unavailable = service.snapshot()
        assert unavailable["freshness"]["status"] == "stale"
        assert unavailable["nodes"] == []
        source.write_bytes(original)
        assert service.snapshot()["nodes"] == []
        service._freshness_worker.join(timeout=2)
        historical = service.snapshot()
        assert historical["freshness"]["status"] == "unavailable"
        assert historical["nodes"][0]["before"] == ["⊢ True"]
    finally:
        service.close()


def test_editor_trace_routes_are_explicit_and_do_not_write_metadata(
    tmp_path, monkeypatch
):
    """The preview starts, polls and cancels proof-step observations."""
    import http.client
    import json

    from glitnir.lean.proof_trace import producer_identity
    from glitnir.service import proof_steps
    from glitnir.service.preview import SourcePreviewService
    from glitnir.service.server import make_server

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    calls = []

    def observe(path, **options):
        calls.append(options)
        return {
            "status": "ready",
            "nodes": [],
            "environment": {"kind": "read_only_live_dependencies"},
            "producer": producer_identity(),
        }

    monkeypatch.setattr(proof_steps, "trace_file", observe)
    service = SourcePreviewService(source)
    server = make_server(service, 0)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()

    def request(path, method="GET", body=None, headers=True):
        connection = http.client.HTTPConnection(
            "127.0.0.1", server.server_port, timeout=5
        )
        connection.request(
            method,
            path,
            json.dumps(body) if body is not None else None,
            (
                {
                    "X-Glitnir": server.RequestHandlerClass.auth_token,
                    "Content-Type": "application/json",
                }
                if headers
                else {}
            ),
        )
        response = connection.getresponse()
        result = response.status, json.loads(response.read())
        connection.close()
        return result

    try:
        assert request("/api/proof/trace")[1]["status"] == "idle"
        assert not calls
        body = {"sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "claim": "t"}
        assert request("/api/proof/start", "POST", body, headers=False)[0] == 403
        status, first = request("/api/proof/start", "POST", body)
        assert status == 202
        assert first["wait_for_update"] is True
        assert request("/api/proof/trace?wait=1", headers=False)[0] == 403
        settle(service)
        recorded = request("/api/proof/trace")[1]
        assert recorded["wait_for_update"] is True
        if recorded.get("freshness", {}).get("status") == "checking":
            recorded = request("/api/proof/trace?wait=1")[1]
        assert recorded["id"] == first["id"]
        assert recorded["status"] == "ready"
        assert recorded["freshness"]["status"] == "unverified"
        source.write_text("theorem t : False := by\n  trivial\n")
        changed = request("/api/proof/trace")[1]
        if changed.get("freshness", {}).get("status") == "checking":
            service.proof_steps._freshness_worker.join(timeout=2)
            changed = request("/api/proof/trace")[1]
        assert changed["freshness"]["status"] == "stale"
        assert "claim" not in calls[0]
        assert request("/api/proof/cancel", "POST", {})[0] == 202
        assert not source.with_suffix(".forseti.json").exists()
        assert not source.with_suffix(".glitnir.json").exists()
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=3)
        service.close()


def test_cancel_route_reports_that_saving_is_already_finishing(tmp_path, monkeypatch):
    """The API never claims a sidecar write was cancelled after saving began."""
    import http.client
    import json

    from glitnir.lean.proof_trace import producer_identity
    from glitnir.service import proof_steps
    from glitnir.service.preview import SourcePreviewService
    from glitnir.service.server import make_server

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    entered, release = threading.Event(), threading.Event()
    actual_save = proof_steps.save_observation

    def delayed(*args, **kwargs):
        entered.set()
        release.wait(3)
        return actual_save(*args, **kwargs)

    monkeypatch.setattr(proof_steps, "save_observation", delayed)
    monkeypatch.setattr(
        proof_steps,
        "trace_file",
        lambda *_args, **_options: {
            "status": "ready",
            "nodes": [],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        },
    )
    service = SourcePreviewService(source)
    server = make_server(service, 0)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()

    def request(path, body):
        connection = http.client.HTTPConnection(
            "127.0.0.1", server.server_port, timeout=5
        )
        connection.request(
            "POST",
            path,
            json.dumps(body),
            {
                "X-Glitnir": server.RequestHandlerClass.auth_token,
                "Content-Type": "application/json",
            },
        )
        response = connection.getresponse()
        answer = response.status, json.loads(response.read())
        connection.close()
        return answer

    try:
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        assert request("/api/proof/start", {"sha256": digest})[0] == 202
        assert entered.wait(2)
        assert request("/api/proof/cancel", {}) == (200, {"status": "saving"})
        release.set()
        service.proof_steps._worker.join(timeout=2)
        assert service.proof_steps.snapshot()["status"] == "ready"
    finally:
        release.set()
        server.shutdown()
        server.server_close()
        worker.join(timeout=3)
        service.close()


def test_completion_wait_wakes_after_comparison(tmp_path, monkeypatch):
    """A pending reader sees exactly one comparison and wakes on completion."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    service = ProofSteps(source)
    release = threading.Event()
    calls = []

    def compare(*args, **kwargs):
        calls.append(1)
        release.wait(3)
        return {"status": "matched"}

    monkeypatch.setattr(proof_steps, "trace_freshness", compare)
    service._result = {"id": "test", "status": "ready", "nodes": [{"id": 0}]}
    try:
        assert service.snapshot()["nodes"] == []
        wait = service._changed.wait

        def waiting(timeout):
            release.set()
            assert wait(timeout), "completion should notify the waiting request"
            return True

        monkeypatch.setattr(service._changed, "wait", waiting)
        result = service.snapshot(wait=True)
        assert calls == [1]
        assert result["freshness"]["status"] == "matched"
        assert result["nodes"] == [{"id": 0}]
    finally:
        release.set()
        service.close()


def test_comparison_wait_after_stop_and_immediate_retry(tmp_path, monkeypatch):
    """Retry must wait for the cancelled reader to exit before sampling again."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    service = ProofSteps(source)
    release = threading.Event()
    calls = []

    def compare(*args, **kwargs):
        calls.append(1)
        if len(calls) == 1:
            release.wait(3)
            return {"status": "matched"}
        return {"status": "stale"}

    monkeypatch.setattr(proof_steps, "trace_freshness", compare)
    service._result = {"id": "test", "status": "ready", "nodes": [{"id": 0}]}
    try:
        assert service.snapshot()["nodes"] == []
        assert service.cancel() == "comparison_stopped"
        assert service.snapshot()["freshness"]["status"] == "checking"
        wait = service._changed.wait

        def waiting(timeout):
            release.set()
            assert wait(timeout), "completion should notify the waiting request"
            return True

        monkeypatch.setattr(service._changed, "wait", waiting)
        result = service.snapshot(wait=True)
        assert result["id"] == "test" and result["nodes"] == []
        assert result["freshness"]["status"] == "checking"
        service._freshness_worker.join(timeout=2)
        assert service.snapshot(wait=True)["freshness"]["status"] == "stale"
        assert calls == [1, 1]
    finally:
        release.set()
        service.close()


def test_wait_stopped_mid_comparison_keeps_recording_id(tmp_path, monkeypatch):
    """Stop wakes the outstanding request without exposing an unvalidated trace."""
    from glitnir.service import proof_steps

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    service = ProofSteps(source)
    release = threading.Event()

    def compare(*args, **kwargs):
        release.wait(3)
        return {"status": "matched"}

    monkeypatch.setattr(proof_steps, "trace_freshness", compare)
    service._result = {"id": "test", "status": "ready", "nodes": [{"id": 0}]}
    try:
        assert service.snapshot()["nodes"] == []
        wait = service._changed.wait

        def stop(timeout):
            worker = threading.Thread(target=service.cancel)
            worker.start()
            return wait(timeout)

        monkeypatch.setattr(service._changed, "wait", stop)
        assert service.snapshot(wait=True) == {
            "id": "test",
            "status": "cancelled",
            "nodes": [],
        }
    finally:
        release.set()
        service.close()
