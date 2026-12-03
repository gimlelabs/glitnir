"""Optional execution providers never silently turn a remote check local."""

import threading
from pathlib import Path
from types import SimpleNamespace

import pytest


def test_local_execution_needs_no_plugin(monkeypatch, tmp_path: Path) -> None:
    """The default checker works without an execution provider installed."""
    import glitnir.execution as backend

    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: ())
    assert backend.from_environment() is None
    assert backend.remote_identity(tmp_path / "Note.lean") is None
    with pytest.raises(ValueError, match="Remote execution is not configured"):
        backend.check_remote(
            tmp_path / "Note.lean",
            expected_sha256="0" * 64,
            cancel=threading.Event(),
            progress=lambda _: None,
        )


def test_configured_provider_owns_remote_execution(monkeypatch, tmp_path: Path) -> None:
    """Remote identity and checking come from the selected installed plugin."""
    import glitnir.execution as backend

    source = tmp_path / "Note.lean"
    source.write_text("theorem a : True := by trivial\n")
    calls = []
    identity = {
        "execution": {"GLITNIR_EXECUTION_BACKEND": "example"},
        "compute_context": "a" * 64,
        "compute_checker": "b" * 64,
    }
    provider = backend.ExecutionProvider(
        name="example",
        configured=lambda: "settings",
        identity=lambda path: identity if path == source else None,
        check=lambda path, **kwargs: calls.append((path, kwargs))
        or {"status": "unavailable", "message": "test provider"},
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: (entry,))
    assert backend.from_environment() == "settings"
    assert backend.remote_identity(source) == identity
    result = backend.check_remote(
        source,
        expected_sha256="0" * 64,
        cancel=threading.Event(),
        progress=lambda _: None,
    )
    assert result["message"] == "test provider"
    assert len(calls) == 1 and calls[0][0] == source


def test_unknown_provider_is_rejected(monkeypatch) -> None:
    """An absent plugin cannot quietly run an explicitly remote check locally."""
    import glitnir.execution as backend

    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "missing")
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: ())
    with pytest.raises(ValueError, match="Execution provider missing is not installed"):
        backend.from_environment()


@pytest.mark.parametrize(
    "identity",
    [
        None,
        {},
        {"execution": {"GLITNIR_EXECUTION_BACKEND": "example"}},
        {
            "execution": {"GLITNIR_EXECUTION_BACKEND": "example"},
            "compute_context": "bad",
            "compute_checker": "b" * 64,
        },
    ],
)
def test_remote_identity_must_be_complete(monkeypatch, tmp_path, identity) -> None:
    """A selected remote provider cannot save a local or partial fingerprint."""
    import glitnir.execution as backend

    provider = backend.ExecutionProvider(
        name="example",
        configured=lambda: object(),
        identity=lambda _: identity,
        check=lambda *_args, **_kwargs: {},
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: (entry,))
    with pytest.raises(ValueError, match="invalid remote identity"):
        backend.remote_identity(tmp_path / "Note.lean")


def test_execution_provider_requires_callable_callbacks(monkeypatch) -> None:
    """Malformed registrations fail when selected, before beginning a check."""
    import glitnir.execution as backend

    provider = backend.ExecutionProvider(
        name="example",
        configured=None,  # type: ignore[arg-type]
        identity=None,  # type: ignore[arg-type]
        check=None,  # type: ignore[arg-type]
    )
    entry = SimpleNamespace(name="example", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "example")
    monkeypatch.setattr(backend.metadata, "entry_points", lambda **_: (entry,))
    with pytest.raises(ValueError, match="invalid registration"):
        backend.from_environment()
