r"""Write one frozen compatibility record set with a real Glitnir build.

The corpus is a small dependency-free Lake project whose notebook, `Compat.lean`,
is embedded below so every set is checked from the same bytes. The generator
installs the given wheel into a throwaway venv, builds the project with the
toolchain that wheel supports, and runs that wheel's own check (and, with
`--observation`, its proof observation) to write the sidecars. With
`--provider-wheel`, the frozen sample provider is installed beside it, and the
wheel's own notebook service then runs the notebook's evidence, decision and
view directives through the routes the editor uses, as described at
`PROVIDER_NOTE`. It copies the project and the sidecars to `--out` with a
`provenance.json` and a `SHA256SUMS` of every file, and refuses to touch a set
that already has a `provenance.json`: a committed set is never regenerated.

Tests never run this script. Run it by hand, one Lean job at a time:

    python backend/tests/fixtures/compat/generate.py \
        --wheel WHEEL --out DIR --toolchain 4.36.0 [--observation] \
        [--provider-wheel PROVIDER_WHEEL]
"""

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

#: Where the wheels of the sets written so far are kept.
PRIVATE_ARCHIVE = (
    "The wheel is kept in the owner's private migration-evidence archive and "
    "is not publicly downloadable."
)

#: Wheels this generator may use, by file name. `lean` is the one Lean version
#: the wheel supports; `source` says what is known about the revision it was
#: built from; `retrievable` says whether anyone can download the wheel, and
#: `retrieval_note` where it is kept. None marks a value nobody has probed yet:
#: the generator refuses such an entry until a maintainer fills it in.
#: `release_status` is recorded prefixed with "as of <generation date>".
WHEELS: dict[str, dict[str, Any]] = {
    "glitnir-0.1.9-py3-none-any.whl": {
        "sha256": "ba0d8abba72c5dc41edf33c541e304e33f31c1e8cf383024bc715057e15a34d2",
        "lean": "4.35.0",
        "source": "unknown: local development build",
        "retrievable": False,
        "retrieval_note": PRIVATE_ARCHIVE,
        "release_status": "an unpublished local development build labelled 0.1.9",
    },
    "glitnir-0.1.18-py3-none-any.whl": {
        "sha256": "3af034aacd2811502d55aa8e9b8f9f77976f54be5f68417970ff3e683d15fcd9",
        "lean": None,
        "source": None,
        "retrievable": None,
        "retrieval_note": None,
        "release_status": "a published release (old repository)",
    },
    "glitnir-0.2.1-py3-none-any.whl": {
        "sha256": "a7d5abf13dd7a1ff14a86ef4128d6468a9eaa766027ff6a9520621e2623b2377",
        "lean": None,
        "source": None,
        "retrievable": None,
        "retrieval_note": None,
        "release_status": "a published release (old repository)",
    },
    "glitnir-0.2.3-py3-none-any.whl": {
        "sha256": "7c69f453c7d9c9a40ec0ecf14dabc07d2354f14cef3fb3f2dfa174ab14d86ecb",
        "lean": "4.36.0",
        "source": (
            "gimlelabs/glitnir commit 9a4ccb36dd57650da7f1084b499bf09852d775a5, "
            "tag v0.2.3, as named by the candidate manifest glitnir-candidate.json"
        ),
        "retrievable": False,
        "retrieval_note": PRIVATE_ARCHIVE,
        "release_status": (
            "a release candidate (draft, unpublished), assets verified against "
            "the candidate manifest"
        ),
    },
}

#: The entry fields a maintainer must fill in before a wheel can be used.
PROBED_FIELDS = ("lean", "source", "retrievable", "retrieval_note")

#: The per-set digest list, in `sha256sum` format.
SUMS = "SHA256SUMS"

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

#: The frozen sample provider and the digest of its one wheel.
SAMPLE_PROVIDER = Path(__file__).resolve().parents[1] / "sample_provider"
PROVIDER_SUMS = SAMPLE_PROVIDER / "SHA256SUMS"
#: Set to `1`, it makes the sample provider refuse every evidence and decision run.
FAIL_VARIABLE = "GLITNIR_SAMPLE_PROVIDER_FAIL"
#: The sections a set written with `--provider-wheel` holds one entry in.
PROVIDER_SECTIONS = (
    "evidence",
    "decisions",
    "views",
    "evidence_failures",
    "decision_failures",
)

#: Added to the notes of a set written with `--provider-wheel`.
PROVIDER_NOTE = (
    "The evidence, decisions, views, evidence_failures and decision_failures "
    "sections were written by this wheel's own notebook service (its "
    "glitnir.service.cli serve, which python -m glitnir.notebook serve runs, with "
    "its replay cache and artifact store in the temporary directory as for the "
    "check), serving the checked project with the sample provider wheel "
    "installed beside it, through the routes the editor uses with the X-Glitnir "
    "header: POST /api/evidence/run and POST /api/decide/run, polled through GET "
    "/api/notebook, then GET /api/view and GET /api/view/job. A second service, "
    f"started with {FAIL_VARIABLE}=1, ran the evidence and decision directives "
    "again: the provider refused both, and the service saved each refusal as a "
    "failure beside the earlier success. No section was written by calling the "
    "wheel's with_* functions directly."
)

#: How long one evidence, decision or view run may take, in seconds.
RUN_SECONDS = 1800

#: Serves the notebook with the wheel's own service, as `python -m
#: glitnir.notebook serve FILE --port 0` does, with the caches the check uses.
SERVER = """\
import sys
from pathlib import Path

from glitnir.lean import artifact_store, replay_cache

cache = Path(sys.argv[2])
replay_cache.cache_directory = lambda: cache / "replay"
artifact_store.store_directory = lambda: cache / "artifacts"

from glitnir.service.cli import main

sys.exit(main(["serve", sys.argv[1], "--port", "0"]))
"""

#: Talks to the local service directly, never through a configured proxy.
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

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


def write_sums(directory: Path) -> None:
    """Write `SHA256SUMS` for every file of a set, sorted, itself excluded.

    The format is `sha256sum`'s: the hex digest, two spaces and the path
    relative to the set, one line per file.
    """
    paths = sorted(
        path.relative_to(directory).as_posix()
        for path in directory.rglob("*")
        if path.is_file() and path.relative_to(directory).as_posix() != SUMS
    )
    lines = [f"{_sha256(directory / path)}  {path}\n" for path in paths]
    (directory / SUMS).write_text("".join(lines), encoding="utf-8")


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


def _provider_sha256(wheel: Path) -> str:
    """Return the sample provider wheel's digest, verified against SHA256SUMS."""
    recorded = {}
    for line in PROVIDER_SUMS.read_text(encoding="utf-8").splitlines():
        digest, name = line.split(maxsplit=1)
        recorded[name] = digest
    if wheel.name not in recorded:
        raise SystemExit(f"{wheel.name} is not listed in {PROVIDER_SUMS.name}.")
    actual = _sha256(wheel)
    if actual != recorded[wheel.name]:
        raise SystemExit(
            f"{wheel.name} has SHA-256 {actual}, not {recorded[wheel.name]}."
        )
    return actual


class _Service:
    """The wheel's notebook service, serving one notebook until it is closed."""

    def __init__(
        self, python: Path, notebook: Path, cache: Path, log: Path, *, fail: bool
    ) -> None:
        """Start serving `notebook`; with `fail`, the sample provider refuses."""
        self._token = secrets.token_hex(32)
        environment = {**os.environ, "GLITNIR_SERVER_TOKEN": self._token}
        environment.pop(FAIL_VARIABLE, None)
        if fail:
            environment[FAIL_VARIABLE] = "1"
        self._log = log.open("a", encoding="utf-8")
        self._process = subprocess.Popen(
            [str(python), "-I", "-u", "-c", SERVER, str(notebook), str(cache)],
            stdout=subprocess.PIPE,
            stderr=self._log,
            text=True,
            cwd=cache.parent,
            env=environment,
        )
        try:
            self._port = self._address()
        except BaseException:
            self.close()
            raise

    def _address(self) -> int:
        """Read the port from the line the service prints once it listens."""
        assert self._process.stdout is not None
        ready, _, _ = select.select([self._process.stdout], [], [], 120)
        line = self._process.stdout.readline() if ready else ""
        match = re.search(r"http://127\.0\.0\.1:(\d+)/", line)
        if match is None:
            raise SystemExit(f"The notebook service did not start: {line!r}")
        return int(match.group(1))

    def __enter__(self) -> "_Service":
        """Return the running service."""
        return self

    def __exit__(self, *exception: object) -> None:
        """Stop the service."""
        self.close()

    def close(self) -> None:
        """Stop the service as Ctrl-C does, so it closes its preview."""
        if self._process.poll() is None:
            self._process.send_signal(signal.SIGINT)
            try:
                self._process.wait(timeout=120)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait()
        self._log.close()

    def request(self, route: str, body: dict[str, Any] | None = None) -> Any:
        """GET `route`, or POST `body` to it, as the editor does; return its JSON."""
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(
            f"http://127.0.0.1:{self._port}{route}",
            data=data,
            method="GET" if body is None else "POST",
        )
        request.add_header("X-Glitnir", self._token)
        if body is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with _OPENER.open(request, timeout=300) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            raise SystemExit(
                f"{route} answered {error.code}: {error.read().decode()}"
            ) from None

    def _card(self, section: str, line: int) -> dict[str, Any]:
        """Return the snapshot's evidence or decision card at `line`."""
        snapshot = self.request("/api/notebook")
        [card] = [card for card in snapshot[section] if card["line"] == line]
        return card

    def run(self, section: str, line: int) -> dict[str, Any]:
        """Run the evidence or decision directive at `line`; return its settled card.

        Started through `POST /api/evidence/run` or `/api/decide/run`, and
        polled through `GET /api/notebook` until its card is no longer running.
        """
        route = "/api/evidence/run" if section == "evidence" else "/api/decide/run"
        sha256 = self.request("/api/notebook")["sha256"]
        self.request(route, {"sha256": sha256, "line": line})
        deadline = time.monotonic() + RUN_SECONDS
        while time.monotonic() < deadline:
            card = self._card(section, line)
            if card["status"] != "running":
                return card
            time.sleep(2)
        raise SystemExit(f"The {section} run at line {line} did not end.")

    def draw(self, line: int) -> dict[str, Any]:
        """Draw the view directive at `line` through `GET /api/view`; return it.

        A drawing in progress is polled through `GET /api/view/job`; a view
        that waited for another one is asked for again once that one ends.
        """
        [view] = [
            v for v in self.request("/api/notebook")["views"] if v["line"] == line
        ]
        asked = f"/api/view?cell={view['cell']}&line={line}"
        answer = self.request(asked)
        deadline = time.monotonic() + RUN_SECONDS
        while answer.get("status") in ("drawing", "queued"):
            if time.monotonic() > deadline:
                raise SystemExit(f"The view at line {line} was not drawn.")
            time.sleep(2)
            polled = self.request(f"/api/view/job?id={answer['job']}")
            if polled.get("status") in ("drawing", "queued"):
                continue
            answer = self.request(asked) if answer["status"] == "queued" else polled
        return answer


def _directive_line(text: str, prefix: str) -> int:
    """Return the one-based number of the one line of `text` that starts so."""
    [line] = [
        number
        for number, item in enumerate(text.split("\n"), start=1)
        if item.startswith(prefix)
    ]
    return line


def _write_provider_sections(python: Path, scratch: Path, project: Path) -> str:
    """Run every directive of the checked project through the wheel's service.

    The first service saves the evidence, the decision and the drawing; a
    second, with the provider asked to fail, saves the evidence and decision
    failures beside them. Returns a summary of what was saved.
    """
    notebook = project / "Compat.lean"
    cache, log = scratch / "cache", scratch / "service.log"
    evidence = _directive_line(COMPAT, "-- @evidence ")
    decision = _directive_line(COMPAT, "-- @decide ")
    view = _directive_line(COMPAT, "-- @view ")
    with _Service(python, notebook, cache, log, fail=False) as service:
        card = service.run("evidence", evidence)
        if card["status"] != "current" or card["run_error"] is not None:
            raise SystemExit(f"The evidence run failed: {card}")
        card = service.run("decisions", decision)
        verification = card["verification"] or {}
        if card["run_error"] is not None or verification.get("status") != "checked":
            raise SystemExit(f"The decision run failed: {card}")
        drawing = service.draw(view)
        if "svg" not in drawing or drawing.get("uncertain"):
            raise SystemExit(f"The view was not drawn: {drawing}")
    with _Service(python, notebook, cache, log, fail=True) as service:
        for section, line in (("evidence", evidence), ("decisions", decision)):
            card = service.run(section, line)
            if card["run_error"] is None:
                raise SystemExit(f"The failing {section} run succeeded: {card}")
    records = json.loads((project / RECORDS).read_text(encoding="utf-8"))
    counts = {section: len(records.get(section) or {}) for section in PROVIDER_SECTIONS}
    if set(counts.values()) != {1}:
        raise SystemExit(f"The provider sections hold {counts}, not one entry each.")
    kinds = [
        entry["kind"]
        for section in ("evidence_failures", "decision_failures")
        for entry in records[section].values()
    ]
    if kinds != ["refused", "refused"]:
        raise SystemExit(f"The failures were saved as {kinds}, not refused.")
    return json.dumps({"sections": counts, "failures": kinds})


def _repository_path(path: Path, placeholder: str) -> str:
    """Name `path` relative to the repository, or by `placeholder` outside it."""
    repository = Path(__file__).resolve().parents[4]
    try:
        return path.resolve().relative_to(repository).as_posix()
    except ValueError:
        return placeholder


def _command(
    wheel: str,
    out: Path,
    version: str,
    observation: bool,
    provider_wheel: Path | None = None,
) -> str:
    """Describe the generating command without naming any local location."""
    target = _repository_path(out, "<OUT>")
    command = (
        "python backend/tests/fixtures/compat/generate.py "
        f"--wheel <WHEEL_DIR>/{wheel} --out {target} --toolchain {version}"
    )
    if observation:
        command += " --observation"
    if provider_wheel is not None:
        where = _repository_path(
            provider_wheel, f"<PROVIDER_WHEEL_DIR>/{provider_wheel.name}"
        )
        command += f" --provider-wheel {where}"
    return command


def main(argv: list[str] | None = None) -> int:
    """Generate one record set; see the module docstring."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--wheel", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--toolchain", required=True, help="Lean version, 4.36.0")
    parser.add_argument("--observation", action="store_true")
    parser.add_argument("--provider-wheel", type=Path, help="the sample provider")
    arguments = parser.parse_args(argv)

    wheel: Path = arguments.wheel
    out: Path = arguments.out
    provider_wheel: Path | None = arguments.provider_wheel
    source_sha = hashlib.sha256(COMPAT.encode("utf-8")).hexdigest()
    if source_sha != SOURCE_SHA256:
        raise SystemExit(f"Compat.lean has SHA-256 {source_sha}, not the frozen one.")
    version = arguments.toolchain.removeprefix("v")
    if wheel.name not in WHEELS:
        raise SystemExit(f"Unknown wheel {wheel.name}; add it to WHEELS first.")
    entry = WHEELS[wheel.name]
    unknown = [field for field in PROBED_FIELDS if entry.get(field) is None]
    if unknown:
        raise SystemExit(
            f"WHEELS has no {', '.join(unknown)} for {wheel.name}. Probe the wheel "
            "first (see 'Requirements and known limits' in README.md): find the "
            "one Lean version it supports, where its source and the wheel itself "
            "can be found, fill those in, and run again."
        )
    expected_sha, supported = entry["sha256"], entry["lean"]
    actual_sha = _sha256(wheel)
    if actual_sha != expected_sha:
        raise SystemExit(f"{wheel.name} has SHA-256 {actual_sha}, not {expected_sha}.")
    if version != supported:
        raise SystemExit(f"{wheel.name} supports Lean {supported}, not {version}.")
    provider_sha = None if provider_wheel is None else _provider_sha256(provider_wheel)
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
            + ([] if provider_wheel is None else [str(provider_wheel)])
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
        if provider_wheel is not None:
            print(_write_provider_sections(python, scratch_path, project))
            print(f"provider sections {time.monotonic() - finished:.1f} s")

        names = PROJECT_FILES + (RECORDS,)
        if arguments.observation:
            names += (OBSERVATIONS,)
        for name in names:
            (out / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(project / name, out / name)

    notes = NOTES + (" " + OBSERVATION_NOTE if arguments.observation else "")
    provenance: dict[str, Any] = {
        "glitnir_version": glitnir_version,
        "wheel": wheel.name,
        "wheel_sha256": actual_sha,
    }
    if provider_wheel is not None:
        provenance["provider_wheel"] = provider_wheel.name
        provenance["provider_wheel_sha256"] = provider_sha
        notes += " " + PROVIDER_NOTE
    generated = datetime.now(UTC).date().isoformat()
    provenance |= {
        "source": entry["source"],
        "retrievable": entry["retrievable"],
        "retrieval_note": entry["retrieval_note"],
        "toolchain": f"leanprover/lean4:v{version}",
        "generated": generated,
        "command": _command(
            wheel.name, out, version, arguments.observation, provider_wheel
        ),
        "release_status": f"as of {generated}, {entry['release_status']}",
        "notes": notes,
    }
    (out / "provenance.json").write_text(
        json.dumps(provenance, indent=2) + "\n", encoding="utf-8"
    )
    write_sums(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
