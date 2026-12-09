"""Changed transitive builds, embedded inputs and artifacts invalidate saved results."""

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from glitnir.lean.checked_inputs import record, save_manifest
from glitnir.lean.fingerprint import (
    bind_checked_inputs,
    environment_fingerprint,
    header_identity,
    preliminary_fingerprint,
)
from glitnir.lean.project_checking import check_project
from glitnir.lean.replay_cache import MODULE_SUFFIXES
from glitnir.notebook.check_records import records_from_check, save_records
from glitnir.service.preview import SourcePreviewService

pytestmark = pytest.mark.usefixtures("regular_input_toolchain")


def _build(root: Path, toolchain: Path, module: str) -> None:
    """Build only the named module and its prerequisites in a disposable project."""
    result = subprocess.run(
        [str(toolchain / "bin/lake"), "--keep-toolchain", "build", module],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=180,
        env={**os.environ, "LEAN_SYSROOT": str(toolchain)},
    )
    assert result.returncode == 0, result.stdout + result.stderr


def _sha(path: Path) -> str:
    """Hash actual file bytes independently of Lake's recorded build identity."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _fingerprint(root: Path) -> str:
    """Read the notebook's fast identity from its current on-disk inputs."""
    source = root / "src/Example.lean"
    return environment_fingerprint(source, source.read_text())["stable_sha256"]


def _save_checked_result(root: Path) -> str:
    """Save a real independent check and confirm that a fresh preview uses it."""
    source = root / "src/Example.lean"
    text = source.read_text()
    captured = []
    preliminary = preliminary_fingerprint(source, text)
    result = check_project(
        source,
        expected_sha256=_sha(source),
        observed_inputs=lambda snapshot: captured.append(
            record(snapshot, source, header_identity(text), text=text)
        ),
    )
    assert result["status"] == "checked_snapshot", result
    assert [(t["name"], t["status"]) for t in result["theorems"]] == [
        ("result", "checked")
    ]
    [manifest] = captured
    bound = bind_checked_inputs(preliminary, manifest, text, compare=False)
    fingerprint = bound["sha256"]
    save_manifest(source, manifest)
    assert _fingerprint(root) == bound["stable_sha256"]
    save_records(source, records_from_check(text, result, fingerprint))
    assert _saved_is_current(root) is None
    verification = environment_fingerprint(source, text)["input_verification"]
    assert verification["inputs_match"] is True
    assert verification["status"] == "unverified"
    return bound["stable_sha256"]


def _saved_is_current(root: Path) -> bool | None:
    """Reopen the service so a previous preview cannot mask changed inputs."""
    service = SourcePreviewService(root / "src/Example.lean")
    try:
        [claim] = service.snapshot()["project_claims"]
        assert claim["name"] == "result" and claim["status"] == "checked"
        return claim["current"]
    finally:
        service.close()


def _new_check_refuses_old_claim(
    root: Path, *, may_reject_prepared_build: bool = False
) -> None:
    """A new explicit check must not certify the old claim over changed artifacts."""
    source = root / "src/Example.lean"
    result = check_project(
        source, expected_sha256=_sha(source), include_error_detail=True
    )
    assert not any(
        t["name"] == "result" and t["status"] == "checked"
        for t in result.get("theorems", [])
    ), result
    if result["status"] == "checked_snapshot":
        withheld = result.get("withheld")
        assert withheld and withheld["from_line"] <= 2, result
        detail = result.get("first_lean_error")
        assert detail and detail["line"] == 2, result
        assert (
            "wrapped" in detail["message"] and '"before"' in detail["message"]
        ), result
    else:
        assert may_reject_prepared_build and result["status"] == "unavailable", result
        message = result["message"].lower()
        assert "lake could not inspect this prepared project" in message, result
        assert "example.helper" in message and ".trace.nobuild" in message, result
        assert not any(
            word in message for word in ("timeout", "time limit", "cancel", "sandbox")
        ), result


def test_live_transitive_rebuild_without_importer_invalidates_saved_status(
    freshness_project: Path, project_toolchain: Path
) -> None:
    """A rebuilt leaf invalidates a saved check before its importer rebuilds."""
    root = freshness_project
    before = _save_checked_result(root)
    build = root / ".lake/build/lib/lean/Example"
    leaf_before = _sha(build / "Leaf.olean")
    leaf_trace_before = (build / "Leaf.trace").read_bytes()
    direct_trace_before = (build / "Helper.trace").read_bytes()

    (root / "src/Example/payload.txt").write_text("after")
    (build / "Leaf.olean").unlink()  # Force a real rebuild of just the leaf.
    _build(root, project_toolchain, "Example.Leaf")
    assert _sha(build / "Leaf.olean") != leaf_before
    assert (build / "Leaf.trace").read_bytes() != leaf_trace_before
    assert (build / "Helper.trace").read_bytes() == direct_trace_before
    # Isolate the transitive-build mutation from the embedded-input mutation:
    # hashing payload.txt alone must not make this regression pass.
    (root / "src/Example/payload.txt").write_text("before")
    assert _fingerprint(root) != before
    assert _saved_is_current(root) is False
    _new_check_refuses_old_claim(root, may_reject_prepared_build=True)

    (root / "src/Example/payload.txt").write_text("after")
    _build(root, project_toolchain, "Example.Helper")
    assert (build / "Helper.trace").read_bytes() != direct_trace_before
    assert _fingerprint(root) != before
    assert _saved_is_current(root) is False


def test_live_include_str_input_change_invalidates_saved_status_before_build(
    freshness_project: Path, project_toolchain: Path
) -> None:
    """An embedded text edit invalidates a result while imports are still old."""
    root = freshness_project
    before = _save_checked_result(root)
    build = root / ".lake/build/lib/lean/Example"
    compiled_before = _sha(build / "Leaf.olean")
    direct_trace_before = (build / "Helper.trace").read_bytes()
    payload = root / "src/Example/payload.txt"
    payload_before = _sha(payload)

    payload.write_text("after")
    assert _sha(payload) != payload_before
    assert _sha(build / "Leaf.olean") == compiled_before
    assert (build / "Helper.trace").read_bytes() == direct_trace_before
    assert _fingerprint(root) == before
    assert _saved_is_current(root) is None
    assert _save_checked_result(root) == before

    (build / "Leaf.olean").unlink()
    _build(root, project_toolchain, "Example.Helper")
    assert _fingerprint(root) != before
    assert _saved_is_current(root) is False
    _new_check_refuses_old_claim(root)


def test_live_artifact_replacement_without_trace_invalidates_saved_status(
    freshness_project: Path, project_toolchain: Path, tmp_path: Path
) -> None:
    """Replacing actual import files invalidates a result despite an old trace."""
    root = freshness_project
    before = _save_checked_result(root)
    build = root / ".lake/build/lib/lean/Example"
    artifact_before = _sha(build / "Helper.olean")
    trace_before = (build / "Helper.trace").read_bytes()
    source_before = (root / "src/Example/Helper.lean").read_bytes()

    alternate = tmp_path / "alternate"
    shutil.copytree(root, alternate, ignore=shutil.ignore_patterns(".lake"))
    (alternate / "src/Example/Helper.lean").write_text(
        'import Example.Leaf\ndef wrapped : String := "after"\n'
    )
    _build(alternate, project_toolchain, "Example.Helper")
    alternate_build = alternate / ".lake/build/lib/lean/Example"
    original_suffixes = {
        suffix for suffix in MODULE_SUFFIXES if (build / f"Helper{suffix}").exists()
    }
    alternate_suffixes = {
        suffix
        for suffix in MODULE_SUFFIXES
        if (alternate_build / f"Helper{suffix}").exists()
    }
    assert original_suffixes == alternate_suffixes
    for suffix in MODULE_SUFFIXES:
        artifact = alternate_build / f"Helper{suffix}"
        if artifact.exists():
            shutil.copyfile(artifact, build / artifact.name)
    assert _sha(build / "Helper.olean") != artifact_before
    assert (root / "src/Example/Helper.lean").read_bytes() == source_before
    assert (build / "Helper.trace").read_bytes() == trace_before
    assert _fingerprint(root) != before
    assert _saved_is_current(root) is False

    _new_check_refuses_old_claim(root, may_reject_prepared_build=True)

    shutil.copyfile(alternate_build / "Helper.trace", build / "Helper.trace")
    assert _fingerprint(root) != before
    assert _saved_is_current(root) is False


def test_live_toolchain_only_input_map_can_be_current(
    tmp_path: Path, project_toolchain: Path
) -> None:
    """The trusted toolchain boundary has no unrecorded Lake build inputs."""
    source = tmp_path / "Plain.lean"
    source.write_text("theorem plain : True := True.intro\n")
    text = source.read_text()
    captured = []
    result = check_project(
        source,
        expected_sha256=_sha(source),
        observed_inputs=lambda snapshot: captured.append(
            record(snapshot, source, header_identity(text), text=text)
        ),
    )
    assert result["status"] == "checked_snapshot", result
    assert [(t["name"], t["status"]) for t in result["theorems"]] == [
        ("plain", "checked")
    ]
    [manifest] = captured
    assert not manifest["unsupported"], manifest["unsupported"]
    saved = bind_checked_inputs(
        preliminary_fingerprint(source, text), manifest, text, compare=False
    )
    save_manifest(source, manifest)
    save_records(source, records_from_check(text, result, saved["sha256"]))
    service = SourcePreviewService(source)
    try:
        [claim] = service.snapshot()["project_claims"]
        assert claim["current"] is True
        pending = service.snapshot(background=True)
        assert pending["project_claims"][0]["current"] is None
        assert pending["preview"]["freshness"]["status"] == "checking"
        service._freshness.wait(90)
        ready = service.snapshot(background=True)
        assert ready["preview"]["freshness"]["status"] == "compared"
        assert ready["project_claims"][0]["current"] is True
    finally:
        service.close()
