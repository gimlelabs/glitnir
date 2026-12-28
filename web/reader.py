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


def revision(source: Path) -> dict[str, Any]:
    """Prepare only the recorded data for one source file."""
    with SavedNotebook(source) as book:
        snapshot = book.snapshot()
    snapshot["references"] = []
    snapshot["directive_providers"] = {"evidence": [], "decide": []}
    snapshot.pop("walkthrough", None)
    snapshot.pop("research", None)
    snapshot.pop("research_error", None)
    for claim in snapshot["project_claims"]:
        for dependency in claim.get("uses", []):
            dependency.pop("path", None)
    return {
        "snapshot": snapshot,
        "trace": recorded_trace(source, snapshot["sha256"]),
    }


def build(source: Path, destination: Path) -> None:
    """Build the offline reader."""
    payload = json.dumps(revision(source)).replace("<", "\\u003c")
    shell(destination, payload)


def shell(destination: Path, payload: str = "__GLITNIR_REVISION__") -> None:
    """Build a trusted empty shell or supply an escaped offline payload."""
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
        f'<head><meta http-equiv="Content-Security-Policy" content="{policy}">',
    )
    page = page.replace("</head>", '<link rel="stylesheet" href="./reader.css"></head>')
    if page.count("<!-- host scripts -->") != 1:
        raise ValueError("This renderer does not support a host script.")
    if payload == "__GLITNIR_REVISION__":
        page = page.replace('id="project-details-close" autofocus', 'id="project-details-close"')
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
    if payload == "__GLITNIR_REVISION__":
        shared = Path(__file__).resolve().parents[1] / "extension/media/activity.js"
        for name in ("project-model.js", "project-workspace.js", "project-workspace.css"):
            shutil.copyfile(shared.parent / name, destination / name)
        with (destination / "bridge.js").open("a", encoding="utf-8") as bridge:
            bridge.write(shared.read_text(encoding="utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--shell", action="store_true")
    mode.add_argument("--revision", action="store_true")
    parser.add_argument("path", type=Path)
    parser.add_argument("destination", type=Path, nargs="?")
    args = parser.parse_args()
    if args.shell:
        shell(args.path)
    elif args.revision:
        print(
            json.dumps(revision(args.path.resolve()), allow_nan=False).replace(
                "<", "\\u003c"
            )
        )
    elif args.destination:
        build(args.path.resolve(), args.destination)
    else:
        parser.error("Provide a destination directory.")
