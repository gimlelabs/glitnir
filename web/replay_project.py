"""Independently replay a Glitnir bundle without Gimle credentials or a server."""

import argparse
import json
import re
import subprocess
import tomllib
from pathlib import Path

from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.project_inspection import TOOLCHAIN
from glitnir.lean.revision import check_library
from publish_project import read_bundle


def replay(bundle: Path) -> dict:
    """Check all published statements from fresh builds, ignoring saved verdicts."""
    _, version, snapshot = read_bundle(bundle)
    package = tomllib.loads(snapshot["config"]["lakefile.toml"])["name"]
    sources = {f["path"]: f["source"] for f in snapshot["files"]}
    results = check_library(package, sources)
    if results.keys() != sources.keys():
        raise ValueError("Incomplete project replay.")
    axioms: set[str] = set()
    count = 0
    for module in snapshot["files"]:
        path = module["path"]
        result = results[path]
        if (
            result["status"] != "checked_snapshot"
            or result["source_sha256"] != module["digest"]
            or result["toolchain"] != TOOLCHAIN
            or result["module"] != path.removesuffix(".lean").replace("/", ".")
            or result.get("withheld")
        ):
            raise ValueError("Missing or mismatched replay inputs.")
        claims = module.get("claims")
        if not isinstance(claims, list) or not claims:
            raise ValueError("Each module must include recorded statements.")
        checked = sorted(result["theorems"], key=lambda item: item["start_line"])
        for claim, theorem in zip(claims, checked, strict=True):
            if (
                theorem["status"] != "checked"
                or theorem["name"] != claim["name"]
                or theorem["start_line"] != claim["start"]
                or theorem["end_line"] != claim["end"]
                or not re.fullmatch("[0-9a-f]{64}", claim["canonical"])
                or theorem["canonical_type_sha256"] != claim["canonical"]
                or theorem.get("uses_truncated")
            ):
                raise ValueError("Unchecked or changed statement.")
            axioms.update(a["name"] for a in theorem["axioms"])
            count += 1
    if axioms.difference(LEAN_AXIOM_ALLOWLIST):
        raise ValueError("The proof depends on additional axioms.")
    return {
        "version": version,
        "modules": len(results),
        "claims": count,
        "axioms": sorted(axioms),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    args = parser.parse_args()
    try:
        summary = replay(args.bundle)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        parser.error(str(error))
    except (KeyError, TypeError, AttributeError):
        parser.error("Incomplete replay data. Export a checked project.")
    print(json.dumps(summary))
