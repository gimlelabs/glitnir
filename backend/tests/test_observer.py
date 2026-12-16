"""The sandboxed Lean run and its limits."""

import pytest

from glitnir.lean.project_snapshot import SnapshotError


def test_scratch_budget_counts_total_bytes_and_ignores_links(tmp_path, monkeypatch):
    """Many individually small outputs cannot escape the aggregate scratch cap."""
    from glitnir.lean import observer

    root = tmp_path / "stage"
    root.mkdir()
    secret = tmp_path / "outside"
    secret.write_bytes(b"x" * 100)
    (root / "link").symlink_to(secret)
    monkeypatch.setattr(observer, "STAGE_BYTES", 10)
    observer._check_stage(root)
    (root / "one").write_bytes(b"x" * 6)
    (root / "two").write_bytes(b"x" * 6)
    with pytest.raises(SnapshotError, match="scratch byte limit"):
        observer._check_stage(root)
    monkeypatch.setattr(observer, "STAGE_ENTRIES", 1)
    with pytest.raises(SnapshotError, match="scratch file limit"):
        observer._check_stage(root)


def test_running_out_of_memory_names_the_limit_and_the_setting(tmp_path, monkeypatch):
    """Lean's memory error becomes advice naming the limit and the setting."""
    import threading
    import time

    from glitnir.lean import observer

    toolchain = tmp_path / "toolchain"
    (toolchain / "bin").mkdir(parents=True)
    lean = toolchain / "bin" / "lean"
    lean.write_text(
        "#!/bin/sh\n"
        "echo \"excessive memory consumption detected at 'interpreter' "
        '(potential solution: increase memory consumption threshold)" >&2\n'
        "exit 1\n"
    )
    lean.chmod(0o755)
    monkeypatch.setattr(observer, "confine", lambda command, **_options: command)
    with pytest.raises(SnapshotError) as raised:
        observer.run_observer(
            toolchain,
            ["lean", "-M6400", "A.lean"],
            cwd=tmp_path,
            readable=[],
            writable=False,
            cancel=threading.Event(),
            deadline=time.monotonic() + 30,
        )
    assert str(raised.value).startswith("Lean reached its memory limit of 6400 MB.")
    assert "glitnir.memoryLimitMb" in str(raised.value)


def test_paired_stdout_budget_keeps_full_output(observer_script):
    """Two bounded reports can exceed the old single-report stdout allowance."""
    run, _ = observer_script
    assert run("import os; os.write(1,b'x'*96)", stdout_bytes=128) == "x" * 96


@pytest.mark.parametrize("stream", [1, 2])
def test_default_pipe_bounds_are_unchanged(observer_script, stream):
    """Existing helpers keep their separate stdout/stderr limits."""
    run, _ = observer_script
    with pytest.raises(SnapshotError, match="output limit"):
        run(f"import os; os.write({stream},b'x'*65)")


def test_wider_stdout_never_widens_stderr(observer_script):
    """The paired reporter gets a larger result envelope, not larger errors."""
    run, _ = observer_script
    with pytest.raises(SnapshotError, match="output limit"):
        run("import os; os.write(2,b'x'*65)", stdout_bytes=128)


def test_explicit_stdout_limit_is_enforced(observer_script):
    """Exceeding the combined envelope fails even with a successful child exit."""
    run, _ = observer_script
    with pytest.raises(SnapshotError, match="output limit"):
        run("import os; os.write(1,b'x'*129)", stdout_bytes=128)


@pytest.mark.parametrize("limit", [0, -1, False, "128", 2**31])
def test_invalid_stdout_limit_never_starts_a_child(observer_script, limit):
    """An invalid bound cannot accidentally turn into an unlimited read."""
    run, children = observer_script
    with pytest.raises(SnapshotError, match="stdout limit"):
        run("pass", stdout_bytes=limit)
    assert not children


@pytest.mark.parametrize("phase", [b"reference", b"candidate"])
def test_cancelled_pair_never_returns_partial_output(observer_script, phase):
    """Stop in either subphase reaps the child and rejects its partial result."""
    run, children = observer_script
    script = (
        "import os,time; os.write(1,b'{\"reference\":'); "
        "os.write(2,b'reference'); time.sleep(.2); "
        "os.write(2,b'candidate'); time.sleep(10)"
    )
    with pytest.raises(SnapshotError, match="cancelled"):
        run(script, stdout_bytes=128, cancel_when=phase)
    assert children and children[0][0].returncode is not None


def test_second_report_failure_rejects_partial_result(observer_script):
    """A completed first subreport grants no result when the second fails."""
    run, _ = observer_script
    script = (
        "import os; os.write(1,b'{\"reference\":{}}'); "
        "os.write(2,b'candidate failed'); raise SystemExit(2)"
    )
    with pytest.raises(SnapshotError, match="candidate failed"):
        run(script, stdout_bytes=128)


def test_pair_deadline_reaps_the_child(observer_script):
    """The larger stdout envelope does not extend the shared deadline."""
    run, children = observer_script
    with pytest.raises(SnapshotError, match="timed out"):
        run("import time; time.sleep(10)", stdout_bytes=128, seconds=0.1)
    assert children and children[0][0].returncode is not None


def test_exact_stdout_limit_is_allowed(observer_script):
    """The inclusive byte ceiling permits a complete result exactly at its limit."""
    run, _ = observer_script
    assert run("import os; os.write(1,b'x'*128)", stdout_bytes=128) == "x" * 128


def test_heartbeat_timeout_is_not_a_command_error(observer_script):
    """Lean can put a source position on a resource failure."""
    from glitnir.lean.observer import LeanExit

    run, _ = observer_script
    with pytest.raises(SnapshotError, match="timed out") as failure:
        run("print('A.lean:2:2: error: (deterministic) timeout'); exit(1)")
    assert not isinstance(failure.value, LeanExit)
