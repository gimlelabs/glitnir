"""Saved proof observations stay bounded and separate from check records."""

import hashlib
import json
import stat
from pathlib import Path

import pytest

from glitnir.lean.proof_trace import producer_identity
from glitnir.notebook.proof_observations import (
    load_observation,
    observation_path,
    save_observation,
    validate_observation,
)


def _trace(source: Path) -> dict:
    """Return a small recorded tactic with a frozen environment identity."""
    data = source.read_bytes()
    start = data.index(b"trivial")
    return {
        "id": "a" * 32,
        "status": "ready",
        "source_sha256": hashlib.sha256(data).hexdigest(),
        "environment": {
            "kind": "frozen_snapshot",
            "toolchain": "leanprover/lean4:v4.36.0",
            "environment_sha256": "b" * 64,
            "project": "/private/should-not-be-saved",
        },
        "producer": producer_identity(),
        "nodes": [
            {
                "start": start,
                "end": start + len("trivial"),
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
    }


def test_observation_round_trip_is_versioned_bounded_and_separate(tmp_path: Path):
    """A saved observation survives a new reader without touching check records."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    checks = source.with_suffix(".glitnir.json")
    checks.write_text('{"checks":"untouched"}')

    save_observation(source, _trace(source))

    target = observation_path(source)
    assert target.name == "A.glitnir-observations.json"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    saved = json.loads(target.read_text())
    assert saved["format"] == "glitnir.proof-observations/v1"
    assert len(saved["observation_sha256"]) == 64
    assert saved["observation"]["environment"] == {
        "kind": "frozen_snapshot",
        "toolchain": "leanprover/lean4:v4.36.0",
        "environment_sha256": "b" * 64,
    }
    assert "/private/should-not-be-saved" not in target.read_text()
    assert checks.read_text() == '{"checks":"untouched"}'
    loaded = load_observation(source)
    assert loaded is not None
    validated = validate_observation(source, loaded)
    assert validated is not None
    assert validated["nodes"][0]["text"] == "trivial"


def test_a_saved_observation_is_flushed_to_disk_before_and_after_replacing(
    tmp_path: Path, durable_writes: list[str]
):
    """The new file is synced before it replaces the old, its directory after."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    save_observation(source, _trace(source))
    assert durable_writes == ["file", "replace", "directory"]
    assert load_observation(source) is not None


def test_changed_source_never_validates_saved_goals(tmp_path: Path):
    """A historical envelope can be reported, but its goals need matching source."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    save_observation(source, _trace(source))
    source.write_text("theorem t : True := by\n  exact True.intro\n")

    loaded = load_observation(source)
    assert loaded is not None
    assert validate_observation(source, loaded) is None


def test_oversized_or_malformed_observation_is_not_saved_or_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """Bad sidecars cannot produce goals or replace an earlier good record."""
    from glitnir.notebook import proof_observations

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    save_observation(source, _trace(source))
    original = observation_path(source).read_bytes()
    monkeypatch.setattr(proof_observations, "MAX_SAVED_BYTES", 128)
    with pytest.raises(ValueError, match="limit"):
        save_observation(source, _trace(source))
    assert observation_path(source).read_bytes() == original

    monkeypatch.setattr(proof_observations, "MAX_SAVED_BYTES", 16 * 1024 * 1024)
    saved = json.loads(original)
    saved["observation"]["id"] = "not-a-run-id"
    observation_path(source).write_text(json.dumps(saved))
    assert load_observation(source) is None


def test_failed_atomic_replace_keeps_previous_observation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A failed writer leaves the previous sidecar and no temporary file."""
    from glitnir.notebook import sidecar_files

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    save_observation(source, _trace(source))
    previous = observation_path(source).read_bytes()

    def fail(*_args: object) -> None:
        raise OSError("replace failed")

    monkeypatch.setattr(sidecar_files.os, "replace", fail)
    with pytest.raises(OSError, match="replace failed"):
        save_observation(source, _trace(source))
    assert observation_path(source).read_bytes() == previous
    assert not list(tmp_path.glob(".A.glitnir-observations.json.*.tmp"))


def test_altered_goal_content_and_conflicting_toolchain_are_refused(
    tmp_path: Path,
) -> None:
    """The sidecar digest binds the display text and provenance fields."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    trace = _trace(source)
    save_observation(source, trace)
    saved = json.loads(observation_path(source).read_text())
    saved["observation"]["nodes"][0]["before"] = ["⊢ False"]
    observation_path(source).write_text(json.dumps(saved))
    assert load_observation(source) is None

    trace["environment"]["toolchain"] = "leanprover/lean4:v4.34.0"
    with pytest.raises(ValueError, match="toolchain"):
        save_observation(source, trace)
