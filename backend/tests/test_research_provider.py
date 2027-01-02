"""Notebook previews no longer discover an external history reader."""

from importlib import metadata

from glitnir.service.preview import SourcePreviewService


def test_preview_does_not_discover_readers_or_publish_links(tmp_path, monkeypatch):
    """A stale installation and sidecar cannot expose external notebook history."""
    path = tmp_path / "Lab.lean"
    path.write_text("theorem target : True := by trivial\n")
    path.with_suffix(".research.json").write_text('{"target":"private"}')
    calls = []
    discover = metadata.entry_points

    def track(**params):
        calls.append(params.get("group"))
        return discover(**params)

    monkeypatch.setattr(metadata, "entry_points", track)
    preview = SourcePreviewService(path)
    try:
        snapshot = preview.snapshot()
        assert snapshot["cells"]
        assert "research" not in snapshot
        assert "research_error" not in snapshot
        assert "glitnir.research" not in calls
    finally:
        preview.close()
