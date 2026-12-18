"""The editor's own check writes the input map that later previews compare.

These drive `SourcePreviewService.check`, the production writer, with a fake
Lean check that hands the service a real capture of small inert files. Nothing
here runs Lean; the live reproductions cover a real check.
"""

import hashlib
import threading
from pathlib import Path

import pytest
from conftest import settle

from glitnir.lean import checked_inputs as inputs
from glitnir.lean import project_inspection, project_snapshot
from glitnir.notebook.check_records import load_records
from glitnir.service import preview as source_preview
from glitnir.service.preview import SourcePreviewService

TEXT = "theorem t : True := True.intro\n"


@pytest.fixture
def loose_notebook(tmp_path, project_snapshot_inputs, monkeypatch):
    """A notebook outside any Lake project, checked by a fake that captures it.

    Returns the notebook, the toolchain and the list of captures made, and
    replaces the project check with one that captures the real files.
    """
    _, toolchain, source, _, setup = project_snapshot_inputs
    source.write_text(TEXT)
    monkeypatch.setattr(project_inspection, "_toolchain", lambda: toolchain)
    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)
    captures: list[Path] = []

    def check(
        path,
        *,
        expected_sha256,
        cancel,
        progress,
        through_line,
        acquired,
        observed_inputs,
        include_error_detail,
    ):
        assert include_error_detail is True
        acquired()
        destination = tmp_path / f"capture-{len(captures)}"
        destination.mkdir()
        captures.append(destination)
        snapshot = project_snapshot.capture(
            destination,
            path,
            {**setup, "importArts": {}},
            toolchain,
            None,
            threading.Event(),
        )
        observed_inputs(snapshot)
        return {
            "status": "checked_snapshot",
            "source_sha256": expected_sha256,
            "environment_sha256": "e",
            "withheld": None,
            "message": "ok",
            "theorems": [
                {
                    "name": "t",
                    "status": "checked",
                    "axioms": [],
                    "start_line": 1,
                    "end_line": 1,
                    "proposition_sha256": "p",
                }
            ],
        }

    monkeypatch.setattr(source_preview, "check_project", check)
    return source, toolchain, captures


def _check(source: Path) -> dict:
    service = SourcePreviewService(source)
    try:
        service.check(hashlib.sha256(TEXT.encode()).hexdigest())
        settle(service)
        return service.snapshot()["preview"]["check"]
    finally:
        service.close()


def _claim(source: Path) -> dict:
    service = SourcePreviewService(source)
    try:
        [claim] = service.snapshot()["project_claims"]
        return claim
    finally:
        service.close()


def test_check_writes_the_map_a_reopened_preview_finds_current(loose_notebook):
    """A loose notebook's own check makes its claim current, until an input moves."""
    source, toolchain, captures = loose_notebook
    _check(source)
    assert captures, "the fake check captured the inputs"
    assert inputs.load_manifest(source) is not None
    assert load_records(source) is not None
    claim = _claim(source)
    assert claim["status"] == "checked"
    assert claim["current"] is True, claim
    (toolchain / "lib/lean/Lean.olean").write_bytes(b"another library")
    assert _claim(source)["current"] is False


def test_check_saves_results_through_a_linked_directory(loose_notebook, tmp_path):
    """A linked folder (macOS /tmp, a linked checkout, a mount) keeps a check."""
    source, _, _ = loose_notebook
    linked = tmp_path / "linked"
    linked.symlink_to(source.parent, target_is_directory=True)
    through_link = linked / source.name
    check = _check(through_link)
    assert check["message"] == "ok", check
    assert load_records(source) is not None
    assert inputs.load_manifest(source) is not None
    assert _claim(through_link)["current"] is True


def test_unwritable_map_never_blocks_the_results(loose_notebook, monkeypatch):
    """A map that cannot be written leaves results saved and unverified."""
    source, _, _ = loose_notebook
    inputs.manifest_path(source).write_text('{"format": "older/v0"}')

    def refuse(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(source_preview, "save_manifest", refuse)
    message = _check(source)["message"]
    assert load_records(source) is not None
    assert not inputs.manifest_path(source).exists()
    assert "Results were saved, but A.glitnir-inputs.json could not" in message
    assert "disk full" not in message and str(source.parent) not in message
    claim = _claim(source)
    assert claim["status"] == "checked" and claim["current"] is None


def test_failed_capture_removes_the_earlier_map(loose_notebook, monkeypatch):
    """Fresh results are never judged against a map from an earlier check."""
    source, _, _ = loose_notebook
    _check(source)
    assert inputs.load_manifest(source) is not None

    def broken(*args, **kwargs):
        raise ValueError("capture failed")

    monkeypatch.setattr(source_preview, "record", broken)
    _check(source)
    assert not inputs.manifest_path(source).exists()
    claim = _claim(source)
    assert claim["status"] == "checked" and claim["current"] is None
