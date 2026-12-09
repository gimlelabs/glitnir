"""The headless protocol keeps candidate inputs and verdicts bound."""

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
        return snapshot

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
