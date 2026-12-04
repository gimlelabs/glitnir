"""The frozen 0.2.3 proof observation still reads, and reads as stale when it must."""

import json
import shutil
from pathlib import Path

import pytest
from conftest import COMPAT

from glitnir.notebook.proof_observations import load_observation, validate_observation
from glitnir.service import cli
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
#: The report and sidecar formats the observation command promises.
REPORT_FORMAT = "glitnir.proof-observation-report/v1"
OBSERVATION_FORMAT = "glitnir.proof-observations/v1"
#: The frozen 0.2.3 observation as saved by a later recorder payload contract.
FOREIGN_OBSERVATION = (
    COMPAT / "derived/foreign-recorder-0.2.3/Compat.glitnir-observations.json"
)
#: The frozen 0.2.3 observation, whose digest predates the derived edit.
FROZEN_OBSERVATION = COMPAT / "records/glitnir-0.2.3/Compat.glitnir-observations.json"


class _Reached(Exception):
    """Raised where the Lake/Lean input comparison would start."""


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


def _with_recorder(monkeypatch: pytest.MonkeyPatch, producer: dict) -> None:
    """Make the installed recorder identify itself as `producer`."""
    monkeypatch.setattr(
        "glitnir.lean.proof_trace.producer_identity", lambda *a, **k: producer
    )


def test_frozen_observation_loads_and_validates(source):
    """The saved envelope loads and validates against its own source as `ready`."""
    saved = load_observation(source)
    assert saved is not None
    validated = validate_observation(source, saved)
    assert validated is not None
    assert validated["status"] == "ready"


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
    """A different recorder version makes the saved observation stale, not invalid.

    The report's message wording is not an interface; only the status is
    pinned here. That the report then withholds the observation is
    characterization of today's behaviour, not a 1.x promise.
    """
    saved = load_observation(source)
    assert saved is not None
    _with_recorder(monkeypatch, {**saved["producer"], "glitnir_version": "9.9.9"})
    report = _observation_report(source)
    assert report["freshness"]["status"] == "stale"
    assert report["observation"] is None


def test_frozen_observation_is_stale_after_a_source_edit(source):
    """Editing the source after recording leaves the observation historical.

    Only the status is pinned; withholding the observation is characterization
    of today's behaviour, not a 1.x promise.
    """
    with source.open("a", encoding="utf-8") as handle:
        handle.write("\n")
    report = _observation_report(source)
    assert report["freshness"]["status"] == "stale"
    assert report["observation"] is None


def test_observation_command_reports_the_frozen_observation_as_stale(
    source, monkeypatch, capsys
):
    """`python -m glitnir.notebook observation` prints the versioned report.

    With another recorder installed, it completes with exit code 0 and says
    stale before any Lake/Lean comparison could start.
    """
    saved = load_observation(source)
    assert saved is not None
    _with_recorder(monkeypatch, {**saved["producer"], "glitnir_version": "9.9.9"})
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["format"] == REPORT_FORMAT
    assert report["observation_format"] == OBSERVATION_FORMAT
    assert report["freshness"]["status"] == "stale"


def test_the_saved_recorder_reaches_the_input_comparison(source, monkeypatch, capsys):
    """Positive control: with the saved recorder, the comparison is reached.

    So the stale verdicts above come from the recorder difference, not from
    anything that would stop the frozen observation earlier.
    """
    saved = load_observation(source)
    assert saved is not None
    _with_recorder(monkeypatch, saved["producer"])
    reached = []

    def comparison(*args: object, **kwargs: object) -> None:
        """Note that the comparison started, then stop it."""
        reached.append(True)
        raise _Reached

    monkeypatch.setattr("glitnir.lean.proof_trace.inspect_project", comparison)
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert reached == [True]
    assert report["freshness"]["status"] != "stale"


def _foreign_sidecar(source: Path, **changes: str) -> None:
    """Place the derived foreign-recorder sidecar beside `source`, edited.

    Each change replaces one top-level envelope field; the observation itself
    and every other field stay as the derived fixture holds them.
    """
    envelope = json.loads(FOREIGN_OBSERVATION.read_text(encoding="utf-8"))
    envelope.update(changes)
    (source.parent / FOREIGN_OBSERVATION.name).write_text(
        json.dumps(envelope), encoding="utf-8"
    )


def test_an_observation_from_another_recorder_contract_is_stale(source):
    """A later recorder's intact observation is historical, not damaged.

    Only the status is pinned; its goals are never shown.
    """
    _foreign_sidecar(source)
    report = _observation_report(source)
    assert report["freshness"]["status"] == "stale"
    assert report["observation"] is None


def test_a_foreign_observation_with_a_stale_digest_stays_unavailable(source):
    """The newer contract does not excuse an observation its digest disowns."""
    frozen = json.loads(FROZEN_OBSERVATION.read_text(encoding="utf-8"))
    _foreign_sidecar(source, observation_sha256=frozen["observation_sha256"])
    report = _observation_report(source)
    assert report["freshness"]["status"] == "unavailable"
    assert report["observation"] is None


def test_a_foreign_observation_in_an_unknown_envelope_stays_unavailable(source):
    """An envelope format this reader does not know is never read as stale."""
    _foreign_sidecar(source, format="glitnir.proof-observations/v2")
    report = _observation_report(source)
    assert report["freshness"]["status"] == "unavailable"
    assert report["observation"] is None
