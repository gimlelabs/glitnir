"""Regression tests for the standalone verifier's availability policy."""

import errno
import resource
import subprocess
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from glitnir.lean import goal_resources as resources
from glitnir.lean import observer
from glitnir.service import local_goals
from glitnir.service.goal_store import FrozenGoal, GoalStore, digest


def test_pressure_levels(monkeypatch: pytest.MonkeyPatch) -> None:
    """Critical and unknown readings stop work, normal and warning allow it."""
    for level in (1, 2, 4, 0, 7):
        monkeypatch.setattr(resources, "_pressure_level", lambda: level)
        if level in (1, 2):
            resources.check_pressure()
        else:
            with pytest.raises(resources.ResourceLimit):
                resources.check_pressure()


def test_job_exclusion_and_recovery(tmp_path: Path) -> None:
    """A second process cannot start a job until the owner exits."""
    root = tmp_path.resolve() / "store"
    code = """
import sys
from pathlib import Path
from glitnir.lean.goal_resources import job_slot
with job_slot(Path(sys.argv[1])):
    print('locked', flush=True)
    sys.stdin.read()
"""
    with subprocess.Popen(
        [sys.executable, "-c", code, str(root)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as child:
        try:
            assert child.stdout and child.stdout.readline() == b"locked\n"
            with pytest.raises(resources.Busy):
                with resources.job_slot(root):
                    pytest.fail("overlap")
        finally:
            child.kill()
    with resources.job_slot(root):
        assert root.is_dir()


def test_resource_reply_and_recovery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No exhaustion, contention or cancellation is a mathematical rejection."""
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(local_goals, "bounded_scratch", lambda _: str(tmp_path))
    monkeypatch.setattr(local_goals.tempfile, "tempdir", str(tmp_path))
    request = dict(schema="glitnir.goal/v1", op="inspect", scope="test")
    stop = threading.Event()
    monkeypatch.setattr(resources, "_pressure_level", lambda: 4)
    reply = local_goals.run_request(request, stop)
    assert reply["status"] == "unavailable" and reply["reason"] == "resource_limit"
    assert "receipt" not in reply
    monkeypatch.setattr(resources, "_pressure_level", lambda: 1)
    with resources.job_slot(tmp_path.resolve() / ".glitnir-goals"):
        assert local_goals.run_request(request, stop)["reason"] == "busy"
        assert (
            local_goals.run_request(dict(request, op="history"), stop)["reason"]
            == "busy"
        )
        assert (
            local_goals.run_request(dict(request, op="selection"), stop)["goal_id"]
            is None
        )
    assert local_goals.run_request(request, stop)["generation"] == 0
    stop.set()
    assert local_goals.run_request(request, stop)["status"] == "cancelled"


def test_small_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    """Both the live sampler and the peak bound use the same byte ceiling."""
    monkeypatch.setattr(resources, "MEMORY_BYTES", 4096)
    assert observer.goal_memory_bound(4, 1023) == 4096
    for parent, child in [(5, 1023), (0, 1), (1, 0)]:
        with pytest.raises(resources.ResourceLimit):
            observer.goal_memory_bound(parent, child)
    for rows in (b"1 0 2\n2 1 3\n", b"", b"1 0 0\n"):
        with pytest.raises(resources.ResourceLimit):
            observer._job_rss(rows, 1)


def test_capture_pressure_is_scoped(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pressure during capture interrupts the standalone path only."""
    from glitnir.lean.project_snapshot import _CapturePaths

    monkeypatch.setattr(resources, "_pressure_level", lambda: 4)
    paths = _CapturePaths(1e12, threading.Event())
    paths._check()
    token = resources.GOAL_DEADLINE.set(1e12)
    try:
        with pytest.raises(resources.ResourceLimit):
            paths._check()
    finally:
        resources.GOAL_DEADLINE.reset(token)
        paths.close()


def test_resource_abort_during_publication(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The final gate must roll back the insert and allow a fresh attempt."""
    store = GoalStore(tmp_path / "store")
    goal = FrozenGoal.create("True", b"fixture", "empty")
    store.stage(goal)
    store.select("demo", 0, goal.id)
    _, approval = store.approved("demo", 1, goal.id)
    receipt = dict(
        status="verified",
        assignment=dict(
            scope="demo",
            goal_id=goal.id,
            generation=1,
            authorization_id=approval,
            submission_sha256=digest(b"p"),
        ),
        challenge_sha256=digest(goal.challenge),
        solution_sha256=digest(b"s"),
        provenance_sha256=digest(b"v"),
    )

    stop = threading.Event()

    def publish() -> int:
        return store.record(
            "demo",
            1,
            goal.id,
            receipt,
            cancel=stop,
            deadline=1e12,
            proof=b"p",
            solution=b"s",
            provenance=b"v",
        )

    monkeypatch.setattr(resources, "_pressure_level", lambda: 4)
    with pytest.raises(resources.ResourceLimit):
        publish()
    assert store.latest("demo") is None
    monkeypatch.setattr(resources, "_pressure_level", lambda: 1)

    monkeypatch.setattr(resource, "getrusage", lambda _: SimpleNamespace(ru_maxrss=0))
    with pytest.raises(resources.ResourceLimit):
        publish()
    assert store.latest("demo") is None
    monkeypatch.setattr(resource, "getrusage", lambda _: SimpleNamespace(ru_maxrss=10))

    def cancel_now() -> int:
        stop.set()
        return 1

    with monkeypatch.context() as patch:
        patch.setattr("glitnir.service.goal_store.goal_high_water", cancel_now)
        with pytest.raises(ValueError, match="stopped"):
            publish()
    assert store.latest("demo") is None
    stop.clear()
    assert publish() == 50
    assert store.latest("demo") == receipt


def test_freeze_and_approval_cancel_at_gate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stop during the last measurement rolls back proposal and approval writes."""
    store = GoalStore(tmp_path / "store")
    goal = FrozenGoal.create("True", b"fixture", "empty")
    stop = threading.Event()
    tools = SimpleNamespace(
        deadline=1e12,
        compile=lambda *_: (b"fixture", {"theorems": [{"status": "admitted"}]}, {}),
        inspect=lambda *_: {},
    )
    monkeypatch.setattr(local_goals, "_tools", lambda _: tools)

    def cancel_now() -> int:
        stop.set()
        return 1

    monkeypatch.setattr(local_goals, "goal_high_water", cancel_now)
    base = dict(schema="glitnir.goal/v1", scope="test")
    with pytest.raises(ValueError, match="Stopped"):
        local_goals.dispatch(
            store, dict(base, op="freeze", specification="True", policy="empty"), stop
        )
    with pytest.raises(ValueError, match="unavailable"):
        store.load(goal.id)
    store.stage(goal)
    stop.clear()
    with pytest.raises(ValueError, match="Stopped"):
        local_goals.dispatch(
            store, dict(base, op="approve", generation=0, goal_id=goal.id), stop
        )
    assert store.selection("test") == (0, None)


def test_pressure_read_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """An absent native pressure API cannot be interpreted as normal."""
    monkeypatch.setattr(resources.sys, "platform", "darwin")
    monkeypatch.setattr(resources.ctypes, "CDLL", lambda _: object())
    with pytest.raises(resources.ResourceLimit):
        resources.check_pressure()


def test_resource_errors_are_not_rejections(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Propagate resource failures from the proof path without storing a receipt."""
    home = tmp_path.resolve()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setattr(local_goals, "bounded_scratch", lambda _: str(home))
    monkeypatch.setattr(local_goals.tempfile, "tempdir", str(home))
    monkeypatch.setattr(resources, "_pressure_level", lambda: 1)
    store = GoalStore(home / ".glitnir-goals")
    goal = FrozenGoal.create("True", b"fixture", "empty")
    store.stage(goal)
    store.select("demo", 0, goal.id)
    request = dict(
        schema="glitnir.goal/v1",
        op="verify",
        scope="demo",
        goal_id=goal.id,
        generation=1,
        source=local_goals.wrapper("True", "True.intro"),
    )

    def compile_proof(*args: object) -> None:
        raise failure

    monkeypatch.setattr(
        local_goals,
        "_tools",
        lambda _: SimpleNamespace(build="a" * 64, compile=compile_proof),
    )
    for failure in (
        MemoryError(),
        OSError(errno.ENOSPC, "full scratch"),
        resources.ResourceLimit("Lean memory limit"),
    ):
        result = local_goals.run_request(request, threading.Event())
        assert (
            result["status"] == "unavailable" and result["reason"] == "resource_limit"
        )
        assert "receipt" not in result and store.latest("demo") is None
