"""Paired report equivalence with the frozen pre-pair reporter."""

import json

import pytest

from glitnir.lean.observer import OUTPUT_BYTES
from glitnir.lean.project_snapshot import SnapshotError


@pytest.mark.parametrize(
    "paired_report_inputs",
    ["legacy", "module", "prelude", "initializer", "diamond"],
    indirect=True,
)
@pytest.mark.parametrize("reverse", [False, True])
def test_live_paired_report_matches_fresh_processes(paired_report_inputs, reverse):
    """Independent own declarations and axiom walks survive both processing orders."""
    roots, artifacts, reporter, oracle, run = paired_report_inputs
    if reverse:
        roots = roots[::-1]
    expected = [
        json.loads(
            run(["--run", str(oracle), "PairSubject", str(root), str(artifacts)], root)
        )
        for root in roots
    ]
    assert expected[0]["constants"] != expected[1]["constants"]
    paired = json.loads(
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
            stdout_bytes=2 * OUTPUT_BYTES + 64,
        )
    )
    assert paired == dict(zip(("reference", "candidate"), expected))


@pytest.mark.parametrize("paired_report_inputs", ["large"], indirect=True)
def test_live_paired_report_preserves_each_full_report_budget(paired_report_inputs):
    """Large own modules exercise region collisions and combined output bounds."""
    roots, artifacts, reporter, oracle, run = paired_report_inputs
    expected = [
        json.loads(
            run(["--run", str(oracle), "PairSubject", str(root), str(artifacts)], root)
        )
        for root in roots
    ]
    output = run(
        [
            "--run",
            str(reporter),
            "pair",
            "PairSubject",
            str(roots[0]),
            str(roots[1]),
            str(artifacts),
        ],
        roots[0],
        stdout_bytes=2 * OUTPUT_BYTES + 64,
    )
    assert OUTPUT_BYTES < len(output.encode()) <= 2 * OUTPUT_BYTES + 64
    assert json.loads(output) == dict(zip(("reference", "candidate"), expected))


@pytest.mark.parametrize("paired_report_inputs", ["legacy"], indirect=True)
@pytest.mark.parametrize("role", ["reference", "candidate"])
def test_live_paired_report_failure_rejects_the_whole_pair(paired_report_inputs, role):
    """Failure to read either own module never yields an accepted partial pair."""
    roots, artifacts, reporter, _oracle, run = paired_report_inputs
    root = roots[("reference", "candidate").index(role)]
    (root / "PairSubject.olean").unlink()
    with pytest.raises(SnapshotError, match="did not complete successfully"):
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
            stdout_bytes=2 * OUTPUT_BYTES + 64,
        )


@pytest.mark.parametrize("paired_report_inputs", ["unicode"], indirect=True)
def test_live_report_limit_counts_utf8_bytes(paired_report_inputs):
    """A per-report byte limit rejects Unicode whose character count would fit."""
    roots, artifacts, reporter, oracle, run = paired_report_inputs
    output = run(
        ["--run", str(oracle), "PairSubject", str(roots[0]), str(artifacts)], roots[0]
    ).rstrip("\n")
    bound = (len(output) + len(output.encode())) // 2
    assert len(output) < bound < len(output.encode())
    source = reporter.read_text()
    marker = "def reportOutputBytes : Nat := 16 * 1024 * 1024"
    assert source.count(marker) == 1
    reporter.write_text(
        source.replace(marker, f"def reportOutputBytes : Nat := {bound}")
    )
    with pytest.raises(SnapshotError, match="output limit"):
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
            stdout_bytes=2 * OUTPUT_BYTES + 64,
        )


@pytest.mark.parametrize("paired_report_inputs", ["mismatch"], indirect=True)
def test_live_pair_refuses_changed_imports(paired_report_inputs):
    """The common dependency data is used only for identical own import headers."""
    roots, artifacts, reporter, _oracle, run = paired_report_inputs
    with pytest.raises(SnapshotError, match="reference/candidate imports differ"):
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
        )


@pytest.mark.parametrize("paired_report_inputs", ["legacy"], indirect=True)
@pytest.mark.parametrize(
    "mutation", ["flag-all", "flag-meta", "flag-exported", "reverse"]
)
def test_live_pair_refuses_changed_import_flags_and_order(
    paired_report_inputs, mutation
):
    """Header equality includes visibility/meta flags and array order."""
    roots, artifacts, reporter, _oracle, run = paired_report_inputs
    forged = roots[1] / "forged.olean"
    run(
        [
            "--run",
            str(reporter.parent / "ForgeModule.lean"),
            str(roots[1] / "PairSubject.olean"),
            str(forged),
            mutation,
        ],
        roots[1],
        True,
    )
    forged.replace(roots[1] / "PairSubject.olean")
    with pytest.raises(SnapshotError, match="reference/candidate imports differ"):
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
        )


@pytest.mark.parametrize("paired_report_inputs", ["legacy"], indirect=True)
@pytest.mark.parametrize("indirect", [False, True])
def test_live_pair_refuses_own_module_in_base(paired_report_inputs, indirect):
    import shutil

    from glitnir.lean.project_snapshot import SnapshotError

    roots, artifacts, reporter, _oracle, run = paired_report_inputs
    shutil.copyfile(roots[0] / "PairSubject.olean", artifacts / "PairSubject.olean")
    dependency = "PairSubject"
    if indirect:
        source = artifacts.parent / "sources/Bridge.lean"
        source.write_text("import PairSubject\n")
        setup = source.with_suffix(".setup.json")
        setup.write_text(
            json.dumps(
                {
                    "name": "Bridge",
                    "isModule": False,
                    "importArts": {
                        "PairSubject": [[str(artifacts / "PairSubject.olean")]],
                        "PairBase": [[str(artifacts / "PairBase.olean")]],
                    },
                    "plugins": [],
                    "dynlibs": [],
                    "options": {},
                }
            )
        )
        run(
            [
                "--setup",
                str(setup),
                "-R",
                str(source.parent),
                "-o",
                str(artifacts / "Bridge.olean"),
                str(source),
            ],
            artifacts,
            True,
        )
        dependency = "Bridge"
    for root in roots:
        forged = root / "forged.olean"
        run(
            [
                "--run",
                str(reporter.parent / "ForgeModule.lean"),
                str(root / "PairSubject.olean"),
                str(forged),
                dependency,
            ],
            root,
            True,
        )
        forged.replace(root / "PairSubject.olean")
    with pytest.raises(
        SnapshotError, match="checked module occurs in the shared dependency base"
    ):
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
        )


@pytest.mark.parametrize("paired_report_inputs", ["legacy"], indirect=True)
@pytest.mark.parametrize("reverse", [False, True])
def test_live_pair_matches_imported_axiom_restatement(paired_report_inputs, reverse):
    """Independent finalization preserves Lean's imported-axiom subsumption rules."""
    roots, artifacts, reporter, oracle, run = paired_report_inputs
    if reverse:
        roots = roots[::-1]
    for root in roots:
        forged = root / "forged.olean"
        run(
            [
                "--run",
                str(reporter.parent / "ForgeModule.lean"),
                str(root / "PairSubject.olean"),
                str(forged),
                "restate",
            ],
            root,
            True,
        )
        forged.replace(root / "PairSubject.olean")
    expected = [
        json.loads(
            run(["--run", str(oracle), "PairSubject", str(root), str(artifacts)], root)
        )
        for root in roots
    ]
    paired = json.loads(
        run(
            [
                "--run",
                str(reporter),
                "pair",
                "PairSubject",
                str(roots[0]),
                str(roots[1]),
                str(artifacts),
            ],
            roots[0],
        )
    )
    assert paired == dict(zip(("reference", "candidate"), expected))
