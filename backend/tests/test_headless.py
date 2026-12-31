"""The headless protocol keeps candidate inputs and verdicts bound."""

import hashlib
import io
import json
import sys
from pathlib import Path
from typing import Any

import pytest

from glitnir.service import headless


def test_candidate_protocol(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Carry the caller's saved hash and candidate location to the checker."""
    source = tmp_path / "File.lean"
    request = {
        "source_sha256": "a" * 64,
        "candidate": {
            "insert_after_line": 1,
            "block": "theorem demo : True := trivial",
            "theorem": "demo",
        },
    }

    def candidate(path: Path, **kwargs: Any) -> dict[str, object]:
        assert path == source
        assert kwargs["expected_sha256"] == request["source_sha256"]
        assert kwargs["insert_after_line"] == 1
        assert kwargs["theorem"] == "demo"
        assert kwargs["exact_name"] is True
        kwargs["observe"](
            {
                "environment_sha256": "b" * 64,
                "theorems": [{"name": "demo", "proposition_sha256": "c" * 64}],
            }
        )
        return {"status": "checked", "message": "checked", "axioms": [], "type": "True"}

    monkeypatch.setattr(headless, "check_candidate", candidate)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(request)))
    assert headless.main([str(source)]) == 0
    response = json.loads(capsys.readouterr().out)
    assert response["schema"] == "glitnir.headless/v1"
    assert response["source_sha256"] == request["source_sha256"]
    assert response["result"]["status"] == "checked"
    assert response["environment_sha256"] == "b" * 64
    assert response["result"]["proposition_sha256"] == "c" * 64


def test_file_preserves_withheld_result(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Carry partial file status through the protocol without granting a verdict."""
    snapshot = {"status": "checked_snapshot", "withheld": {"from_line": 2}}

    def project(path: Path, **kwargs: object) -> dict[str, object]:
        assert path == tmp_path / "File.lean"
        assert kwargs["expected_sha256"] == "a" * 64
        return {**snapshot, "statement_environment_sha256": "b" * 64}

    monkeypatch.setattr(headless, "check_project", project)
    response = headless.check(tmp_path / "File.lean", {"source_sha256": "a" * 64})
    assert response["mode"] == "file"
    assert response["result"] == snapshot


def test_candidate_snapshot_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """An unavailable snapshot yields no environment binding or checked verdict."""

    def candidate(path: Path, **kwargs: object) -> None:
        raise headless.SnapshotError("Saved source changed; refresh and retry.")

    monkeypatch.setattr(headless, "check_candidate", candidate)
    response = headless.check(
        tmp_path / "File.lean",
        {
            "source_sha256": "a" * 64,
            "candidate": {"insert_after_line": 1, "theorem": "demo", "block": "x"},
        },
    )
    assert response["environment_sha256"] is None
    assert response["result"]["status"] == "unavailable"


def test_live_standalone_verdicts(project_toolchain: object, tmp_path: Path) -> None:
    """A first-command failure has no prefix to replay but still has a verdict."""
    source = tmp_path / "Source.lean"

    def run(proof: str) -> dict[str, Any]:
        text = f"theorem addingZero (n : Nat) : 0 + n = n := by\n  {proof}\n"
        source.write_text(text)
        return headless.check(
            source, {"source_sha256": hashlib.sha256(text.encode()).hexdigest()}
        )["result"]

    bad = run("rfl")
    assert bad["status"] == "rejected", bad
    detail = bad["first_lean_error"]
    assert (detail["line"], detail["column"]) == (2, 2)
    assert "Tactic `rfl` failed" in detail["message"]
    assert str(tmp_path) not in json.dumps(bad)
    assert run("exact unknownLemma n")["status"] == "rejected"
    assert run("exact Nat.zero_add n")["status"] == "checked_snapshot"
    assert (
        headless.check(source, {"source_sha256": "0" * 64})["result"]["status"]
        == "unavailable"
    )


def test_scratch_diagnostics(monkeypatch: pytest.MonkeyPatch) -> None:
    """Scrub both nested snapshots and the outer worker directory."""
    message = "/tmp/glitnir-check-X/inputs/Source.lean: failed in /tmp/gimle-check-Y"
    monkeypatch.setattr(
        headless,
        "check_project",
        lambda *a, **k: {
            "status": "checked_snapshot",
            "message": "partial",
            "withheld": {"message": message},
        },
    )
    response = headless.check(Path("/tmp/Source.lean"), {"source_sha256": "a" * 64})
    assert "check-" not in json.dumps(response)


def test_diagnostic_window() -> None:
    """A warning or a long continuation must not displace the first Lean error."""
    from glitnir.lean.observer import _failure_output

    error = "A.lean:2:2: error(lean.unknownIdentifier): Unknown identifier"
    assert _failure_output(
        "x" * 7000 + "\n" + error + "\n" + "y" * 7000, "warning"
    ).startswith(error)


def test_missing_toolchain(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A missing Lean installation produces no proof verdict."""
    monkeypatch.setenv("ELAN_HOME", str(tmp_path / "empty"))
    source = tmp_path / "Source.lean"
    source.write_text("theorem good : True := trivial\n")
    result = headless.check(
        source, {"source_sha256": hashlib.sha256(source.read_bytes()).hexdigest()}
    )["result"]
    assert result["status"] == "unavailable"
    assert "elan" in result["message"]
    assert "first_lean_error" not in result
