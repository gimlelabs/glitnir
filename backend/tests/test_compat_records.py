"""Frozen records written by earlier builds still load and stay current."""

import hashlib
import shutil
import zipfile
from pathlib import Path

import pytest
from conftest import COMPAT, SAMPLE_PROVIDER

from glitnir.notebook.check_records import (
    claim_views,
    load_records,
    saved_decision_failures,
    saved_decisions,
    saved_evidence,
    saved_evidence_failures,
    saved_views,
)
from glitnir.service.static_export import SavedNotebook

SETS = ("dev-build-0.1.9", "glitnir-0.2.3")
PINNED = [
    ("checked_claim", "checked"),
    ("admitted_claim", "admitted"),
    ("assumed_claim", "assumptions"),
]
#: Directories whose text files must hold no machine-specific text.
TEXT_ROOTS = (COMPAT, SAMPLE_PROVIDER)
FORBIDDEN = ("/Users/", "/home/", "/private/", "/var/folders/", "@gmail.")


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
    views = claim_views(text, records, "0" * 64)
    assert len(views) == 4
    assert not any(view["current"] for view in views)


@pytest.mark.parametrize("name", SETS)
def test_frozen_claims_show_as_recorded(name):
    """Without comparing the environment, every claim is current as recorded."""
    text, records = _loaded(name)
    views = claim_views(text, records, "0" * 64, compare_environment=False)
    assert all(view["current"] is True for view in views)
    assert _statuses(views) == PINNED


@pytest.mark.parametrize("name", SETS)
def test_an_edit_above_a_claim_makes_it_out_of_date(name):
    """One added line above the claims moves them, so no saved result matches."""
    text, records = _loaded(name)
    views = claim_views("\n" + text, records, records["environment"]["fingerprint"])
    assert len(views) == 4
    assert not any(view["current"] for view in views)


@pytest.mark.parametrize("name", SETS)
def test_frozen_source_with_crlf_still_matches(name):
    """The same source with Windows line endings still matches its saved results."""
    text, records = _loaded(name)
    crlf = text.replace("\n", "\r\n")
    views = claim_views(crlf, records, records["environment"]["fingerprint"])
    assert len(views) == 4
    assert all(view["current"] is True for view in views)


@pytest.mark.parametrize("name", SETS)
def test_static_export_reads_frozen_records(name, tmp_path):
    """A static export of a copy of the set shows the saved results as recorded."""
    project = tmp_path / name
    shutil.copytree(COMPAT / "records" / name, project)
    with SavedNotebook(project / "Compat.lean") as saved:
        snapshot = saved.snapshot()
    assert snapshot["preview"]["recorded"] is True


def test_frozen_provider_sections_load():
    """The provider set's evidence, decision, view and failure sections load.

    Each holds the one entry the 0.2.3 service saved for the notebook's one
    directive of its kind. The claims were checked by the same build from the
    same source as the core set's, so they and their statuses are the same.
    """
    _, records = _loaded("glitnir-0.2.3-provider")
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


def test_the_corpus_source_is_identical_in_every_set():
    """Every set was written from the same notebook bytes."""
    digests = {
        child.name: hashlib.sha256((child / "Compat.lean").read_bytes()).hexdigest()
        for child in (COMPAT / "records").iterdir()
        if child.is_dir()
    }
    assert set(SETS) <= set(digests)
    assert len(set(digests.values())) == 1


def _texts(root: Path):
    """Yield (label, text) for each text file under `root`, and in its wheels."""
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix == ".whl":
            with zipfile.ZipFile(path) as wheel:
                for member in wheel.namelist():
                    yield f"{path}!{member}", _decode(wheel.read(member))
            continue
        yield str(path), _decode(path.read_bytes())


def _decode(data: bytes) -> str:
    """The text of `data`, or "" when it is binary (for example the PNG)."""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return ""


def test_compat_fixtures_hold_no_machine_specific_text():
    """No fixture names a user's home, a temporary directory or an e-mail host."""
    found = [
        (label, marker)
        for root in TEXT_ROOTS
        for label, text in _texts(root)
        for marker in FORBIDDEN
        if marker in text
    ]
    assert found == []
