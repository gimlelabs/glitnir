"""Build the separate native judge offline and compare its roots to pinned Lake."""

import hashlib
import json
import platform
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.goal_checker import REVISION
from glitnir.lean.project_inspection import TOOLCHAIN, _toolchain


def build(destination: Path) -> None:
    """Check release source, compile, verify roots, then publish to an empty path."""
    tool = _toolchain()
    binary = tool / "bin"
    env = {
        "LEAN_SYSROOT": str(tool),
        "PATH": str(binary) + ":/usr/bin:/bin",
        "HOME": "/nonexistent",
    }

    def run(*args: str | Path) -> str:
        result = subprocess.run(
            args, env=env, capture_output=True, check=True, timeout=600
        )
        if result.stderr:
            raise ValueError(result.stderr.decode()[:500])
        return result.stdout.decode()

    if REVISION not in run(binary / "lean", "--version"):
        raise ValueError("Unexpected Lean revision")
    driver = (tool / "src/lean/lake/Lake/CLI/Check.lean").read_text()
    primitives = driver.split("def primitiveTargets :", 1)[1].split(
        "def builtinTargets :", 1
    )[0]
    builtins = driver.split("def builtinTargets :", 1)[1].split("def verifyMatch ", 1)[
        0
    ]
    roots = re.findall(r"``([\w.]+)", re.sub("--[^\n]*", "", primitives))
    if re.findall(r"``([\w.]+)", builtins) != [
        "Quot.sound",
        "Quot",
        "Quot.mk",
        "Quot.lift",
        "Quot.ind",
    ]:
        raise ValueError("Unexpected quotient roots")
    source = Path(__file__).parents[1] / "src/glitnir/lean/GoalJudge.lean"
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        env["TMPDIR"] = tmp
        c = Path(tmp) / "judge.c"
        exe = destination / "judge"
        if run(binary / "lean", "-c", c, source.resolve()) or run(
            binary / "leanc", "-o", exe, c, "-lLake", "-lLeanExport"
        ):
            raise ValueError("Unexpected compiler diagnostics")
        for mode in ("empty", "standard"):
            extra = (
                ["Quot", "Quot.mk", "Quot.lift", "Quot.ind"]
                if mode == "standard"
                else []
            )
            allowed = list(LEAN_AXIOM_ALLOWLIST) if extra else []
            if (
                run(exe, "roots", mode).splitlines()
                != extra + ["Goal.answer"] + allowed + roots
            ):
                raise ValueError("Judge roots differ from Lake")
    exe.chmod(0o500)
    pin = dict(
        toolchain=TOOLCHAIN,
        revision=REVISION,
        os=platform.system(),
        arch=platform.machine(),
        sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
        source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
    )
    (destination / "build.json").write_text(json.dumps(pin, sort_keys=True) + "\n")
    print(json.dumps(pin))


if __name__ == "__main__":
    build(Path(sys.argv[1]).absolute())
