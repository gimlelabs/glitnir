"""Bounded native comparison and export replay for a standalone Init goal."""

import hashlib
import json
import os
import platform
import threading
import time
from pathlib import Path
from typing import Any

from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.goal_resources import GOAL_DEADLINE
from glitnir.lean.observer import STAGE_BYTES, LeanExit, run_observer
from glitnir.lean.project import read_regular
from glitnir.lean.project_checking import StageTimes, _check_text
from glitnir.lean.project_inspection import TOOLCHAIN, _toolchain, supported_version
from glitnir.lean.project_snapshot import ProjectSnapshot
from glitnir.lean.results import Checked
from glitnir.lean.sandbox import UNSANDBOXED_VARIABLE, SandboxUnavailable
from glitnir.lean.scratch import scratch_directory

REVISION = "611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9"
LIMIT = 64 * 1024
MODULE = "GlitnirStandalone"
NAME = "Goal.answer"


class Rejected(ValueError):
    """A definitive mathematical failure, distinct from missing evidence."""


def unique_object(items: list[tuple[str, Any]]) -> dict[str, Any]:
    """Reject duplicate keys at every JSON depth."""
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("Duplicate key.")
    return obj


def validate_export(data: bytes) -> None:
    """Check the format header independently of LeanExport.parseStream."""
    if not data or len(data) > STAGE_BYTES or not data.endswith(b"\n"):
        raise ValueError("Incomplete goal export.")
    start = data.find(b"\n", 0, 1025) + 1
    first = data[:start]
    expected = {
        "meta": {
            "lean": {"githash": REVISION, "version": supported_version()},
            "format": {"version": "3.1.0"},
            "exporter": {"name": "lean4export", "version": "3.1.0"},
        }
    }
    if (
        not start
        or start == len(data)
        or json.loads(first, object_pairs_hook=unique_object) != expected
    ):
        raise ValueError("Unexpected export metadata.")
    while start < len(data):
        end = data.find(b"\n", start, start + 1024**2)
        if end < 0:
            raise ValueError("Invalid or oversized export record.")
        obj = json.loads(data[start:end], object_pairs_hook=unique_object)
        start = end + 1
        if not isinstance(obj, dict) or "meta" in obj:
            raise ValueError("Invalid export entry.")


def sha(data: bytes) -> str:
    """Hash the sealed bytes."""
    return hashlib.sha256(data).hexdigest()


def _backend_digest() -> str:
    """Include the installed verification code in evidence, independent of path."""
    root = Path(__file__).parents[1]
    sources = sorted(
        p for p in root.rglob("*") if p.suffix in (".lean", ".py") and p.is_file()
    )
    return sha(
        json.dumps(
            [
                (str(p.relative_to(root)), sha(read_regular(p, 8 * 1024**2)))
                for p in sources
            ]
        ).encode()
    )


def wrapper(specification: str, proof: str) -> str:
    """Use one fixed declaration and keep comments inside the term boundaries."""
    return (
        f"def Goal.target : Prop := (\n{specification}\n)\n\n"
        f"theorem Goal.answer : Goal.target := (\n{proof}\n)\n"
    )


def _seal(path: Path, data: bytes) -> Path:
    """Publish a regular read-only input in fresh, supervisor-owned scratch."""
    with path.open("xb") as file:
        file.write(data)
    path.chmod(0o400)
    return path


class GoalTools:
    """One local job. Callers supply the trusted installation pin, never a proof."""

    def __init__(self, helper: Path, pin: str, cancel: threading.Event) -> None:
        """Check tool identities before use, without probing arbitrary executables."""
        self.helper = helper
        self.cancel = cancel
        self.pin = pin
        if (
            helper.resolve() != helper
            or sha(read_regular(helper, 256 * 1024**2)) != pin
        ):
            raise ValueError("Unexpected goal verifier build.")
        if os.environ.get(UNSANDBOXED_VARIABLE) == "1":
            raise SandboxUnavailable("Goal verification requires confinement.")
        self.tool = _toolchain()
        self.deadline = time.monotonic() + 600
        self.times = StageTimes()
        binaries = [
            self.tool / "bin" / name for name in ("lean", "leanexport", "leanchecker")
        ]
        self.build = sha(
            json.dumps(
                [
                    TOOLCHAIN,
                    REVISION,
                    pin,
                    _backend_digest(),
                    platform.system(),
                    platform.machine(),
                    *(sha(read_regular(path, 256 * 1024**2)) for path in binaries),
                ]
            ).encode()
        )

    def stage(
        self,
        program: Path,
        args: list[str],
        files: tuple[Path, ...] = (),
        *,
        imports: Path | None = None,
        snapshot: ProjectSnapshot | None = None,
    ) -> str:
        """Grant only the current tool and stage inputs, excluding the store."""
        with scratch_directory("glitnir-goal-stage-") as work:
            tool = snapshot.toolchain if snapshot else self.tool
            trusted = [tool, program]
            if snapshot:
                trusted.extend(snapshot.stores.values())
            if (
                program == self.helper
                and sha(read_regular(program, 256 * 1024**2)) != self.pin
            ):
                raise ValueError("The goal helper changed.")
            return run_observer(
                tool,
                [str(program), *args],
                cwd=work,
                readable=trusted,
                writable=False,
                data=(work, *files),
                imports=imports,
                cancel=self.cancel,
                deadline=self.deadline,
                stdout_bytes=STAGE_BYTES if imports else 1024**2,
            )

    def parse(self, text: str) -> None:
        """Require one complete Init term before generating any declaration."""
        if (
            not text.strip()
            or "\r" in text
            or "\0" in text
            or len(text.encode()) > LIMIT
        ):
            raise ValueError("Expected one bounded LF-normalized term.")
        with scratch_directory("glitnir-goal-term-") as work:
            term = _seal(work / "term", text.encode())
            try:
                result = self.stage(self.helper, ["parse", str(term)], (term,))
            except LeanExit as exc:
                if exc.code == 4:
                    raise Rejected("elaboration_error") from exc
                raise
            if result != "term\n":
                raise ValueError("Missing complete-term confirmation.")

    def compile(
        self, statement: str, proof: str, policy: str
    ) -> tuple[bytes, Checked, dict[str, str]]:
        """Export the replayed artifact before the standalone snapshot is released."""
        self.parse(statement)
        self.parse(proof)
        text = wrapper(statement, proof)
        source_hash = sha(text.encode())
        roots = self.stage(self.helper, ["roots", policy]).splitlines()
        if roots.count(NAME) != 1 or "Nat" not in roots:
            raise ValueError("Missing verifier roots.")
        exports: list[bytes] = []
        evidence: dict[str, str] = {}

        def capture(snapshot: ProjectSnapshot, tree: Path, result: Checked) -> None:
            if (
                result["source_sha256"] != source_hash
                or result["resolution"] is not None
                or len(result["theorems"]) != 1
            ):
                raise ValueError("Unexpected standalone source or declaration count.")
            claim = result["theorems"][0]
            if (
                claim["name"] != NAME
                or claim["example"]
                or claim["start_line"]
                != text[: text.index("\n\ntheorem Goal.answer")].count("\n") + 3
                or claim["end_line"] != len(text.splitlines())
            ):
                raise ValueError("Unexpected theorem name or range.")
            artifact = tree / (MODULE + ".olean")
            key = sha(read_regular(artifact, STAGE_BYTES))
            # Load the exporter's runtime from the exact frozen library tree.
            exporter = _seal(
                snapshot.toolchain / "bin/leanexport",
                read_regular(self.tool / "bin/leanexport", 256 * 1024**2),
            )
            exporter.chmod(0o500)
            raw = self.stage(
                exporter,
                [MODULE, "--", *roots],
                (tree,),
                imports=tree,
                snapshot=snapshot,
            ).encode()
            validate_export(raw)
            if key != sha(read_regular(artifact, STAGE_BYTES)):
                raise ValueError("Checked artifact changed during export.")
            evidence.update(
                module=MODULE,
                name=NAME,
                source_sha256=source_hash,
                artifact_sha256=key,
                snapshot_sha256=result["environment_sha256"],
                export_sha256=sha(raw),
                start=str(claim["start_line"]),
                end=str(claim["end_line"]),
            )
            exports.append(raw)

        with scratch_directory("glitnir-goal-source-") as work:
            source = _seal(work / (MODULE + ".lean"), text.encode())
            token = GOAL_DEADLINE.set(self.deadline)
            try:
                result = _check_text(
                    source,
                    text,
                    saved_sha256=source_hash,
                    cancel=self.cancel,
                    progress=lambda _: None,
                    stages=self.times,
                    export_goal=capture,
                )
            finally:
                GOAL_DEADLINE.reset(token)
        return exports[0], result, evidence

    def replay(self, path: Path) -> None:
        """Require the kernel and quotient post-check on a sealed export."""
        with self.times.stage("export_kernel"):
            try:
                output = self.stage(
                    self.tool / "bin/leanchecker",
                    ["--from-export", str(path)],
                    (path,),
                )
            except LeanExit as exc:
                if exc.code == 1 and "kernel rejects the solution" in str(exc):
                    raise Rejected("invalid_proof") from exc
                raise
            if output != "Lean default kernel accepts the solution\n":
                raise ValueError("Unexpected kernel output.")

    def inspect(self, challenge: bytes, policy: str) -> dict[str, Any]:
        """Check the challenge independently, including its definition closure."""
        validate_export(challenge)
        with scratch_directory("glitnir-goal-inspect-") as work:
            path = _seal(work / "challenge", challenge)
            self.replay(path)
            reply = json.loads(
                self.stage(self.helper, ["inspect", policy, str(path)], (path,)),
                object_pairs_hook=unique_object,
            )
            if read_regular(path, STAGE_BYTES) != challenge or not isinstance(
                reply.get("expression"), str
            ):
                raise ValueError("Incomplete challenge inspection.")
            used = reply.get("target_axioms")
            allowed = LEAN_AXIOM_ALLOWLIST if policy == "standard" else ()
            if (
                set(reply) != {"expression", "target_axioms"}
                or not isinstance(used, list)
                or any(x not in allowed for x in used)
                or sorted(set(used)) != used
            ):
                raise ValueError("Incomplete target assumption evidence.")
            return dict(reply)

    def compare(self, challenge: bytes, solution: bytes, policy: str) -> list[str]:
        """Run independently confined comparison and replay on identical bytes."""
        validate_export(challenge)
        validate_export(solution)
        with scratch_directory("glitnir-goal-compare-") as work:
            left = _seal(work / "challenge", challenge)
            right = _seal(work / "solution", solution)
            with self.times.stage("compare"):
                try:
                    output = self.stage(
                        self.helper,
                        ["compare", policy, str(left), str(right)],
                        (left, right),
                    )
                except LeanExit as exc:
                    if exc.code in (2, 3):
                        raise Rejected(
                            "statement_mismatch" if exc.code == 2 else "forbidden_axiom"
                        ) from exc
                    raise
            used = json.loads(output)
            allowed = LEAN_AXIOM_ALLOWLIST if policy == "standard" else ()
            if (
                not isinstance(used, list)
                or any(x not in allowed for x in used)
                or sorted(set(used)) != used
            ):
                raise ValueError("Incomplete assumption evidence.")
            if (
                read_regular(left, STAGE_BYTES) != challenge
                or read_regular(right, STAGE_BYTES) != solution
            ):
                raise ValueError("Export changed during comparison.")
            self.replay(right)
            if (
                read_regular(right, STAGE_BYTES) != solution
                or self.cancel.is_set()
                or time.monotonic() >= self.deadline
            ):
                raise ValueError("Solution changed or job stopped.")
            return used
