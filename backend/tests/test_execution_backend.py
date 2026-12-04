"""Optional execution providers never silently turn a remote check local.

The check command validates what a selected provider returns before reporting
it, and never shows the text of an exception the provider raises.
"""

import hashlib
import json
import sys
import threading
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace

import pytest

import glitnir.execution as execution
from glitnir.service import cli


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


#: What the check command prints for a provider result it cannot validate.
REFUSED = {
    "status": "unavailable",
    "message": "Execution provider demo returned an invalid result.",
    "theorems": [],
}
#: The line the check command writes to stderr before a provider checks.
CHECKING = "Checking with execution provider demo."
#: A theorem with exactly the fields the check command requires.
THEOREM = {"name": "A.t", "status": "checked", "axioms": []}


def _select(
    monkeypatch: pytest.MonkeyPatch,
    check: Callable[..., object],
    configured: Callable[[], object | None] = lambda: "settings",
) -> None:
    """Select a `demo` provider as a user does, through an installed entry point."""
    provider = execution.ExecutionProvider(
        name="demo",
        configured=configured,
        identity=lambda path: None,
        check=check,  # type: ignore[arg-type]
    )
    entry = SimpleNamespace(name="demo", load=lambda: lambda: provider)
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "demo")
    monkeypatch.setattr(execution.metadata, "entry_points", lambda **_: (entry,))


#: The saved Lean file the check command reads, and its SHA-256.
SOURCE = "theorem t : True := True.intro\n"
SOURCE_SHA256 = hashlib.sha256(SOURCE.encode()).hexdigest()


def _source(tmp_path: Path) -> Path:
    """A saved Lean file for the check command to read."""
    source = tmp_path / "A.lean"
    source.write_text(SOURCE)
    return source


def _bound(result: object) -> object:
    """``result``, bound to `SOURCE` when it is a checked snapshot naming none.

    A result is refused when it names another source; binding the others lets
    each case show the one fault it is about.
    """
    if (
        isinstance(result, dict)
        and result.get("status") == "checked_snapshot"
        and "source_sha256" not in result
    ):
        return {**result, "source_sha256": SOURCE_SHA256}
    return result


def test_selected_name_is_the_validated_provider(monkeypatch) -> None:
    """The name is None for local checking and the provider's once it loads."""
    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)
    assert execution.selected_name() is None
    _select(monkeypatch, lambda *a, **k: None)
    assert execution.selected_name() == "demo"
    monkeypatch.setenv("GLITNIR_EXECUTION_BACKEND", "missing")
    with pytest.raises(ValueError, match="Execution provider missing is not installed"):
        execution.selected_name()


class _Unserializable:
    """A value JSON cannot encode."""


@pytest.mark.parametrize(
    "result",
    [
        None,
        [],
        [{"status": "checked_snapshot", "theorems": []}],
        "checked_snapshot",
        {},
        {"status": "checked", "theorems": []},
        {"status": "checked_snapshot"},
        {"status": "checked_snapshot", "theorems": "not a list"},
        {"status": "checked_snapshot", "theorems": [None]},
        {"status": "checked_snapshot", "theorems": [{**THEOREM, "name": 1}]},
        {"status": "checked_snapshot", "theorems": [{**THEOREM, "status": "proved"}]},
        {"status": "checked_snapshot", "theorems": [{**THEOREM, "axioms": None}]},
        {"status": "checked_snapshot", "theorems": [{"name": "A.t", "axioms": []}]},
        {"status": "checked_snapshot", "theorems": [], "withheld": "line 2"},
        {
            "status": "checked_snapshot",
            "theorems": [],
            "withheld": {"from_line": "2", "message": "stopped"},
        },
        {
            "status": "checked_snapshot",
            "theorems": [],
            "withheld": {"from_line": True, "message": "stopped"},
        },
        {"status": "checked_snapshot", "theorems": [], "withheld": {"from_line": 2}},
        {"status": "unavailable", "theorems": []},
        {"status": "unavailable", "message": None, "theorems": []},
        {"status": "unavailable", "message": "down"},
        {"status": "checked_snapshot", "theorems": [], "extra": _Unserializable()},
        {"status": "checked_snapshot", "theorems": [], "stage_ms": {"x": float("nan")}},
        {"status": "checked_snapshot", "theorems": [], "stage_ms": {"x": float("inf")}},
    ],
)
def test_the_check_command_refuses_a_malformed_provider_result(
    monkeypatch, tmp_path: Path, capsys, result: object
) -> None:
    """Whatever shape a provider returns, a malformed one is never reported."""
    _select(monkeypatch, lambda *a, **k: _bound(result))
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == json.dumps(REFUSED) + "\n"
    assert captured.err == CHECKING + "\n"


@pytest.mark.parametrize("error", [RuntimeError, ValueError, OSError, TypeError])
def test_a_provider_that_raises_never_shows_its_exception(
    monkeypatch, tmp_path: Path, capsys, error: type[Exception]
) -> None:
    """A failing provider is unavailable; its exception text may hold secrets."""

    def check(*args: object, **kwargs: object) -> None:
        """Fail as a provider whose credentials appear in its error would."""
        raise error("secret")

    _select(monkeypatch, check)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == f"{CHECKING}\nerror: Execution provider demo failed.\n"
    assert "secret" not in captured.out + captured.err


def test_a_configuration_that_raises_is_reported_without_its_exception(
    monkeypatch,
) -> None:
    """The settings error names the provider, never the exception or its cause."""

    def configured() -> None:
        """Fail as a provider reading its credentials would."""
        raise RuntimeError("secret")

    _select(monkeypatch, lambda *a, **k: None, configured)
    with pytest.raises(ValueError, match="could not be configured") as raised:
        execution.from_environment()
    assert "secret" not in str(raised.value)
    assert raised.value.__cause__ is None
    assert raised.value.__suppress_context__


def test_a_provider_whose_configuration_raises_never_shows_its_exception(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    """Reading the provider's settings is provider code too, and as guarded."""

    def configured() -> None:
        """Fail as a provider reading its credentials would."""
        raise RuntimeError("secret")

    _select(monkeypatch, lambda *a, **k: None, configured)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "error: Execution provider demo could not be configured\n"
    assert "secret" not in captured.out + captured.err


@pytest.mark.parametrize(
    "result, code",
    [
        ({"status": "checked_snapshot", "theorems": [THEOREM]}, 0),
        ({"status": "checked_snapshot", "theorems": [], "withheld": None}, 0),
        (
            {
                "status": "checked_snapshot",
                "theorems": [{**THEOREM, "status": "admitted"}],
            },
            1,
        ),
        (
            {
                "status": "checked_snapshot",
                "theorems": [
                    {**THEOREM, "status": "admitted", "axioms": [{"name": "sorryAx"}]}
                ],
                "withheld": {"from_line": 2, "message": "stopped", "through_line": 1},
                "execution": {"worker": "w"},
                "stage_ms": {"check": 3},
            },
            1,
        ),
        ({"status": "unavailable", "message": "down", "theorems": []}, 2),
    ],
)
def test_a_well_formed_provider_result_is_reported_unchanged(
    monkeypatch, tmp_path: Path, capsys, result: dict, code: int
) -> None:
    """A valid result passes through as is, with the contract's exit status.

    The provider's progress follows the line naming the provider on stderr.
    """

    def check(*args: object, progress: Callable[[str], None], **kwargs: object):
        """Report progress, then return the result."""
        progress("working")
        return _bound(result)

    _select(monkeypatch, check)
    assert cli.main(["check", str(_source(tmp_path))]) == code
    captured = capsys.readouterr()
    assert json.loads(captured.out) == _bound(result)
    assert captured.err == f"{CHECKING}\nworking\n"


def test_a_local_check_names_no_provider(monkeypatch, tmp_path: Path, capsys) -> None:
    """Without a provider the check command writes nothing about one."""
    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)
    result = {"status": "checked_snapshot", "theorems": [THEOREM]}
    monkeypatch.setattr(cli, "check_project", lambda *a, **k: result)
    assert cli.main(["check", str(_source(tmp_path))]) == 0
    captured = capsys.readouterr()
    assert json.loads(captured.out) == result
    assert captured.err == ""


def _snapshot(**theorem: object) -> dict[str, object]:
    """A checked snapshot of `SOURCE` whose one theorem is `THEOREM` changed."""
    return {
        "status": "checked_snapshot",
        "source_sha256": SOURCE_SHA256,
        "theorems": [{**THEOREM, **theorem}],
    }


@pytest.mark.parametrize(
    "result",
    [
        {**_snapshot(), "source_sha256": "0" * 64},
        {**_snapshot(), "source_sha256": None},
        {k: v for k, v in _snapshot().items() if k != "source_sha256"},
        _snapshot(axioms=["propext"]),
        _snapshot(axioms=[{"module": "Init.Core"}]),
        _snapshot(axioms=[{"name": 3}]),
        _snapshot(axioms=[{"name": "sorryAx", "module": None}]),
        _snapshot(axioms=[{"name": "propext"}, {"name": "my_axiom"}]),
        _snapshot(axioms=[{"name": "Classical.choice "}]),
    ],
    ids=[
        "another_source",
        "null_source",
        "no_source",
        "axiom_not_a_dict",
        "axiom_without_a_name",
        "axiom_name_not_a_string",
        "checked_with_sorry",
        "checked_with_another_axiom",
        "checked_with_a_near_miss",
    ],
)
def test_the_check_command_refuses_a_result_it_cannot_bind_or_believe(
    monkeypatch, tmp_path: Path, capsys, result: dict
) -> None:
    """A result for another source, or a `checked` that relies on more, is refused.

    A provider that reported another file's check, or a theorem as checked
    while it uses `sorryAx` or an axiom outside Lean's three, used to exit 0.
    """
    _select(monkeypatch, lambda *a, **k: result)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == json.dumps(REFUSED) + "\n"
    assert captured.err == CHECKING + "\n"


@pytest.mark.parametrize(
    "result, code",
    [
        (
            _snapshot(
                axioms=[
                    {"name": "propext", "module": "Init.Core"},
                    {"name": "Classical.choice", "module": "Init.Prelude"},
                    {"name": "Quot.sound", "module": "Init.Core"},
                ]
            ),
            0,
        ),
        (_snapshot(status="admitted", axioms=[{"name": "sorryAx"}]), 1),
        (_snapshot(status="assumptions", axioms=[{"name": "my_axiom"}]), 1),
    ],
    ids=["checked_with_lean_axioms", "admitted_with_sorry", "assumptions"],
)
def test_a_result_bound_to_the_source_with_believable_statuses_is_reported(
    monkeypatch, tmp_path: Path, capsys, result: dict, code: int
) -> None:
    """Lean's own axioms keep `checked`; other statuses may name any axiom."""
    _select(monkeypatch, lambda *a, **k: result)
    assert cli.main(["check", str(_source(tmp_path))]) == code
    assert json.loads(capsys.readouterr().out) == result


def _exits(*args: object, **kwargs: object) -> None:
    """Exit as provider code might, with a credential in the exit message."""
    sys.exit("token=SECRET")


def test_a_provider_check_that_exits_never_shows_its_message(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    """`SystemExit` from a provider's check is a failure like any exception."""
    _select(monkeypatch, _exits)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == f"{CHECKING}\nerror: Execution provider demo failed.\n"
    assert "SECRET" not in captured.out + captured.err


def test_a_provider_configuration_that_exits_never_shows_its_message(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    """`SystemExit` while reading the provider's settings is guarded too."""
    _select(monkeypatch, lambda *a, **k: None, _exits)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "error: Execution provider demo could not be configured\n"
    assert "SECRET" not in captured.out + captured.err


@pytest.mark.parametrize("where", ["check", "configured"])
def test_an_interrupt_in_provider_code_still_stops_the_command(
    monkeypatch, tmp_path: Path, where: str
) -> None:
    """Ctrl-C is the user's, not the provider's: it is never turned into exit 2."""

    def interrupted(*args: object, **kwargs: object) -> None:
        """Stop as a user's Ctrl-C would."""
        raise KeyboardInterrupt

    if where == "check":
        _select(monkeypatch, interrupted)
    else:
        _select(monkeypatch, lambda *a, **k: None, interrupted)
    with pytest.raises(KeyboardInterrupt):
        cli.main(["check", str(_source(tmp_path))])


def test_provider_progress_is_printed_without_control_characters(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    """A progress line keeps tabs but no escape, bell, return or newline.

    Nor does it keep format characters (a right-to-left override, a zero-width
    joiner) or line and paragraph separators. It is capped at 500 characters;
    the result's own message is the provider's, unchanged.
    """
    message = (
        "\x1b[2J\x1b]0;title\x07step\tone\r\nnext\x7f\x9b31m"
        "\u202edesrever\u200d\u2028line\u2029para\ufeff" + "x" * 600
    )

    def check(*args: object, progress: Callable[[str], None], **kwargs: object):
        """Report one hostile progress line, then a result with the same text."""
        progress(message)
        return {**_snapshot(), "message": message}

    _select(monkeypatch, check)
    assert cli.main(["check", str(_source(tmp_path))]) == 0
    captured = capsys.readouterr()
    shown = captured.err.removeprefix(CHECKING + "\n").removesuffix("\n")
    expected = "[2J]0;titlestep\tonenext31mdesreverlinepara" + "x" * 600
    assert shown == expected[:500]
    assert len(shown) == 500
    assert json.loads(captured.out)["message"] == message


@pytest.mark.parametrize("where", ["check_project", "sweep_stale_scratch"])
def test_an_unexpected_failure_of_the_check_exits_2_without_its_text(
    monkeypatch, tmp_path: Path, capsys, where: str
) -> None:
    """Exit 1 means a completed check left something unproved; this is not that.

    Any other exception in the check path exits 2 with one fixed line naming
    only its type, never its message, and no traceback.
    """

    def failing(*args: object, **kwargs: object) -> None:
        """Fail as unexpected code would, with text that must not be shown."""
        raise RuntimeError("secret")

    monkeypatch.delenv("GLITNIR_EXECUTION_BACKEND", raising=False)
    monkeypatch.setattr(cli, where, failing)
    assert cli.main(["check", str(_source(tmp_path))]) == 2
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == "error: Glitnir failed unexpectedly (RuntimeError).\n"
    assert "secret" not in captured.out + captured.err
