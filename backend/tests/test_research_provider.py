"""Optional research readers are installed separately from the Lean checker."""

from pathlib import Path
from types import SimpleNamespace

import pytest

from glitnir.service import preview as source_preview
from glitnir.service.research import ResearchProvider, load_research


def test_core_has_no_research_reader_without_an_installed_provider(monkeypatch):
    """A core-only install does not advertise an external history reader."""
    monkeypatch.setattr(
        "glitnir.service.research.metadata.entry_points", lambda group: []
    )
    assert load_research() is None


def test_installed_research_reader_has_bounded_callbacks(monkeypatch):
    """The selected reader preserves the provider's source and claim boundary."""
    calls = []

    def links(path, text, claims):
        calls.append((path, text, claims))
        return {"Lab.target": {"claim": "Lab.target"}}

    def investigation(link):
        return {"claim": link["claim"], "proof_authority": False}

    reader = ResearchProvider("example", links, investigation)
    entry = SimpleNamespace(name="example", load=lambda: lambda: reader)
    monkeypatch.setattr(
        "glitnir.service.research.metadata.entry_points", lambda group: [entry]
    )
    selected = load_research()
    assert selected is reader
    path = Path("Lab.lean")
    assert selected.links(path, "source", []) == {"Lab.target": {"claim": "Lab.target"}}
    assert selected.investigation({"claim": "Lab.target"}) == {
        "claim": "Lab.target",
        "proof_authority": False,
    }
    assert calls == [(path, "source", [])]


def test_invalid_research_registration_fails_closed(monkeypatch):
    """Two implicit readers or a malformed callback never silently win."""
    entry = SimpleNamespace(name="example", load=lambda: lambda: object())
    monkeypatch.setattr(
        "glitnir.service.research.metadata.entry_points", lambda group: [entry]
    )
    with pytest.raises(ValueError, match="invalid registration"):
        load_research()
    monkeypatch.setattr(
        "glitnir.service.research.metadata.entry_points", lambda group: [entry, entry]
    )
    with pytest.raises(ValueError, match="one research provider"):
        load_research()


def test_preview_only_exposes_installed_research_links(tmp_path, monkeypatch):
    """The core preview routes research reads without owning their sidecar."""
    path = tmp_path / "Lab.lean"
    path.write_text("theorem target : True := by trivial\n")
    monkeypatch.setattr(source_preview, "load_research", lambda: None)
    core_only = source_preview.SourcePreviewService(path)
    try:
        assert "research" not in core_only.snapshot()
        with pytest.raises(KeyError, match="No research provider"):
            core_only.investigation("Lab.target")
    finally:
        core_only.close()

    calls = []

    def links(notebook, text, claims):
        calls.append((notebook, text))
        return {"Lab.target": {"claim": "Lab.target"}}

    provider = ResearchProvider(
        "example",
        links,
        lambda link: {"claim": link["claim"], "proof_authority": False},
    )
    monkeypatch.setattr(source_preview, "load_research", lambda: provider)
    preview = source_preview.SourcePreviewService(path)
    try:
        assert preview.snapshot()["research"]["Lab.target"]["claim"] == "Lab.target"
        assert preview.investigation("Lab.target") == {
            "claim": "Lab.target",
            "proof_authority": False,
        }
        assert calls and all(notebook == path for notebook, _ in calls)
    finally:
        preview.close()


def test_failing_research_plugin_does_not_hide_the_notebook(tmp_path, monkeypatch):
    """An optional reader's exception stays out of Lean preview and its UI."""
    path = tmp_path / "Lab.lean"
    path.write_text("theorem target : True := by trivial\n")

    def broken(*args):
        raise RuntimeError("private plugin detail")

    provider = ResearchProvider("example", broken, broken)
    monkeypatch.setattr(source_preview, "load_research", lambda: provider)
    preview = source_preview.SourcePreviewService(path)
    try:
        snapshot = preview.snapshot()
        assert snapshot["cells"]
        assert snapshot["research_error"] == "Research provider could not read links"
        assert "private plugin detail" not in str(snapshot)
        with pytest.raises(ValueError, match="Research provider could not read links"):
            preview.investigation("Lab.target")
    finally:
        preview.close()
