"""Versioned JSON entry point for local file and candidate checks."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from threading import Event
from typing import Any

from glitnir.lean.project_checking import check_candidate, check_project
from glitnir.lean.project_inspection import TOOLCHAIN
from glitnir.lean.project_snapshot import SnapshotError
from glitnir.lean.results import Checked

SCHEMA = "glitnir.headless/v1"


def _clean(message: str, source: Path) -> str:
    """Remove scratch directories from displayed compiler and service errors."""
    scratch = r"/(?:[^/\s:]+/)*(?:glitnir-check|gimle-check)-[\w.-]+"
    message = re.sub(
        scratch + r"(?:/[^/\s:]+)*/([^/\s:]+)",
        r"\1",
        message,
    )
    message = re.sub(scratch, "<scratch>", message)
    return message.replace(str(source.absolute().parent) + "/", "")


def check(source: Path, request: object) -> dict[str, Any]:
    """Return a JSON envelope for a saved file or a candidate at a source line."""
    if not isinstance(request, dict) or request.keys() - {"source_sha256", "candidate"}:
        raise ValueError("Expected source_sha256 and an optional candidate.")
    sha = request.get("source_sha256")
    if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise ValueError("Expected a lowercase SHA-256 digest.")
    response = {"schema": SCHEMA, "source_sha256": sha, "toolchain": TOOLCHAIN}
    if "candidate" not in request:
        result = check_project(source, expected_sha256=sha, include_error_detail=True)
        detail = result.get("first_lean_error")
        if detail is not None:
            detail["message"] = _clean(detail["message"], source)
            if result["status"] == "unavailable":
                return {
                    **response,
                    "mode": "file",
                    "result": {
                        "status": "rejected",
                        "source_sha256": sha,
                        "message": detail["message"],
                        "first_lean_error": detail,
                        "theorems": [],
                        "stage_ms": result.get("stage_ms", {}),
                    },
                }
        if "message" in result:
            result["message"] = _clean(result["message"], source)
        if result["status"] == "checked_snapshot" and result["withheld"]:
            withheld = result["withheld"]
            if "message" in withheld:
                withheld["message"] = _clean(withheld["message"], source)
        # Editor-only comparison evidence is outside the v1 file contract.
        if result["status"] == "checked_snapshot":
            result.pop("statement_environment_sha256", None)
        return {**response, "mode": "file", "result": result}

    candidate = request["candidate"]
    if not isinstance(candidate, dict) or set(candidate) != {
        "block",
        "theorem",
        "insert_after_line",
    }:
        raise ValueError("Expected candidate block, theorem and insert_after_line.")
    block, theorem, line = (
        candidate["block"],
        candidate["theorem"],
        candidate["insert_after_line"],
    )
    if (
        not isinstance(block, str)
        or not block.strip()
        or "\r" in block
        or "\x00" in block
        or not isinstance(theorem, str)
        or not theorem.strip()
        or type(line) is not int
        or line < 1
    ):
        raise ValueError("Expected an LF-normalized block, theorem and positive line.")
    observed: list[Checked] = []
    try:
        verdict = check_candidate(
            source,
            expected_sha256=sha,
            block=block,
            theorem=theorem,
            insert_after_line=line,
            cancel=Event(),
            observe=observed.append,
            exact_name=True,
        )
        outcome: dict[str, Any] = dict(verdict)
        if verdict["status"] == "checked":
            matched = next(
                (
                    claim
                    for report in observed
                    for claim in report["theorems"]
                    if claim["name"] == theorem
                ),
                None,
            )
            if matched is None:
                raise SnapshotError("Candidate check has no replayed declaration.")
            outcome["proposition_sha256"] = matched["proposition_sha256"]
    except SnapshotError as error:
        outcome = {"status": "unavailable", "message": str(error)}
    outcome["message"] = _clean(outcome["message"], source)
    return {
        **response,
        "mode": "candidate",
        "candidate_sha256": hashlib.sha256(block.encode()).hexdigest(),
        "theorem": theorem,
        "insert_after_line": line,
        "environment_sha256": observed[0]["environment_sha256"] if observed else None,
        "result": outcome,
    }


def main(argv: list[str] | None = None) -> int:
    """Read a v1 request from stdin and write one result to stdout."""
    parser = argparse.ArgumentParser(prog="python -m glitnir.service.headless")
    parser.add_argument("--version", action="version", version=SCHEMA)
    parser.add_argument("source", type=Path)
    args = parser.parse_args(argv)
    try:
        raw = sys.stdin.read(1_048_577)
        if len(raw) > 1_048_576:
            raise ValueError("Request exceeds the headless input limit.")
        request = json.loads(raw)
        response = check(args.source, request)
    except (ValueError, RecursionError) as error:
        parser.exit(2, f"Invalid headless request: {error}\n")
    print(json.dumps(response))
    return 0


if __name__ == "__main__":
    sys.exit(main())
