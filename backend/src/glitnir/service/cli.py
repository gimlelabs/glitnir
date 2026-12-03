"""Check, inspect saved observations, or serve a Lean file.

Usage::

    python -m glitnir.notebook check FILE.lean
    python -m glitnir.notebook observation FILE.lean
    python -m glitnir.notebook serve FILE.lean [--port PORT]

``check`` elaborates the saved file in its Lake project and prints the result
as JSON; it writes nothing. ``serve`` starts the editor API at
``http://127.0.0.1:PORT/``; it does not serve a browser UI.
``observation`` reads a bounded sidecar and compares its current inputs without
starting a proof observation or check.
"""

import argparse
import hashlib
import json
import sys
import threading
from collections.abc import Sequence
from pathlib import Path

from glitnir.execution import check_remote, from_environment
from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import read_regular
from glitnir.lean.project_checking import check_project
from glitnir.lean.proof_trace import trace_freshness
from glitnir.lean.scratch import sweep_stale_scratch
from glitnir.notebook.proof_observations import (
    FORMAT,
    load_observation,
    observation_path,
    validate_observation,
)
from glitnir.service.server import serve

OBSERVATION_REPORT_FORMAT = "glitnir.proof-observation-report/v1"


def _observation_report(notebook: Path) -> dict[str, object]:
    """Return only source-validated goals, with a separately sampled freshness."""

    def report(
        freshness: dict[str, str], observation: object = None
    ) -> dict[str, object]:
        """Wrap every state in the same versioned report envelope."""
        return {
            "format": OBSERVATION_REPORT_FORMAT,
            "observation_format": FORMAT,
            "freshness": freshness,
            "observation": observation,
        }

    try:
        read_regular(notebook, MAX_SOURCE_BYTES).decode()
    except (OSError, ValueError, UnicodeError):
        return report(
            {"status": "unavailable", "message": "Saved Lean source is unavailable."}
        )
    saved = load_observation(notebook)
    if saved is None:
        status = "unavailable" if observation_path(notebook).exists() else "absent"
        message = (
            "Saved proof observation is invalid."
            if status == "unavailable"
            else "No saved proof observation."
        )
        return report({"status": status, "message": message})
    try:
        validated = validate_observation(notebook, saved)
    except Exception:
        freshness = {
            "status": "unavailable",
            "message": "Saved proof observation is invalid.",
        }
    else:
        if validated is None:
            freshness = {"status": "stale", "message": "The saved source changed."}
        else:
            try:
                freshness = trace_freshness(notebook, validated)
            except Exception:
                freshness = {
                    "status": "unavailable",
                    "message": "Input comparison could not complete.",
                }
            if freshness["status"] != "stale":
                try:
                    current = validate_observation(notebook, saved)
                except (OSError, ValueError, TypeError, UnicodeError):
                    return report(
                        {
                            "status": "unavailable",
                            "message": "Saved Lean source became unavailable.",
                        }
                    )
                if current is None:
                    return report(
                        {"status": "stale", "message": "The saved source changed."}
                    )
                observation = {
                    key: value
                    for key, value in current.items()
                    if key not in ("message", "saved")
                }
                observation["created"] = saved["created"]
                return report(freshness, observation)
    return report(freshness)


def main(argv: Sequence[str] | None = None) -> int:
    """Run the command line.

    Args:
        argv: Arguments without the program name; ``sys.argv[1:]`` when None.

    Returns:
        The process exit status: 0 for a completed observation report or when
        every theorem checked; 1 when the check did not check everything; 2
        when the check could not run.
    """
    parser = argparse.ArgumentParser(
        prog="python -m glitnir.notebook",
        description="Check, read an observation, or serve a saved Lean file.",
    )
    parser.add_argument("command", choices=("check", "observation", "serve"))
    parser.add_argument("notebook", type=Path)
    parser.add_argument(
        "--port", type=int, default=8421, help="port for serve (default 8421)"
    )
    args = parser.parse_args(argv)
    if args.command == "serve":
        serve(args.notebook, args.port)
        return 0
    if args.command == "observation":
        print(json.dumps(_observation_report(args.notebook)))
        return 0
    sweep_stale_scratch()
    try:
        text = (
            read_regular(args.notebook, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
        )
        source_hash = hashlib.sha256(text.encode()).hexdigest()
        if from_environment() is not None:
            result = check_remote(
                args.notebook,
                expected_sha256=source_hash,
                cancel=threading.Event(),
                progress=lambda message: print(message, file=sys.stderr),
            )
        else:
            result = check_project(args.notebook, expected_sha256=source_hash)
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    print(json.dumps(result))
    if result["status"] != "checked_snapshot":
        return 2
    complete = not result.get("withheld")
    checked = all(t["status"] == "checked" for t in result["theorems"])
    return 0 if complete and checked else 1


if __name__ == "__main__":
    sys.exit(main())
