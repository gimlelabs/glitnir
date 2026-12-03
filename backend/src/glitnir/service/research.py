"""Load an optional installed reader for saved notebook research context."""

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path
from typing import Any

from glitnir.notebook.check_records import ClaimView

GROUP = "glitnir.research"
_NAME = re.compile(r"[a-z][a-z0-9_-]*\Z")


@dataclass(frozen=True)
class ResearchProvider:
    """Trusted installed code that binds and reads external research context.

    This is observational data for the editor; the Lean checker retains all
    proof authority. ``links`` must bind the saved source and checked claims.
    """

    name: str
    links: Callable[[Path, str, list[ClaimView]], dict[str, dict[str, Any]]]
    investigation: Callable[[Mapping[str, Any]], dict[str, Any]]


def load_research() -> ResearchProvider | None:
    """Return the one installed research reader, if one is available."""
    entries = list(metadata.entry_points(group=GROUP))
    if not entries:
        return None
    if len(entries) != 1:
        raise ValueError("Install at most one research provider")
    entry = entries[0]
    if not _NAME.fullmatch(entry.name):
        raise ValueError("Invalid research provider name")
    try:
        provider: Any = entry.load()()
    except Exception:
        raise ValueError(f"Research provider {entry.name} could not load") from None
    if (
        not isinstance(provider, ResearchProvider)
        or provider.name != entry.name
        or not callable(provider.links)
        or not callable(provider.investigation)
    ):
        raise ValueError(f"Research provider {entry.name} has an invalid registration")
    return provider
