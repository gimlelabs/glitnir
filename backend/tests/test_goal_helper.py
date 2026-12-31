"""Verify the standalone judge against the pinned Lake driver."""

from pathlib import Path


def test_public_comparison_only() -> None:
    """No private CLI context or fallback to a user-selected theorem list."""
    helper = Path(__file__).parents[1] / "src/glitnir/lean/GoalJudge.lean"
    source = helper.read_text()
    assert "reachable env definitionName" in source and "init.contains" in source
    assert "import all" not in source and "Lake.CLI" not in source
    assert "compareAt" in source and "checkAxioms" in source
    assert "Goal.answer" in source and "runForUsedConsts" in source
