"""Rebuild closed default Lean libraries from source for an enrolled worker.

No Lake script or pre-existing build is consulted. Each module receives only
the toolchain and the freshly replayed imports of this exact revision.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
from functools import partial
from graphlib import TopologicalSorter
from pathlib import Path
from typing import Any

from glitnir.lean import project_checking as checker
from glitnir.lean.environment import MAX_SOURCE_BYTES, bind_to_parent, kill_and_reap
from glitnir.lean.project_inspection import _toolchain
from glitnir.lean.project_snapshot import module_path
from glitnir.lean.results import Checked
from glitnir.lean.sandbox import confine
from glitnir.lean.scratch import scratch_directory


def _imports(root: Path, tool: Path, source: Path) -> set[str]:
    """Use Lean's own import parser with only this private source tree."""
    command = confine(
        [str(tool / "bin/lean"), "--src-deps", str(source)],
        readable=[tool, root],
        cwd=root,
        required=True,
    )
    with tempfile.TemporaryFile() as output:
        process = subprocess.Popen(
            command,
            cwd=root,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            preexec_fn=partial(bind_to_parent, os.getpid(), MAX_SOURCE_BYTES),
            env={
                "LEAN_SYSROOT": str(tool),
                "LEAN_SRC_PATH": str(root),
                "PATH": f"{tool / 'bin'}:/usr/bin:/bin",
                "HOME": "/nonexistent",
            },
        )
        try:
            if process.wait(timeout=30):
                raise ValueError("Lean could not resolve the local imports.")
        finally:
            if process.poll() is None:
                kill_and_reap(process)
        output.seek(0)
        data = output.read(MAX_SOURCE_BYTES + 1)
        if len(data) > MAX_SOURCE_BYTES:
            raise ValueError("Too many imports.")
    dependencies = set()
    for line in data.decode().splitlines():
        dependency = Path(line).resolve(strict=True)
        if not dependency.is_relative_to(tool):
            dependencies.add(dependency.relative_to(root).as_posix())
    return dependencies


def _check(root: Path, tool: Path, source: Path, setup: dict[str, Any]) -> Checked:
    """Use the ordinary two-build check and kernel replay with an explicit setup."""
    text = source.read_bytes().decode()
    digest = hashlib.sha256(text.encode()).hexdigest()
    cancel = threading.Event()
    check = checker._Check(
        source=source,
        text=text,
        text_sha256=digest,
        saved_sha256=digest,
        cancel=cancel,
        progress=lambda _: None,
        rest=None,
        timed=checker.StageTimes().stage,
    )
    environment = checker._Environment(tool, setup, None, root, setup["name"])
    with (
        checker.snapshot_slot(
            cancel=cancel, waiting=lambda: None, job=("check", source), stop=cancel
        ),
        checker.awake(),
        scratch_directory("glitnir-module-") as directory,
        checker.artifact_lease(directory) as store,
    ):
        frozen = checker._capture(check, environment, directory.resolve(), store)
        read = checker._read(check, frozen)
        compiled = checker._compile(check, frozen, read)
        reported = checker._report(check, frozen, environment, read)
        replayed = checker._replay(check, frozen, environment, reported)
        result = checker._observe(frozen, environment, compiled, reported, replayed)
        if any(t["example"] for t in result["theorems"]):
            raise ValueError("Use named theorems for revision checks.")
        # Only the read-only, isolated data file supplied to replay can
        # subsequently serve as an import. Never reuse compiler scratch.
        checker._isolate(reported.isolated, root / "build", environment.module)
        return result


def check_library(package: str, files: dict[str, str]) -> dict[str, Checked]:
    """Check all ordinary modules in a self-contained default Lean library."""
    if (
        not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", package)
        or not 1 <= len(files) <= 256
    ):
        raise ValueError("Unsupported library.")
    modules: dict[str, str] = {}
    seen: set[str] = set()
    for name, text in files.items():
        module = name.removesuffix(".lean").replace("/", ".")
        if (
            module_path(module).with_suffix(".lean").as_posix() != name
            or name.casefold() in seen
            or module.split(".")[0].casefold()
            in {"lean", "lake", "std", "init", "build"}
            or len(text.encode()) > MAX_SOURCE_BYTES
            or any(t in text for t in ("#lang", "\r", "\x00"))
            or re.search(r"(?m)^\s*module\b", text)
        ):
            raise ValueError("Unsupported source or module path.")
        seen.add(name.casefold())
        modules[name] = module
    tool = _toolchain()
    with scratch_directory("glitnir-library-") as directory:
        root = directory.resolve()
        for name, text in files.items():
            source = root / name
            if (tool / "lib/lean" / Path(name).with_suffix(".olean")).exists():
                raise ValueError("Module shadows an installed library.")
            source.parent.mkdir(parents=True, exist_ok=True)
            source.write_bytes(text.encode())
        imports = {name: _imports(root, tool, root / name) for name in files}
        if any(deps - files.keys() for deps in imports.values()):
            raise ValueError("A local import is missing.")
        results = {}
        for name in TopologicalSorter(imports).static_order():
            deps = imports[name]
            for other in deps.copy():
                deps.update(imports[other])
            setup = {
                "name": modules[name],
                "package": package,
                "isModule": False,
                "plugins": [],
                "dynlibs": [],
                "options": {},
                "importArts": {
                    modules[dep]: [
                        [str(root / "build" / Path(dep).with_suffix(".olean"))]
                    ]
                    for dep in sorted(deps)
                },
            }
            results[name] = _check(root, tool, root / name, setup)
        return results


def main() -> None:
    """Process one worker request in the installed backend interpreter."""
    request = json.load(sys.stdin)
    json.dump(check_library(request["package"], request["files"]), sys.stdout)


if __name__ == "__main__":
    main()
