r"""Write one frozen compatibility record set with a real Glitnir build.

The corpus is a small dependency-free Lake project whose notebook, `Compat.lean`,
is embedded below so every set is checked from the same bytes. The generator
installs the given wheel into a throwaway venv, builds the project with the
toolchain that wheel supports, and runs that wheel's own check (and, with
`--observation`, its proof observation) to write the sidecars. It copies the
project and the sidecars to `--out` with a `provenance.json`, and refuses to
touch a set that already has one: a committed set is never regenerated.

Tests never run this script. Run it by hand, one Lean job at a time:

    python backend/tests/fixtures/compat/generate.py \
        --wheel WHEEL --out DIR --toolchain 4.36.0 [--observation]
"""

import argparse
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

#: Wheels this generator may use, by file name. `lean` is the one Lean version
#: the wheel supports, or None where it was not known when the entry was added
#: (the wheel's own check then refuses any other toolchain).
WHEELS: dict[str, dict[str, str | None]] = {
    "glitnir-0.1.9-py3-none-any.whl": {
        "sha256": "ba0d8abba72c5dc41edf33c541e304e33f31c1e8cf383024bc715057e15a34d2",
        "lean": "4.35.0",
        "release_status": "unpublished local development build labelled 0.1.9",
    },
    "glitnir-0.1.18-py3-none-any.whl": {
        "sha256": "3af034aacd2811502d55aa8e9b8f9f77976f54be5f68417970ff3e683d15fcd9",
        "lean": None,
        "release_status": "published release (old repository)",
    },
    "glitnir-0.2.1-py3-none-any.whl": {
        "sha256": "a7d5abf13dd7a1ff14a86ef4128d6468a9eaa766027ff6a9520621e2623b2377",
        "lean": None,
        "release_status": "published release (old repository)",
    },
    "glitnir-0.2.3-py3-none-any.whl": {
        "sha256": "7c69f453c7d9c9a40ec0ecf14dabc07d2354f14cef3fb3f2dfa174ab14d86ecb",
        "lean": "4.36.0",
        "release_status": (
            "release candidate (draft, unpublished), assets verified against "
            "the candidate manifest"
        ),
    },
}

#: What wrote the sidecars, recorded in every set's provenance.
NOTES = (
    "Records written by this wheel's own check_project, environment_fingerprint, "
    "records_from_check and save_records; any observation by its own trace_file "
    "and save_observation. The project was checked from a temporary directory."
)

#: Added to the notes of a set written with `--observation`.
OBSERVATION_NOTE = (
    "Before save_observation, the runner stamps the trace with a run id (uuid4 "
    "hex) and the source_sha256, exactly as the wheel's own "
    "glitnir/service/proof_steps.py does before saving a run."
)

LAKEFILE = """\
name = "compat"
defaultTargets = ["Compat"]

[[lean_lib]]
name = "Compat"
roots = ["Compat", "Other"]
"""

COMPAT = """\
/-!
# Compatibility notebook

This notebook pins what earlier Glitnir builds saved for it. It states
$1 + 1 = 2$ and a few neighbours, and has a sibling, [Other](Other.lean).

![Figure](assets/figure.png)

## Saved statuses {fold}

Each declaration below carries the status a project check must report for it.
-/

/-- Proved by a tactic block. -/
theorem checked_claim : 1 + 1 = 2 := by
  decide

-- @view samplebox checked_claim
-- @evidence samplecount checked_claim

/-- Left open on purpose. -/
theorem admitted_claim : 2 + 2 = 4 := by
  sorry

/-- The one assumption `assumed_claim` uses. -/
axiom compat_axiom : ∀ n : Nat, n + 0 = n

/-- Proved only from `compat_axiom`. -/
theorem assumed_claim : (3 : Nat) + 0 = 3 := by
  exact compat_axiom 3

-- @decide sample_goal : sample True

example : 2 * 3 = 6 := by
  decide

example : Nat := 7
"""

#: SHA-256 of the frozen `Compat.lean` bytes every set holds.
SOURCE_SHA256 = "9c19a7c44d6573144e4a03bf26005a4f94bba932085804d3f95d6bf8d28140f4"

OTHER = """\
/-! # Other

A sibling module the notebook links to. -/

theorem other_claim : True := by
  trivial
"""

#: A 1x1 PNG.
FIGURE = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA"
    "60e6kgAAAABJRU5ErkJggg=="
)

#: Project files every set holds, relative to the project root.
PROJECT_FILES = (
    "lakefile.toml",
    "lean-toolchain",
    "Compat.lean",
    "Other.lean",
    "assets/figure.png",
)
RECORDS = "Compat.glitnir.json"
OBSERVATIONS = "Compat.glitnir-observations.json"

#: Runs inside the throwaway venv, so it imports only the wheel under test.
RUNNER = """\
import hashlib, json, sys
from importlib.metadata import version
from pathlib import Path

from glitnir.lean import artifact_store, replay_cache

cache = Path(sys.argv[3])
replay_cache.cache_directory = lambda: cache / "replay"
artifact_store.store_directory = lambda: cache / "artifacts"

from glitnir.lean.fingerprint import environment_fingerprint
from glitnir.lean.project_checking import check_project
from glitnir.notebook.check_records import records_from_check, save_records

source = Path(sys.argv[1])
text = source.read_text(encoding="utf-8")
digest = hashlib.sha256(source.read_bytes()).hexdigest()
result = check_project(source, expected_sha256=digest)
if result.get("status") != "checked_snapshot":
    print(json.dumps({"failed": "check", "result": result}, default=str))
    sys.exit(1)
fingerprint = environment_fingerprint(source, text)["sha256"]
save_records(source, records_from_check(text, result, fingerprint))
summary = {
    "version": version("glitnir"),
    "theorems": [[t["name"], t["status"]] for t in result["theorems"]],
}
if sys.argv[2] == "1":
    from glitnir.lean.proof_trace import trace_file
    from glitnir.notebook.proof_observations import save_observation

    from uuid import uuid4

    trace = trace_file(source, expected_sha256=digest)
    # As the wheel's own proof-steps service does before saving a run.
    trace = {**trace, "id": uuid4().hex, "source_sha256": digest}
    summary["observation"] = trace.get("status")
    save_observation(source, trace)
print(json.dumps(summary))
"""


def _sha256(path: Path) -> str:
    """Hash a file's bytes."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _toolchain(version: str) -> Path:
    """Locate the installed elan toolchain for `version` without running elan."""
    home = Path(os.environ.get("ELAN_HOME", Path.home() / ".elan"))
    root = (home / "toolchains" / f"leanprover--lean4---v{version}").resolve()
    if not (root / "bin" / "lake").is_file():
        raise SystemExit(f"Lean {version} is not installed under {home}.")
    return root


def _write_project(root: Path, version: str) -> None:
    """Write the corpus project, declaring the requested toolchain."""
    (root / "assets").mkdir(parents=True)
    (root / "lakefile.toml").write_text(LAKEFILE, encoding="utf-8")
    (root / "lean-toolchain").write_text(
        f"leanprover/lean4:v{version}\n", encoding="utf-8"
    )
    (root / "Compat.lean").write_text(COMPAT, encoding="utf-8")
    (root / "Other.lean").write_text(OTHER, encoding="utf-8")
    (root / "assets/figure.png").write_bytes(FIGURE)


def _run(arguments: list[str], **kwargs: object) -> subprocess.CompletedProcess:
    """Run a command, failing with its output when it fails."""
    result = subprocess.run(arguments, capture_output=True, text=True, **kwargs)
    if result.returncode != 0:
        raise SystemExit(
            f"{arguments[0]} failed ({result.returncode}):\n"
            f"{result.stdout}\n{result.stderr}"
        )
    return result


def _command(wheel: str, out: Path, version: str, observation: bool) -> str:
    """Describe the generating command without naming any local location."""
    repository = Path(__file__).resolve().parents[4]
    try:
        target = out.resolve().relative_to(repository).as_posix()
    except ValueError:
        target = "<OUT>"
    command = (
        "python backend/tests/fixtures/compat/generate.py "
        f"--wheel <WHEEL_DIR>/{wheel} --out {target} --toolchain {version}"
    )
    return command + (" --observation" if observation else "")


def main(argv: list[str] | None = None) -> int:
    """Generate one record set; see the module docstring."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--wheel", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--toolchain", required=True, help="Lean version, 4.36.0")
    parser.add_argument("--observation", action="store_true")
    arguments = parser.parse_args(argv)

    wheel: Path = arguments.wheel
    out: Path = arguments.out
    source_sha = hashlib.sha256(COMPAT.encode("utf-8")).hexdigest()
    if source_sha != SOURCE_SHA256:
        raise SystemExit(f"Compat.lean has SHA-256 {source_sha}, not the frozen one.")
    version = arguments.toolchain.removeprefix("v")
    if wheel.name not in WHEELS:
        raise SystemExit(f"Unknown wheel {wheel.name}; add it to WHEELS first.")
    entry = WHEELS[wheel.name]
    expected_sha, supported = entry["sha256"], entry["lean"]
    actual_sha = _sha256(wheel)
    if actual_sha != expected_sha:
        raise SystemExit(f"{wheel.name} has SHA-256 {actual_sha}, not {expected_sha}.")
    if supported is not None and version != supported:
        raise SystemExit(f"{wheel.name} supports Lean {supported}, not {version}.")
    if (out / "provenance.json").exists():
        raise SystemExit(f"{out} already holds a record set; sets are frozen.")
    toolchain = _toolchain(version)
    uv = shutil.which("uv")
    if uv is None:
        raise SystemExit("uv is required to make the throwaway venv.")

    with tempfile.TemporaryDirectory() as scratch:
        scratch_path = Path(scratch)
        venv = scratch_path / "venv"
        python = venv / "bin/python"
        _run([uv, "venv", "--python", "3.12", "--no-python-downloads", str(venv)])
        _run(
            [uv, "pip", "install", "--python", str(python)]
            + ["--no-index", "--no-deps", str(wheel)]
        )
        project = scratch_path / "compat"
        _write_project(project, version)

        started = time.monotonic()
        _run(
            [str(toolchain / "bin/lake"), "--keep-toolchain", "build"],
            cwd=project,
            timeout=600,
            env={**os.environ, "LEAN_SYSROOT": str(toolchain)},
        )
        built = time.monotonic()
        checked = _run(
            [str(python), "-I", "-c", RUNNER, str(project / "Compat.lean")]
            + ["1" if arguments.observation else "0", str(scratch_path / "cache")],
            cwd=scratch_path,
            timeout=1800,
        )
        finished = time.monotonic()
        print(checked.stdout.strip())
        print(f"build {built - started:.1f} s, check {finished - built:.1f} s")
        # Parse before copying, so a bad summary never leaves a partial set.
        glitnir_version = json.loads(checked.stdout.strip().splitlines()[-1])["version"]

        names = PROJECT_FILES + (RECORDS,)
        if arguments.observation:
            names += (OBSERVATIONS,)
        for name in names:
            (out / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(project / name, out / name)

    provenance = {
        "glitnir_version": glitnir_version,
        "wheel": wheel.name,
        "wheel_sha256": actual_sha,
        "toolchain": f"leanprover/lean4:v{version}",
        "generated": datetime.now(UTC).date().isoformat(),
        "command": _command(wheel.name, out, version, arguments.observation),
        "release_status": entry["release_status"],
        "notes": NOTES + (" " + OBSERVATION_NOTE if arguments.observation else ""),
    }
    (out / "provenance.json").write_text(
        json.dumps(provenance, indent=2) + "\n", encoding="utf-8"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
