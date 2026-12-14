"""Select an optional installed provider for remote project checks."""

import os
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path
from typing import Any

from glitnir.lean.fingerprint import RemoteIdentity
from glitnir.lean.results import CheckOutcome

GROUP = "glitnir.execution"
_NAME = re.compile(r"[a-z][a-z0-9_-]*\Z")


@dataclass(frozen=True)
class ExecutionProvider:
    """Trusted installed code that supplies remote identity and proof checks.

    A selected provider is a proof-status authority. Install only providers
    whose check implementation and remote worker you trust to check Lean code.
    """

    name: str
    configured: Callable[[], object | None]
    identity: Callable[[Path], RemoteIdentity | None]
    check: Callable[..., CheckOutcome]


def _selected() -> ExecutionProvider | None:
    """Load exactly the requested provider; local mode needs no plugin."""
    name = os.environ.get("GLITNIR_EXECUTION_BACKEND", "local")
    if name == "local":
        return None
    if not _NAME.fullmatch(name):
        raise ValueError("Invalid execution provider name")
    matches = [item for item in metadata.entry_points(group=GROUP) if item.name == name]
    if len(matches) != 1:
        raise ValueError(f"Execution provider {name} is not installed")
    try:
        provider: Any = matches[0].load()()
    except (Exception, SystemExit):
        raise ValueError(f"Execution provider {name} could not load") from None
    if (
        not isinstance(provider, ExecutionProvider)
        or provider.name != name
        or not all(
            callable(callback)
            for callback in (provider.configured, provider.identity, provider.check)
        )
    ):
        raise ValueError(f"Execution provider {name} has an invalid registration")
    return provider


def selected_name() -> str | None:
    """Return the selected provider's validated name, or None for local checking."""
    provider = _selected()
    return None if provider is None else provider.name


def from_environment() -> object | None:
    """Return the provider's validated settings, or None for local checking.

    A provider that raises or exits (`SystemExit`) while reading its settings
    is reported without its exception, whose text may hold credentials. A
    `KeyboardInterrupt` is the user's and still propagates.
    """
    provider = _selected()
    if provider is None:
        return None
    try:
        settings = provider.configured()
    except (Exception, SystemExit):
        raise ValueError(
            f"Execution provider {provider.name} could not be configured"
        ) from None
    if settings is None:
        raise ValueError(f"Execution provider {provider.name} is not configured")
    return settings


def remote_identity(source: Path) -> RemoteIdentity | None:
    """Bind remote authority to a saved result without handling credentials."""
    provider = _selected()
    if provider is None:
        return None
    try:
        identity = provider.identity(source)
    except (Exception, SystemExit):
        raise ValueError(
            f"Execution provider {provider.name} identity failed."
        ) from None
    if (
        not isinstance(identity, dict)
        or set(identity) != {"execution", "compute_context", "compute_checker"}
        or not isinstance(identity["execution"], dict)
        or identity["execution"].get("GLITNIR_EXECUTION_BACKEND") != provider.name
        or not all(
            isinstance(key, str) and isinstance(value, str)
            for key, value in identity["execution"].items()
        )
        or any(
            not isinstance(identity[field], str)
            or re.fullmatch(r"[0-9a-f]{64}", identity[field]) is None
            for field in ("compute_context", "compute_checker")
        )
    ):
        raise ValueError(
            f"Execution provider {provider.name} has an invalid remote identity"
        )
    return identity


def check_remote(
    source: Path,
    *,
    expected_sha256: str,
    cancel: threading.Event,
    progress: Callable[[str], None],
    through_line: int | None = None,
    acquired: Callable[[str], None] | None = None,
) -> CheckOutcome:
    """Delegate the project check to the explicitly selected provider."""
    provider = _selected()
    if provider is None:
        raise ValueError("Remote execution is not configured")
    return provider.check(
        source,
        expected_sha256=expected_sha256,
        cancel=cancel,
        progress=progress,
        through_line=through_line,
        acquired=acquired,
    )
