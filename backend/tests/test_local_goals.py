"""Contract, custody and lifecycle tests for the standalone local verifier."""

import json
import sqlite3
import threading
from pathlib import Path

import pytest

from glitnir.lean.goal_checker import GoalTools, validate_export
from glitnir.lean.sandbox import SandboxUnavailable, seatbelt_profile
from glitnir.service.goal_store import FrozenGoal, GoalStore, canonical, digest

SPEC = "Nat.zero ≠ Nat.succ Nat.zero"


def test_reopen_supersede_retire_and_collect(tmp_path: Path) -> None:
    """A proposal is inert until approved and a retired assignment stays retired."""
    home = tmp_path / "goals"
    store = GoalStore(home)
    goal = FrozenGoal.create(SPEC, b"example", "empty")
    store.stage(goal)
    assert store.selection("demo") == (0, None)
    with pytest.raises(ValueError):
        store.load("0" * 64)
    assert store.select("demo", 0, goal.id) == 1
    reopened = GoalStore(home)
    assert reopened.load(goal.id) == goal
    assert reopened.selection("demo") == (1, goal.id)
    with pytest.raises(ValueError):
        reopened.select("demo", 0, None)
    next_goal = FrozenGoal.create(SPEC, b"second", "standard")
    store.stage(next_goal)
    assert next_goal.id != goal.id
    assert store.select("demo", 1, next_goal.id) == 2
    with pytest.raises(ValueError):
        reopened.record(
            "demo",
            1,
            goal.id,
            {"status": "verified"},
            cancel=threading.Event(),
            deadline=10**11,
        )
    assert reopened.select("demo", 2, None) == 3
    assert store.selection("demo") == (3, None)
    assert store.history("demo") == ["approve", "supersede", "approve", "revoke"]
    store.stage(FrozenGoal.create(SPEC, b"discard", "empty"))
    assert store.collect(10**11) == 1
    assert store.load(goal.id) == goal


def test_corrupt_blob_and_symlinks_fail_closed(tmp_path: Path) -> None:
    """Never re-elaborate missing or altered challenges or follow a replaced path."""
    root = tmp_path / "goals"
    store = GoalStore(root)
    goal = FrozenGoal.create(SPEC, b"original", "standard")
    store.stage(goal)
    with sqlite3.connect(store.path) as db:
        db.execute("UPDATE goals SET challenge = ?", (b"tampered",))
    with pytest.raises(ValueError):
        store.select("demo", 0, goal.id)
    assert store.selection("demo") == (0, None)
    link = tmp_path / "link"
    link.symlink_to(root)
    with pytest.raises(ValueError):
        GoalStore(link)
    old = store.path.rename(root / "old")
    store.path.symlink_to(old)
    with pytest.raises(ValueError):
        store.load(goal.id)


def test_manifest_matches_reviewed_vectors() -> None:
    """The runtime derives exactly the contract identifier."""
    vectors = Path(__file__).parents[2] / "docs/immutable-goals/vectors.json"
    for case in json.loads(vectors.read_bytes())["manifests"]:
        assert (
            digest(b"glitnir.goal/v1\0" + canonical(json.loads(case["canonical"])))
            == case["goal_id"]
        )
    goal = FrozenGoal.create(SPEC, b"challenge", "standard")
    assert json.loads(goal.manifest)["policy"]["definition_holes"] == []
    with pytest.raises(ValueError):
        FrozenGoal.create(SPEC, b"challenge", "custom")


def test_data_grant_is_never_executable(tmp_path: Path) -> None:
    """Data grants cannot be promoted through a broader executable root."""
    data = tmp_path / "export"
    data.touch()
    profile = seatbelt_profile([], [], data=[data])
    assert "(deny file-map-executable" in profile
    assert "(deny process-exec" in profile
    with pytest.raises(SandboxUnavailable):
        seatbelt_profile([tmp_path], [], data=[data])


def test_incomplete_metadata_and_unpinned_helper(tmp_path: Path) -> None:
    """No executable fallback and no trusting the parser to check its header."""
    for data in (b"", b"{}\n", b'{"meta":{}}\n', b'{"meta":{},"meta":{}}\n'):
        with pytest.raises(ValueError):
            validate_export(data)
    fake = tmp_path / "judge"
    fake.write_bytes(b"not an executable")
    with pytest.raises(ValueError):
        GoalTools(fake, "0" * 64, threading.Event())


def test_requests_cannot_supply_trusted_inputs(tmp_path: Path) -> None:
    """No client-specified approval, export or receipt may flow into a check."""
    from glitnir.service.local_goals import dispatch

    store = GoalStore(tmp_path / "store")
    for operation in ("verify", "approve", "freeze", "retire", "inject"):
        with pytest.raises(ValueError):
            dispatch(
                store,
                {
                    "schema": "glitnir.goal/v1",
                    "scope": "local",
                    "op": operation,
                    "approval": "injected",
                    "challenge": "fake",
                },
                threading.Event(),
            )


def test_exact_proof_region() -> None:
    """Do not match arbitrary Lean declarations or normalize the goal text."""
    from glitnir.lean.goal_checker import wrapper
    from glitnir.service.local_goals import extract

    source = wrapper(SPEC, "by\n  intro h\n  cases h")
    assert extract(SPEC, source) == "by\n  intro h\n  cases h"
    for text in (
        source + "#check True\n",
        source.replace("Goal.answer", "Alias"),
        source.replace(SPEC, "True"),
        source.replace("Goal.target :=", "True :="),
    ):
        with pytest.raises(ValueError):
            extract(SPEC, text)


def test_deletion_does_not_revalidate_an_old_generation(tmp_path: Path) -> None:
    """A stale approval cannot become live after deletion and recreation."""
    store = GoalStore(tmp_path / "store")
    goal = FrozenGoal.create(SPEC, b"example", "empty")
    store.stage(goal)
    store.select("demo", 0, goal.id)
    store.select("demo", 1, None)
    store.delete("demo", 2)
    assert store.selection("demo") == (3, None)
    store.stage(goal)
    with pytest.raises(ValueError):
        store.select("demo", 0, goal.id)


def test_cancel_before_publication_rolls_back(tmp_path: Path) -> None:
    """A cancelled dispatch cannot publish while waiting on the storage lock."""
    store = GoalStore(tmp_path / "store")
    goal = FrozenGoal.create(SPEC, b"example", "empty")
    store.stage(goal)
    store.select("demo", 0, goal.id)
    _, approval = store.approved("demo", 1, goal.id)
    receipt = dict(
        assignment=dict(
            scope="demo",
            authorization_id=approval,
            generation=1,
            goal_id=goal.id,
            submission_sha256=digest(b"p"),
        ),
        challenge_sha256=digest(goal.challenge),
        status="verified",
        solution_sha256=digest(b"s"),
        provenance_sha256=digest(b"v"),
    )
    stopped = threading.Event()
    stopped.set()
    with pytest.raises(ValueError, match="stopped"):
        store.record(
            "demo",
            1,
            goal.id,
            receipt,
            proof=b"p",
            solution=b"s",
            provenance=b"v",
            cancel=stopped,
            deadline=10**11,
        )
    assert store.latest("demo") is None


def test_confined_goal_cannot_opt_out(monkeypatch, tmp_path: Path) -> None:
    """Even an explicitly unconfined ordinary session cannot authorize a goal."""
    from glitnir.lean import sandbox

    monkeypatch.setenv(sandbox.UNSANDBOXED_VARIABLE, "1")
    monkeypatch.setattr(sandbox, "_bubblewrap", lambda: None)
    monkeypatch.setattr(sandbox, "_seatbelt", lambda: None)
    with pytest.raises(SandboxUnavailable):
        sandbox.confine(["lean"], readable=[], cwd=tmp_path, data=[tmp_path])


def test_linux_refuses_overlapping_data(monkeypatch, tmp_path: Path) -> None:
    """No executable root can include a data grant on either platform."""
    from glitnir.lean import sandbox

    (tmp_path / "proof").touch()
    monkeypatch.setattr(sandbox, "_bubblewrap", lambda: "/usr/bin/bwrap")
    with pytest.raises(SandboxUnavailable):
        sandbox.confine(
            ["/bin/true"], readable=[tmp_path], cwd=tmp_path, data=(tmp_path / "proof",)
        )


def test_budget_overrun_cannot_report_success() -> None:
    """Check all supervised descendants, not just the largest process."""
    from glitnir.lean.observer import _job_rss

    sample = b"100 1 8000\n101 100 1024\n102 101 22\n103 1 50000\n"
    assert _job_rss(sample, 100) == 9046 * 1024
    with pytest.raises(ValueError):
        _job_rss(sample, 5)
    with pytest.raises(ValueError, match="memory"):
        _job_rss(sample + b"104 102 8388608\n", 100)


def test_peak_budget_catches_short_lived_children() -> None:
    """A child that exited between polls still consumes the acceptance budget."""
    from glitnir.lean.observer import goal_memory_bound

    assert goal_memory_bound(20, 10) == 60
    with pytest.raises(ValueError, match="memory"):
        goal_memory_bound(1, 2 * 1024**3)
    with pytest.raises(ValueError):
        goal_memory_bound(10, 0)


def test_goal_scratch_requires_bounded_volume(tmp_path: Path) -> None:
    """Scratch space cannot silently fall back to the ordinary system disk."""
    from glitnir.service.local_goals import bounded_scratch

    with pytest.raises(ValueError):
        bounded_scratch(None)
    with pytest.raises(ValueError):
        bounded_scratch(str(tmp_path / "missing"))


def test_linux_requires_non_executable_data(tmp_path: Path) -> None:
    """A plain read-only mount does not prove that executable mappings fail."""
    from glitnir.lean._exec_guard import require_noexec

    with pytest.raises(ValueError):
        require_noexec([], lambda _: 0)
    with pytest.raises(ValueError):
        require_noexec([str(tmp_path)], lambda _: 0)
    require_noexec([str(tmp_path)], lambda _: 8)


def test_approval_requires_measured_inspection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An incomplete resource check cannot activate a staged proposal."""
    from glitnir.service import local_goals

    store = GoalStore(tmp_path / "goals")
    goal = FrozenGoal.create(SPEC, b"example", "empty")
    store.stage(goal)
    monkeypatch.setattr(
        local_goals, "_tools", lambda _: type("Tools", (), {"inspect": lambda *_: {}})
    )

    def missing() -> int:
        raise ValueError("unmeasured")

    monkeypatch.setattr(local_goals, "goal_high_water", missing)
    with pytest.raises(ValueError, match="unmeasured"):
        local_goals.dispatch(
            store,
            dict(
                schema="glitnir.goal/v1",
                op="approve",
                scope="demo",
                goal_id=goal.id,
                generation=0,
            ),
            threading.Event(),
        )
    assert store.selection("demo") == (0, None)
