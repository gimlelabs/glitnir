"""Bounded observations of saved tactics; never checking or proof acceptance."""

import hashlib
import json
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from functools import cache
from importlib.metadata import version
from pathlib import Path
from typing import Any, Callable

from glitnir.lean import artifact_store
from glitnir.lean.artifacts import map_artifacts
from glitnir.lean.awake import awake, noting_sleep
from glitnir.lean.environment import MAX_SOURCE_BYTES, MAX_TIMEOUT_MS
from glitnir.lean.limits import (
    SessionLimits,
    elaboration_timeout_ms,
    memory_limit_mb,
)
from glitnir.lean.observer import OUTPUT_BYTES, run_observer
from glitnir.lean.prepared_packages import Resolution
from glitnir.lean.project import describe_project, read_regular
from glitnir.lean.project_inspection import (
    TOOLCHAIN,
    _toolchain,
    inspect_project,
    lean_support,
)
from glitnir.lean.project_snapshot import (
    SnapshotError,
    artifact_lease,
    capture,
    freshness_slot,
    observation_identity,
    snapshot_slot,
)
from glitnir.lean.sandbox import SandboxUnavailable
from glitnir.lean.scratch import persistent_scratch_directory, scratch_directory

PROGRAM = Path(__file__).with_name("ProofTrace.lean")
MAX_NODES = 4096
MAX_TRACE_TEXT_BYTES = 8 * 1024**2
MAX_FRESHNESS_MS = 300_000  # 2026-12-05 Mathlib: 72 s quiet, over 120 s loaded
OBSERVATION_SCHEMA = "glitnir.proof-observation/v1"
EXPLANATION_PAYLOAD = "glitnir.explanation/v1"


def producer_identity(helper_bytes: bytes | None = None) -> dict[str, str]:
    """Identify the installed recorder, payload contract and Lean helper."""
    if helper_bytes is None:
        helper_bytes = PROGRAM.read_bytes()
    return {
        "schema": OBSERVATION_SCHEMA,
        "glitnir_version": version("glitnir"),
        "payload": EXPLANATION_PAYLOAD,
        "toolchain": TOOLCHAIN,
        "observer_sha256": hashlib.sha256(helper_bytes).hexdigest(),
    }


def _progress_message(path: Path, source: bytes) -> str | None:
    """Read bounded advisory counters; they cannot grant a proof status."""
    try:
        value = json.loads(read_regular(path, 4096))
    except (OSError, ValueError, UnicodeError):
        return None
    if not isinstance(value, dict):
        return None
    total, completed, steps = (
        value.get("source_bytes"),
        value.get("completed_bytes"),
        value.get("steps"),
    )
    if (
        type(total) is not int
        or type(completed) is not int
        or type(steps) is not int
        or total != len(source)
        or not 0 <= completed <= total
        or not 0 <= steps <= MAX_NODES
    ):
        return None
    lines = max(1, len(source.splitlines()))
    reached = min(lines, source[:completed].count(b"\n") + 1)
    remaining = lines - reached
    return (
        f"Recording tactic goals · reached source line {reached} of {lines} · "
        f"{remaining} source {'line' if remaining == 1 else 'lines'} left · "
        f"{steps} tactic {'step' if steps == 1 else 'steps'} recorded"
    )


def _texts(value: Any) -> list[str]:
    """Validate bounded display text emitted by untrusted elaboration."""
    if (
        not isinstance(value, list)
        or len(value) > 4096
        or not all(
            isinstance(item, str) and len(item.encode()) <= 262144 for item in value
        )
    ):
        raise ValueError("Malformed proof trace text.")
    return value


def _goal_ids(value: Any, count: int) -> list[str]:
    """Match each printed goal to its metavariable in the recorded state."""
    if (
        not isinstance(value, list)
        or len(value) != count
        or not all(isinstance(item, str) and item for item in value)
    ):
        raise ValueError("Malformed proof trace goal identities.")
    return value


def _validate_trace(value: Any, source: str) -> dict[str, Any]:
    """Validate byte ranges and retain each tactic's own before/after context."""
    if not isinstance(value, dict) or not isinstance(value.get("nodes"), list):
        raise ValueError("Malformed proof trace.")
    if len(value["nodes"]) > MAX_NODES:
        raise ValueError("Proof trace exceeds its node limit.")
    raw_explanations = value.get("explanations", [])
    if not isinstance(raw_explanations, list) or len(raw_explanations) > MAX_NODES:
        raise ValueError("Malformed proof trace explanations.")
    data = source.encode()
    nodes: list[dict[str, Any]] = []

    text_bytes = 0

    def reserve(size: int) -> None:
        nonlocal text_bytes
        text_bytes += size
        if text_bytes > MAX_TRACE_TEXT_BYTES:
            raise ValueError("Proof trace exceeds its expanded text limit.")

    errors, warnings = _texts(value.get("errors")), _texts(value.get("warnings"))
    reserve(sum(len(text.encode()) for text in errors + warnings))

    for index, node in enumerate(value["nodes"]):
        if not isinstance(node, dict):
            raise ValueError("Malformed tactic observation.")
        start, end, parent = (node.get(key) for key in ("start", "end", "parent"))
        if (
            type(start) is not int
            or type(end) is not int
            or not 0 <= start < end <= len(data)
            or (
                parent is not None
                and (type(parent) is not int or not 0 <= parent < index)
            )
            or not isinstance(node.get("declaration"), str)
            or not isinstance(node.get("kind"), str)
        ):
            raise ValueError("Invalid tactic source range or parent.")
        if parent is not None and not (
            nodes[parent]["start"] <= start < end <= nodes[parent]["end"]
        ):
            raise ValueError("Tactic range escapes its parent.")
        before, after = _texts(node.get("before")), _texts(node.get("after"))
        introduced_local = node.get("introduced_local")
        if introduced_local is not None:
            if (
                not isinstance(introduced_local, dict)
                or not isinstance(introduced_local.get("name"), str)
                or not introduced_local["name"]
                or len(introduced_local["name"].encode()) > 128
                or not isinstance(introduced_local.get("type"), str)
                or not introduced_local["type"]
                or len(introduced_local["type"].encode()) > 20_000
                or node["kind"] != "Glitnir.explain"
            ):
                raise ValueError("Malformed introduced local proposition.")
            reserve(
                len(introduced_local["name"].encode())
                + len(introduced_local["type"].encode())
            )
        reserve(
            end
            - start
            + sum(len(text.encode()) for text in before + after)
            + len(node["declaration"].encode())
            + len(node["kind"].encode())
        )
        identities: dict[str, list[str]] = {}
        if "before_ids" in node or "after_ids" in node:
            before_ids = _goal_ids(node.get("before_ids"), len(before))
            after_ids = _goal_ids(node.get("after_ids"), len(after))
            reserve(sum(len(identity.encode()) for identity in before_ids + after_ids))
            identities = {"before_ids": before_ids, "after_ids": after_ids}
        nodes.append(
            {
                "id": index,
                "start": start,
                "end": end,
                "parent": parent,
                "text": data[start:end].decode(),
                "before": before,
                "after": after,
                "declaration": node["declaration"],
                "kind": node["kind"],
                **(
                    {"introduced_local": introduced_local}
                    if introduced_local is not None
                    else {}
                ),
                **identities,
            }
        )
    explanations: list[dict[str, Any]] = []
    for item in raw_explanations:
        if not isinstance(item, dict):
            raise ValueError("Malformed proof trace explanation.")
        start, end, parent = (item.get(key) for key in ("start", "end", "parent"))
        authored_id, markdown, declaration = (
            item.get(key) for key in ("authored_id", "markdown", "declaration")
        )
        if (
            type(start) is not int
            or type(end) is not int
            or not 0 <= start < end <= len(data)
            or type(parent) is not int
            or not 0 <= parent < len(nodes)
            or not isinstance(authored_id, str)
            or not authored_id
            or len(authored_id.encode()) > 128
            or not isinstance(markdown, str)
            or len(markdown.encode()) > 20_000
            or not isinstance(declaration, str)
        ):
            raise ValueError("Invalid proof trace explanation.")
        if not (
            nodes[parent]["start"] == start
            and nodes[parent]["end"] == end
            and nodes[parent]["declaration"] == declaration
            and nodes[parent]["kind"] == "Glitnir.explain"
        ):
            raise ValueError("Proof trace explanation escapes its parent.")
        try:
            data[start:end].decode()
        except UnicodeDecodeError as error:
            raise ValueError("Invalid proof trace explanation UTF-8 range.") from error
        reserve(end - start + len(authored_id.encode()) + len(markdown.encode()))
        explanations.append(
            {
                "start": start,
                "end": end,
                "parent": parent,
                "authored_id": authored_id,
                "markdown": markdown,
                "declaration": declaration,
            }
        )
    # Scan source once, even when thousands of nodes occur near its end.
    positions = {}
    previous, line, character = 0, 1, 0
    for offset in sorted(
        {n[key] for n in [*nodes, *explanations] for key in ("start", "end")}
    ):
        segment = data[previous:offset]
        line += segment.count(b"\n")
        last_newline = segment.rfind(b"\n")
        if last_newline >= 0:
            character = (
                len(segment[last_newline + 1 :].decode().encode("utf-16-le")) // 2
            )
        else:
            character += len(segment.decode().encode("utf-16-le")) // 2
        positions[offset] = {"line": line, "character": character}
        previous = offset
    for node in [*nodes, *explanations]:
        node["range"] = {key: positions[node[key]] for key in ("start", "end")}
    return {
        "nodes": nodes,
        "explanations": explanations,
        "errors": errors,
        "warnings": warnings,
    }


def _absolute_setup(setup: dict[str, Any], project: Path | None) -> dict[str, Any]:
    """Resolve inspected artifact paths for the observation's private cwd."""
    result: dict[str, Any] = json.loads(json.dumps(setup))

    def absolute(name: str) -> str:
        path = Path(name)
        if not path.is_absolute():
            if project is None:
                raise SnapshotError("Relative observation input without a project.")
            path = project / path
        return str(path)

    result["importArts"] = {
        module: map_artifacts(paths, lambda name, _: absolute(name))
        for module, paths in result["importArts"].items()
    }
    for field in ("plugins", "dynlibs"):
        result[field] = [
            (
                {**item, "path": absolute(item["path"])}
                if isinstance(item, dict)
                else absolute(item)
            )
            for item in result[field]
        ]
    return result


def _check_configuration(project: Path | None, resolution: Resolution) -> None:
    """Reject changed inspected package configuration, without claiming immutability."""
    assert project is not None
    for item in resolution["inputs"]:
        path = project / item["path"]
        try:
            digest = hashlib.sha256(read_regular(path)).hexdigest()
        except FileNotFoundError:
            digest = None
        if digest != item["sha256"]:
            raise SnapshotError("Project configuration changed; refresh proof steps.")


@cache
def _library_cache() -> Path:
    """One private link tree per backend, serialized by the snapshot slot."""
    return persistent_scratch_directory("glitnir-proof-libraries-") / "lib"


@contextmanager
def _observation_inputs(
    root: Path,
    source: Path,
    saved: str,
    setup: dict[str, Any],
    toolchain: Path,
    project: Path | None,
    resolution: Resolution | None,
    cancel: threading.Event,
    deadline: float,
) -> Iterator[tuple[Path, dict[str, Any], Path, list[Path], dict[str, Any]]]:
    """Hold frozen Lake inputs for the entire observation process."""
    programs = root / "programs"
    if project is None:
        input_path = programs / "Source.lean"
        input_path.write_text(saved)
        yield (
            toolchain,
            _absolute_setup(setup, None),
            input_path,
            [programs, toolchain],
            {
                "kind": "read_only_live_dependencies",
                "toolchain": TOOLCHAIN,
                "project": None,
            },
        )
        return
    if resolution is None:
        raise SnapshotError("Missing inspected project resolution.")
    _check_configuration(project, resolution)
    libraries = (
        _library_cache() if artifact_store.store_directory() is not None else None
    )
    with artifact_lease(root) as store:
        snapshot = capture(
            root,
            source,
            setup,
            toolchain,
            project,
            cancel,
            configuration={
                item["path"]: item["sha256"] for item in resolution["inputs"]
            },
            text=saved,
            store=store,
            library_cache=libraries,
            deadline=deadline,
        )
        if snapshot.source.read_bytes() != saved.encode():
            raise SnapshotError("Saved source changed while preparing proof steps.")
        yield (
            snapshot.toolchain,
            snapshot.setup,
            snapshot.source,
            [programs, snapshot.root, *sorted(set(snapshot.stores.values()))],
            {
                "kind": "frozen_snapshot",
                "toolchain": TOOLCHAIN,
                "project": str(project),
                "environment_sha256": snapshot.environment_identity,
            },
        )
        # Only the library links survive a successful observer exit. Never retain the
        # executable, project artifacts, source or a running Lean process.
        tree = snapshot.toolchain / "lib"
        if libraries is not None and tree.is_dir():
            tree.rename(libraries)


def trace_file(
    source: Path,
    *,
    expected_sha256: str,
    timeout_ms: int | None = None,
    cancel: threading.Event | None = None,
    progress: Callable[[str], None] = lambda _: None,
) -> dict[str, Any]:
    """Observe saved source under a shared resolve/capture/run deadline.

    Lake inputs are frozen before Lean runs. A loose file uses the selected
    toolchain directly. This observation never checks a proof.
    """
    cancellation = cancel if cancel is not None else threading.Event()
    progress = noting_sleep(progress)
    try:
        timeout = (
            SessionLimits(
                timeout_ms=min(
                    (
                        elaboration_timeout_ms(default=600_000)
                        if timeout_ms is None
                        else timeout_ms
                    ),
                    MAX_TIMEOUT_MS,
                )
            ).timeout_ms
            / 1000
        )
        deadline = time.monotonic() + timeout
        # Refuse before the Lean slot or the toolchain is touched, with the
        # same words as every other refusal; the checks below still catch a
        # declaration changed meanwhile.
        message = lean_support(describe_project(source))["message"]
        if message is not None:
            raise SnapshotError(message)
        saved = read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
        if hashlib.sha256(saved.encode()).hexdigest() != expected_sha256:
            raise SnapshotError("Saved source changed; refresh and retry.")
        with (
            snapshot_slot(job=("proof", source), stop=cancellation, deadline=deadline),
            awake(),
            scratch_directory("glitnir-trace-") as temporary,
        ):
            root = Path(temporary).resolve()
            toolchain = _toolchain()
            resolution = None
            project = describe_project(source)
            if project["kind"] == "lake":
                progress("Resolving project environment")
                inspected = inspect_project(
                    source,
                    expected_sha256=expected_sha256,
                    cancel=cancellation,
                    timeout_seconds=max(0, deadline - time.monotonic()),
                )
                if inspected["status"] != "resolved":
                    raise SnapshotError(inspected["message"])
                setup, resolution = inspected["setup"], inspected["resolution"]
                project_root: Path | None = Path(project["root"]).resolve()
            else:
                support = lean_support(project)
                if not support["supported"]:
                    raise SnapshotError(support["message"])
                setup = {
                    "name": "GlitnirTrace",
                    "isModule": False,
                    "importArts": {},
                    "plugins": [],
                    "dynlibs": [],
                    "options": {},
                }
                project_root = None
            progress(
                "Capturing immutable proof inputs"
                if project_root is not None
                else "Preparing proof observation"
            )
            programs = root / "programs"
            programs.mkdir()
            helper = programs / PROGRAM.name
            helper_bytes = PROGRAM.read_bytes()
            helper.write_bytes(helper_bytes)
            setup_path = programs / "setup.json"
            output = root / "output"
            output.mkdir()
            report = output / "trace.json"
            last_progress: str | None = None
            progress_source = saved.encode()

            def report_progress() -> None:
                nonlocal last_progress
                message = _progress_message(
                    Path(str(report) + ".progress.json"), progress_source
                )
                if message is not None and message != last_progress:
                    progress(message)
                    last_progress = message

            with _observation_inputs(
                root,
                source,
                saved,
                setup,
                toolchain,
                project_root,
                resolution,
                cancellation,
                deadline,
            ) as (runtime, prepared_setup, input_path, readable, environment):
                setup_path.write_text(json.dumps(prepared_setup))
                progress("Recording saved tactic goals")
                run_observer(
                    runtime,
                    [
                        "lean",
                        f"-M{memory_limit_mb()}",
                        "--run",
                        str(helper),
                        str(input_path),
                        str(setup_path),
                        # No extra library roots: dependencies come from setup.
                        "[]",
                        str(report),
                    ],
                    cwd=output,
                    readable=readable,
                    writable=True,
                    cancel=cancellation,
                    deadline=deadline,
                    on_poll=report_progress,
                )
                progress("Finalizing proof steps")
            result = _validate_trace(
                json.loads(read_regular(report, OUTPUT_BYTES)), saved
            )
            if cancellation.is_set():
                raise SnapshotError("Proof observation cancelled.")
            if (
                read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
                != saved
            ):
                raise SnapshotError("Saved source changed; refresh proof steps.")
            if resolution is not None:
                _check_configuration(project_root, resolution)
            return {
                **result,
                "status": "partial" if result["errors"] else "ready",
                "source_sha256": expected_sha256,
                "environment": environment,
                "producer": producer_identity(helper_bytes),
                "message": "Recorded goals; the claim check status is unchanged.",
            }
    except (OSError, ValueError, KeyError, SandboxUnavailable) as error:
        return {
            "status": "cancelled" if cancellation.is_set() else "unavailable",
            "source_sha256": expected_sha256,
            "nodes": [],
            "errors": [],
            "warnings": [],
            "message": str(error),
        }


def trace_freshness(
    source: Path,
    trace: dict[str, Any],
    *,
    timeout_ms: int | None = None,
    cancel: threading.Event | None = None,
) -> dict[str, str]:
    """Compare a recording with a new sample of saved source and Lake inputs.

    The sampled snapshot may change again during or after comparison. A failed
    comparison never grants reuse; loose files lack a frozen dependency identity.
    """
    cancellation = cancel if cancel is not None else threading.Event()
    if trace.get("producer") != producer_identity():
        return {"status": "stale", "message": "The proof recorder changed."}
    expected = trace.get("source_sha256")
    try:
        saved = read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
    except (OSError, UnicodeError, ValueError) as error:
        return {"status": "unavailable", "message": str(error)}
    if hashlib.sha256(saved.encode()).hexdigest() != expected:
        return {"status": "stale", "message": "The saved source changed."}
    environment = trace.get("environment")
    if (
        not isinstance(environment, dict)
        or environment.get("kind") != "frozen_snapshot"
    ):
        return {
            "status": "unverified",
            "message": "Loose-file dependencies were not captured.",
        }
    recorded = environment.get("environment_sha256")
    if not isinstance(recorded, str) or len(recorded) != 64:
        return {"status": "unverified", "message": "No captured environment identity."}
    timeout = (
        SessionLimits(
            timeout_ms=min(
                (
                    elaboration_timeout_ms(default=600_000)
                    if timeout_ms is None
                    else timeout_ms
                ),
                MAX_FRESHNESS_MS,
            )
        ).timeout_ms
        / 1000
    )
    deadline = time.monotonic() + timeout
    try:
        project = describe_project(source)
        if project["kind"] != "lake" or not lean_support(project)["supported"]:
            return {"status": "unavailable", "message": "Lake inputs are unavailable."}
        with (
            freshness_slot(cancel=cancellation, deadline=deadline),
            scratch_directory("glitnir-trace-freshness-") as temporary,
        ):
            inspected = inspect_project(
                source,
                expected_sha256=expected,
                cancel=cancellation,
                timeout_seconds=max(0, deadline - time.monotonic()),
            )
            if inspected["status"] != "resolved":
                return {"status": "unavailable", "message": inspected["message"]}
            setup, resolution = inspected["setup"], inspected["resolution"]
            root = Path(temporary).resolve()
            identity = observation_identity(
                root,
                source,
                setup,
                _toolchain(),
                Path(project["root"]).resolve(),
                cancellation,
                configuration={
                    item["path"]: item["sha256"] for item in resolution["inputs"]
                },
                text=saved,
                deadline=deadline,
            )
            _check_configuration(Path(project["root"]).resolve(), resolution)
        if (
            read_regular(source, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
            != saved
        ):
            return {"status": "stale", "message": "The saved source changed."}
        if cancellation.is_set():
            return {"status": "unavailable", "message": "Comparison cancelled."}
        if identity != recorded:
            return {"status": "stale", "message": "Project inputs changed."}
        return {
            "status": "matched",
            "message": "Recorded inputs matched the sampled project inputs.",
        }
    except (OSError, ValueError, KeyError, SandboxUnavailable) as error:
        return {"status": "unavailable", "message": str(error)}
