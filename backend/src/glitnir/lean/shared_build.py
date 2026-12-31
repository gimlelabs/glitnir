"""Cooperative builds for trusted, hermetic Lean trees using default compiler options.

Run on each enrolled machine with a separate dedicated checkout and the same
operator-managed POSIX share. This is an offline build command, never run it
on submitted source. Use prepared self-contained Lake TOML libraries.
"""

import argparse
import fcntl
import hashlib
import json
import os
import subprocess
import tempfile
import time
import tomllib
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from graphlib import TopologicalSorter
from pathlib import Path

from glitnir.lean.project import describe_project
from glitnir.lean.project_inspection import TOOLCHAIN, _toolchain, lean_support
from glitnir.lean.replay_cache import MODULE_SUFFIXES
from glitnir.lean.shared_cache import SharedCache


def _hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _compiler(tool: Path) -> str:
    """Bind the compiler and libraries by content, independent of install path."""
    digest = hashlib.sha256()
    for folder in ("bin", "lib", "src/lean"):
        for path in sorted((tool / folder).rglob("*")):
            if path.is_file():
                with path.open("rb") as file:
                    digest.update(str(path.relative_to(tool)).encode() + b"\0")
                    digest.update(hashlib.file_digest(file, "sha256").digest())
    return digest.hexdigest()


def _lean(tool: Path, src: Path, out: Path, file: Path, *, deps: bool) -> list[Path]:
    """Resolve dependencies with Lean itself in the frozen source tree."""
    args = ["--src-deps"] if deps else ["-o", str(out / file.with_suffix(".olean"))]
    command = [str(tool / "bin/lean"), *args, str(file)]
    if not deps and (src / "lakefile.toml").exists():
        module = ".".join(file.with_suffix("").parts)
        command = [str(tool / "bin/lake"), "build", f"+{module}:olean"]
    result = subprocess.run(
        command,
        cwd=src,
        text=True,
        env={
            "LEAN_SRC_PATH": str(src),
            "PATH": str(tool / "bin") + ":/usr/bin:/bin",
            "LANG": "C.UTF-8",
            **({"LEAN_PATH": str(out)} if command[0].endswith("/lean") else {}),
        },
        capture_output=True,
        timeout=300,
    )
    if result.returncode:
        raise ValueError(f"{file}: {result.stdout} {result.stderr}")
    paths = []
    if deps:
        for line in result.stdout.splitlines():
            path = (src / line).resolve()
            if not path.is_relative_to(tool):
                paths.append(path.relative_to(src))
    return paths


def _outputs(out: Path, file: Path) -> list[Path]:
    base = out / file
    files = [base.with_suffix(s) for s in (*MODULE_SUFFIXES, ".ilean")]
    files.append((out.parent.parent / "ir" / file).with_suffix(".c"))
    return (
        files + [Path(str(p) + ".hash") for p in files] + [base.with_suffix(".trace")]
    )


def _pack(out: Path, file: Path) -> bytes:
    """Store fixed sidecars in fixed order. No archive paths or extraction."""
    parts = []
    for path in _outputs(out, file):
        data = path.read_bytes() if path.exists() else b""
        if path.suffix == ".trace" and data:
            # Drop the build log, which contains absolute checkout paths.
            trace = json.loads(data)
            trace["log"] = []
            data = json.dumps(trace).encode()
        parts.append(len(data).to_bytes(8, "big") + data)
    return b"".join(parts)


def _unpack(out: Path, file: Path, data: bytes) -> None:
    parts = {}
    pos = 0
    for path in _outputs(out, file):
        size = int.from_bytes(data[pos : pos + 8], "big")
        pos += 8
        if size:
            parts[path] = data[pos : pos + size]
        pos += size
    if pos != len(data) or (out / file).with_suffix(".olean") not in parts:
        raise ValueError("Invalid compiled module")
    for path, content in parts.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def _module(
    store: SharedCache,
    issuer: Path | None,
    tool: Path,
    src: Path,
    out: Path,
    file: Path,
    key: str,
) -> tuple[str, str] | None:
    """Try another ready module if a peer owns the build lease."""
    base = out / file
    base.parent.mkdir(parents=True, exist_ok=True)
    data = store.read("build", key)
    if data is not None:
        _unpack(out, file, data)
        return "reused", _hash(data)
    if issuer is None:
        _lean(tool, src, out, file, deps=False)
        return "local", _hash(_pack(out, file))
    lock_path = store.root / ("lock-" + key)
    # Install with final permissions even under a restrictive umask. Never
    # chmod an existing name in shared storage.
    if not lock_path.exists():
        with tempfile.NamedTemporaryFile(dir=store.root) as temporary:
            os.fchmod(temporary.fileno(), 0o660)
            try:
                os.link(temporary.name, lock_path)
            except FileExistsError:
                pass
    with os.fdopen(
        os.open(lock_path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK), "r+b"
    ) as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return None
        data = store.read("build", key)
        if data is not None:
            _unpack(out, file, data)
            return "reused", _hash(data)
        _lean(tool, src, out, file, deps=False)
        data = _pack(out, file)
        if not store.publish("build", key, data, issuer):
            raise ValueError(f"Cannot sign or publish {file}")
        return "built", _hash(data)


def _schedule(
    store: SharedCache,
    issuer: Path | None,
    tool: Path,
    src: Path,
    out: Path,
    context: str,
    jobs: int,
) -> dict[str, str]:
    """Release dependents only after every input has been materialized locally."""
    files = sorted(src.rglob("*.lean"))
    graph = {
        file.relative_to(src): sorted(
            set(_lean(tool, src, out, file.relative_to(src), deps=True))
        )
        for file in files
    }
    if not graph or any(dep not in graph for deps in graph.values() for dep in deps):
        raise ValueError("Expected a complete source tree")
    order = TopologicalSorter(graph)
    order.prepare()
    ready: list[Path] = []
    running: dict[Future[tuple[str, str] | None], tuple[Path, str]] = {}
    results: dict[str, str] = {}
    identities: dict[Path, tuple[str, str]] = {}
    deadline = time.monotonic() + 3600
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        while order.is_active():
            if time.monotonic() > deadline:
                raise TimeoutError("Build deadline expired")
            ready.extend(order.get_ready())
            while ready and len(running) < jobs:
                file = ready.pop(0)
                inputs = [
                    context,
                    str(file),
                    _hash((src / file).read_bytes()),
                    [identities[dep] for dep in graph[file]],
                ]
                key = _hash(json.dumps(inputs).encode())
                running[
                    pool.submit(_module, store, issuer, tool, src, out, file, key)
                ] = (file, key)
            completed, _ = wait(running, return_when=FIRST_COMPLETED)
            for future in completed:
                file, key = running.pop(future)
                value = future.result()
                if value is None:
                    ready.append(file)
                    time.sleep(0.02)
                    continue
                status, digest = value
                identities[file] = key, digest
                results[str(file)] = status
                order.done(file)
    return results


def _inputs(root: Path) -> dict[Path, bytes]:
    """Only plain sources and project identity files enter the build."""
    inputs = {}
    for folder, dirs, names in root.walk():
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in names:
            if name.endswith(".lean") or name in {
                "lean-toolchain",
                "lake-manifest.json",
                "lakefile.toml",
            }:
                path = folder / name
                if path.is_symlink() or not path.is_file():
                    raise ValueError("Expected regular project inputs")
                content = path.read_bytes()
                if path.suffix == ".lean" and any(
                    word in content
                    for word in (
                        b"#lang",
                        b"include_str",
                        b"include_bin",
                        b"run_cmd",
                        b"IO.FS",
                        b"#eval",
                        b"__dir__",
                        b"__file__",
                    )
                ):
                    raise ValueError("Only trusted import-only builds are supported")
                inputs[path.relative_to(root)] = content
    return inputs


def build(root: Path, issuer: Path | None, jobs: int) -> dict[str, str]:
    """Install a complete generation only in an exclusively managed checkout."""
    store = SharedCache.configured()
    if store is None or not 1 <= jobs <= 32:
        raise ValueError("Configure the shared cache and select 1 to 32 jobs")
    root = root.resolve(strict=True)
    target = root / ".lake/build"
    marker = ".glitnir-managed"
    if target.resolve() != target or (
        target.exists() and not (target / marker).is_file()
    ):
        raise ValueError("Use a dedicated clean checkout")
    project = describe_project(root / "Source.lean")
    if project["kind"] != "lake" or Path(project["root"]) != root:
        raise ValueError("Prepare a self-contained Lake project before enrollment")
    support = lean_support(project)
    if not support["supported"]:
        raise ValueError(support["message"])
    tool = _toolchain()
    inputs = _inputs(root)
    if Path("lakefile.lean") in inputs:
        raise ValueError("Executable Lake configurations are unsupported")
    if Path("lakefile.toml") in inputs:
        settings = tomllib.loads(inputs[Path("lakefile.toml")].decode())
        manifest = inputs.get(Path("lake-manifest.json"))
        if (
            not manifest
            or json.loads(manifest).get("packages") != []
            or settings.keys() - {"name", "version", "lean_lib", "defaultTargets"}
            or any(
                lib.keys() - {"name", "roots"} for lib in settings.get("lean_lib", [])
            )
        ):
            raise ValueError(
                "Prepare a self-contained Lake library with default options"
            )
    config = {
        str(k): _hash(v)
        for k, v in inputs.items()
        if k.suffix != ".lean" or k.name == "lakefile.lean"
    }
    context = _hash(
        json.dumps(
            ["lean-default-v3", TOOLCHAIN, _compiler(tool), config], sort_keys=True
        ).encode()
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        src = Path(temp) / "src"
        generation = src / ".lake/build"
        out = generation / "lib/lean"
        src.mkdir()
        out.mkdir(parents=True)
        for file, data in inputs.items():
            (src / file).parent.mkdir(parents=True, exist_ok=True)
            (src / file).write_bytes(data)
        result = _schedule(store, issuer, tool, src, out, context, jobs)
        if _inputs(root) != inputs:
            raise ValueError("Project changed during the build")
        (generation / marker).write_text(context)
        previous = Path(temp) / "previous"
        if target.exists():
            target.rename(previous)
        try:
            generation.rename(target)
        except OSError:
            if previous.exists():
                previous.rename(target)
            raise
        return result


def main() -> None:
    """Build or restore prepared inputs before enrolling the project."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--signing-key", type=Path)
    parser.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    print(json.dumps(build(args.project, args.signing_key, args.jobs), sort_keys=True))


if __name__ == "__main__":
    main()
