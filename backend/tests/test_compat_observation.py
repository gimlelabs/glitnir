"""The frozen 0.2.3 proof observation still reads, and reads as stale when it must."""

import shutil
from pathlib import Path

import pytest
from conftest import COMPAT

from glitnir.notebook.proof_observations import load_observation, validate_observation
from glitnir.service.cli import _observation_report

FIELDS = (
    "id",
    "status",
    "source_sha256",
    "environment",
    "producer",
    "nodes",
    "explanations",
    "errors",
    "warnings",
)


@pytest.fixture
def source(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A scratch copy of the frozen 0.2.3 set; Lean comparison is forbidden."""

    def forbidden(*args: object, **kwargs: object) -> None:
        """Fail if any test reaches the real Lake/Lean input comparison."""
        pytest.fail("Lean comparison must not run")

    monkeypatch.setattr("glitnir.lean.proof_trace.inspect_project", forbidden)
    copy = tmp_path / "glitnir-0.2.3"
    shutil.copytree(COMPAT / "records" / "glitnir-0.2.3", copy)
    return copy / "Compat.lean"


def test_frozen_observation_loads_and_validates(source):
    """The saved envelope loads and validates against its own source."""
    saved = load_observation(source)
    assert saved is not None
    validated = validate_observation(source, saved)
    assert validated is not None
    assert validated["status"] in ("ready", "partial")


def test_frozen_observation_names_its_documented_fields(source):
    """The validated observation and its envelope keep the documented fields."""
    saved = load_observation(source)
    assert saved is not None
    validated = validate_observation(source, saved)
    assert validated is not None
    for field in FIELDS:
        assert field in validated
    assert "created" in saved


def test_frozen_observation_is_stale_after_a_recorder_change(source, monkeypatch):
    """A different recorder version makes the saved observation stale, not invalid."""
    saved = load_observation(source)
    assert saved is not None
    changed = {**saved["producer"], "glitnir_version": "9.9.9"}
    monkeypatch.setattr(
        "glitnir.lean.proof_trace.producer_identity", lambda *a, **k: changed
    )
    report = _observation_report(source)
    assert report["freshness"] == {
        "status": "stale",
        "message": "The proof recorder changed.",
    }
    assert report["observation"] is None


def test_frozen_observation_is_stale_after_a_source_edit(source):
    """Editing the source after recording leaves the observation historical."""
    with source.open("a", encoding="utf-8") as handle:
        handle.write("\n")
    report = _observation_report(source)
    assert report["freshness"] == {
        "status": "stale",
        "message": "The saved source changed.",
    }
    assert report["observation"] is None
