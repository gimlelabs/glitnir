"""Prepare an offline project directory from a private revision export."""

import argparse
import hashlib
import html
import json
import os
import re
import stat
import tempfile
import tomllib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from glitnir.lean.project_inspection import TOOLCHAIN
from reader import revision, shell

LIMIT = 16 * 1024 * 1024
_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,127}")
_DEVICE = re.compile(r"con|prn|aux|nul|com[0-9]|lpt[0-9]", re.I)


def _unique(items: list[tuple]) -> dict:
    """Reject ambiguous JSON, especially duplicate digests or file names."""
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("Duplicate JSON field.")
    return result


def _object(raw: str) -> dict:
    value = json.loads(raw, object_pairs_hook=_unique)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object.")
    return value


def _libraries(config: dict) -> set[str]:
    """Accept only self-contained projects with ordinary TOML libraries."""
    if set(config) != {"lean-toolchain", "lakefile.toml", "lake-manifest.json"} or (
        config["lean-toolchain"].strip() != TOOLCHAIN
    ):
        raise ValueError("Expected the supported toolchain and a Lake TOML library.")
    manifest = _object(config["lake-manifest.json"])
    lake = tomllib.loads(config["lakefile.toml"])
    if (
        manifest.get("packages") != []
        or manifest.keys()
        - {"packages", "name", "lakeDir", "packagesDir", "fixedToolchain", "version"}
        or manifest.get("lakeDir", ".lake") != ".lake"
        or manifest.get("packagesDir", ".lake/packages") != ".lake/packages"
        or lake.keys() - {"name", "version", "defaultTargets", "lean_lib"}
        or not _NAME.fullmatch(lake["name"])
        or manifest.get("name", lake["name"]) != lake["name"]
        or not isinstance(lake["lean_lib"], list)
    ):
        raise ValueError(
            "Only dependency-free projects with default Lake settings are supported."
        )
    names = set()
    for library in lake["lean_lib"]:
        if set(library) != {"name"} or not _NAME.fullmatch(library["name"]):
            raise ValueError("Unsupported library configuration.")
        names.add(library["name"])
    if (
        not isinstance(lake.get("defaultTargets", []), list)
        or set(lake.get("defaultTargets", [])) - names
    ):
        raise ValueError("Unknown build target.")
    return names


def _validate(raw: bytes) -> tuple[str, dict]:
    """Check integrity only. No submitted receipt or statement is proof here."""
    bundle = _object(raw.decode())
    source = bundle["source"].encode()
    version = hashlib.sha256(source).hexdigest()
    if (
        bundle["format"] != "glitnir.replay/v1"
        or len(source) > LIMIT
        or bundle["version"] != version
        or bundle["evidence"]["version"] != version
    ):
        raise ValueError("Unrecognised bundle or mismatched revision.")
    snapshot = _object(source.decode())
    names = _libraries(snapshot["config"])
    if not isinstance(bundle["evidence"]["checks"], list):
        raise ValueError("Malformed verification history.")
    modules = snapshot["files"]
    if not isinstance(modules, list) or not 1 <= len(modules) <= 256:
        raise ValueError("A revision needs 1–256 modules.")
    if not isinstance(snapshot["title"], str) or not 1 <= len(snapshot["title"]) <= 120:
        raise ValueError("Invalid title.")
    seen = set()
    for module in modules:
        path = module["path"]
        parts = path.removesuffix(".lean").split("/")
        if (
            not path.endswith(".lean")
            or len(parts) > 64
            or parts[0] not in names
            or any(not _NAME.fullmatch(p) or _DEVICE.fullmatch(p) for p in parts)
            or path.casefold() in seen
        ):
            raise ValueError("Unsafe, unsupported or duplicate module path.")
        seen.add(path.casefold())
        if hashlib.sha256(module["source"].encode()).hexdigest() != module["digest"]:
            raise ValueError("Module digest mismatch.")
    return version, snapshot


def _index(version: str, snapshot: dict) -> str:
    """Link the shared reader and the exact files used for replay."""
    title = html.escape(snapshot["title"])
    items = "".join(
        f'<li><a href="reader/module-{i}.html">{html.escape(module["path"])}</a></li>'
        for i, module in enumerate(snapshot["files"])
    )
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy"
 content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>{title} · Glitnir</title>
<style>
body{{margin:6vh auto;padding:0 6vw;max-width:45rem;font:1rem/1.6 system-ui;
color:#203346}}
h1{{line-height:1.2;font-size:clamp(1.7rem,5vw,2.4rem)}} h2{{font-size:1.15rem}}
small,code{{color:#53687d}} code,li,h1{{overflow-wrap:anywhere}}
ul{{list-style:none;padding:0}}li{{border-top:1px solid #d5e0eb}}
li a{{display:block;padding:.8rem 0;font-weight:600}}
a{{color:#18569e;text-underline-offset:.2em}}
section{{padding:1rem 1.4rem;border-radius:.6rem;background:#f0f5fb}}
</style></head>
<body><main><small>∀ &nbsp; Glitnir &nbsp; / &nbsp; Offline project</small>
<h1>{title}</h1>
<h2>Read the notebooks</h2><ul>{items}</ul>
<section><h2>Reproduce this revision</h2>
<p><a href="project.zip" download>Lake project (.zip)</a> &nbsp;
<a href="revision.json" download>Replay bundle (.json)</a></p>
<p>Review the sources and save the bundle in
<code>~/glitnir-preview/</code>. From a trusted Glitnir checkout
with the matching backend and Lean installed, run</p>
<p><code>.venv/bin/python web/replay_project.py
"$HOME/glitnir-preview/revision.json"</code></p>
<p>Saved evidence is historical. Opening this page runs no checks.</p>
<small>Revision SHA-256</small><br><code>{version}</code>
</section></main></body></html>"""


def _local(path: Path) -> Path:
    """Refuse ambiguous paths and symlinked parents before any writes."""
    path = path.absolute()
    if ".." in path.parts or any(p.is_symlink() for p in (path, *path.parents)):
        raise ValueError("Choose a local path without symbolic links or '..'.")
    return path


def read_bundle(bundle: Path) -> tuple[bytes, str, dict]:
    """Read one bounded replay bundle and check every source digest."""
    source = _local(bundle)
    if not source.is_file():
        raise ValueError("Choose a regular file.")
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("Choose a regular file.")
        raw = stream.read(8 * LIMIT + 1)
    if len(raw) > 8 * LIMIT:
        raise ValueError("Oversized replay bundle.")
    try:
        version, snapshot = _validate(raw)
    except (TypeError, AttributeError, KeyError, RecursionError) as error:
        raise ValueError("Malformed replay bundle.") from error
    return raw, version, snapshot


def publish(bundle: Path, destination: Path) -> None:
    """Render one private directory. Never upload, compile or run project code."""
    target = _local(destination)
    raw, version, snapshot = read_bundle(bundle)
    target.mkdir(mode=0o700)
    reader = target / "reader"
    marker = "__OFFLINE_MODULE__"
    shell(reader, marker)
    template = (reader / "index.html").read_text(encoding="utf-8")
    (reader / "index.html").unlink()
    files = {f["path"]: f["source"] for f in snapshot["files"]}
    with tempfile.TemporaryDirectory() as folder, ZipFile(
        target / "project.zip", "x", ZIP_DEFLATED
    ) as archive:
        root = Path(folder)
        for path, content in {**snapshot["config"], **files}.items():
            file = root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content.encode())
            archive.writestr(path, content.encode())
        for i, path in enumerate(files):
            payload = json.dumps(revision(root / path), allow_nan=False).replace(
                "<", "\\u003c"
            )
            (reader / f"module-{i}.html").write_text(
                template.replace(marker, payload), encoding="utf-8"
            )
    (target / "revision.json").write_bytes(raw)
    (target / "index.html").write_text(_index(version, snapshot), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        publish(args.bundle, args.destination)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print("Private preview created. Review every file and receipt before sharing.")
