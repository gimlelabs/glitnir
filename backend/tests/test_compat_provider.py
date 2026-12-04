"""The frozen sample provider still loads and serves through the provider interfaces.

Its wheel was built once and is never rebuilt within 1.x
(`fixtures/sample_provider/README.md`): it is the old consumer that later core
changes must keep working with. Nothing here runs Lean; what Lean printed for
its commands is in the `glitnir-0.2.3-provider` record set.
"""

import hashlib
import json
import re
import sys
import threading
import zipfile
from pathlib import Path

import pytest
from conftest import COMPAT, SAMPLE_PROVIDER, SAMPLE_WHEEL

from glitnir.providers import (
    DecisionProvider,
    EvidenceProvider,
    ViewProvider,
    load_providers,
)
from glitnir.providers.outcomes import (
    checked_decision,
    checked_drawing,
    checked_evidence,
)

#: How each of the provider's Lean commands prints: one string literal, exactly.
PRINTING = re.compile(r'#eval IO\.print "((?:[^"\\]|\\.)*)"')
#: The one environment variable the provider reads, and its refusal.
FAIL_VARIABLE = "GLITNIR_SAMPLE_PROVIDER_FAIL"
FAILURE = "The sample provider was asked to fail."
#: The records file the 0.2.3 service wrote with this provider installed.
PROVIDER_RECORDS = COMPAT / "records" / "glitnir-0.2.3-provider" / "Compat.glitnir.json"


def _printed(command: str, marker: str) -> str:
    """Return what Lean prints for `command`, after `marker`.

    The provider escapes only quotes and backslashes in its literal, which
    JSON reads as Lean does.
    """
    match = PRINTING.fullmatch(command)
    assert match is not None, command
    text = json.loads(f'"{match.group(1)}"')
    assert text.startswith(marker), text
    return text[len(marker) :]


def _sample() -> tuple[ViewProvider, EvidenceProvider, DecisionProvider]:
    """Load the sample providers through their entry point."""
    loaded = load_providers()
    return (
        loaded.views["samplebox"],
        loaded.evidence["samplecount"],
        loaded.decisions["sample"],
    )


def test_frozen_wheel_matches_its_recorded_digest():
    """The wheel is the one `SHA256SUMS` names, byte for byte."""
    sums = (SAMPLE_PROVIDER / "SHA256SUMS").read_text(encoding="utf-8")
    [line] = sums.splitlines()
    digest, name = line.split()
    assert name == SAMPLE_WHEEL.name
    assert hashlib.sha256(SAMPLE_WHEEL.read_bytes()).hexdigest() == digest


def test_frozen_wheel_holds_the_checked_in_source():
    """The checked-in source is exactly the one module the wheel installs."""
    source = SAMPLE_PROVIDER / "src" / "glitnir_sample_provider" / "__init__.py"
    with zipfile.ZipFile(SAMPLE_WHEEL) as wheel:
        module = wheel.read("glitnir_sample_provider/__init__.py")
    assert module == source.read_bytes()


def test_frozen_provider_is_discovered_through_a_real_entry_point(
    sample_provider_wheel,
):
    """Python finds the wheel's `glitnir.providers` entry point; nothing is patched."""
    loaded = load_providers()
    assert "samplebox" in loaded.views
    assert "samplecount" in loaded.evidence
    assert "sample" in loaded.decisions
    assert "sample" not in loaded.errors
    assert {provider.name for provider in _sample()} == {"sample"}
    # Imported from the frozen wheel itself, not from the checked-in source.
    module = sys.modules["glitnir_sample_provider"]
    assert Path(module.__file__).is_relative_to(sample_provider_wheel)


@pytest.mark.usefixtures("sample_provider_wheel")
def test_frozen_provider_output_passes_validation(monkeypatch):
    """Its drawing, evidence snapshot and outcomes pass the core's validators."""
    monkeypatch.delenv(FAIL_VARIABLE, raising=False)
    view, evidence, decision = _sample()
    svg = _printed(view.command("samplebox", "checked_claim", ()), view.marker)
    assert checked_drawing(svg) == {"svg": svg}

    request = evidence.parse("samplecount", "checked_claim", "")
    payload = json.loads(_printed(evidence.command(request), evidence.marker))
    snapshot = evidence.compute(request, payload)
    assert checked_evidence(snapshot) == snapshot

    goal = decision.parse("sample_goal", "sample", "sample True")
    proven = checked_decision(decision.decide(goal, threading.Event()))
    assert proven["status"] == "proven" and proven["theorem"] == "sample_goal"
    other = decision.parse("other_goal", "sample", "sample False")
    unknown = checked_decision(decision.decide(other, threading.Event()))
    assert unknown["status"] == "unknown" and unknown["block"] is None


@pytest.mark.usefixtures("sample_provider_wheel")
def test_frozen_provider_output_is_what_0_2_3_saved(monkeypatch):
    """The 0.2.3 service saved exactly this output, from Lean's real printing.

    The file is read as the JSON 0.2.3 wrote and compared with the provider's
    raw output, so neither today's record reader nor its validators can make
    the two agree.
    """
    monkeypatch.delenv(FAIL_VARIABLE, raising=False)
    view, evidence, decision = _sample()
    records = json.loads(PROVIDER_RECORDS.read_text(encoding="utf-8"))
    [drawing] = records["views"].values()
    [saved] = records["evidence"].values()
    [decided] = records["decisions"].values()

    svg = _printed(view.command("samplebox", "checked_claim", ()), view.marker)
    assert drawing["drawing"]["svg"] == svg
    request = evidence.parse("samplecount", "checked_claim", "")
    payload = json.loads(_printed(evidence.command(request), evidence.marker))
    assert saved["snapshot"] == evidence.compute(request, payload)
    goal = decision.parse("sample_goal", "sample", "sample True")
    assert decided["outcome"] == decision.decide(goal, threading.Event())
    failures = [
        *records["evidence_failures"].values(),
        *records["decision_failures"].values(),
    ]
    assert [(f["kind"], f["message"]) for f in failures] == [("refused", FAILURE)] * 2


@pytest.mark.usefixtures("sample_provider_wheel")
def test_frozen_provider_refuses_when_asked_to_fail(monkeypatch):
    """With its one variable set to 1, evidence and decisions refuse, path-free."""
    monkeypatch.setenv(FAIL_VARIABLE, "1")
    _view, evidence, decision = _sample()
    request = evidence.parse("samplecount", "checked_claim", "")
    payload = json.loads(_printed(evidence.command(request), evidence.marker))
    with pytest.raises(ValueError) as refused:
        evidence.compute(request, payload)
    assert str(refused.value) == FAILURE
    goal = decision.parse("sample_goal", "sample", "sample True")
    with pytest.raises(ValueError) as refused:
        decision.decide(goal, threading.Event())
    assert str(refused.value) == FAILURE
