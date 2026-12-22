"""Build a local read-only Glitnir reader from one saved notebook."""

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

from glitnir.notebook.proof_observations import load_observation, validate_observation
from glitnir.preview.editor import export_renderer
from glitnir.service.static_export import SavedNotebook


def recorded_trace(source: Path, digest: str) -> dict[str, Any] | None:
    """Expose only source-matched tactic records, without machine metadata."""
    saved = load_observation(source)
    if saved is None:
        return None
    try:
        trace = validate_observation(source, saved)
    except ValueError:
        return None
    if not trace or trace["source_sha256"] != digest:
        return None
    return {
        "id": trace["id"],
        "environment": trace["environment"],
        "explanations": trace["explanations"],
        "errors": ["Recorded error (details omitted)"] * len(trace["errors"]),
        "warnings": ["Recorded warning (details omitted)"] * len(trace["warnings"]),
        "source_sha256": digest,
        "status": trace["status"],
        "nodes": trace["nodes"],
        "freshness": {
            "status": "recorded",
            "message": "Project inputs have not been rechecked here.",
        },
    }


def build(source: Path, destination: Path) -> None:
    """Copy the installed renderer and supply its read-only host."""
    with SavedNotebook(source) as book:
        snapshot = book.snapshot()
    revision = {
        "snapshot": snapshot,
        "trace": recorded_trace(source, snapshot["sha256"]),
    }
    runtime = export_renderer(destination)
    if runtime["apiVersion"] != 2:
        raise ValueError("This reader requires Glitnir renderer API 2.")
    index = destination / "index.html"
    template = index.read_text(encoding="utf-8")
    page = "\n".join(
        line for line in template.splitlines() if "fonts.googleapis.com" not in line
    )
    page = page.replace('src="/', 'src="./').replace('href="/', 'href="./')
    policy = (
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "font-src 'self' data:; img-src 'self' data:; "
        "base-uri 'none'; form-action 'none'"
    )
    page = page.replace(
        "<head>",
        f'<head><meta http-equiv="Content-Security-Policy" content="{policy}">'
        '<link rel="stylesheet" href="./reader.css">',
    )
    payload = json.dumps(revision).replace("<", "\\u003c")
    if page.count("<!-- host scripts -->") != 1:
        raise ValueError("This renderer does not support a host script.")
    index.write_text(
        page.replace(
            "<!-- host scripts -->",
            f'<script type="application/json" id="revision">{payload}</script>'
            '<script src="./bridge.js"></script>',
        ),
        encoding="utf-8",
    )
    for asset in ("bridge.js", "reader.css"):
        shutil.copyfile(Path(__file__).with_name(asset), destination / asset)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    build(args.source.resolve(), args.destination)
