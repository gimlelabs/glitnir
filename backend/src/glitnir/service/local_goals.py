"""Private offline preview pipe. Trusted host actions and proof input are separate."""

import json
import os
import platform
import signal
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from glitnir.lean.failures import CommandFailure
from glitnir.lean.goal_checker import LIMIT, GoalTools, Rejected, unique_object, wrapper
from glitnir.lean.observer import goal_high_water
from glitnir.lean.sandbox import SandboxUnavailable
from glitnir.lean.scratch import sweep_stale_scratch
from glitnir.service.goal_store import SCHEMA, FrozenGoal, GoalStore, canonical, digest

_FIELDS = {
    "freeze": {"specification", "policy"},
    "inspect": set(),
    "history": set(),
    "approve": {"generation", "goal_id"},
    "retire": {"generation", "goal_id"},
    "delete": {"generation"},
    "verify": {"generation", "goal_id", "source"},
}


def extract(statement: str, source: str) -> str:
    """Match the exact generated wrapper, then parse only the editable proof."""
    prefix = wrapper(statement, "")[:-3]
    if not source.startswith(prefix) or not source.endswith("\n)\n"):
        raise ValueError(
            "The saved file differs from the frozen skeleton. Edit only the proof."
        )
    proof = source[len(prefix) : -3]
    if (
        source != wrapper(statement, proof)
        or not proof.strip()
        or len(proof.encode()) > LIMIT
    ):
        raise ValueError("Incomplete or oversized proof.")
    return proof


def _tools(cancel: threading.Event) -> GoalTools:
    """Only the trusted launch environment can opt into this preview."""
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise ValueError("This local preview requires macOS arm64 with Seatbelt.")
    helper = os.environ.get("GLITNIR_GOAL_JUDGE", "")
    pin = os.environ.get("GLITNIR_GOAL_SHA256", "")
    if not helper or not pin:
        raise ValueError("No pinned local goal verifier installed.")
    return GoalTools(Path(helper), pin, cancel)


def _verify(
    store: GoalStore,
    scope: str,
    generation: int,
    key: str,
    source: str,
    cancel: threading.Event,
) -> dict[str, Any]:
    goal, approval = store.approved(scope, generation, key)
    proof = extract(goal.specification, source)
    tools = _tools(cancel)
    assignment = dict(
        schema="glitnir.goal.attempt/v1",
        owner=f"uid-{os.getuid()}",
        scope=scope,
        authorization_id=approval,
        generation=generation,
        goal_id=key,
        attempt_id=uuid.uuid4().hex,
        check_id=uuid.uuid4().hex,
        verifier="local",
        source_sha256=digest(source.encode()),
        submission_sha256=digest(proof.encode()),
    )
    receipt: dict[str, Any] = dict(
        schema="glitnir.goal.receipt/v1",
        assignment=assignment,
        verifier_build_sha256=tools.build,
        challenge_sha256=digest(goal.challenge),
    )
    solution = b""
    provenance = b""
    try:
        try:
            solution, result, chain = tools.compile(
                goal.specification, proof, goal.policy
            )
        except CommandFailure as error:
            if "error" not in str(error) or "timeout" in str(error):
                raise
            raise Rejected("elaboration_error") from error
        receipt["solution_sha256"] = digest(solution)
        used = tools.compare(goal.challenge, solution, goal.policy)
        claim = result["theorems"][0]
        if (
            result["source_sha256"] != assignment["source_sha256"]
            or claim["status"] != "checked"
            or sorted(a["name"] for a in claim["axioms"]) != used
        ):
            raise ValueError("Independent source replay and export disagree.")
        provenance = canonical(chain)
        receipt.update(
            status="verified",
            comparison="matched",
            policy="passed",
            kernels={"leanchecker-export/v1": "passed"},
            replay="passed",
            used_axioms=used,
            provenance_sha256=digest(provenance),
        )
    except Rejected as error:
        receipt.update(status="rejected", reason=str(error))
    if cancel.is_set() or time.monotonic() >= tools.deadline:
        raise ValueError("Check stopped before publication.")
    store.record(
        scope,
        generation,
        key,
        receipt,
        proof=proof.encode(),
        solution=solution,
        provenance=provenance,
        cancel=cancel,
        deadline=tools.deadline,
    )
    return {
        "receipt": receipt,
        "stage_ms": tools.times.summary(),
        "bytes": len(solution),
        "rss_bound": goal_high_water(),
    }


def dispatch(
    store: GoalStore, request: dict[str, Any], cancel: threading.Event
) -> dict[str, Any]:
    """Handle only a bounded message from the verifier owner's private process."""
    op = request.get("op")
    if (
        request.get("schema") != SCHEMA
        or not isinstance(op, str)
        or op not in _FIELDS
        or request.keys() != _FIELDS[op] | {"schema", "scope", "op"}
        or any(
            not isinstance(value, str)
            for k, value in request.items()
            if k != "generation"
        )
        or ("generation" in request and type(request["generation"]) is not int)
    ):
        raise ValueError("Unsupported goal request.")
    scope = request["scope"]
    generation, key = store.selection(scope)
    if op == "freeze":
        spec = request["specification"].replace("\r\n", "\n")
        policy = request["policy"]
        if policy not in ("empty", "standard"):
            raise ValueError("Unsupported policy.")
        tools = _tools(cancel)
        challenge, result, _ = tools.compile(spec, "by sorry", policy)
        if result["theorems"][0]["status"] != "admitted":
            raise ValueError("Unexpected challenge proof.")
        inspection = tools.inspect(challenge, policy)
        goal = FrozenGoal.create(spec, challenge, policy)
        if cancel.is_set() or time.monotonic() >= tools.deadline:
            raise ValueError("Freeze stopped.")
        bound = goal_high_water()
        store.stage(goal)
        return dict(
            previous=key,
            goal_id=goal.id,
            specification=spec,
            **inspection,
            manifest=json.loads(goal.manifest),
            generation=generation,
            skeleton=wrapper(spec, "by sorry"),
            stage_ms=tools.times.summary(),
            bytes=len(challenge),
            rss_bound=bound,
        )
    if op == "history":
        return {"latest": store.latest(scope, success=True)}
    if op == "inspect":
        view: dict[str, Any] = dict(generation=generation, goal_id=key)
        if key:
            goal = store.load(key)
            view.update(
                manifest=json.loads(goal.manifest),
                skeleton=wrapper(goal.specification, "by sorry"),
                specification=goal.specification,
                **_tools(cancel).inspect(goal.challenge, goal.policy),
            )
            goal_high_water()
        return view
    expected = request["generation"]
    if expected != generation:
        raise ValueError("Selection changed. Inspect the active goal again.")
    if op == "delete":
        store.delete(scope, expected)
        return {"deleted": True}
    if not request["goal_id"]:
        raise ValueError("No goal specified.")
    if op == "approve":
        selected = store.load(request["goal_id"])
        _tools(cancel).inspect(selected.challenge, selected.policy)
        goal_high_water()
        return dict(
            generation=store.select(scope, expected, selected.id), goal_id=selected.id
        )
    if key != request["goal_id"] or not key:
        raise ValueError("Goal superseded or retired.")
    if op == "retire":
        return dict(generation=store.select(scope, expected, None))
    return _verify(store, scope, generation, key, request["source"], cancel)


def bounded_scratch(directory: str | None) -> str:
    """Require a private scratch root on a filesystem capped at eight GiB."""
    if not directory or not Path(directory).is_dir():
        raise ValueError("A bounded verifier scratch volume is required.")
    path = Path(directory)
    info = path.stat()
    volume = os.statvfs(path)
    if (
        path != path.resolve()
        or info.st_uid != os.getuid()
        or info.st_mode & 0o077
        or not 0 < volume.f_blocks * volume.f_frsize <= 8 * 1024**3
    ):
        raise ValueError("Unsafe or oversized verifier scratch volume.")
    return str(path)


def main() -> None:
    """Expose no server or workspace endpoint and do not accept caller receipts."""
    cancel = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: cancel.set())
    try:
        if os.environ.get("GLITNIR_GOAL_PREVIEW") != "1":
            raise ValueError("Local goal preview disabled.")
        raw = sys.stdin.buffer.read(1024**2 + 1)
        if len(raw) > 1024**2:
            raise ValueError("Oversized goal request.")
        request = json.loads(raw, object_pairs_hook=unique_object)
        if not isinstance(request, dict):
            raise ValueError("Expected a goal request.")
        if request.get("op") in ("approve", "retire", "delete") and sys.argv[1:] != [
            "--owner"
        ]:
            raise ValueError("Approval requires the owner interface.")
        if request.get("op") in ("freeze", "verify", "approve", "inspect"):
            tempfile.tempdir = bounded_scratch(os.environ.get("GLITNIR_GOAL_SCRATCH"))
            sweep_stale_scratch()
        store = GoalStore(Path.home().resolve() / ".glitnir-goals")
        store.collect(int(time.time()))
        reply = dispatch(store, request, cancel)
    except (
        OSError,
        OverflowError,
        ValueError,
        RecursionError,
        sqlite3.Error,
        SandboxUnavailable,
    ) as error:
        reply = {"error": str(error)[:512], "status": "unavailable"}
    print(json.dumps({"schema": SCHEMA, "preview": True, **reply}, ensure_ascii=False))


if __name__ == "__main__":
    main()
