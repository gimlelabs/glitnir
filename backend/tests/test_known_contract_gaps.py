"""Characterize two known gaps in how old readers treat newer data.

Passing these tests confirms the gaps, not their resolution. A future fix should
replace the affected assertions with guards: a full check must leave a records
file in an unknown format untouched, and the check command must reject a
provider result it cannot validate.
"""

import hashlib
import json
from pathlib import Path

import pytest
from conftest import check_and_wait, fake_result

from glitnir.service import cli
from glitnir.service import preview as source_preview
from glitnir.service.preview import SourcePreviewService


def test_known_gap_a_full_check_replaces_an_unknown_format_records_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A full check overwrites a records file whose format this reader cannot read."""
    path = tmp_path / "A.lean"
    path.write_text("/-! # Title -/\ntheorem result : True := by\n  trivial\n")
    sidecar = tmp_path / "A.glitnir.json"
    sidecar.write_text(
        json.dumps({"format": "glitnir.project-checks/v9", "claims": []})
    )
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    monkeypatch.setattr(
        source_preview, "check_project", lambda *a, **k: fake_result(sha)
    )
    service = SourcePreviewService(path)
    try:
        check_and_wait(service, sha)
    finally:
        service.close()
    assert json.loads(sidecar.read_text())["format"] == "glitnir.project-checks/v2"


def test_known_gap_the_check_command_trusts_a_provider_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Under an execution provider the check command prints its result unvalidated."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := True.intro\n")
    monkeypatch.setattr(cli, "from_environment", lambda: object())
    monkeypatch.setattr(
        cli,
        "check_remote",
        lambda *a, **k: {"status": "checked_snapshot", "theorems": "not a list"},
    )
    with pytest.raises(TypeError):
        cli.main(["check", str(source)])
