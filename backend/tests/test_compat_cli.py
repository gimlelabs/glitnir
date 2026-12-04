"""The check command's promised fields and exit codes, pinned on real Lean output.

Each test copies the frozen corpus project (without its saved sidecars) into a
temporary directory, builds it with the live toolchain and runs
`python -m glitnir.notebook check` in-process.
"""

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from conftest import COMPAT

from glitnir.service.cli import main

CORPUS = COMPAT / "records" / "glitnir-0.2.3"
PROJECT_FILES = ("lakefile.toml", "lean-toolchain", "Compat.lean", "Other.lean")
SIDECARS = ("Compat.glitnir.json", "Compat.glitnir-observations.json")
CHECKED_CLAIM = "theorem checked_claim : 1 + 1 = 2 := by\n  decide\n"


def _project(tmp_path: Path, toolchain: Path, notebook: str | None = None) -> Path:
    """Copy the corpus project without sidecars, build it and return the notebook.

    The corpus is built as is; `notebook`, if given, replaces `Compat.lean`
    afterwards, so it may fail to elaborate and the build stays valid.
    """
    root = tmp_path / "project"
    root.mkdir()
    for name in PROJECT_FILES:
        shutil.copy(CORPUS / name, root / name)
    shutil.copytree(CORPUS / "assets", root / "assets")
    source = root / "Compat.lean"
    result = subprocess.run(
        [str(toolchain / "bin/lake"), "--keep-toolchain", "build"],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=300,
        env={**os.environ, "LEAN_SYSROOT": str(toolchain)},
    )
    assert result.returncode == 0, result.stdout + result.stderr
    if notebook is not None:
        source.write_text(notebook, encoding="utf-8")
    return source


def _run(
    source: Path, capsys: pytest.CaptureFixture[str]
) -> tuple[int, dict[str, object]]:
    """Run the check command and return its exit code and single JSON object."""
    code = main(["check", str(source)])
    result = json.loads(capsys.readouterr().out)
    assert isinstance(result, dict)
    for sidecar in SIDECARS:
        assert not (source.parent / sidecar).exists(), sidecar
    return code, result


def test_live_check_command_reports_the_promised_fields(
    tmp_path: Path, project_toolchain: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Status, theorem name/status/axioms and the absent boundary are promised."""
    source = _project(tmp_path, project_toolchain)
    code, result = _run(source, capsys)
    assert code == 1
    assert result["status"] == "checked_snapshot"
    theorems = result["theorems"]
    assert {t["name"]: t["status"] for t in theorems if not t["example"]} == {
        "checked_claim": "checked",
        "admitted_claim": "admitted",
        "assumed_claim": "assumptions",
    }
    assert any(t["example"] and t["status"] == "checked" for t in theorems)
    for theorem in theorems:
        assert isinstance(theorem["axioms"], list)
        for axiom in theorem["axioms"]:
            assert isinstance(axiom["name"], str)
            assert isinstance(axiom["module"], str)
    by_name = {t["name"]: t for t in theorems}
    assert by_name["checked_claim"]["axioms"] == []
    assert "sorryAx" in [a["name"] for a in by_name["admitted_claim"]["axioms"]]
    assert "compat_axiom" in [a["name"] for a in by_name["assumed_claim"]["axioms"]]
    assert result.get("withheld") is None


def test_live_check_command_exits_zero_when_everything_is_checked(
    tmp_path: Path, project_toolchain: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """A notebook whose every claim checks completes with exit code 0."""
    source = _project(tmp_path, project_toolchain, CHECKED_CLAIM)
    code, result = _run(source, capsys)
    assert result["status"] == "checked_snapshot"
    assert [(t["name"], t["status"]) for t in result["theorems"]] == [
        ("checked_claim", "checked")
    ]
    assert result.get("withheld") is None
    assert code == 0


def test_live_check_command_reports_where_it_stopped(
    tmp_path: Path, project_toolchain: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """A command that fails to elaborate is a withheld boundary and exit code 1."""
    text = CHECKED_CLAIM + '\ndef broken : Nat := "not a number"\n'
    source = _project(tmp_path, project_toolchain, text)
    code, result = _run(source, capsys)
    assert result["status"] == "checked_snapshot"
    withheld = result["withheld"]
    assert isinstance(withheld["from_line"], int)
    assert isinstance(withheld["message"], str)
    assert code == 1


def test_live_check_command_writes_no_sidecar(
    tmp_path: Path, project_toolchain: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Checking the full corpus notebook leaves no saved record beside it."""
    source = _project(tmp_path, project_toolchain)
    _run(source, capsys)
    assert sorted(path.name for path in source.parent.glob("*.glitnir*")) == []
