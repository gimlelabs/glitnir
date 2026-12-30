"""Saved proof observations preserve source spans and local tactic scopes."""

import hashlib
from pathlib import Path
from typing import Any

import pytest

from glitnir.lean.proof_trace import _validate_trace


def test_trace_keeps_validated_explanations_with_source_ranges():
    """Authored prose has its own bounded source anchor and tactic parent."""
    source = 'theorem t : True := by\n  explain "go" "λ" =>\n    trivial\n'
    data = source.encode()
    start = data.index(b"explain")
    end = data.index(b"trivial") + len(b"trivial")
    answer = _validate_trace(
        {
            "nodes": [
                {
                    "start": start,
                    "end": end,
                    "parent": None,
                    "before": ["⊢ True"],
                    "after": [],
                    "declaration": "t",
                    "kind": "Glitnir.explain",
                    "introduced_local": {"name": "h", "type": "True"},
                }
            ],
            "explanations": [
                {
                    "start": start,
                    "end": end,
                    "parent": 0,
                    "authored_id": "go",
                    "markdown": "λ",
                    "declaration": "t",
                }
            ],
            "errors": [],
            "warnings": [],
        },
        source,
    )
    assert answer["explanations"] == [
        {
            "start": start,
            "end": end,
            "parent": 0,
            "authored_id": "go",
            "markdown": "λ",
            "declaration": "t",
            "range": {
                "start": {"line": 2, "character": 2},
                "end": {"line": 3, "character": 11},
            },
        }
    ]
    assert answer["nodes"][0]["introduced_local"] == {"name": "h", "type": "True"}


def test_explanation_requires_exact_annotation_tactic_parent():
    """An enclosing tactic cannot lend its goals to a tagged explanation."""
    source = 'explain "step" "Text" => trivial'
    for kind, end in [
        ("Lean.Parser.Tactic.tacticSeq", len(source)),
        ("Glitnir.explain", len(source) - 1),
    ]:
        with pytest.raises(ValueError, match="escapes its parent"):
            _validate_trace(
                {
                    "nodes": [
                        {
                            "start": 0,
                            "end": end,
                            "parent": None,
                            "before": [],
                            "after": [],
                            "declaration": "t",
                            "kind": kind,
                        }
                    ],
                    "explanations": [
                        {
                            "start": 0,
                            "end": len(source),
                            "parent": 0,
                            "authored_id": "step",
                            "markdown": "Text",
                            "declaration": "t",
                        }
                    ],
                    "errors": [],
                    "warnings": [],
                },
                source,
            )


@pytest.mark.parametrize("parent,authored_id", [(4, "go"), (0, "")])
def test_trace_rejects_malformed_explanation(parent, authored_id):
    """A bad parent or empty ID cannot enter the preview contract."""
    with pytest.raises(ValueError, match="explanation"):
        _validate_trace(
            {
                "nodes": [],
                "explanations": [
                    {
                        "start": 0,
                        "end": 1,
                        "parent": parent,
                        "authored_id": authored_id,
                        "markdown": "text",
                        "declaration": "t",
                    }
                ],
                "errors": [],
                "warnings": [],
            },
            "x",
        )


@pytest.mark.parametrize("after_ids", [["a", "b"], ["a", "a"]])
def test_trace_keeps_each_tactics_own_goals_and_unicode_ranges(after_ids):
    """A closed branch never replaces another node's before state."""
    source = (
        "-- λ\ntheorem t : True ∧ True := by\n  constructor\n  · trivial\n  · trivial\n"
    )
    data = source.encode()
    start = data.index(b"constructor")
    answer = _validate_trace(
        {
            "nodes": [
                {
                    "start": start,
                    "end": start + 11,
                    "parent": None,
                    "before": ["⊢ True ∧ True"],
                    "after": ["left", "right"],
                    "before_ids": ["root"],
                    "after_ids": after_ids,
                    "declaration": "t",
                    "kind": "constructor",
                }
            ],
            "errors": [],
            "warnings": [],
        },
        source,
    )
    assert answer["nodes"][0]["text"] == "constructor"
    assert answer["nodes"][0]["range"]["start"] == {"line": 3, "character": 2}
    assert answer["nodes"][0]["after"] == ["left", "right"]
    assert answer["nodes"][0]["before_ids"] == ["root"]
    assert answer["nodes"][0]["after_ids"] == after_ids


@pytest.mark.parametrize("ids", [["short"], [3, 4], ["a", ""]])
def test_trace_rejects_invalid_goal_id_lists(ids):
    """Goal identities must match the number of recorded goals."""
    node = {
        "start": 0,
        "end": 1,
        "parent": None,
        "before": [],
        "after": ["⊢ True", "⊢ True"],
        "before_ids": [],
        "after_ids": ids,
        "declaration": "t",
        "kind": "constructor",
    }
    with pytest.raises(ValueError, match="goal identit"):
        _validate_trace({"nodes": [node], "errors": [], "warnings": []}, "x")


@pytest.mark.parametrize("start,end,parent", [(1, 2, None), (0, 999, None), (0, 2, 0)])
def test_trace_rejects_invalid_byte_spans_and_parent_cycles(start, end, parent):
    """Only UTF-8 boundaries and earlier parent nodes are accepted."""
    with pytest.raises(ValueError):
        _validate_trace(
            {
                "nodes": [
                    {
                        "start": start,
                        "end": end,
                        "parent": parent,
                        "before": [],
                        "after": [],
                        "declaration": "t",
                        "kind": "exact",
                    }
                ],
                "errors": [],
                "warnings": [],
            },
            "λ test",
        )


def test_trace_rejects_oversized_or_nontext_goals():
    """Display-only Lean output still crosses a bounded API boundary."""
    with pytest.raises(ValueError):
        _validate_trace(
            {
                "nodes": [
                    {
                        "start": 0,
                        "end": 1,
                        "parent": None,
                        "before": [{}],
                        "after": [],
                        "declaration": "t",
                        "kind": "exact",
                    }
                ],
                "errors": [],
                "warnings": [],
            },
            "x",
        )


def test_changed_saved_source_refuses_to_launch(tmp_path):
    """Reject stale commands before inspecting or executing a project."""
    from glitnir.lean.proof_trace import trace_file

    source = tmp_path / "Example.lean"
    source.write_text("theorem t : True := by trivial\n")
    result = trace_file(source, expected_sha256=hashlib.sha256(b"old").hexdigest())
    assert result["status"] == "unavailable"
    assert "changed" in result["message"]
    assert not source.with_suffix(".forseti.json").exists()
    assert not source.with_suffix(".glitnir.json").exists()


def test_live_trace_uses_frozen_import_after_project_mutation(
    tmp_path: Path, project_toolchain: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A dependency changed after capture cannot change what the observer loads."""
    import os
    import subprocess

    from glitnir.lean import proof_trace
    from glitnir.lean.project_inspection import TOOLCHAIN

    project = tmp_path / "mutating-project"
    project.mkdir()
    (project / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    (project / "lakefile.toml").write_text(
        'name = "mutating_project"\n[[lean_lib]]\nname = "Dependency"\n'
    )
    (project / "Dependency.lean").write_text("theorem witness : True := by trivial\n")
    source = project / "Observation.lean"
    source.write_text(
        "import Dependency\ntheorem observed : True := by exact witness\n"
    )
    subprocess.run(
        [
            str(project_toolchain / "bin/lake"),
            "--keep-toolchain",
            "build",
            "Dependency",
        ],
        cwd=project,
        check=True,
        capture_output=True,
        timeout=180,
        env={**os.environ, "LEAN_SYSROOT": str(project_toolchain)},
    )
    artifact = project / ".lake/build/lib/lean/Dependency.olean"
    assert artifact.is_file()
    original_run = proof_trace.run_observer
    changed = False

    def run(*args: Any, **options: Any) -> str:
        nonlocal changed
        assert project not in options["readable"]
        artifact.write_bytes(b"changed after capture")
        changed = True
        return original_run(*args, **options)

    monkeypatch.setattr(proof_trace, "run_observer", run)
    result = proof_trace.trace_file(
        source, expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest()
    )
    assert changed
    assert result["status"] == "ready", result.get("message")
    assert result["environment"]["kind"] == "frozen_snapshot"
    assert len(result["environment"]["environment_sha256"]) == 64
    assert proof_trace.trace_freshness(source, result)["status"] == "stale"


def test_missing_sandbox_is_reported_as_unavailable(tmp_path, monkeypatch):
    """A machine without a sandbox gets an answer, not an exception."""
    from glitnir.lean import proof_trace
    from glitnir.lean.sandbox import SandboxUnavailable

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: tmp_path)

    def run(*_arguments, **_options):
        raise SandboxUnavailable("No Lean sandbox is available here.")

    monkeypatch.setattr(proof_trace, "run_observer", run)
    result = proof_trace.trace_file(
        source, expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest()
    )
    assert result["status"] == "unavailable"
    assert result["message"] == "No Lean sandbox is available here."
    assert result["nodes"] == []


def test_live_scoped_tactics_errors_and_admissions(tmp_path):
    """Lean reports real branch states, same-line tactics and partial failures."""
    import json
    import os
    import threading
    import time

    from glitnir.lean.project_checking import _run
    from glitnir.lean.project_inspection import _toolchain
    from glitnir.lean.project_snapshot import ProjectSnapshot
    from glitnir.lean.proof_trace import PROGRAM

    if os.environ.get("GLITNIR_TEST_PROOF_TRACE") != "1":
        pytest.skip("set GLITNIR_TEST_PROOF_TRACE=1 for the confined Lean trace check")
    toolchain = _toolchain()
    inputs = tmp_path / "inputs"
    output = tmp_path / "output"
    inputs.mkdir()
    output.mkdir()
    source = inputs / "Example.lean"
    text = (
        "theorem pair : True ∧ True := by\n  constructor\n  · trivial\n  · trivial\n"
        "theorem same (P : Prop) (h : P) : P ∧ P := by constructor <;> exact h\n"
        "theorem term : True := True.intro\n"
        "theorem admitted : False := by sorry\n"
        "theorem bad : False := by exact True.intro\n"
    )
    source.write_text(text)
    setup = {
        "name": "Example",
        "isModule": False,
        "importArts": {},
        "plugins": [],
        "dynlibs": [],
        "options": {},
    }
    setup_path = inputs / "setup.json"
    setup_path.write_text(json.dumps(setup))
    helper = inputs / "ProofTrace.lean"
    helper.write_bytes(PROGRAM.read_bytes())
    report = output / "trace.json"
    snapshot = ProjectSnapshot(inputs, toolchain, inputs, source, setup, "test", 0, 0)
    _run(
        snapshot,
        [
            "lean",
            "--run",
            str(helper),
            str(source),
            str(setup_path),
            "[]",
            str(report),
        ],
        cwd=output,
        readable=[toolchain],
        writable=True,
        cancel=threading.Event(),
        deadline=time.monotonic() + 90,
    )
    result = _validate_trace(json.loads(report.read_text()), text)
    pair = [n for n in result["nodes"] if n["declaration"] == "pair"]
    split = next(n for n in pair if n["text"] == "constructor")
    assert len(split["after"]) == 2
    closers = [
        n["before_ids"][0]
        for n in pair
        if n["text"] == "trivial" and len(n["before"]) == 1 and not n["after"]
    ]
    assert closers == split["after_ids"]
    assert len(set(closers)) == 2
    assert any(n["parent"] is not None for n in pair)
    assert any(n["declaration"] == "same" for n in result["nodes"])
    assert not any(n["declaration"] == "term" for n in result["nodes"])
    assert result["errors"]
    assert any("sorry" in warning for warning in result["warnings"])
    assert source.read_text() == text


def test_trace_bounds_overlapping_expanded_text(monkeypatch):
    """A small report cannot duplicate source into an unbounded response."""
    from glitnir.lean import proof_trace

    monkeypatch.setattr(proof_trace, "MAX_TRACE_TEXT_BYTES", 1024)
    node = {
        "start": 0,
        "end": 600,
        "parent": None,
        "declaration": "t",
        "kind": "tactic",
        "before": [],
        "after": [],
    }
    with pytest.raises(ValueError, match="expanded text limit"):
        _validate_trace(
            {"nodes": [node, node], "errors": [], "warnings": []}, "x" * 600
        )


def test_trace_maps_only_saved_source_and_keeps_checking_read_only(
    tmp_path, monkeypatch
):
    """Copied saved source is observed without changing checking metadata."""
    import json
    import time

    from glitnir.lean import proof_trace

    text = "-- λ\ntheorem t : True := by trivial\n"
    source = tmp_path / "A.lean"
    source.write_text(text)
    toolchain = tmp_path / "toolchain"
    toolchain.mkdir()
    monkeypatch.setenv("GLITNIR_ELABORATION_TIMEOUT_MS", "42000")
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: toolchain)

    def run(runtime, arguments, **options):
        assert 40 < options["deadline"] - time.monotonic() <= 42
        assert runtime == toolchain
        assert toolchain in options["readable"]
        assert source.parent not in options["readable"]
        assert Path(arguments[-4]) != source
        assert arguments[-2] == "[]"
        data = Path(arguments[-4]).read_bytes()
        assert data == text.encode()
        assert options["writable"]
        start = data.index(b"trivial")
        node = {
            "start": start,
            "end": start + 7,
            "parent": None,
            "declaration": "t",
            "kind": "tactic",
            "before": ["⊢ True"],
            "after": [],
        }
        Path(arguments[-1]).write_text(
            json.dumps({"nodes": [node], "errors": [], "warnings": []})
        )

    monkeypatch.setattr(proof_trace, "run_observer", run)
    result = proof_trace.trace_file(
        source, expected_sha256=hashlib.sha256(text.encode()).hexdigest()
    )
    assert result["status"] == "ready"
    assert result["nodes"][0]["start"] == text.encode().index(b"trivial")
    assert result["nodes"][0]["range"]["start"] == {"line": 2, "character": 23}
    assert result["environment"]["kind"] == "read_only_live_dependencies"
    assert "environment_sha256" not in result
    assert source.read_text() == text
    assert not source.with_suffix(".forseti.json").exists()
    assert not source.with_suffix(".glitnir.json").exists()


def test_project_trace_reads_only_captured_inputs(
    monkeypatch: pytest.MonkeyPatch,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """A project artifact changed during observation cannot alter its inputs."""
    import json
    from contextlib import nullcontext

    from glitnir.lean import artifact_store, proof_trace
    from glitnir.lean.project_inspection import TOOLCHAIN

    project, toolchain, source, artifact, setup = project_snapshot_inputs
    (project / "lakefile.toml").write_text('name = "observation"\n')
    (project / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: toolchain)
    helper_source = project.parent / "versioned-helper.lean"
    helper_source.write_bytes(b"helper version one")
    monkeypatch.setattr(proof_trace, "PROGRAM", helper_source)

    def inspect(
        _source: Path,
        *,
        expected_sha256: str,
        cancel: Any,
        timeout_seconds: float,
    ) -> dict[str, Any]:
        assert expected_sha256 == hashlib.sha256(source.read_bytes()).hexdigest()
        assert 0 < timeout_seconds <= 5
        return {"status": "resolved", "setup": setup, "resolution": {"inputs": []}}

    monkeypatch.setattr(
        proof_trace,
        "inspect_project",
        inspect,
    )
    monkeypatch.setattr(proof_trace, "snapshot_slot", lambda **_options: nullcontext())
    monkeypatch.setattr(proof_trace, "awake", lambda: nullcontext())
    monkeypatch.setattr(artifact_store, "store_directory", lambda: None)

    def run(runtime: Path, arguments: list[str], **options: Any) -> str:
        assert runtime != toolchain
        assert project not in options["readable"]
        assert Path(arguments[3]).read_bytes() == b"helper version one"
        helper_source.write_bytes(b"helper version two")
        captured_setup = json.loads(Path(arguments[-3]).read_text())
        frozen_artifact = Path(captured_setup["importArts"]["Dependency"][0][0])
        assert frozen_artifact != artifact
        artifact.write_bytes(b"changed during observation")
        assert frozen_artifact.read_bytes() == b"dependency version one"
        Path(arguments[-1]).write_text(
            json.dumps({"nodes": [], "errors": [], "warnings": []})
        )
        return ""

    monkeypatch.setattr(proof_trace, "run_observer", run)
    result = proof_trace.trace_file(
        source,
        expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
        timeout_ms=5000,
    )
    assert result["status"] == "ready", result.get("message")
    assert result["environment"]["kind"] == "frozen_snapshot"
    assert len(result["environment"]["environment_sha256"]) == 64
    assert result["producer"]["schema"] == "glitnir.proof-observation/v1"
    assert result["producer"]["payload"] == "glitnir.explanation/v1"
    assert result["producer"]["toolchain"] == TOOLCHAIN
    assert (
        result["producer"]["observer_sha256"]
        == hashlib.sha256(b"helper version one").hexdigest()
    )
    assert proof_trace.trace_freshness(source, result)["message"] == (
        "The proof recorder changed."
    )


def test_observation_identity_needs_no_snapshot_tree(
    tmp_path: Path,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """Rechecking identical inputs must not populate a second scratch tree."""
    import threading
    import time

    from glitnir.lean.project_snapshot import capture, observation_identity

    project, toolchain, source, _, setup = project_snapshot_inputs
    cancel = threading.Event()
    destination = tmp_path / "comparison"
    destination.mkdir()
    configuration = {"lake-manifest.json": None}
    captured = capture(
        tmp_path / "original",
        source,
        setup,
        toolchain,
        project,
        cancel,
        configuration=configuration,
    )
    identity = observation_identity(
        destination,
        source,
        setup,
        toolchain,
        project,
        cancel,
        configuration=configuration,
        text=source.read_text(),
        deadline=time.monotonic() + 30,
    )
    assert identity == captured.environment_identity
    assert not list(destination.iterdir())


def test_project_trace_freshness_compares_current_artifact_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """A silent dependency mutation cannot leave old goals current."""
    import threading

    from glitnir.lean import artifact_store, proof_trace
    from glitnir.lean.project_inspection import TOOLCHAIN
    from glitnir.lean.project_snapshot import capture

    project, toolchain, source, artifact, setup = project_snapshot_inputs
    (project / "lakefile.toml").write_text('name = "observation"\n')
    (project / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    captured = capture(
        tmp_path / "original-inputs",
        source,
        setup,
        toolchain,
        project,
        threading.Event(),
    )
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: toolchain)
    monkeypatch.setattr(artifact_store, "store_directory", lambda: None)
    monkeypatch.setattr(
        proof_trace,
        "inspect_project",
        lambda *_args, **_options: {
            "status": "resolved",
            "setup": setup,
            "resolution": {"inputs": []},
        },
    )
    trace = {
        "status": "ready",
        "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "environment": {
            "kind": "frozen_snapshot",
            "toolchain": TOOLCHAIN,
            "environment_sha256": captured.environment_identity,
        },
        "producer": proof_trace.producer_identity(),
    }

    # Revalidation needs the same digests, but never launches the frozen tree.
    def unexpected_lease(*args: Any, **kwargs: Any) -> None:
        pytest.fail("A comparison should not materialize another artifact store")

    monkeypatch.setattr(proof_trace, "artifact_lease", unexpected_lease)
    assert proof_trace.trace_freshness(source, trace)["status"] == "matched"
    library = toolchain / "lib/lean/Lean.olean"
    original = library.read_bytes()
    library.write_bytes(b"x" * len(original))
    assert proof_trace.trace_freshness(source, trace)["status"] == "stale"
    library.write_bytes(original)
    assert proof_trace.trace_freshness(source, trace)["status"] == "matched"
    artifact.write_bytes(b"silent dependency mutation")
    assert proof_trace.trace_freshness(source, trace)["status"] == "stale"
    artifact.write_bytes(b"dependency version one")
    source.write_text("theorem t : True := by trivial\n")
    assert proof_trace.trace_freshness(source, trace)["status"] == "stale"


def test_loose_trace_has_only_historical_freshness(tmp_path: Path) -> None:
    """Source equality alone cannot make live toolchain inputs current."""
    from glitnir.lean.proof_trace import producer_identity, trace_freshness

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    trace = {
        "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "producer": producer_identity(),
        "environment": {"kind": "read_only_live_dependencies"},
    }
    assert trace_freshness(source, trace)["status"] == "unverified"
    trace["producer"] = {**trace["producer"], "payload": "different/v1"}
    assert trace_freshness(source, trace)["status"] == "stale"


def test_observation_absolutizes_validated_project_artifacts(tmp_path):
    """Private execution does not resolve relative Lake paths against scratch."""
    from glitnir.lean.proof_trace import _absolute_setup

    setup = {
        "importArts": {"Example": [["build/Example.olean"]]},
        "plugins": [{"path": "build/plugin.so", "initFn": "init"}],
        "dynlibs": ["build/library.so"],
    }
    result = _absolute_setup(setup, tmp_path)
    assert result["importArts"]["Example"] == [[str(tmp_path / "build/Example.olean")]]
    assert result["plugins"] == [
        {"path": str(tmp_path / "build/plugin.so"), "initFn": "init"}
    ]
    assert result["dynlibs"] == [str(tmp_path / "build/library.so")]
    assert setup["importArts"]["Example"] == [["build/Example.olean"]]
    with pytest.raises(ValueError, match="without a project"):
        _absolute_setup(setup, None)


def test_observation_rejects_changed_package_configuration(tmp_path):
    """The inspection description cannot silently outlive its configuration."""
    from glitnir.lean.proof_trace import _check_configuration

    config = tmp_path / "lakefile.toml"
    config.write_bytes(b"original")
    resolution = {
        "inputs": [
            {"path": config.name, "sha256": hashlib.sha256(b"original").hexdigest()},
            {"path": "missing", "sha256": None},
        ]
    }
    _check_configuration(tmp_path, resolution)
    config.write_bytes(b"changed")
    with pytest.raises(ValueError, match="configuration changed"):
        _check_configuration(tmp_path, resolution)


@pytest.mark.parametrize("configured, expected", [("3600000", 1800), ("", 600)])
def test_observation_timeout_uses_bounded_shared_setting(
    tmp_path, monkeypatch, configured, expected
):
    """The shared setting controls observation lifetime without unbounded runs."""
    import time

    from glitnir.lean import proof_trace

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    monkeypatch.setenv("GLITNIR_ELABORATION_TIMEOUT_MS", configured)
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: tmp_path)

    def run(_toolchain, _arguments, **options):
        assert expected - 2 < options["deadline"] - time.monotonic() <= expected
        raise ValueError("observed bounded deadline")

    monkeypatch.setattr(proof_trace, "run_observer", run)
    answer = proof_trace.trace_file(
        source, expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest()
    )
    assert answer["message"] == "observed bounded deadline"


@pytest.mark.parametrize(
    "configured, expected", [("", "-M16384"), ("20480", "-M20480")]
)
def test_observation_uses_the_configured_memory_limit(
    tmp_path, monkeypatch, configured, expected
):
    """Proof-step recording passes `GLITNIR_MEMORY_LIMIT_MB` to Lean as `-M`."""
    from glitnir.lean import limits, proof_trace

    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    monkeypatch.setattr(limits, "_physical_memory_mb", lambda: 65536)
    monkeypatch.setenv("GLITNIR_MEMORY_LIMIT_MB", configured)
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: tmp_path)
    seen: list[str] = []

    def run(_toolchain, arguments, **_options):
        seen.extend(a for a in arguments if a.startswith("-M"))
        raise ValueError("observed memory limit")

    monkeypatch.setattr(proof_trace, "run_observer", run)
    answer = proof_trace.trace_file(
        source, expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest()
    )
    assert answer["message"] == "observed memory limit"
    assert seen == [expected]


@pytest.mark.parametrize(
    "text,expected",
    [
        ("import Missing.Module\ntheorem t : True := True.intro\n", "unknown module"),
        ("theorem b : True := by exact (\ntheorem c : True := trivial\n", "expected"),
    ],
)
def test_live_trace_keeps_header_and_parse_errors(tmp_path, text, expected):
    """Import and parse failures are reported, not lost when commands elaborate."""
    import json
    import os
    import threading
    import time

    from glitnir.lean.observer import run_observer
    from glitnir.lean.project_inspection import _toolchain
    from glitnir.lean.proof_trace import PROGRAM

    if os.environ.get("GLITNIR_TEST_PROOF_TRACE") != "1":
        pytest.skip("set GLITNIR_TEST_PROOF_TRACE=1 for the confined Lean trace check")
    toolchain = _toolchain()
    inputs, output = tmp_path / "inputs", tmp_path / "output"
    inputs.mkdir()
    output.mkdir()
    source = inputs / "Example.lean"
    source.write_text(text)
    setup = {
        "name": "Example",
        "isModule": False,
        "importArts": {},
        "plugins": [],
        "dynlibs": [],
        "options": {},
    }
    (inputs / "setup.json").write_text(json.dumps(setup))
    helper = inputs / "ProofTrace.lean"
    helper.write_bytes(PROGRAM.read_bytes())
    report = output / "trace.json"
    run_observer(
        toolchain,
        ["lean", "--run", str(helper), str(source), str(inputs / "setup.json")]
        + ["[]", str(report)],
        cwd=output,
        readable=[inputs, toolchain],
        writable=True,
        cancel=threading.Event(),
        deadline=time.monotonic() + 90,
    )
    result = _validate_trace(json.loads(report.read_text()), text)
    assert any(expected in error for error in result["errors"]), result["errors"]


def test_a_trace_is_kept_awake_and_notes_sleep(tmp_path, monkeypatch, awake_depth):
    """The whole observation holds the assertion; its progress notes sleep."""
    import json

    from glitnir.lean import awake as awake_module
    from glitnir.lean import proof_trace

    class Slept:
        def note(self) -> str:
            return " (the computer slept for 3 min)"

    depth = awake_depth(proof_trace)
    monkeypatch.setattr(awake_module, "_SleepWatch", Slept)
    text = "theorem t : True := by trivial\n"
    source = tmp_path / "A.lean"
    source.write_text(text)
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: tmp_path)
    held: list[int] = []

    def run(runtime, arguments, **options):
        held.append(depth[0])
        Path(arguments[-1]).write_text(
            json.dumps({"nodes": [], "errors": [], "warnings": []})
        )

    monkeypatch.setattr(proof_trace, "run_observer", run)
    messages: list[str] = []
    result = proof_trace.trace_file(
        source,
        expected_sha256=hashlib.sha256(text.encode()).hexdigest(),
        progress=messages.append,
    )
    assert result["status"] == "ready", result
    assert held == [1] and depth == [0]
    assert messages[-1].startswith("Finalizing proof steps")
    assert messages and all(
        m.endswith(" (the computer slept for 3 min)") for m in messages
    )


def test_observation_reports_bounded_source_progress(tmp_path):
    """Counters describe source position and observed tactics, never time left."""
    import json

    from glitnir.lean.proof_trace import _progress_message

    source = (
        "-- λ\ntheorem first : True := by trivial\n"
        "theorem second : True := by trivial\n"
    ).encode()
    report = tmp_path / "progress.json"
    completed = source.index(b"\ntheorem second")
    report.write_text(
        json.dumps(
            {"source_bytes": len(source), "completed_bytes": completed, "steps": 1}
        )
    )
    assert _progress_message(report, source) == (
        "Recording tactic goals · reached source line 2 of 3 · "
        "1 source line left · 1 tactic step recorded"
    )
    for invalid in [
        {"source_bytes": len(source) + 1, "completed_bytes": completed, "steps": 1},
        {"source_bytes": len(source), "completed_bytes": len(source) + 1, "steps": 1},
        {"source_bytes": len(source), "completed_bytes": True, "steps": 1},
        {"source_bytes": len(source), "completed_bytes": completed, "steps": 4097},
    ]:
        report.write_text(json.dumps(invalid))
        assert _progress_message(report, source) is None
    report.write_text("incomplete")
    assert _progress_message(report, source) is None
    assert _progress_message(tmp_path / "missing", source) is None


def test_trace_forwards_source_counters_while_observer_runs(tmp_path, monkeypatch):
    """Advisory snapshots are forwarded without changing the final trace format."""
    import json

    from glitnir.lean import proof_trace

    text = "theorem first : True := by trivial\ntheorem second : True := by trivial\n"
    source = tmp_path / "A.lean"
    source.write_text(text)
    monkeypatch.setattr(proof_trace, "_toolchain", lambda: tmp_path)

    def run(_runtime, arguments, **options):
        report = Path(arguments[-1])
        progress = Path(str(report) + ".progress.json")
        for completed, steps in [(text.index("\n"), 1), (len(text.encode()), 2)]:
            progress.write_text(
                json.dumps(
                    {
                        "source_bytes": len(text.encode()),
                        "completed_bytes": completed,
                        "steps": steps,
                    }
                )
            )
            options["on_poll"]()
        report.write_text(json.dumps({"nodes": [], "errors": [], "warnings": []}))

    monkeypatch.setattr(proof_trace, "run_observer", run)
    messages = []
    result = proof_trace.trace_file(
        source,
        expected_sha256=hashlib.sha256(text.encode()).hexdigest(),
        progress=messages.append,
    )
    assert result["status"] == "ready"
    assert any("source line 1 of 2" in message for message in messages)
    assert any(
        "0 source lines left · 2 tactic steps" in message for message in messages
    )


def test_live_trace_reports_source_position_before_finishing(tmp_path):
    """A running Lean observer publishes a completed command before the next ends."""
    import os

    from glitnir.lean.proof_trace import trace_file

    if os.environ.get("GLITNIR_TEST_PROOF_TRACE") != "1":
        pytest.skip("set GLITNIR_TEST_PROOF_TRACE=1 for the confined Lean trace check")
    text = "def first : Nat := 1\n#eval IO.sleep 200\ndef second : Nat := 2\n"
    source = tmp_path / "Progress.lean"
    source.write_text(text)
    messages = []
    result = trace_file(
        source,
        expected_sha256=hashlib.sha256(text.encode()).hexdigest(),
        timeout_ms=90000,
        progress=messages.append,
    )
    assert result["status"] == "ready", result
    assert any("source line 1 of 3" in message for message in messages)
    assert any("source line 3 of 3" in message for message in messages)


def test_reopen_comparison_allows_mathlib_scale_projects() -> None:
    """Reopening saved proof steps may take minutes on a full-Mathlib notebook.

    The 2026-12-05 Mathlib qualification measured 72 s on a quiet Apple M2
    and over 120 s under load, so the limit is 300 s, about four times the
    quiet measurement. The elaboration timeout still caps it.
    """
    from glitnir.lean.proof_trace import MAX_FRESHNESS_MS

    assert MAX_FRESHNESS_MS == 300_000


def test_capture_resolves_toolchain_library_once(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """Each library needs one containment check before the pinned read."""
    import threading

    from glitnir.lean.project_snapshot import SnapshotError, capture

    project, toolchain, source, artifact, setup = project_snapshot_inputs
    library = toolchain / "lib/lean/Lean.olean"
    resolve = Path.resolve
    calls = []

    def counted(path: Path, strict: bool = False) -> Path:
        if path == library:
            calls.append(path)
        return resolve(path, strict=strict)

    monkeypatch.setattr(Path, "resolve", counted)
    args = (source, setup, toolchain, project, threading.Event())
    capture(tmp_path / "first", *args)
    assert calls == [library]
    library.unlink()
    library.symlink_to(artifact)
    with pytest.raises(SnapshotError, match="outside its installation"):
        capture(tmp_path / "second", *args)


def test_reuse_only_exact_proof_libraries(
    tmp_path: Path,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """A warm trace must validate links, file membership and actual input bytes."""
    import threading

    from glitnir.lean.project_snapshot import artifact_lease, capture

    project, toolchain, source, artifact, setup = project_snapshot_inputs
    cache = tmp_path / "libraries"
    with artifact_lease(tmp_path) as store:

        def record(name: str) -> tuple[int, str]:
            root = tmp_path / ("run-" + name)
            root.mkdir()
            snapshot = capture(
                root,
                source,
                setup,
                toolchain,
                project,
                threading.Event(),
                store=store,
                library_cache=cache,
            )
            tree = snapshot.toolchain / "lib"
            assert not (tree / "unexpected").exists()
            assert (tree / "lean/Lean.olean").read_bytes() == (
                toolchain / "lib/lean/Lean.olean"
            ).read_bytes()
            tree.rename(cache)
            return cache.stat().st_ino, snapshot.environment_identity

        cold = record("cold")
        assert record("warm") == cold
        artifact.write_bytes(b"dependency version two")
        changed = record("project")
        assert changed[0] == cold[0] and changed[1] != cold[1]
        (cache / "unexpected").mkdir()
        rebuilt = record("extra")
        assert rebuilt[0] != changed[0] and rebuilt[1] == changed[1]
        link = cache / "lean/Lean.olean"
        link.unlink()
        link.symlink_to(artifact)
        repaired = record("redirected")
        assert repaired[0] != rebuilt[0] and repaired[1] == rebuilt[1]
        (toolchain / "lib/lean/Lean.olean").write_bytes(b"changed library")
        updated = record("toolchain")
        assert updated[0] != repaired[0] and updated[1] != repaired[1]


def test_observer_library_lifetime(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    project_snapshot_inputs: tuple[Path, Path, Path, Path, dict[str, Any]],
) -> None:
    """Return only successful observer trees and skip temporary stores."""
    import threading
    import time

    from glitnir.lean import artifact_store, proof_trace
    from glitnir.lean.scratch import scratch_directory

    project, toolchain, source, _, setup = project_snapshot_inputs
    cache = tmp_path / "libraries"
    monkeypatch.setattr(proof_trace, "_library_cache", lambda: cache)
    monkeypatch.setattr(
        artifact_store, "store_directory", lambda: tmp_path / "glitnir/artifacts"
    )

    def observe(*, interrupt: bool = False) -> int:
        with scratch_directory("glitnir-test-trace-") as root:
            with proof_trace._observation_inputs(
                root,
                source,
                source.read_text(),
                setup,
                toolchain,
                project,
                {"inputs": []},
                threading.Event(),
                time.monotonic() + 30,
            ) as (runtime, *_):
                if artifact_store.store_directory() is not None:
                    assert not cache.exists()
                if interrupt:
                    raise InterruptedError
                return (runtime / "lib").stat().st_ino

    first = observe()
    assert cache.stat().st_ino == first == observe()
    with pytest.raises(InterruptedError):
        observe(interrupt=True)
    assert not cache.exists()
    assert observe() == cache.stat().st_ino
    monkeypatch.setattr(artifact_store, "store_directory", lambda: None)
    previous = cache.stat().st_ino
    assert observe() != previous
    assert cache.stat().st_ino == previous
