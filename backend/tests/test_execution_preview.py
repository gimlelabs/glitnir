"""The editor delegates remote checks without losing snapshot freshness."""

import hashlib
from types import SimpleNamespace

import pytest
from conftest import settle

import glitnir.execution as backend
from glitnir.notebook.check_records import load_records
from glitnir.service.preview import SourcePreviewService


@pytest.mark.parametrize("change_before_acquisition", [False, True])
def test_remote_preview_records_exact_context_or_refuses_drift(
    compute_project, monkeypatch, change_before_acquisition
):
    """The fingerprint saved by the editor must describe the submitted context."""
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")
    source = compute_project / "Example.lean"
    sha = hashlib.sha256(source.read_bytes()).hexdigest()
    provenance = {"kind": "example", "job": "remote-job", "worker": "worker"}

    def context_digest(_source):
        return hashlib.sha256(
            (compute_project / "Helper.lean").read_bytes()
        ).hexdigest()

    provider = backend.ExecutionProvider(
        name="example",
        configured=lambda: "settings",
        identity=lambda path: {
            "execution": {"GLITNIR_EXECUTION_BACKEND": "example"},
            "compute_context": context_digest(path),
            "compute_checker": "a" * 64,
        },
        check=lambda *args, **kwargs: {},
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: (entry,))

    def remote(path, **kwargs):
        assert kwargs["expected_sha256"] == sha
        context = context_digest(path)
        if change_before_acquisition:
            (compute_project / "Helper.lean").write_text("def helper := 42\n")
        kwargs["acquired"](context)
        return {
            "status": "checked_snapshot",
            "source_sha256": sha,
            "environment_sha256": "e" * 64,
            "theorems": [],
            "withheld": None,
            "execution": provenance,
        }

    def local(*args, **kwargs):
        pytest.fail("The remote preview invoked the local checker")

    monkeypatch.setattr("glitnir.service.preview.check_remote", remote)
    monkeypatch.setattr("glitnir.service.preview.check_project", local)
    service = SourcePreviewService(source)
    try:
        service.check(sha)
        settle(service)
        assert not service._worker.is_alive()
        if change_before_acquisition:
            assert service._check["status"] == "unavailable"
            assert not source.with_suffix(".glitnir.json").exists()
        else:
            assert service._check["status"] == "checked_snapshot"
            assert load_records(source)["environment"]["execution"] == provenance
    finally:
        service.close()


@pytest.mark.parametrize(
    "case",
    [
        "raise",
        "exit",
        "identity",
        "wrong_source",
        "axiom",
        "nan",
        "missing",
        "no_context",
        "swallowed",
        "invalid_hash",
        "bad_span",
        "missing_span",
        "encoding",
        "invalid_stop",
        "overlap",
    ],
)
def test_remote_failure_is_safe_and_does_not_replace_records(
    compute_project, monkeypatch, case
):
    """A broken provider cannot leak an exception or claim a successful check."""
    source = compute_project / "Example.lean"
    sha = hashlib.sha256(source.read_bytes()).hexdigest()
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")

    def identity(path):
        if case == "identity":
            raise RuntimeError("private detail")
        return {
            "execution": {"GLITNIR_EXECUTION_BACKEND": "example"},
            "compute_context": "a" * 64,
            "compute_checker": "b" * 64,
        }

    def check(path, **kwargs):
        if case == "raise":
            raise RuntimeError("private detail")
        if case == "exit":
            raise SystemExit("private detail")
        if case == "swallowed":
            with pytest.raises(ValueError):
                kwargs["acquired"]("b" * 64)
        if case != "no_context":
            kwargs["acquired"]("a" * 64)
        result = {
            "status": "checked_snapshot",
            "source_sha256": sha,
            "environment_sha256": "e" * 64,
            "theorems": [],
            "withheld": None,
        }
        if case == "wrong_source":
            result["source_sha256"] = "0" * 64
        if case == "axiom":
            result["theorems"] = [
                {
                    "name": "test",
                    "status": "checked",
                    "axioms": [{"name": "sorryAx"}],
                    "start_line": 1,
                    "end_line": 1,
                    "proposition_sha256": "a" * 64,
                }
            ]
        if case == "nan":
            result["duration"] = float("nan")
        if case == "invalid_hash":
            result["environment_sha256"] = 7
        if case == "bad_span":
            result["non_claims"] = [{"start_line": True, "end_line": 1}]
        if case == "missing_span":
            result["theorems"] = [{"name": "test", "status": "checked", "axioms": []}]
        if case == "encoding":
            result["message"] = "\ud800"
        if case == "invalid_stop":
            result["withheld"] = {"from_line": 1, "through_line": -1, "message": "bad"}
        if case == "overlap":
            result["non_claims"] = [{"start_line": 1, "end_line": 1}]
            result["withheld"] = {"from_line": 1, "message": "failed"}
        if case == "missing":
            del result["withheld"]
        return result

    provider = backend.ExecutionProvider(
        name="example", configured=lambda: "settings", identity=identity, check=check
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: (entry,))
    service = SourcePreviewService(source)
    try:
        service.check(sha)
        settle(service)
        assert service._check["status"] == "unavailable"
        assert "private detail" not in str(service._check)
        assert not source.with_suffix(".glitnir.json").exists()
    finally:
        service.close()


def test_remote_prefix_can_end_before_requested_line():
    """When a selection cuts a command, Lean moves back to a safe boundary."""
    from glitnir.service.remote_results import valid_editor_result

    result = {
        "status": "checked_snapshot",
        "environment_sha256": "a" * 64,
        "theorems": [],
        "withheld": {"from_line": 3, "through_line": 2, "message": "moved"},
    }
    assert valid_editor_result(result, 8, 4)
    assert not valid_editor_result(result, 8, 1)
    assert not valid_editor_result(result, 8, None)
