"""Check, inspect saved observations, or serve a Lean file.

Usage::

    python -m glitnir.notebook check FILE.lean
    python -m glitnir.notebook observation FILE.lean
    python -m glitnir.notebook serve FILE.lean [--port PORT]

``check`` elaborates the saved file in its Lake project and prints the result
as JSON; it writes nothing. Under an execution provider it names the provider
on stderr, prints the provider's progress as bounded lines without control
or format characters, and reports a result the provider returns only once it is well
formed, names the checked source and reports `checked` only for theorems that
use Lean's own axioms. ``serve`` starts the editor API at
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

from glitnir.execution import check_remote, from_environment, selected_name
from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import read_regular
from glitnir.lean.project_checking import check_project
from glitnir.lean.proof_trace import trace_freshness
from glitnir.lean.results import CheckOutcome, UnavailableResult
from glitnir.lean.scratch import sweep_stale_scratch
from glitnir.notebook.proof_observations import (
    FORMAT,
    foreign_recorder,
    load_observation,
    observation_path,
    validate_observation,
)
from glitnir.service.remote_results import progress_line, validated_result
from glitnir.service.server import serve

OBSERVATION_REPORT_FORMAT = "glitnir.proof-observation-report/v1"


def _provider_result(
    provider: str, notebook: Path, source_hash: str
) -> CheckOutcome | None:
    """Check with the selected provider and return a result fit to report.

    A malformed result, one for another source, one strict JSON cannot encode
    (NaN and infinity included), or one whose `checked` theorems rely on more
    than Lean's own axioms, becomes an unavailable one. Its progress lines are
    printed through `progress_line`.
    When the provider raises or exits (`SystemExit`), this says so on stderr
    and returns None; the exception's text is never shown, since it may hold
    credentials. A `KeyboardInterrupt` is the user's, and still stops the
    command.
    """
    print(f"Checking with execution provider {provider}.", file=sys.stderr)
    try:
        result: object = check_remote(
            notebook,
            expected_sha256=source_hash,
            cancel=threading.Event(),
            progress=lambda message: print(progress_line(message), file=sys.stderr),
        )
    except (Exception, SystemExit):
        print(f"error: Execution provider {provider} failed.", file=sys.stderr)
        return None
    validated = validated_result(result, source_hash)
    if validated is not None:
        return validated
    return UnavailableResult(
        status="unavailable",
        message=f"Execution provider {provider} returned an invalid result.",
        theorems=[],
    )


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
        if not observation_path(notebook).exists():
            return report(
                {"status": "absent", "message": "No saved proof observation."}
            )
        if foreign_recorder(notebook):
            return report({"status": "stale", "message": "The proof recorder changed."})
        return report(
            {"status": "unavailable", "message": "Saved proof observation is invalid."}
        )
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
        when the check could not run, including when it fails unexpectedly
        (then stderr names only the exception's type).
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
    try:
        sweep_stale_scratch()
        text = (
            read_regular(args.notebook, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
        )
        source_hash = hashlib.sha256(text.encode()).hexdigest()
        provider = selected_name()
        if provider is None:
            result = check_project(args.notebook, expected_sha256=source_hash)
        elif from_environment() is None:
            raise ValueError(f"Execution provider {provider} is not configured")
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    except Exception as error:
        # Exit 1 means a completed check left something unproved. Only the
        # type is named: the message may hold anything, paths included.
        print(
            f"error: Glitnir failed unexpectedly ({type(error).__name__}).",
            file=sys.stderr,
        )
        return 2
    if provider is not None:
        remote = _provider_result(provider, args.notebook, source_hash)
        if remote is None:
            return 2
        result = remote
    # A provider's result was probed above, so strict encoding cannot fail.
    print(json.dumps(result, allow_nan=provider is None))
    if result["status"] != "checked_snapshot":
        return 2
    complete = not result.get("withheld")
    checked = all(t["status"] == "checked" for t in result["theorems"])
    return 0 if complete and checked else 1


if __name__ == "__main__":
    sys.exit(main())
