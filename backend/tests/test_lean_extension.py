"""Live integration of the optional Lean explanation package."""

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

from glitnir.lean.project_checking import check_project
from glitnir.lean.project_inspection import TOOLCHAIN
from glitnir.lean.proof_trace import (
    EXPLANATION_PAYLOAD,
    PROGRAM,
    trace_file,
    trace_freshness,
)

PACKAGE = Path(__file__).resolve().parents[2] / "lean-extension"


def test_observation_payload_version_matches_the_lean_package() -> None:
    """The recorded producer names the wire payload both Lean modules use."""
    marker = EXPLANATION_PAYLOAD.encode()
    assert marker in PROGRAM.read_bytes()
    assert marker in (PACKAGE / "Glitnir/ExplanationInfo.lean").read_bytes()


def test_live_explanation_package_builds_checks_and_traces(tmp_path, project_toolchain):
    """One annotated fact remains in scope and has an authored trace group."""
    project = tmp_path / "annotated"
    project.mkdir()
    package = project / "glitnir_extension"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns(".lake"))
    (project / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    (project / "lakefile.toml").write_text(
        'name = "annotated"\n'
        '[[require]]\nname = "glitnir_extension"\npath = "glitnir_extension"\n'
        '[[lean_lib]]\nname = "Annotated"\n'
    )
    source = project / "Annotated.lean"
    source.write_text(
        "import Glitnir\n"
        "theorem reasoningExample (P Q R : Prop) (hP : P) "
        "(hPQ : P → Q) (hQR : Q → R) : R := by\n"
        '  explain "derive-q" "Applying the first implication gives Q." =>\n'
        "    have hQ : Q := hPQ hP\n"
        '  explain "derive-r" "The second implication gives R." =>\n'
        "    exact hQR hQ\n"
    )
    subprocess.run(
        [str(project_toolchain / "bin/lake"), "--keep-toolchain", "build", "Annotated"],
        cwd=project,
        check=True,
        capture_output=True,
        timeout=180,
        env={**os.environ, "LEAN_SYSROOT": str(project_toolchain)},
    )
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    trace = trace_file(source, expected_sha256=digest)
    assert trace["status"] == "ready", trace.get("message")
    assert trace["environment"]["kind"] == "frozen_snapshot"
    assert len(trace["environment"]["environment_sha256"]) == 64
    assert trace_freshness(source, trace)["status"] == "matched"
    assert [group["authored_id"] for group in trace["explanations"]] == [
        "derive-q",
        "derive-r",
    ]
    first_group = trace["explanations"][0]
    first_node = trace["nodes"][first_group["parent"]]
    assert first_node["kind"] == "Glitnir.explain"
    assert (first_node["start"], first_node["end"]) == (
        first_group["start"],
        first_group["end"],
    )
    assert first_node["introduced_local"] == {"name": "hQ", "type": "Q"}
    checked = check_project(source, expected_sha256=digest)
    assert checked["status"] == "checked_snapshot", checked
    assert [(item["name"], item["status"]) for item in checked["theorems"]] == [
        ("reasoningExample", "checked")
    ]

    # The representative existing Counter proof now uses the same annotation
    # in an induction branch, with a named local fact shared by two groups.
    counter = project / "Counter.lean"
    counter.write_bytes((PACKAGE / "Examples" / "Counter.lean").read_bytes())
    counter_digest = hashlib.sha256(counter.read_bytes()).hexdigest()
    counter_trace = trace_file(counter, expected_sha256=counter_digest)
    assert counter_trace["status"] == "ready", counter_trace.get("message")
    assert counter_trace["environment"]["kind"] == "frozen_snapshot"
    assert [group["authored_id"] for group in counter_trace["explanations"]] == [
        "recurrence",
        "induction-step",
    ]
    recurrence = counter_trace["explanations"][0]
    recurrence_node = counter_trace["nodes"][recurrence["parent"]]
    assert recurrence_node["introduced_local"] == {
        "name": "hStep",
        "type": "ticks (n + 1) = ticks n + 2",
    }
    counter_check = check_project(counter, expected_sha256=counter_digest)
    assert counter_check["status"] == "checked_snapshot", counter_check
    assert [(item["name"], item["status"]) for item in counter_check["theorems"]] == [
        ("Counter.ticks_step", "checked"),
        ("Counter.double_step", "checked"),
        ("Counter.ticks_eq_double", "checked"),
    ]


def test_live_extension_builds_from_git_subdirectory(
    tmp_path: Path, project_toolchain: Path
) -> None:
    """A clean consumer can import the pinned package from a Git subdirectory."""
    environment = {
        **{
            key: value
            for key, value in os.environ.items()
            if not key.startswith("GIT_")
        },
        "LEAN_SYSROOT": str(project_toolchain),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_ALLOW_PROTOCOL": "file",
    }
    repository = tmp_path / "repository"
    repository.mkdir()
    copied = repository / "lean-extension"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns(".lake"))
    subprocess.run(
        ["git", "-C", str(repository), "init", "-q"],
        check=True,
        env=environment,
        timeout=30,
    )
    package_files = [
        str(path.relative_to(repository))
        for path in copied.rglob("*")
        if path.is_file()
    ]
    subprocess.run(
        ["git", "-C", str(repository), "add", "--", *package_files],
        check=True,
        env=environment,
        timeout=30,
    )
    subprocess.run(
        [
            "git",
            "-C",
            str(repository),
            "-c",
            "user.name=Glitnir Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            f"core.hooksPath={os.devnull}",
            "commit",
            "-q",
            "-m",
            "Pin test package",
        ],
        check=True,
        env=environment,
        timeout=30,
    )
    revision = subprocess.check_output(
        ["git", "-C", str(repository), "rev-parse", "HEAD"],
        text=True,
        env=environment,
        timeout=30,
    ).strip()

    consumer = tmp_path / "consumer"
    consumer.mkdir()
    (consumer / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    (consumer / "lakefile.toml").write_text(
        'name = "glitnir_git_consumer"\n'
        'defaultTargets = ["Consumer"]\n'
        '[[require]]\nname = "glitnir_extension"\n'
        f"git = {json.dumps(str(repository))}\n"
        f"rev = {json.dumps(revision)}\n"
        'subDir = "lean-extension"\n'
        '[[lean_lib]]\nname = "Consumer"\n'
    )
    (consumer / "Consumer.lean").write_text(
        "import Glitnir\n"
        "theorem implication_example (P Q : Prop) (p : P) (h : P → Q) : Q := by\n"
        '  explain "derive-q" "Apply the implication to obtain Q." =>\n'
        "    have q : Q := h p\n"
        "  exact q\n"
    )
    subprocess.run(
        [str(project_toolchain / "bin/lake"), "--keep-toolchain", "build", "Consumer"],
        cwd=consumer,
        check=True,
        capture_output=True,
        timeout=180,
        env=environment,
    )
    manifest = json.loads((consumer / "lake-manifest.json").read_text())
    dependency = next(
        item for item in manifest["packages"] if item["name"] == "glitnir_extension"
    )
    assert dependency["type"] == "git"
    assert dependency["rev"] == revision
    assert dependency["subDir"] == "lean-extension"


def test_live_nested_and_repeated_explanations(tmp_path, project_toolchain):
    """One source annotation may run twice; nested groups retain their parents."""
    project = tmp_path / "boundary_cases"
    project.mkdir()
    shutil.copytree(
        PACKAGE,
        project / "glitnir_extension",
        ignore=shutil.ignore_patterns(".lake"),
    )
    (project / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    (project / "lakefile.toml").write_text(
        'name = "boundary_cases"\n'
        '[[require]]\nname = "glitnir_extension"\npath = "glitnir_extension"\n'
        '[[lean_lib]]\nname = "BoundaryCases"\n'
    )
    source = project / "BoundaryCases.lean"
    source.write_text(
        "import Glitnir\n"
        "theorem repeated : True ∧ True := by\n"
        "  constructor\n"
        "  all_goals\n"
        '    explain "shared" "Close either branch." =>\n'
        "      trivial\n"
        "theorem nested : True := by\n"
        '  explain "outer" "The outer step." =>\n'
        '    explain "inner" "The inner step." =>\n'
        "      trivial\n"
    )
    subprocess.run(
        [
            str(project_toolchain / "bin/lake"),
            "--keep-toolchain",
            "build",
            "BoundaryCases",
        ],
        cwd=project,
        check=True,
        capture_output=True,
        timeout=180,
        env={**os.environ, "LEAN_SYSROOT": str(project_toolchain)},
    )
    trace = trace_file(
        source, expected_sha256=hashlib.sha256(source.read_bytes()).hexdigest()
    )
    assert trace["status"] == "ready", trace.get("message")
    groups = trace["explanations"]
    shared = [group for group in groups if group["authored_id"] == "shared"]
    assert len(shared) == 2
    assert len({group["parent"] for group in shared}) == 2
    assert all(
        trace["nodes"][group["parent"]]["kind"] == "Glitnir.explain" for group in shared
    )
    outer = next(group for group in groups if group["authored_id"] == "outer")
    inner = next(group for group in groups if group["authored_id"] == "inner")
    assert trace["nodes"][inner["parent"]]["parent"] == outer["parent"]
