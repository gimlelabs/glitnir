"""Private builds accept only unambiguous default library paths."""

import pytest

from glitnir.lean.revision import check_library


@pytest.mark.parametrize(
    "name",
    [
        "../A.lean",
        "/absolute.lean",
        "A.B.lean",
        "Init.lean",
        "X.lean//A.lean",
        "A.lean.py",
        "A/.B.lean",
    ],
)
def test_revision_paths(name: str) -> None:
    """Reject aliasing modules before staging any source."""
    with pytest.raises(ValueError):
        check_library("squares", {name: "theorem ok : True := by trivial"})


def test_hidden_import() -> None:
    """Non-default source readers never determine the import closure."""
    with pytest.raises(ValueError):
        check_library("squares", {"A.lean": "#lang test"})


def test_live_revision_rebuilds_local_imports(project_toolchain) -> None:
    """Dependency order follows the sources and propagates hidden assumptions."""
    results = check_library(
        "squares",
        {
            "Squares.lean": "import Squares.Basic\n"
            "theorem ok : True := by exact helper\n",
            "Squares/Basic.lean": "axiom untrusted : True\n"
            "theorem helper : True := by exact untrusted\n",
        },
    )
    assert list(results) == ["Squares/Basic.lean", "Squares.lean"]
    for result in results.values():
        [claim] = result["theorems"]
        assert claim["status"] == "assumptions"
        assert [a["name"] for a in claim["axioms"]] == ["untrusted"]
