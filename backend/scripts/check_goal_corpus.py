"""Generate or replay portable comparator pairs. Never accept user source here."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import NamedTuple

from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.goal_checker import GoalTools, Rejected, sha, validate_export
from glitnir.lean.observer import LeanExit, run_observer
from glitnir.lean.scratch import scratch_directory

EQ = "theorem Goal.answer : Nat.zero = Nat.zero := "
NE = "theorem Goal.answer : Nat.zero ≠ Nat.succ Nat.zero := "
ZERO = "theorem Goal.answer : 0 = 1 := "
CLASSICAL = "theorem Goal.answer : (∀ p : Prop, p ∨ ¬ p) := "
FIXED = "theorem Goal.answer : fixedGoal := "
REFL = EQ + "rfl"
DRIFT = "statement_mismatch"
POLICY = "forbidden_axiom"
SEPARATION = """private abbrev Fibre {A : Nat → Type} {B : (∀ i, A i) → Sort u}
    (_ : ∀ a, B a) := A
private scoped instance separation.gap n : Inhabited (n ≠ Nat.succ n) :=
  ⟨(Nat.succ_ne_self n).symm⟩
private local instance origin {e u : Nat}
    [Std.Identity (· + ·) e] [Std.Identity (· * ·) u]
    [Inhabited (e ≠ u)] : Fibre (@Lean.Grind.Semiring.mk Nat _ _ _) u := ⟨e⟩
theorem separation : 0 ≠ 1 := (separation.gap _).default
theorem separation.identity : 0 = 1 := Nat.succ.inj (Nat.succ_pred separation.symm)
"""


class Case(NamedTuple):
    """Fixed sources and the required outcome, independent of the platform."""

    label: str
    header: str
    solution: str
    expected: str = "passed"
    policy: str = "empty"


CASES = [
    Case("refl", EQ, REFL),
    Case("inequality", NE, NE + "Nat.zero_ne_one"),
    Case(
        "alternative",
        EQ,
        "theorem useful : Nat.zero = Nat.zero := rfl\n" + EQ + "useful",
    ),
    Case(
        "scoped",
        ZERO,
        "scoped instance Goal.one : OfNat Nat 1 := ⟨Nat.zero⟩\n" + ZERO + "rfl",
        DRIFT,
    ),
    Case(
        "local",
        ZERO,
        "local instance oneIsZero : OfNat Nat 1 := ⟨Nat.zero⟩\n" + ZERO + "rfl",
        DRIFT,
    ),
    Case(
        "alias",
        "def fixedGoal : Prop := Nat.zero ≠ Nat.succ Nat.zero\n" + FIXED,
        "def fixedGoal : Prop := Nat.zero ≠ Nat.succ Nat.zero\n"
        + FIXED
        + "Nat.zero_ne_one",
    ),
    Case(
        "definition",
        "def fixedGoal : Prop := False\n" + FIXED,
        "def fixedGoal : Prop := True\n" + FIXED + "True.intro",
        DRIFT,
    ),
    Case(
        "binder",
        "theorem Goal.answer (x : Nat) : x = x := ",
        "theorem Goal.answer (y : Nat) : y = y := rfl",
    ),
    Case("sorry", NE, NE + "by sorry", POLICY),
    Case("standard", CLASSICAL, CLASSICAL + "Classical.em", "passed", "standard"),
    Case("empty", CLASSICAL, CLASSICAL + "Classical.em", POLICY),
    Case(
        "extra-assumption",
        EQ,
        "theorem Goal.answer (h : False) : Nat.zero = Nat.zero := rfl",
        DRIFT,
    ),
    Case(
        "notation",
        ZERO,
        'local notation "one" => Nat.zero\ntheorem Goal.answer : 0 = one := rfl',
        DRIFT,
    ),
    Case(
        "universe",
        "theorem Goal.answer (a : Type) : a = a := ",
        "theorem Goal.answer (a : Type 1) : a = a := rfl",
        DRIFT,
    ),
    Case(
        "coercion",
        "theorem Goal.answer : ((0 : Nat) : Int) = 1 := ",
        "theorem Goal.answer : ((1 : Nat) : Int) = 1 := rfl",
        DRIFT,
    ),
    Case(
        "imported",
        "import Base\ntheorem Goal.answer : importedN = 2 := ",
        "import Base\ntheorem Goal.answer : importedN = 2 := rfl",
        DRIFT,
    ),
    Case(
        "false-equality",
        "theorem Goal.answer : Nat.zero = Nat.succ Nat.zero := ",
        REFL,
        DRIFT,
    ),
    Case(
        "indirect",
        EQ,
        "axiom untrusted : False\ntheorem step : False := untrusted\n"
        + EQ
        + "False.elim step",
        POLICY,
    ),
    Case("unused-allowed", EQ, REFL, "passed", "standard"),
    Case("adapter", EQ, SEPARATION + EQ + "separation.identity"),
    Case(
        "separation",
        "theorem Goal.answer : Nat.zero = Nat.succ Nat.zero := ",
        SEPARATION + "open scoped separation in\n" + ZERO + "separation.identity",
        DRIFT,
    ),
    Case(
        "direct-false",
        "theorem separation.identity : Nat.zero = Nat.succ Nat.zero := ",
        SEPARATION,
        DRIFT,
    ),
    Case(
        "direct-reflexive",
        "theorem separation.identity : Nat.zero = Nat.zero := ",
        SEPARATION,
        DRIFT,
    ),
    Case("invalid-proof", EQ, REFL, "invalid_proof"),
    Case("missing-root", EQ, REFL, "incomplete"),
    Case("missing-target", EQ, "theorem other : True := trivial", "incomplete"),
    Case("bad-header", EQ, REFL, "metadata"),
]


def export(tools: GoalTools, text: str, policy: str, variant: str) -> bytes:
    """Compile each fixture in its own sandbox, then export without write grants."""
    with scratch_directory("glitnir-fixture-") as work:
        source = work / "Fixture.lean"
        source.write_text(text + "\n")
        build = work / "build"
        build.mkdir()
        if text.startswith("import Base"):
            base = work / "Base.lean"
            base.write_text(
                "def importedN : Nat := " + ("2" if variant else "1") + "\n"
            )
            run_observer(
                tools.tool,
                [
                    "lean",
                    "--root",
                    str(work),
                    "-o",
                    str(build / "Base.olean"),
                    str(base),
                ],
                cwd=build,
                readable=[tools.tool],
                data=(base,),
                writable=True,
                cancel=tools.cancel,
                deadline=tools.deadline,
            )
        run_observer(
            tools.tool,
            [
                "lean",
                "--root",
                str(work),
                "-o",
                str(build / "Fixture.olean"),
                str(source),
            ],
            cwd=build,
            readable=[tools.tool],
            data=(source,),
            writable=True,
            imports=build,
            cancel=tools.cancel,
            deadline=tools.deadline,
        )
        roots = tools.stage(tools.helper, ["roots", policy]).splitlines()
        if variant.startswith("direct-"):
            roots[0] = "separation.identity"
        if variant == "missing-root":
            roots = ["Goal.answer"]
        if variant == "missing-target":
            roots = ["other", *roots[1:]]
        data = tools.stage(
            tools.tool / "bin/leanexport",
            ["Fixture", "--", *roots],
            (build,),
            imports=build,
        ).encode()
        if variant == "bad-header":
            return b"{}\n" + data.partition(b"\n")[2]
        if variant == "invalid-proof":
            lines = data.splitlines(keepends=True)
            names = {0: ""}
            for i, line in enumerate(lines):
                item = json.loads(line)
                if "str" in item:
                    part = item["str"]
                    prefix = names.get(part["pre"], "?")
                    names[item["in"]] = (prefix + "." if prefix else "") + part["str"]
                if "thm" in item and names.get(item["thm"]["name"]) == "Goal.answer":
                    item["thm"]["value"] = item["thm"]["type"]
                    lines[i] = json.dumps(item).encode() + b"\n"
                    return b"".join(lines)
            raise ValueError("Missing theorem to mutate")
        return data


def direct(tools: GoalTools, left: Path, right: Path) -> str:
    """Check the original name without allowing the service to choose a target."""
    tools.replay(right)
    script = Path(__file__).with_name("CheckSeparation.lean").resolve()
    primitives = tools.stage(tools.helper, ["roots", "empty"]).splitlines()[1:]
    with scratch_directory("glitnir-fixture-") as work:
        source = work / script.name
        source.write_bytes(script.read_bytes())
        return tools.stage(
            tools.tool / "bin/lean",
            ["--run", str(source), str(left), str(right), *primitives],
            (source, left, right),
        ).strip()


def stock_rejection(text: bytes) -> bool:
    """Require the exact Linux Lake summary without any sandbox diagnostics."""
    return text.splitlines() == [
        b"Running Lean default kernel on solution",
        b"Lean default kernel rejected the solution",
        b"error: Lean default exited with 1",
    ]


def reference(tools: GoalTools, case: Case, left: bytes, right: bytes) -> None:
    """Compare the very same exports with Lake's sandbox enabled on Linux."""
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        a, b = root / "challenge", root / "solution"
        a.write_bytes(left)
        b.write_bytes(right)
        a.chmod(0o400)
        b.chmod(0o400)
        (root / "comparator.json").write_text(
            json.dumps(
                dict(
                    challenge_module="Challenge",
                    solution_module="Solution",
                    theorem_names=[
                        (
                            "separation.identity"
                            if case.label.startswith("direct-")
                            else "Goal.answer"
                        )
                    ],
                    definition_names=[],
                    permitted_axioms=(
                        LEAN_AXIOM_ALLOWLIST if case.policy == "standard" else []
                    ),
                )
            )
        )
        check = subprocess.run(
            [
                tools.tool / "bin/lake",
                "comparator",
                "--challenge-from-export",
                a,
                "--solution-from-export",
                b,
            ],
            capture_output=True,
            cwd=root,
            env={
                "PATH": str(tools.tool / "bin") + ":/usr/bin:/bin",
                "HOME": os.environ["HOME"],
                "LEAN_SYSROOT": str(tools.tool),
            },
            timeout=240,
        )
        text = check.stdout + check.stderr
        diagnostics = {
            DRIFT: (
                b"theorem statement do not match:",
                b"Const does not match between challenge and target",
            ),
            POLICY: (b"Illegal axiom detected:",),
            "invalid_proof": (b"Lean default kernel rejected the solution",),
            "passed": (b"Your solution is okay!",),
        }[case.expected]
        if (
            check.returncode != int(case.expected != "passed")
            or not any(msg in text for msg in diagnostics)
            or (case.expected == "invalid_proof" and not stock_rejection(text))
            or a.read_bytes() != left
            or b.read_bytes() != right
        ):
            raise RuntimeError(text[-1400:])
        print("stock", case.label, case.expected, flush=True)


def native(tools: GoalTools, case: Case, a: Path, b: Path) -> str:
    """Distinguish kernel acceptance of a changed type from a valid answer."""
    left, right = a.read_bytes(), b.read_bytes()
    validate_export(left)
    try:
        validate_export(right)
    except ValueError:
        return "metadata"
    if case.label.startswith("direct-"):
        return direct(tools, a, b)
    if case.label in ("scoped", "local", "separation"):
        tools.replay(b)
    try:
        used = tools.compare(left, right, case.policy)
        if case.label == "unused-allowed" and used:
            raise ValueError("Unused axiom counted")
        if case.label == "standard" and "Classical.choice" not in used:
            raise ValueError("Missing indirect axiom")
        return "passed"
    except Rejected as exc:
        if str(exc) == "invalid_proof" and (
            "while replaying declaration 'Goal.answer'" not in str(exc.__cause__)
        ):
            raise
        return str(exc)
    except LeanExit as exc:
        expected = {
            "missing-root": "Const not found in solution 'outParam'",
            "missing-target": "Const not found in solution: 'Goal.answer'",
        }.get(case.label)
        if exc.code != 1 or not expected or expected not in str(exc):
            raise
        return "incomplete"


def corpus(tools: GoalTools, folder: Path, generate: bool, stock: bool) -> None:
    """Keep inputs content-addressed, including intentionally malformed fixtures."""
    index = folder / "index.json"
    folder.mkdir(exist_ok=True, parents=True)
    records = {} if generate else json.loads(index.read_bytes())
    for case in CASES:
        tools.deadline = time.monotonic() + 600
        if generate:
            pair = []
            for text, variant in [
                (
                    case.header + "by sorry",
                    case.label if case.label.startswith("direct-") else "",
                ),
                (case.solution, case.label),
            ]:
                blob = export(tools, text, case.policy, variant)
                key = sha(blob)
                (folder / key).write_bytes(blob)
                pair.append(key)
            records[case.label] = pair
            index.write_text(json.dumps(records, indent=2) + "\n")
        a, b = [folder / k for k in records[case.label]]
        left, right = a.read_bytes(), b.read_bytes()
        if [sha(left), sha(right)] != records[case.label]:
            raise ValueError("Corpus digest mismatch")
        verdict = native(tools, case, a, b)
        print(case.label, verdict, flush=True)
        if verdict != case.expected:
            raise ValueError("Wrong comparator outcome for " + case.label)
        if stock and case.expected in ("passed", POLICY, DRIFT, "invalid_proof"):
            if case.expected == "invalid_proof":
                # Lake reports only a child exit. Independently require the
                # native Goal.answer diagnostic and a clean stock control.
                original = (folder / records["refl"][1]).read_bytes()
                if sha(original) != records["refl"][1]:
                    raise ValueError("Invalid kernel control digest")
                reference(tools, Case("kernel-control", EQ, REFL), left, original)
            reference(tools, case, left, right)


if __name__ == "__main__":
    corpus(
        GoalTools(Path(sys.argv[1]).absolute(), sys.argv[2], threading.Event()),
        Path(sys.argv[3]),
        "--generate" in sys.argv,
        "--stock" in sys.argv,
    )
