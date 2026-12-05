"""Pin how old readers treat newer or damaged data, gaps and guards alike.

A full check leaves a records file it cannot read untouched and says why its
results were not saved, the check command refuses an execution provider's
result it cannot validate, and an observation from a newer recorder contract
reads as stale rather than damaged: all of them are guards.
"""

import hashlib
import json
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest
from conftest import COMPAT, check_and_wait, fake_result, patch_service_name

import glitnir.execution as execution
from glitnir.notebook.check_records import (
    RESULTS_MALFORMED,
    records_path,
    save_records,
    saved_evidence,
    with_evidence,
)
from glitnir.notebook.records_schema import Records
from glitnir.service import cli
from glitnir.service import preview as source_preview
from glitnir.service.cli import _observation_report
from glitnir.service.preview import SourcePreviewService

NOTEBOOK = "/-! # Title -/\ntheorem result : True := by\n  trivial\n"
#: The claim `fake_result` reports.
STUBBED_CLAIM = "A.result"
#: The fake checker captures no input map; saving succeeds with unknown currency.
UNVERIFIED_CHECK_MESSAGE = (
    "ok Actual checking inputs have not been recorded; "
    "saved-result freshness is unverified."
)
#: What the check command prints for a provider result it cannot validate.
REFUSED = {
    "status": "unavailable",
    "message": "Execution provider demo returned an invalid result.",
    "theorems": [],
}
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


#: Records files a full check cannot read; the check leaves each one untouched.
UNREADABLE = {
    "unknown_format": lambda path: json.dumps(
        {"format": "glitnir.project-checks/v9", "claims": []}
    ),
    "malformed_json": lambda path: '{"format": "glitnir.project-checks/v2", ',
    "invalid_evidence_entry": _records_with_a_broken_evidence_entry,
}
#: What the check's message names for each unreadable file, after the refusal.
UNREADABLE_REASON = {
    "unknown_format": (
        "A.glitnir.json was written in the format glitnir.project-checks/v9, "
        "which this version of Glitnir does not read; update Glitnir or move it "
        "aside (rename it) before saving check results."
    ),
    "malformed_json": (
        "A.glitnir.json exists but cannot be read; move it aside (rename it) "
        "before saving check results."
    ),
    "invalid_evidence_entry": (
        "A.glitnir.json exists but cannot be read, and may have been written by "
        "a newer Glitnir; move it aside (rename it) before saving check results."
    ),
}


@pytest.mark.parametrize("case", UNREADABLE.keys())
def test_a_full_check_never_replaces_a_records_file_it_cannot_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    """A full check leaves a records file it cannot read byte for byte.

    The service's check is stubbed wherever the service looks it up. The
    check's result is still shown, and its message says why it was not saved.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    sidecar = tmp_path / "A.glitnir.json"
    sidecar.write_text(UNREADABLE[case](path))
    before = sidecar.read_bytes()
    check = _checked(path, monkeypatch)
    assert sidecar.read_bytes() == before
    assert check["status"] == "checked_snapshot"
    assert "Results could not be saved" in check["message"]
    assert check["message"] == (
        f"ok Results could not be saved: {UNREADABLE_REASON[case]}"
    )
    if case == "unknown_format":
        assert "glitnir.project-checks/v9" in check["message"]


@pytest.mark.parametrize("case", UNREADABLE.keys())
def test_the_preview_names_a_records_file_it_cannot_read(
    tmp_path: Path, case: str
) -> None:
    """The snapshot says why saved results are missing, on every reopen.

    It carries the same sentence a refused save would, for saving results.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    (tmp_path / "A.glitnir.json").write_text(UNREADABLE[case](path))
    assert _snapshot(path)["records_error"] == UNREADABLE_REASON[case].replace(
        "saving check results", "saving results"
    )


def test_the_preview_has_no_records_error_for_no_file_or_a_readable_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Nothing at the sidecar path, or records it reads, is no error."""
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    assert _snapshot(path)["records_error"] is None
    _checked(path, monkeypatch)
    assert (tmp_path / "A.glitnir.json").is_file()
    assert _snapshot(path)["records_error"] is None


def _snapshot(path: Path) -> dict:
    """The snapshot a fresh preview of `path` shows."""
    service = SourcePreviewService(path)
    try:
        return dict(service.snapshot())
    finally:
        service.close()


def _checked(
    path: Path, monkeypatch: pytest.MonkeyPatch, result: dict | None = None
) -> dict:
    """Run a stubbed full check of `path` and return the check it shows.

    The check finds `result`, or `fake_result` for the file when None.
    """
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    found = fake_result(sha) if result is None else result
    patch_service_name(monkeypatch, "check_project", lambda *a, **k: found)
    service = SourcePreviewService(path)
    try:
        check_and_wait(service, sha)
        return service.snapshot()["preview"]["check"]
    finally:
        service.close()


def test_a_full_check_with_no_records_file_saves_its_results(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """With nothing at the sidecar path there is nothing to keep: it is saved."""
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    check = _checked(path, monkeypatch)
    assert check["message"] == UNVERIFIED_CHECK_MESSAGE
    records = json.loads((tmp_path / "A.glitnir.json").read_text())
    assert [claim["name"] for claim in records["claims"]] == [STUBBED_CLAIM]


def test_a_full_check_never_saves_results_that_would_not_read_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A result with one malformed theorem leaves the saved records as they were.

    Saving it would write a file no reader loads again. The result is still
    shown, and its message says it was not saved.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    _checked(path, monkeypatch)
    sidecar = tmp_path / "A.glitnir.json"
    before = sidecar.read_bytes()
    malformed = fake_result(hashlib.sha256(path.read_bytes()).hexdigest())
    malformed["theorems"][0]["axioms"] = None
    check = _checked(path, monkeypatch, malformed)
    assert sidecar.read_bytes() == before
    assert check["status"] == "checked_snapshot"
    assert check["message"] == f"ok Results could not be saved: {RESULTS_MALFORMED}."


def test_a_full_check_never_replaces_a_directory_at_the_records_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A directory at the sidecar path is left alone and the result still shown."""
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    sidecar = tmp_path / "A.glitnir.json"
    sidecar.mkdir()
    check = _checked(path, monkeypatch)
    assert sidecar.is_dir()
    assert list(sidecar.iterdir()) == []
    # The stable writer lock remains; the refused records path is untouched.
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        ".A.glitnir.json.lock",
        "A.glitnir.json",
        "A.lean",
    ]
    assert check["status"] == "checked_snapshot"
    assert check["message"] == (
        "ok Results could not be saved: A.glitnir.json exists but cannot be read; "
        "move it aside (rename it) before saving check results."
    )


def test_a_full_check_never_replaces_a_symlink_at_the_records_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A symlink is not followed: it and its target are left, the result shown."""
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    target = tmp_path / "elsewhere.json"
    target.write_text(_records_with_a_broken_evidence_entry(path))
    before = target.read_bytes()
    sidecar = tmp_path / "A.glitnir.json"
    sidecar.symlink_to(target)
    check = _checked(path, monkeypatch)
    assert sidecar.is_symlink()
    assert target.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        ".A.glitnir.json.lock",
        "A.glitnir.json",
        "A.lean",
        "elsewhere.json",
    ]
    assert check["status"] == "checked_snapshot"
    assert check["message"] == (
        "ok Results could not be saved: A.glitnir.json exists but cannot be read; "
        "move it aside (rename it) before saving check results."
    )


#: An evidence entry another process saves while a check is under way.
EVIDENCE_ENTRY = {
    "prefix_sha256": "p",
    "fingerprint": "f" * 64,
    "provider": "demo",
    "created": "2026-10-14T00:00:00Z",
    "snapshot": {
        "format": "glitnir.evidence/v1",
        "series": {"times": [0.0], "values": [[1.0]], "names": ["x"]},
        "finite": True,
        "provenance": [],
    },
}


def test_a_full_check_carries_over_records_that_became_readable_meanwhile(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Records another process writes before the check's last read are kept.

    The check starts with no records file; another process then saves
    evidence, just before the check reads the records it will replace. The
    check's results are saved with that evidence carried over.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    read = source_preview.load_records

    def written_meanwhile(notebook: Path) -> Records | None:
        """Save evidence as another process would, then read as the check does."""
        save_records(notebook, with_evidence(None, "k", EVIDENCE_ENTRY, ["k"]))
        return read(notebook)

    monkeypatch.setattr(source_preview, "load_records", written_meanwhile)
    check = _checked(path, monkeypatch)
    assert check["message"] == UNVERIFIED_CHECK_MESSAGE
    records = json.loads(records_path(path).read_text())
    assert [claim["name"] for claim in records["claims"]] == [STUBBED_CLAIM]
    assert saved_evidence(records) == {"k": EVIDENCE_ENTRY}


#: Records a later version writes, in a format this one does not read.
LATER_RECORDS = json.dumps({"format": "glitnir.project-checks/v9", "claims": []})


def test_a_full_check_decides_from_its_last_read_of_the_records(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A newer records file that appears after an earlier look is never replaced.

    Any earlier look found nothing to refuse (stubbed: it finds no reason); a
    later version then writes its records just before the check reads the
    records it would replace. That last read decides: the file is kept byte
    for byte and the result is shown, unsaved.
    """
    path = tmp_path / "A.lean"
    path.write_text(NOTEBOOK)
    sidecar = records_path(path)
    read = source_preview.load_records

    def written_meanwhile(notebook: Path) -> Records | None:
        """Write the later version's records, then read as the check does."""
        sidecar.write_text(LATER_RECORDS)
        return read(notebook)

    monkeypatch.setattr(source_preview, "load_records", written_meanwhile)
    monkeypatch.setattr(source_preview, "unreadable_reason", lambda *args: None)
    check = _checked(path, monkeypatch)
    assert sidecar.read_text() == LATER_RECORDS
    assert check["status"] == "checked_snapshot"
    assert check["message"] == (
        "ok Results could not be saved: A.glitnir.json changed while the check "
        "results were being saved; check again."
    )


def _unvalidated_result(*args: object, **kwargs: object) -> dict[str, object]:
    """A provider's check result whose theorems are not a list."""
    return {"status": "checked_snapshot", "theorems": "not a list"}


def test_the_check_command_refuses_a_malformed_provider_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
) -> None:
    """Under an execution provider a result it cannot validate is unavailable."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := True.intro\n")
    monkeypatch.setattr(cli, "selected_name", lambda: "demo")
    monkeypatch.setattr(cli, "from_environment", lambda: object())
    monkeypatch.setattr(cli, "check_remote", _unvalidated_result)
    assert cli.main(["check", str(source)]) == 2
    assert capsys.readouterr().out == json.dumps(REFUSED) + "\n"


def test_a_selected_provider_with_a_malformed_result_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
) -> None:
    """The same guard, with the provider selected as a user selects one.

    `GLITNIR_EXECUTION_BACKEND` names an installed `glitnir.execution` entry
    point; nothing in the check command is patched.
    """
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := True.intro\n")
    provider = execution.ExecutionProvider(
        name="demo",
        configured=lambda: "settings",
        identity=lambda path: None,
        check=_unvalidated_result,
    )
    entry = SimpleNamespace(name="demo", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "demo")
    monkeypatch.setattr(execution.metadata, "entry_points", lambda **_: (entry,))
    assert cli.main(["check", str(source)]) == 2
    assert capsys.readouterr().out == (
        '{"status": "unavailable", "message": "Execution provider demo returned '
        'an invalid result.", "theorems": []}\n'
    )


def test_an_observation_from_a_newer_recorder_reads_as_stale(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An observation with a payload this reader does not know is stale.

    The sidecar is the derived foreign-recorder fixture: the frozen 0.2.3
    observation with a newer payload contract. It is reported as historical,
    not as damaged, and its goals stay hidden, before any Lake/Lean comparison.
    """

    def forbidden(*args: object, **kwargs: object) -> None:
        """Fail if the report reaches the real Lake/Lean input comparison."""
        pytest.fail("Lean comparison must not run")

    monkeypatch.setattr("glitnir.lean.proof_trace.inspect_project", forbidden)
    project = tmp_path / "glitnir-0.2.3"
    shutil.copytree(COMPAT / "records" / "glitnir-0.2.3", project)
    shutil.copyfile(FOREIGN_OBSERVATION, project / FOREIGN_OBSERVATION.name)
    report = _observation_report(project / "Compat.lean")
    assert report["freshness"] == {
        "status": "stale",
        "message": "The proof recorder changed.",
    }
    assert report["observation"] is None
