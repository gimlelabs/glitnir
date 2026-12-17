"""Private, read-only whole-notebook observations for the editor's proof review."""

import hashlib
import json
import sys
import threading
from pathlib import Path

from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import describe_project, read_regular
from glitnir.lean.project_checking import _check_text, _refuse_unsupported
from glitnir.lean.sandbox import SandboxUnavailable


def digest(text: str) -> str:
    """Hash a normalized source or kernel expression."""
    return hashlib.sha256(text.encode()).hexdigest()


def review(source: Path, sha: str, line: int, replacement: str) -> dict[str, object]:
    """Replay the saved file or a single in-memory substitution without saving."""
    saved = read_regular(source, MAX_SOURCE_BYTES)
    text = saved.decode().replace("\r\n", "\n")
    if digest(text) != sha:
        raise ValueError("Saved notebook changed. Review again.")
    if line or replacement:
        lines = text.split("\n")
        if not (
            1 <= line <= len(lines) and lines[line - 1] == "  sorry" and replacement
        ):
            raise ValueError("Expected one standalone sorry.")
        lines[line - 1] = replacement
        text = "\n".join(lines)
        if len(text.encode()) > MAX_SOURCE_BYTES:
            raise ValueError("Proposed notebook is too large.")
    _refuse_unsupported(source)
    if describe_project(source)["kind"] != "lake":
        raise ValueError("Proof review requires a Lake project.")
    canonical: dict[str, str] = {}
    inputs: list[str] = []
    result = _check_text(
        source,
        text,
        saved_sha256=sha,
        cancel=threading.Event(),
        progress=lambda _: None,
        job_kind="candidate",
        canonical=canonical,
        observed_inputs=lambda snapshot: inputs.append(snapshot.environment_identity),
    )
    if read_regular(source, MAX_SOURCE_BYTES) != saved or not inputs[0]:
        raise ValueError("Notebook inputs changed. Review again.")
    claims = []
    for item in result["theorems"]:
        if item.get("uses_truncated"):
            raise ValueError("Cannot review incomplete dependencies.")
        claims.append(
            {
                "name": item["name"],
                "canonical": canonical[item["name"]],
                "key": item["proposition_sha256"],
                "typeHash": digest(item["type"]),
                "status": item["status"],
                "start": item["start_line"],
                "end": item["end_line"],
                "uses": [use["name"] for use in item["uses"] if use["in_notebook"]],
            }
        )
    return {
        "sha": result["source_sha256"],
        "snapshot": result["environment_sha256"],
        "environment": digest(
            json.dumps(
                [inputs[0], result["resolution"], result["module"], result["toolchain"]]
            )
        ),
        "claims": claims,
    }


def main() -> None:
    """Read one bounded request from the trusted extension host."""
    try:
        request = json.loads(sys.stdin.buffer.read(256000))
        print(
            json.dumps(
                review(
                    Path(sys.argv[1]),
                    request["sha"],
                    request["line"],
                    request["replacement"],
                )
            )
        )
    except (OSError, ValueError, RecursionError, SandboxUnavailable) as error:
        print(json.dumps({"error": str(error)[:512]}))


if __name__ == "__main__":
    main()
