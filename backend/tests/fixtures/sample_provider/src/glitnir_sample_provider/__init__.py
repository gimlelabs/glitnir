"""A minimal Glitnir provider, frozen as an old consumer of the provider interfaces.

It draws `-- @view samplebox <name>`, runs `-- @evidence samplecount <name>`
and decides `-- @decide <name> : sample <goal>`, with fixed output. Its Lean
commands need nothing beyond Lean's core, it has no dependencies besides
Glitnir and it does no I/O.

The one environment variable it reads is `GLITNIR_SAMPLE_PROVIDER_FAIL`, when
`compute` or `decide` is called: set to `1`, both raise `ValueError(FAILURE)`,
a fixed message naming no path, which Glitnir saves as a `refused` failure.
Otherwise the provider behaves as described here.
"""

import json
import os
import threading
from typing import Any

from glitnir.providers import (
    DecisionProvider,
    DecisionRequest,
    EvidenceProvider,
    EvidenceRequest,
    ViewProvider,
)

NAME = "sample"
VIEW_KIND = "samplebox"
EVIDENCE_VERB = "samplecount"
DECISION_KIND = "sample"
VIEW_MARKER = "sampleView:"
EVIDENCE_MARKER = "sampleEvidence:"
#: The environment variable that makes `compute` and `decide` refuse.
FAIL_VARIABLE = "GLITNIR_SAMPLE_PROVIDER_FAIL"
#: What they refuse with.
FAILURE = "The sample provider was asked to fail."
#: The drawing every view prints.
SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"'
    ' viewBox="0 0 40 20"><rect x="1" y="1" width="38" height="18"'
    ' fill="none" stroke="black"/></svg>'
)
#: What every evidence command prints after its marker.
PAYLOAD = {"counts": [1, 2, 3]}
#: The one goal the provider proves.
DECIDED_GOAL = "sample True"


def _printing(text: str) -> str:
    """Return a Lean command that prints `text` exactly, as one message."""
    literal = text.replace("\\", "\\\\").replace('"', '\\"')
    return f'#eval IO.print "{literal}"'


def _refuse_if_asked() -> None:
    """Raise `ValueError(FAILURE)` when `FAIL_VARIABLE` is `1`."""
    if os.environ.get(FAIL_VARIABLE) == "1":
        raise ValueError(FAILURE)


def _available() -> str | None:
    """Name no missing dependency: the provider has none."""
    return None


def _view_command(kind: str, name: str, using: tuple[str, ...]) -> str:
    """Print the fixed drawing, whatever the directive names."""
    return _printing(VIEW_MARKER + SVG)


def _evidence_parse(verb: str, target: str, options_text: str) -> EvidenceRequest:
    """Read `-- @evidence samplecount <target>`, which takes no options."""
    if verb != EVIDENCE_VERB:
        raise ValueError(f"The sample provider runs only `{EVIDENCE_VERB}`.")
    if options_text.strip():
        raise ValueError(f"`{EVIDENCE_VERB}` takes no options.")
    return EvidenceRequest(verb=verb, target=target, options={})


def _evidence_command(request: EvidenceRequest) -> str:
    """Print the fixed payload, whatever the directive names."""
    return _printing(EVIDENCE_MARKER + json.dumps(PAYLOAD, separators=(",", ":")))


def _evidence_compute(request: EvidenceRequest, payload: Any) -> dict[str, Any]:
    """Turn the fixed payload into a `glitnir.evidence/v1` snapshot."""
    _refuse_if_asked()
    if payload != PAYLOAD:
        raise ValueError("The sample provider read evidence it did not print.")
    counts = payload["counts"]
    return {
        "format": "glitnir.evidence/v1",
        "series": {
            "times": [float(time) for time in range(len(counts))],
            "values": [[float(count)] for count in counts],
            "names": ["count"],
        },
        "provenance": [["provider", NAME]],
        "finite": True,
    }


def _decision_parse(name: str, kind: str, goal: str) -> DecisionRequest:
    """Read `-- @decide <name> : sample <goal>`."""
    if kind != DECISION_KIND:
        raise ValueError(f"The sample provider decides only `{DECISION_KIND}` goals.")
    return DecisionRequest(name=name, kind=kind, goal=goal, options={})


def _decide(request: DecisionRequest, cancel: threading.Event) -> dict[str, Any]:
    """Prove `sample True` with a block; decide nothing about any other goal."""
    _refuse_if_asked()
    if request.goal != DECIDED_GOAL:
        return {
            "status": "unknown",
            "reason": f"The sample provider decides only `{DECIDED_GOAL}`.",
            "stages": [["sample", "unknown", "not the one goal it decides"]],
            "block": None,
            "theorem": None,
        }
    return {
        "status": "proven",
        "reason": "`True` holds by `True.intro`.",
        "stages": [["sample", "proven", "True.intro"]],
        "block": f"theorem {request.name} : True := True.intro",
        "theorem": request.name,
    }


def providers() -> list[ViewProvider | EvidenceProvider | DecisionProvider]:
    """Return the sample view, evidence and decision providers."""
    return [
        ViewProvider(
            name=NAME,
            kinds=frozenset({VIEW_KIND}),
            imports=(),
            preamble="",
            marker=VIEW_MARKER,
            command=_view_command,
        ),
        EvidenceProvider(
            name=NAME,
            verbs=frozenset({EVIDENCE_VERB}),
            imports=(),
            preamble="",
            marker=EVIDENCE_MARKER,
            parse=_evidence_parse,
            command=_evidence_command,
            compute=_evidence_compute,
            unavailable=_available,
        ),
        DecisionProvider(
            name=NAME,
            kinds=frozenset({DECISION_KIND}),
            imports=(),
            parse=_decision_parse,
            decide=_decide,
            unavailable=_available,
        ),
    ]
