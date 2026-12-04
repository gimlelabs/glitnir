"""One bounded, display-only proof observation beside a Lean notebook."""

import hashlib
import json
import os
import re
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import read_regular
from glitnir.lean.proof_trace import (
    EXPLANATION_PAYLOAD,
    MAX_NODES,
    OBSERVATION_SCHEMA,
    _validate_trace,
)

FORMAT = "glitnir.proof-observations/v1"
SUFFIX = ".glitnir-observations.json"
MAX_SAVED_BYTES = 16 * 1024 * 1024
_DIGEST = re.compile(r"[0-9a-f]{64}\Z")
_RUN_ID = re.compile(r"[0-9a-f]{32}\Z")
_CONTRACT = re.compile(r"glitnir\.[a-z-]+/v[0-9]+")
_PRODUCER_FIELDS = frozenset(
    {"schema", "glitnir_version", "payload", "toolchain", "observer_sha256"}
)


def observation_path(notebook: Path) -> Path:
    """Keep observations next to, but independent of, saved check records."""
    return notebook.with_suffix(SUFFIX)


def _metadata(trace: Any) -> dict[str, Any]:
    """Accept only the bounded provenance fields that may cross sessions."""
    if not isinstance(trace, dict):
        raise ValueError("Malformed saved proof observation.")
    identity, status, source = (
        trace.get("id"),
        trace.get("status"),
        trace.get("source_sha256"),
    )
    if (
        not isinstance(identity, str)
        or not _RUN_ID.fullmatch(identity)
        or status not in ("ready", "partial")
        or not isinstance(source, str)
        or not _DIGEST.fullmatch(source)
    ):
        raise ValueError("Invalid saved proof observation identity.")
    producer = trace.get("producer")
    if (
        not isinstance(producer, dict)
        or set(producer) != _PRODUCER_FIELDS
        or producer.get("schema") != OBSERVATION_SCHEMA
        or producer.get("payload") != EXPLANATION_PAYLOAD
        or not all(
            isinstance(value, str) and len(value.encode()) <= 128
            for value in producer.values()
        )
        or not _DIGEST.fullmatch(producer["observer_sha256"])
    ):
        raise ValueError("Invalid saved proof recorder identity.")
    environment = trace.get("environment")
    if not isinstance(environment, dict) or environment.get("kind") not in (
        "frozen_snapshot",
        "read_only_live_dependencies",
    ):
        raise ValueError("Invalid saved proof environment.")
    toolchain = environment.get("toolchain")
    if (
        not isinstance(toolchain, str)
        or len(toolchain.encode()) > 128
        or toolchain != producer["toolchain"]
    ):
        raise ValueError("Invalid saved proof toolchain.")
    kept_environment = {"kind": environment["kind"], "toolchain": toolchain}
    if environment["kind"] == "frozen_snapshot":
        digest = environment.get("environment_sha256")
        if not isinstance(digest, str) or not _DIGEST.fullmatch(digest):
            raise ValueError("Invalid saved proof environment digest.")
        kept_environment["environment_sha256"] = digest
    return {
        "id": identity,
        "status": status,
        "source_sha256": source,
        "environment": kept_environment,
        "producer": dict(producer),
    }


def validate_observation(
    notebook: Path, trace: dict[str, Any]
) -> dict[str, Any] | None:
    """Validate saved goals against the current source, or leave them historical."""
    metadata = _metadata(trace)
    source = read_regular(notebook, MAX_SOURCE_BYTES).decode().replace("\r\n", "\n")
    if hashlib.sha256(source.encode()).hexdigest() != metadata["source_sha256"]:
        return None
    content = _validate_trace(trace, source)
    if (metadata["status"] == "partial") != bool(content["errors"]):
        raise ValueError("Saved proof status disagrees with its errors.")
    return {
        **metadata,
        **content,
        "message": "Saved proof observation; the claim check status is unchanged.",
        "saved": True,
    }


def _checked_envelope(notebook: Path) -> dict[str, Any] | None:
    """Read the bounded envelope whose observation its own digest vouches for."""
    envelope = json.loads(read_regular(observation_path(notebook), MAX_SAVED_BYTES))
    if not isinstance(envelope, dict) or envelope.get("format") != FORMAT:
        return None
    trace = envelope.get("observation")
    if not isinstance(trace, dict):
        return None
    digest = envelope.get("observation_sha256")
    if (
        not isinstance(digest, str)
        or not _DIGEST.fullmatch(digest)
        or hashlib.sha256(_canonical_bytes(trace)).hexdigest() != digest
    ):
        return None
    return envelope


def load_observation(notebook: Path) -> dict[str, Any] | None:
    """Read one bounded envelope; never expose its raw goals before validation."""
    try:
        envelope = _checked_envelope(notebook)
        if envelope is None:
            return None
        trace = envelope["observation"]
        metadata = _metadata(trace)
        created = envelope.get("created")
        if not isinstance(created, str) or len(created) > 40:
            return None
        if not all(
            isinstance(trace.get(field), list) and len(trace[field]) <= MAX_NODES
            for field in ("nodes", "explanations")
        ):
            return None
        if not all(
            isinstance(trace.get(field), list) and len(trace[field]) <= MAX_NODES
            for field in ("errors", "warnings")
        ):
            return None
        return {**trace, **metadata, "created": created}
    except (OSError, ValueError, TypeError, RecursionError, UnicodeError):
        return None


def foreign_recorder(notebook: Path) -> bool:
    """Tell an intact sidecar from another recorder contract from a damaged one.

    Only the envelope format, the digest and the producer's schema and payload
    tags are checked; nothing else in the observation is validated, trusted or
    returned, so its goals stay hidden.
    """
    try:
        envelope = _checked_envelope(notebook)
        if envelope is None:
            return False
        producer = envelope["observation"].get("producer")
        if not isinstance(producer, dict):
            return False
        tags = (producer.get("schema"), producer.get("payload"))
        if not all(isinstance(tag, str) and _CONTRACT.fullmatch(tag) for tag in tags):
            return False
        return tags != (OBSERVATION_SCHEMA, EXPLANATION_PAYLOAD)
    except (OSError, ValueError, TypeError, RecursionError, UnicodeError):
        return False


def save_observation(notebook: Path, trace: dict[str, Any]) -> str:
    """Atomically replace only this notebook's observation sidecar."""
    validated = validate_observation(notebook, trace)
    if validated is None:
        raise ValueError("Saved source changed before the observation could be saved.")
    created = datetime.now(UTC).isoformat(timespec="seconds")
    content = {
        key: value
        for key, value in validated.items()
        if key not in ("saved", "message")
    }
    encoded = (
        json.dumps(
            {
                "format": FORMAT,
                "created": created,
                "observation": content,
                "observation_sha256": hashlib.sha256(
                    _canonical_bytes(content)
                ).hexdigest(),
            },
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n"
    ).encode()
    if len(encoded) > MAX_SAVED_BYTES:
        raise ValueError("Proof observation exceeds the 16 MiB saved size limit.")
    target = observation_path(notebook)
    handle, temporary = tempfile.mkstemp(
        prefix=f".{target.name}.", suffix=".tmp", dir=target.parent
    )
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(encoded)
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    return created


def _canonical_bytes(content: dict[str, Any]) -> bytes:
    """Encode all observation fields for an accidental-change check."""
    return json.dumps(
        content, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    ).encode()
