"""Private, read-only whole-notebook observations for the editor's proof review."""

import hashlib
import json
import signal
import sys
import threading
import time
from pathlib import Path
from types import FrameType

from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import describe_project, read_regular
from glitnir.lean.project_checking import (
    _check_text,
    _frozen_text,
    _refuse_unsupported,
)
from glitnir.lean.project_inspection import TOOLCHAIN
from glitnir.lean.sandbox import SandboxUnavailable


def digest(text: str) -> str:
    """Hash a normalized source or kernel expression."""
    return hashlib.sha256(text.encode()).hexdigest()


def review(
    source: Path,
    sha: str,
    line: int,
    replacement: str,
    *,
    identity_only: bool = False,
    cancel: threading.Event | None = None,
) -> dict[str, object]:
    """Replay the saved file or a single in-memory substitution without saving."""
    cancel = cancel or threading.Event()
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
    if identity_only:
        with _frozen_text(
            source,
            text,
            saved_sha256=sha,
            cancel=cancel,
            progress=lambda _: None,
        ) as (_, environment, frozen):
            inputs_id = frozen.snapshot.environment_identity
            if not inputs_id or read_regular(source, MAX_SOURCE_BYTES) != saved:
                raise ValueError("Notebook inputs changed. Review again.")
            return {
                "sha": digest(text),
                "snapshot": frozen.identity,
                "environment": digest(
                    json.dumps(
                        [
                            inputs_id,
                            environment.resolution,
                            environment.module,
                            TOOLCHAIN,
                        ]
                    )
                ),
            }
    canonical: dict[str, str] = {}
    dependencies: dict[str, list[str]] = {}
    inputs: list[str] = []
    result = _check_text(
        source,
        text,
        saved_sha256=sha,
        cancel=cancel,
        progress=lambda _: None,
        job_kind="candidate",
        canonical=canonical,
        dependencies=dependencies,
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
                "axioms": item["axioms"],
                "dependencies": dependencies[item["name"]],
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
    cancel = threading.Event()
    stopping = False

    def stop(_signum: int, _frame: FrameType | None) -> None:
        """Avoid re-entering the event lock if interrupted during wait."""
        nonlocal stopping
        stopping = True

    def relay_stop() -> None:
        """Notify the snapshot and Lean workers outside the signal handler."""
        while not stopping:
            time.sleep(0.05)
        cancel.set()

    signal.signal(signal.SIGTERM, stop)
    threading.Thread(target=relay_stop, daemon=True).start()
    try:
        request = json.loads(sys.stdin.buffer.read(256000))
        result = review(
            Path(sys.argv[1]),
            request["sha"],
            request["line"],
            request["replacement"],
            cancel=cancel,
            identity_only=request.get("identityOnly") is True,
        )
    except (OSError, ValueError, RecursionError, SandboxUnavailable) as error:
        result = {"error": str(error)[:512]}
    # Keep large canonical Lean expressions compact on the private host pipe.
    output = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.buffer.write(output.encode())


if __name__ == "__main__":
    main()
