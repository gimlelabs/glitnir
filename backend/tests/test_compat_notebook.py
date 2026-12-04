"""The frozen corpus notebook parses to the same cells and directives."""

from conftest import COMPAT

from glitnir.notebook.directives import (
    decision_directives,
    evidence_directives,
    view_directives,
)
from glitnir.notebook.document import parse_notebook
from glitnir.preview.snapshot import indexed_cells

NOTEBOOK = COMPAT / "records" / "glitnir-0.2.3" / "Compat.lean"


def test_the_corpus_notebook_parses_as_pinned():
    """Cells, claim names and directives of `Compat.lean` are as first saved."""
    text = NOTEBOOK.read_text(encoding="utf-8")
    notebook = parse_notebook(text)
    assert [
        (cell.kind.value, cell.text.split("\n")[0], cell.text.split("\n")[-1])
        for cell in notebook.cells
    ] == [
        ("prose", "/-!", "-/"),
        ("claim", "/-- Proved by a tactic block. -/", "  decide"),
        (
            "lean",
            "-- @view samplebox checked_claim",
            "-- @evidence samplecount checked_claim",
        ),
        ("claim", "/-- Left open on purpose. -/", "  sorry"),
        (
            "lean",
            "/-- The one assumption `assumed_claim` uses. -/",
            "axiom compat_axiom : ∀ n : Nat, n + 0 = n",
        ),
        ("claim", "/-- Proved only from `compat_axiom`. -/", "  exact compat_axiom 3"),
        ("lean", "-- @decide sample_goal : sample True", "example : Nat := 7"),
    ]
    assert [claim.name for claim in notebook.claims] == [
        "checked_claim",
        "admitted_claim",
        "assumed_claim",
    ]
    cells = indexed_cells(text)
    assert [
        (d["verb"], d["target"], d["error"]) for d in evidence_directives(cells, text)
    ] == [("samplecount", "checked_claim", "")]
    assert [
        (d["name"], d["kind"], d["goal"], d["error"])
        for d in decision_directives(cells, text)
    ] == [("sample_goal", "sample", "sample True", "")]
    assert [
        (d["kind"], d["name"], d["using"], d["error"])
        for d in view_directives(cells, text)
    ] == [("samplebox", "checked_claim", [], "")]
