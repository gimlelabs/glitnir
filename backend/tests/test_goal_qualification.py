"""Tests for offline qualification evidence."""

import runpy
from pathlib import Path


def test_nearest_rank_p95() -> None:
    """The empirical p95 of twenty observations excludes only the maximum."""
    script = Path(__file__).parents[1] / "scripts/check_local_goals.py"
    p95 = runpy.run_path(str(script))["p95"]
    assert p95(list(range(20, 0, -1))) == 19
    assert p95([1, 4, 2]) == 4


def test_release_record_requires_current_pin_and_exact_entry() -> None:
    """An obsolete list, a changed identity or a revoked build cannot qualify."""
    import hashlib
    import json

    import pytest

    script = Path(__file__).parents[1] / "scripts/audit_goal_release.py"
    audit = runpy.run_path(str(script))["require_qualified"]
    entry = {"verifier_build_sha256": "a" * 64, "os": "Darwin"}
    document = dict(
        schema="glitnir.goal.qualification/v1",
        qualified=[entry],
        revoked_verifier_build_sha256=[],
    )
    data = json.dumps(document).encode()
    pin = hashlib.sha256(data).hexdigest()
    audit(data, pin, entry)
    for wrong in ("0" * 64, ""):
        with pytest.raises(ValueError):
            audit(data, wrong, entry)
    with pytest.raises(ValueError):
        audit(data, pin, dict(entry, os="Linux"))
    for override in (
        dict(qualified=[]),
        dict(schema="unknown"),
        dict(revoked_verifier_build_sha256=["a" * 64]),
    ):
        updated = json.dumps(dict(document, **override)).encode()
        with pytest.raises(ValueError):
            audit(updated, hashlib.sha256(updated).hexdigest(), entry)


def test_stock_rejection_is_specific_to_kernel_exit() -> None:
    """The stock CLI reports the exit code but suppresses child detail."""
    script = Path(__file__).parents[1] / "scripts/check_goal_corpus.py"
    matches = runpy.run_path(str(script))["stock_rejection"]
    stock = (
        b"Running Lean default kernel on solution\n"
        b"Lean default kernel rejected the solution\n"
        b"error: Lean default exited with 1\n"
    )
    assert matches(stock)
    assert not matches(stock.replace(b"with 1", b"with 125"))
    assert not matches(b"bwrap: failed\n" + stock)


def test_release_report_binds_gates_and_evidence() -> None:
    """Evidence from another build or a partial benchmark never qualifies."""
    import pytest

    script = Path(__file__).parents[1] / "scripts/audit_goal_release.py"
    module = runpy.run_path(str(script))
    check = module["check_report"]
    identity = {
        "wheel_sha256": "a" * 64,
        "vsix_sha256": "b" * 64,
        "verifier_build_sha256": "c" * 64,
    }
    report = dict(
        schema="glitnir.goal.report/v1",
        identity=identity,
        gates={gate: "passed" for gate in module["GATES"]},
        samples_per_state=20,
        cold_p95_seconds=300,
        warm_p95_seconds=60,
    )
    check(report, identity)
    for wrong in (
        dict(gates={}),
        dict(gates=dict(report["gates"], functional="failed")),
        dict(samples_per_state=1),
        dict(warm_p95_seconds=61),
        dict(cold_p95_seconds=float("nan")),
        dict(identity={}),
    ):
        with pytest.raises(ValueError):
            check(dict(report, **wrong), identity)


def test_sample_exited_verifier(monkeypatch, tmp_path: Path) -> None:
    """An exited verifier can remain visible with zero RSS until reaped."""
    import subprocess
    from types import SimpleNamespace

    import pytest

    from glitnir.lean.goal_resources import ResourceLimit

    script = Path(__file__).parents[1] / "scripts/check_local_goals.py"
    sample = runpy.run_path(str(script))["_sample"]
    monkeypatch.setattr(subprocess, "check_output", lambda *a, **k: b"42 1 0\n")
    process = SimpleNamespace(pid=42, poll=lambda: 0)
    assert sample(process, tmp_path)[0] == 0
    process.poll = lambda: None
    with pytest.raises(ResourceLimit):
        sample(process, tmp_path)
