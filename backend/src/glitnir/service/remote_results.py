"""Validate remote check output before showing or recording it."""

import json
import unicodedata
from typing import cast

from glitnir.lean.digest import fingerprint_ok
from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.results import CheckOutcome

#: The statuses a provider's theorem may have; any other is not reported.
_THEOREM_STATUSES = ("checked", "admitted", "assumptions")
#: The most characters of one provider progress line the command prints.
_MAX_PROGRESS = 500
#: Unicode categories removed from progress lines: control and format
#: characters, and line and paragraph separators.
_HIDDEN_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Zl", "Zp"})


def progress_line(message: object) -> str:
    """Return a provider's progress message as one bounded line for stderr.

    Control characters other than tab (escape sequences, carriage returns,
    newlines), format characters (such as a right-to-left override) and line
    and paragraph separators are removed, so the provider cannot move the
    cursor, reorder what is shown or forge other lines, and at most
    `_MAX_PROGRESS` characters are kept.
    """
    kept = "".join(
        character
        for character in str(message)
        if character == "\t"
        or unicodedata.category(character) not in _HIDDEN_CATEGORIES
    )
    return kept[:_MAX_PROGRESS]


def _axioms_believable(theorem: dict[str, object]) -> bool:
    """Whether a provider theorem's axioms are named and fit its status.

    Each axiom is a dict with a string `name`. A `checked` theorem may use
    only Lean's own axioms (`LEAN_AXIOM_ALLOWLIST`), never `sorryAx`.
    """
    axioms = theorem.get("axioms")
    if not isinstance(axioms, list) or not all(
        isinstance(axiom, dict) and isinstance(axiom.get("name"), str)
        for axiom in axioms
    ):
        return False
    names = {axiom["name"] for axiom in axioms}
    return theorem.get("status") != "checked" or (
        "sorryAx" not in names and names <= set(LEAN_AXIOM_ALLOWLIST)
    )


def _well_formed(result: object, source_hash: str) -> bool:
    """Whether a provider's result has every field the check command relies on.

    It is a dict whose `status` is `checked_snapshot` or `unavailable`, whose
    `theorems` are dicts each with a string `name`, a known `status` and a list
    of `axioms` that `_axioms_believable` accepts, whose `withheld`, unless
    absent or None, has an integer `from_line` and a string `message`, and
    which, when unavailable, says why in a string `message`. A checked
    snapshot must name the checked source: its `source_sha256` is
    ``source_hash``, the SHA-256 of the file the command read. Nothing else is
    required.
    """
    if not isinstance(result, dict) or result.get("status") not in (
        "checked_snapshot",
        "unavailable",
    ):
        return False
    if (
        result["status"] == "checked_snapshot"
        and result.get("source_sha256") != source_hash
    ):
        return False
    theorems = result.get("theorems")
    if not isinstance(theorems, list) or not all(
        isinstance(theorem, dict)
        and isinstance(theorem.get("name"), str)
        and theorem.get("status") in _THEOREM_STATUSES
        and _axioms_believable(theorem)
        for theorem in theorems
    ):
        return False
    withheld = result.get("withheld")
    if withheld is not None and not (
        isinstance(withheld, dict)
        and isinstance(withheld.get("from_line"), int)
        and not isinstance(withheld.get("from_line"), bool)
        and isinstance(withheld.get("message"), str)
    ):
        return False
    return result["status"] == "checked_snapshot" or isinstance(
        result.get("message"), str
    )


def validated_result(result: object, source_hash: str) -> CheckOutcome | None:
    """Return a source-bound result only if it can be reported as strict JSON."""
    if not _well_formed(result, source_hash):
        return None
    try:
        json.dumps(result, allow_nan=False, ensure_ascii=False).encode()
    except (TypeError, ValueError, RecursionError):
        return None
    return cast(CheckOutcome, result)


def valid_editor_result(result: CheckOutcome, lines: int, through: int | None) -> bool:
    """Check editor-only fields before building or publishing saved records."""
    if result["status"] == "unavailable":
        return not result["theorems"]
    if not fingerprint_ok(result.get("environment_sha256")) or "withheld" not in result:
        return False
    stop = result["withheld"]
    if stop is not None:
        first = stop["from_line"]
        if not 1 <= first <= lines + 1:
            return False
        actual = stop.get("through_line")
        if through is None:
            if "through_line" in stop:
                return False
        elif (
            type(actual) is not int or not 1 <= actual <= through or first > actual + 1
        ):
            return False
        lines = first - 1
    elif through is not None and through < lines:
        return False
    for field in ("theorems", "non_claims"):
        items = result.get(field, [])
        if not isinstance(items, list):
            return False
        for item in items:
            if not isinstance(item, dict):
                return False
            start, end = item.get("start_line"), item.get("end_line")
            if (
                type(start) is not int
                or type(end) is not int
                or not 1 <= start <= end <= lines
            ):
                return False
            if field == "theorems" and not fingerprint_ok(
                item.get("proposition_sha256")
            ):
                return False
    return True
