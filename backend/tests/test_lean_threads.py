"""Operator thread budgets reach native Lean without changing proof inputs."""

import sys
import threading
import time

import pytest

from glitnir.lean import limits, observer, project_inspection


@pytest.mark.parametrize(
    "value, expected", [(None, None), ("1", 1), ("4", 4), ("256", 256)]
)
def test_thread_budget(value, expected, monkeypatch):
    """Unset preserves Lean's default; explicit budgets are bounded integers."""
    monkeypatch.delenv("GLITNIR_LEAN_THREADS", raising=False)
    if value is not None:
        monkeypatch.setenv("GLITNIR_LEAN_THREADS", value)
    assert limits.lean_threads() == expected


@pytest.mark.parametrize("budget", [None, "2"])
@pytest.mark.parametrize("stage", ["observer", "inspection", "lake_version"])
def test_native_command_budget(budget, stage, tmp_path, monkeypatch):
    """Inspection and all observer runs configure Lean, never Lake's CLI."""
    monkeypatch.delenv("GLITNIR_LEAN_THREADS", raising=False)
    if budget is not None:
        monkeypatch.setenv("GLITNIR_LEAN_THREADS", budget)
    commands = []

    def confine(command, **kwargs):
        commands.append(command)
        return [sys.executable, "-c", "print('ok')"]

    module = observer if stage == "observer" else project_inspection
    monkeypatch.setattr(module, "confine", confine)
    if stage == "observer":
        output = observer.run_observer(
            tmp_path,
            ["lean", "--run", "helper.lean"],
            cwd=tmp_path,
            readable=[],
            writable=False,
            cancel=threading.Event(),
            deadline=time.monotonic() + 10,
        )
    else:
        output = project_inspection._run(
            ["--version"],
            tmp_path,
            tmp_path,
            threading.Event(),
            program=tmp_path / "helper.lean" if stage == "inspection" else None,
        )
    assert output.strip() == "ok"
    assert ("-j2" in commands[0]) == (budget == "2" and stage != "lake_version")
