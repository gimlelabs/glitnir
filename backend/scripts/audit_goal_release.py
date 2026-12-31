"""Offline release review only. Never grants authority to a local verifier."""

import argparse
import json
import platform
import threading
import zipfile
from pathlib import Path
from typing import Any

import glitnir
from glitnir.lean.goal_checker import REVISION, GoalTools, sha, unique_object
from glitnir.lean.project_inspection import TOOLCHAIN

GATES = (
    "functional",
    "mac_corpus",
    "linux_stock",
    "sandbox",
    "recovery",
    "install",
    "upgrade",
    "rollback",
    "editor_restart",
    "resources",
)


def check_report(report: dict[str, Any], identity: dict[str, str]) -> None:
    """Require a complete review report for the measured package and build."""
    if (
        not isinstance(report, dict)
        or report.get("schema") != "glitnir.goal.report/v1"
        or report.get("identity") != identity
        or report.get("gates") != {gate: "passed" for gate in GATES}
        or type(report.get("samples_per_state")) is not int
        or report["samples_per_state"] < 20
    ):
        raise ValueError("Incomplete or mismatched release report")
    for state, limit in (("cold", 300), ("warm", 60)):
        value = report.get(state + "_p95_seconds")
        if value is None or type(value) not in (int, float) or not 0 < value <= limit:
            raise ValueError("Missing or excessive p95")


def require_qualified(data: bytes, pin: str, expected: dict[str, Any]) -> None:
    """Compare a locally measured entry to an independently pinned current list."""
    if sha(data) != pin:
        raise ValueError("Missing or stale qualification list pin")
    doc = json.loads(data, object_pairs_hook=unique_object)
    fields = {"schema", "qualified", "revoked_verifier_build_sha256"}
    if (
        not isinstance(doc, dict)
        or doc.keys() != fields
        or doc["schema"] != "glitnir.goal.qualification/v1"
        or not isinstance(doc["qualified"], list)
        or not isinstance(doc["revoked_verifier_build_sha256"], list)
        or expected["verifier_build_sha256"] in doc["revoked_verifier_build_sha256"]
        or doc["qualified"].count(expected) != 1
    ):
        raise ValueError("Unqualified or revoked release")


def candidate(bundle: Path, wheel: Path, vsix: Path, report: Path) -> dict[str, Any]:
    """Bind the host, installed implementation, artifacts and separate test report."""
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("Unsupported local host")
    package = Path(glitnir.__file__).parent
    with zipfile.ZipFile(wheel) as archive:
        installed = {
            "glitnir/" + str(path.relative_to(package)): sha(path.read_bytes())
            for path in package.rglob("*")
            if path.is_file() and path.suffix in (".lean", ".py")
        }
        packaged = {
            name: sha(archive.read(name))
            for name in archive.namelist()
            if name.startswith("glitnir/") and name.endswith((".lean", ".py"))
        }
        if not packaged or installed != packaged:
            raise ValueError("Installed backend differs from wheel")
    helper = bundle / "judge"
    pin = sha(helper.read_bytes())
    record = json.loads(
        (bundle / "build.json").read_bytes(), object_pairs_hook=unique_object
    )
    source = Path(__file__).parents[1] / "src/glitnir/lean/GoalJudge.lean"
    if record != dict(
        os=platform.system(),
        arch=platform.machine(),
        revision=REVISION,
        toolchain=TOOLCHAIN,
        sha256=pin,
        source_sha256=sha(source.read_bytes()),
    ):
        raise ValueError("Helper build record mismatch")
    tools = GoalTools(helper.resolve(), pin, threading.Event())
    identity = dict(
        verifier_build_sha256=tools.build,
        wheel_sha256=sha(wheel.read_bytes()),
        vsix_sha256=sha(vsix.read_bytes()),
    )
    data = report.read_bytes()
    check_report(json.loads(data, object_pairs_hook=unique_object), identity)
    return dict(
        helper=record,
        os_version=platform.mac_ver()[0],
        kernels={
            "leanchecker-export/v1": sha((tools.tool / "bin/leanchecker").read_bytes())
        },
        **identity,
        report_sha256=sha(data),
    )


def main() -> None:
    """Record a proposal or check it against an independently supplied list pin."""
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bundle", "wheel", "vsix", "report"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--list", type=Path, dest="registry")
    parser.add_argument("--pin")
    args = parser.parse_args()
    entry = candidate(args.bundle, args.wheel, args.vsix, args.report)
    if args.registry is None and args.pin is None:
        print(json.dumps({"proposal": entry}, sort_keys=True))
        return
    if not args.pin or not args.registry:
        parser.error("Supply both --list and --pin")
    require_qualified(args.registry.read_bytes(), args.pin, entry)
    print("Matching review entry. Verification remains disabled.")


if __name__ == "__main__":
    main()
