"""The provider loader refuses obsolete notebook request callbacks."""

from importlib.util import find_spec
from types import SimpleNamespace

from glitnir.providers import ViewProvider, load_providers


def test_obsolete_handoff_is_not_a_proof_provider(monkeypatch):
    """A legacy entry point cannot submit a request or affect proof authority."""
    request = SimpleNamespace(prepare=None, submit=None)

    def view(kind):
        return ViewProvider(
            name=kind,
            kinds=frozenset({kind}),
            imports=(),
            preamble="",
            marker="view:",
            command=lambda *_: "",
        )

    mixed = SimpleNamespace(name="old", load=lambda: lambda: [view("old"), request])
    separate = SimpleNamespace(name="demo", load=lambda: lambda: [view("demo")])
    monkeypatch.setattr("glitnir.providers._entry_points", lambda: [mixed, separate])
    views, evidence, decisions, errors = load_providers()
    assert set(views) == {"demo"}
    assert not (evidence or decisions)
    assert set(errors) == {"old"}
    assert "non-provider" in errors["old"]
    assert find_spec("glitnir.service.handoff") is None
    assert find_spec("glitnir.providers.handoff") is None
