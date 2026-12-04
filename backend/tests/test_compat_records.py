"""Frozen records written by earlier builds still load and stay current."""

import hashlib
import json
import shutil
from pathlib import Path

import pytest
from conftest import COMPAT

from glitnir.notebook.check_records import (
    claim_views,
    decision_failure_status,
    decision_status,
    evidence_status,
    load_records,
    saved_decision_failures,
    saved_decisions,
    saved_evidence,
    saved_evidence_failures,
    saved_views,
    view_status,
)
from glitnir.notebook.directives import (
    decision_directives,
    evidence_directives,
    view_directives,
)
from glitnir.preview.snapshot import indexed_cells
from glitnir.service.static_export import SavedNotebook

SETS = ("dev-build-0.1.9", "glitnir-0.2.3", "glitnir-0.2.3-provider")
#: The set whose evidence, decision, view and failure sections 0.2.3 wrote.
PROVIDER_SET = "glitnir-0.2.3-provider"
PINNED = [
    ("checked_claim", "checked"),
    ("admitted_claim", "admitted"),
    ("assumed_claim", "assumptions"),
]
#: The refusal the sample provider raised when asked to fail.
REFUSAL = ("refused", "The sample provider was asked to fail.")
#: A fingerprint no environment has.
OTHER_ENVIRONMENT = "0" * 64


def _notebook(name: str) -> Path:
    """The frozen notebook of the set `name`."""
    return COMPAT / "records" / name / "Compat.lean"


def _loaded(name: str) -> tuple[str, dict]:
    """The notebook text and its saved records for the set `name`."""
    notebook = _notebook(name)
    records = load_records(notebook)
    assert records is not None
    return notebook.read_text(encoding="utf-8"), records


def _statuses(views: list) -> list[tuple[str, str]]:
    """Name and status of every view that is not an example."""
    return [(v["name"], v["status"]) for v in views if not v.get("example")]


def _claims(records: dict) -> list[tuple[str, str, bool]]:
    """Name, status and example flag of every saved claim, in order."""
    return [
        (c["name"], c["status"], c.get("example", False)) for c in records["claims"]
    ]


@pytest.mark.parametrize("name", SETS)
def test_frozen_records_load(name):
    """The saved file loads as v2 with the pinned claims, one example, one non-claim."""
    _, records = _loaded(name)
    assert records["format"] == "glitnir.project-checks/v2"
    claims = records["claims"]
    assert [(c["name"], c["status"]) for c in claims if not c.get("example")] == PINNED
    examples = [c for c in claims if c.get("example")]
    assert len(examples) == 1
    assert examples[0]["example"] is True and examples[0]["status"] == "checked"
    assert len(records["non_claims"]) == 1


@pytest.mark.parametrize("name", SETS)
def test_frozen_claims_are_current_under_their_own_fingerprint(name):
    """Every claim is current in the environment that wrote it."""
    text, records = _loaded(name)
    fingerprint = records["environment"]["fingerprint"]
    views = claim_views(text, records, fingerprint)
    assert len(views) == 4
    assert all(view["current"] is True for view in views)


@pytest.mark.parametrize("name", SETS)
def test_frozen_claims_are_never_current_under_another_environment(name):
    """A different environment fingerprint makes every saved claim out of date."""
    text, records = _loaded(name)
    views = claim_views(text, records, OTHER_ENVIRONMENT)
    assert len(views) == 4
    assert not any(view["current"] for view in views)


@pytest.mark.parametrize("name", SETS)
def test_frozen_claims_show_as_recorded(name):
    """Without comparing the environment, every claim is current as recorded."""
    text, records = _loaded(name)
    views = claim_views(text, records, OTHER_ENVIRONMENT, compare_environment=False)
    assert all(view["current"] is True for view in views)
    assert _statuses(views) == PINNED


@pytest.mark.parametrize("name", SETS)
def test_an_edit_above_a_claim_makes_it_out_of_date(name):
    """One added line above the claims moves them, so no saved result matches.

    Characterization of today's behaviour, not a 1.x promise: a later reader
    may match a moved claim and keep it current.
    """
    text, records = _loaded(name)
    views = claim_views("\n" + text, records, records["environment"]["fingerprint"])
    assert len(views) == 4
    assert not any(view["current"] for view in views)


@pytest.mark.parametrize("name", SETS)
def test_frozen_source_with_crlf_still_matches(name):
    """The same source with Windows line endings still matches its saved results.

    Characterization of today's behaviour, not a 1.x promise about line
    endings.
    """
    text, records = _loaded(name)
    crlf = text.replace("\n", "\r\n")
    views = claim_views(crlf, records, records["environment"]["fingerprint"])
    assert len(views) == 4
    assert all(view["current"] is True for view in views)


def _saved_snapshot(name: str, tmp_path: Path) -> dict:
    """The static-export snapshot of a scratch copy of the set `name`."""
    project = tmp_path / name
    shutil.copytree(COMPAT / "records" / name, project)
    with SavedNotebook(project / "Compat.lean") as saved:
        return saved.snapshot()


@pytest.mark.usefixtures("no_installed_providers")
@pytest.mark.parametrize("name", SETS)
def test_static_export_reads_frozen_records(name, tmp_path):
    """A static export of a copy of the set shows the saved claims as recorded."""
    snapshot = _saved_snapshot(name, tmp_path)
    assert snapshot["preview"]["recorded"] is True
    claims = snapshot["project_claims"]
    assert [(c["name"], c["status"]) for c in claims if not c.get("example")] == PINNED
    assert [c["status"] for c in claims if c.get("example")] == ["checked"]
    assert all(claim["current"] is True for claim in claims)


@pytest.mark.usefixtures("no_installed_providers")
def test_static_export_shows_the_frozen_provider_sections(tmp_path):
    """The snapshot shows what 0.2.3 saved for each directive, with no provider.

    The evidence and the decision show their saved results and their saved
    refusals; the view is listed (its drawing is read through `draw_view`,
    which needs the provider to match).
    """
    snapshot = _saved_snapshot(PROVIDER_SET, tmp_path)
    records = json.loads(
        (COMPAT / "records" / PROVIDER_SET / "Compat.glitnir.json").read_text(
            encoding="utf-8"
        )
    )
    [saved_snapshot] = [entry["snapshot"] for entry in records["evidence"].values()]
    [decided] = records["decisions"].values()

    [evidence] = snapshot["evidence"]
    assert (evidence["verb"], evidence["target"]) == ("samplecount", "checked_claim")
    assert evidence["status"] == "current"
    assert evidence["snapshot"] == saved_snapshot
    assert (evidence["failure"]["kind"], evidence["failure"]["message"]) == REFUSAL
    assert evidence["failure"]["status"] == "current"

    [decision] = snapshot["decisions"]
    assert (decision["name"], decision["kind"], decision["goal"]) == (
        "sample_goal",
        "sample",
        "sample True",
    )
    assert decision["status"] == "candidate"
    assert decision["outcome"] == decided["outcome"]
    assert decision["verification"]["status"] == "checked"
    assert (decision["failure"]["kind"], decision["failure"]["message"]) == REFUSAL
    assert decision["failure"]["status"] == "current"

    assert [
        (view["kind"], view["name"], view["using"]) for view in snapshot["views"]
    ] == [("samplebox", "checked_claim", [])]


def _directives(text: str) -> tuple[dict, dict, dict]:
    """The notebook's one evidence, decision and view directive."""
    cells = indexed_cells(text)
    [evidence] = evidence_directives(cells, text)
    [decision] = decision_directives(cells, text)
    [view] = view_directives(cells, text)
    return evidence, decision, view


def _section_statuses(
    text: str, records: dict, fingerprint: str, *, compare_environment: bool = True
) -> dict[str, str]:
    """The status of each saved provider-section entry for its directive.

    Evidence and decision entries are found by their directive's key; the one
    drawing is read with the provider hash 0.2.3 saved beside it.
    """
    evidence, decision, view = _directives(text)
    compare = {"compare_environment": compare_environment}
    [drawing] = saved_views(records).values()
    return {
        "evidence": evidence_status(
            saved_evidence(records)[evidence["key"]],
            text,
            evidence["line"],
            fingerprint,
            **compare,
        ),
        "evidence_failure": evidence_status(
            saved_evidence_failures(records)[evidence["key"]],
            text,
            evidence["line"],
            fingerprint,
            **compare,
        ),
        "decision": decision_status(
            saved_decisions(records)[decision["key"]],
            text,
            decision["end_line"],
            fingerprint,
            **compare,
        ),
        "decision_failure": decision_failure_status(
            saved_decision_failures(records)[decision["key"]],
            text,
            decision["end_line"],
            fingerprint,
            **compare,
        ),
        "view": view_status(
            drawing,
            text,
            view["line"],
            fingerprint,
            drawing["provider_sha256"],
            **compare,
        ),
    }


#: Every provider section current; the decision's block is not in the source.
CURRENT_SECTIONS = {
    "evidence": "current",
    "evidence_failure": "current",
    "decision": "candidate",
    "decision_failure": "current",
    "view": "current",
}


def test_frozen_provider_sections_load():
    """The provider set's evidence, decision, view and failure sections load.

    Each holds the one entry the 0.2.3 service saved for the notebook's one
    directive of its kind. The claims were checked by the same build from the
    same source as the core set's, so they and their statuses are the same.
    """
    _, records = _loaded(PROVIDER_SET)
    _, core = _loaded("glitnir-0.2.3")
    for read in (
        saved_evidence,
        saved_decisions,
        saved_views,
        saved_evidence_failures,
        saved_decision_failures,
    ):
        assert len(read(records)) == 1, read.__name__
    assert _claims(records) == _claims(core)


def test_frozen_provider_sections_are_current_under_their_own_fingerprint():
    """Each saved entry describes its directive in the environment that wrote it."""
    text, records = _loaded(PROVIDER_SET)
    fingerprint = records["environment"]["fingerprint"]
    assert _section_statuses(text, records, fingerprint) == CURRENT_SECTIONS


def test_frozen_provider_sections_are_stale_under_another_environment():
    """A different environment fingerprint makes every saved entry stale."""
    text, records = _loaded(PROVIDER_SET)
    statuses = _section_statuses(text, records, OTHER_ENVIRONMENT)
    assert statuses == dict.fromkeys(CURRENT_SECTIONS, "stale")


def test_frozen_provider_sections_show_as_recorded():
    """Without comparing the environment, every saved entry is shown as recorded."""
    text, records = _loaded(PROVIDER_SET)
    statuses = _section_statuses(
        text, records, OTHER_ENVIRONMENT, compare_environment=False
    )
    assert statuses == CURRENT_SECTIONS


def test_a_frozen_drawing_is_stale_for_another_or_an_unknown_provider():
    """A saved drawing is current only for the provider hash it was drawn with."""
    text, records = _loaded(PROVIDER_SET)
    fingerprint = records["environment"]["fingerprint"]
    [drawing] = saved_views(records).values()
    [line] = [view["line"] for view in view_directives(indexed_cells(text), text)]
    for provider in ("f" * 64, None):
        assert view_status(drawing, text, line, fingerprint, provider) == "stale"


def test_the_corpus_source_is_identical_in_every_set():
    """Every set was written from the same notebook bytes."""
    digests = {
        child.name: hashlib.sha256((child / "Compat.lean").read_bytes()).hexdigest()
        for child in (COMPAT / "records").iterdir()
        if child.is_dir()
    }
    assert set(SETS) <= set(digests)
    assert len(set(digests.values())) == 1
