"""Characterize known gaps in how old readers treat newer or damaged data.

Passing these tests confirms the gaps, not their resolution. A future fix should
replace the affected assertions with guards: a full check must leave a records
file it cannot read untouched, the check command must reject a provider result
it cannot validate, and an observation from a newer recorder should not read
as damaged.
"""

import hashlib
import json
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest
from conftest import COMPAT, check_and_wait, fake_result, patch_service_name

import glitnir.execution as execution
from glitnir.service import cli
from glitnir.service.cli import _observation_report
from glitnir.service.preview import SourcePreviewService

NOTEBOOK = "/-! # Title -/\ntheorem result : True := by\n  trivial\n"
#: The claim `fake_result` reports.
STUBBED_CLAIM = "A.result"
#: Python's own words for indexing a string by a key, which the gap B check hits.
STRING_INDEX = "string indices must be integers"
#: The observation derived from the frozen 0.2.3 one with a newer payload.
FOREIGN_OBSERVATION = (
    COMPAT / "derived/foreign-recorder-0.2.3/Compat.glitnir-observations.json"
)


def _records_with_a_broken_evidence_entry(path: Path) -> str:
    """A v2 records file this reader loads, but for one invalid evidence entry."""
    records = {
        "format": "glitnir.project-checks/v2",
        "source_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "environment": {"fingerprint": "f" * 64},
        "claims": [],
        "non_claims": [],
        "withheld": None,
        "evidence": {"0" * 64: {"snapshot": "not an evidence snapshot"}},
    }
    return json.dumps(records)


#: Records files a full check cannot read; each is replaced by the check today.
UNREADABLE = {
    "unknown_format": lambda path: json.dumps(
        {"format": "glitnir.project-checks/v9", "claims": []}
    ),
    "malformed_json": lambda path: '{"format": "glitnir.project-checks/v2", ',
    "invalid_evidence_entry": _records_with_a_broken_evidence_entry,
}


@pytest.mark.parametrize("make", UNREADABLE.values(), ids=UNREADABLE.keys())
def test_known_gap_a_full_check_replaces_a_records_file_it_cannot_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, make
) -> None:
    """A full check overwrites a records file this reader cannot read.

    The service's check is stubbed wherever the service looks it up; the file
    afterwards is the stub's fresh result, and what was there is gone.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    sidecar = tmp_path / "A.glitnir.json"
    before = make(path)
    sidecar.write_text(before)
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    patch_service_name(monkeypatch, "check_project", lambda *a, **k: fake_result(sha))
    service = SourcePreviewService(path)
    try:
        check_and_wait(service, sha)
    finally:
        service.close()
    after = sidecar.read_text()
    assert after != before
    records = json.loads(after)
    assert records["format"] != "glitnir.project-checks/v9"
    assert [claim["name"] for claim in records["claims"]] == [STUBBED_CLAIM]
    assert "evidence" not in records


def _unvalidated_result(*args: object, **kwargs: object) -> dict[str, object]:
    """A provider's check result whose theorems are not a list."""
    return {"status": "checked_snapshot", "theorems": "not a list"}


def test_known_gap_the_check_command_trusts_a_provider_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Under an execution provider the check command prints its result unvalidated."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := True.intro\n")
    monkeypatch.setattr(cli, "from_environment", lambda: object())
    monkeypatch.setattr(cli, "check_remote", _unvalidated_result)
    with pytest.raises(TypeError, match=STRING_INDEX):
        cli.main(["check", str(source)])


def test_known_gap_a_selected_execution_provider_result_is_trusted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The same gap, with the provider selected as a user selects one.

    `GLITNIR_EXECUTION_BACKEND` names an installed `glitnir.execution` entry
    point; nothing in the check command is patched.
    """
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := True.intro\n")
    provider = execution.ExecutionProvider(
        name="example",
        configured=lambda: "settings",
        identity=lambda path: None,
        check=_unvalidated_result,
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")
    monkeypatch.setattr(execution.metadata, "entry_points", lambda **_: (entry,))
    with pytest.raises(TypeError, match=STRING_INDEX):
        cli.main(["check", str(source)])


def test_known_gap_an_observation_from_a_newer_recorder_reads_as_invalid(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An observation with a payload this reader does not know is unavailable.

    The sidecar is the derived foreign-recorder fixture: the frozen 0.2.3
    observation with a newer payload contract. It is reported as damaged
    rather than as historical, before any Lake/Lean comparison.
    """

    def forbidden(*args: object, **kwargs: object) -> None:
        """Fail if the report reaches the real Lake/Lean input comparison."""
        pytest.fail("Lean comparison must not run")

    monkeypatch.setattr("glitnir.lean.proof_trace.inspect_project", forbidden)
    project = tmp_path / "glitnir-0.2.3"
    shutil.copytree(COMPAT / "records" / "glitnir-0.2.3", project)
    shutil.copyfile(FOREIGN_OBSERVATION, project / FOREIGN_OBSERVATION.name)
    report = _observation_report(project / "Compat.lean")
    assert report["freshness"]["status"] == "unavailable"
    assert report["observation"] is None
