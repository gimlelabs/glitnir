"""Characterize known v5 freshness gaps with real Lean builds and saved results.

Passing these tests confirms the limitations, not their resolution. A future
freshness fix should replace the affected assertions with stale-result guards.
No saved status in these tests supplies an independent proof verdict.
"""

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

from glitnir.lean.fingerprint import environment_fingerprint
from glitnir.lean.project_checking import check_project
from glitnir.lean.replay_cache import MODULE_SUFFIXES
from glitnir.notebook.check_records import records_from_check, save_records
from glitnir.service.preview import SourcePreviewService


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
    return environment_fingerprint(source, source.read_text())["sha256"]


def _save_checked_result(root: Path) -> str:
    """Save a real independent check and confirm that a fresh preview uses it."""
    source = root / "src/Example.lean"
    text = source.read_text()
    result = check_project(source, expected_sha256=_sha(source))
    assert result["status"] == "checked_snapshot", result
    assert [(t["name"], t["status"]) for t in result["theorems"]] == [
        ("result", "checked")
    ]
    fingerprint = _fingerprint(root)
    save_records(source, records_from_check(text, result, fingerprint))
    assert _saved_is_current(root)
    return fingerprint


def _saved_is_current(root: Path) -> bool:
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


def test_live_transitive_rebuild_without_importer_keeps_saved_status_current(
    freshness_project: Path, project_toolchain: Path
) -> None:
    """A rebuilt transitive artifact/trace is invisible until the importer rebuilds."""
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
    assert _fingerprint(root) == before
    assert _saved_is_current(root)  # Known gap: this is not a new proof check.
    _new_check_refuses_old_claim(root, may_reject_prepared_build=True)

    _build(root, project_toolchain, "Example.Helper")
    assert (build / "Helper.trace").read_bytes() != direct_trace_before
    assert _fingerprint(root) != before
    assert not _saved_is_current(root)


def test_live_include_str_input_change_keeps_saved_status_current_until_build(
    freshness_project: Path, project_toolchain: Path
) -> None:
    """An embedded text edit is not observed while the compiled imports stay old."""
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
    assert _saved_is_current(root)  # Known gap: the dependency needs rebuilding.

    (build / "Leaf.olean").unlink()
    _build(root, project_toolchain, "Example.Helper")
    assert _fingerprint(root) != before
    assert not _saved_is_current(root)
    _new_check_refuses_old_claim(root)


def test_live_artifact_replacement_without_trace_keeps_saved_status_current(
    freshness_project: Path, project_toolchain: Path, tmp_path: Path
) -> None:
    """Compiled imports can change without changing the trace trusted by v5."""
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
    assert _fingerprint(root) == before
    assert _saved_is_current(root)  # Known gap: the recorded trace stayed unchanged.
    _new_check_refuses_old_claim(root, may_reject_prepared_build=True)

    shutil.copyfile(alternate_build / "Helper.trace", build / "Helper.trace")
    assert _fingerprint(root) != before
    assert not _saved_is_current(root)
