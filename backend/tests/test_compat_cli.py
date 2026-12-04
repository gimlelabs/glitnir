"""The check command's promised fields and exit codes, pinned on real Lean output.

Each test copies the frozen corpus project (without its saved sidecars) into a
temporary directory, declares the Lean version this build supports, builds it
with the live toolchain and runs `python -m glitnir.notebook check` in-process.
"""

import json
import shutil
from pathlib import Path

import pytest
from conftest import COMPAT, COMPAT_PROJECT_FILES, build_compat_project

from glitnir.lean.project_inspection import TOOLCHAIN
from glitnir.service.cli import main

CORPUS = COMPAT / "records" / "glitnir-0.2.3"
#: A set whose project declares an older Lean than this build checks.
OLD_CORPUS = COMPAT / "records" / "dev-build-0.1.9"
CHECKED_CLAIM = "theorem checked_claim : 1 + 1 = 2 := by\n  decide\n"
#: CHECKED_CLAIM, a blank line, then a command that cannot elaborate on line 4.
BROKEN = CHECKED_CLAIM + '\ndef broken : Nat := "not a number"\n'
BROKEN_LINE = 4


@pytest.fixture(autouse=True)
def local_execution(monkeypatch: pytest.MonkeyPatch) -> None:
    """Check locally, whatever execution provider the environment selects."""
    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)


def _project(tmp_path: Path, toolchain: Path, notebook: str | None = None) -> Path:
    """Copy and build the corpus project without sidecars; return the notebook.

    The corpus is built as is; `notebook`, if given, replaces `Compat.lean`
    afterwards, so it may fail to elaborate and the build stays valid.
    """
    root = tmp_path / "project"
    root.mkdir()
    source = build_compat_project(root, toolchain, CORPUS)
    if notebook is not None:
        source.write_text(notebook, encoding="utf-8")
    return source


def _run(
    source: Path, capsys: pytest.CaptureFixture[str]
) -> tuple[int, dict[str, object]]:
    """Run the check command; return its exit code and single JSON object.

    The command writes nothing: no saved record appears beside the notebook.
    """
    code = main(["check", str(source)])
    result = json.loads(capsys.readouterr().out)
    assert isinstance(result, dict)
    assert sorted(path.name for path in source.parent.glob("*.glitnir*")) == []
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
    assert {
        t["name"]: t["status"] for t in theorems if not t.get("example", False)
    } == {
        "checked_claim": "checked",
        "admitted_claim": "admitted",
        "assumed_claim": "assumptions",
    }
    assert any(t.get("example", False) and t["status"] == "checked" for t in theorems)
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
    """A command that fails to elaborate is a withheld boundary and exit code 1.

    The boundary names the broken command's line; the claim before it is
    still reported checked.
    """
    source = _project(tmp_path, project_toolchain, BROKEN)
    code, result = _run(source, capsys)
    assert result["status"] == "checked_snapshot"
    withheld = result["withheld"]
    assert withheld["from_line"] == BROKEN_LINE
    assert isinstance(withheld["message"], str)
    assert [(t["name"], t["status"]) for t in result["theorems"]] == [
        ("checked_claim", "checked")
    ]
    assert code == 1


def test_live_check_command_refuses_another_lean_version(
    tmp_path: Path, project_toolchain: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """A project declaring another Lean version is unavailable, exit code 2.

    The 0.1.9 set's project declares the Lean it was written with; it is
    refused up front, so no Lean runs and nothing is built.
    """
    declared = (OLD_CORPUS / "lean-toolchain").read_text(encoding="utf-8").strip()
    assert declared != TOOLCHAIN
    root = tmp_path / "project"
    for name in COMPAT_PROJECT_FILES + ("lean-toolchain",):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(OLD_CORPUS / name, root / name)
    code, result = _run(root / "Compat.lean", capsys)
    assert result["status"] == "unavailable"
    assert code == 2
