"""Stop a disposable macOS verifier mid-capture and restart on its private root."""

import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from glitnir.service.local_goals import bounded_scratch


def main() -> None:
    """Verify cooperative cancellation, owner death and the next startup sweep."""
    volume = bounded_scratch(os.environ.get("GLITNIR_GOAL_SCRATCH"))
    with (
        tempfile.TemporaryDirectory(dir=volume) as work,
        tempfile.TemporaryDirectory() as home,
    ):
        root = Path(work)
        env = {
            name: os.environ[name]
            for name in ("GLITNIR_GOAL_JUDGE", "GLITNIR_GOAL_SHA256", "ELAN_HOME")
        }
        env.update(
            HOME=home,
            TMPDIR=home,
            PATH="/usr/bin:/bin",
            GLITNIR_GOAL_SCRATCH=work,
            GLITNIR_GOAL_PREVIEW="1",
        )
        command = [sys.executable, "-I", "-B", "-m", "glitnir.service.local_goals"]
        base = dict(scope="crash", schema="glitnir.goal/v1")
        freeze = json.dumps(
            dict(base, op="freeze", specification="True", policy="empty")
        )
        for stop in (signal.SIGTERM, signal.SIGKILL):
            with subprocess.Popen(
                command,
                env=env,
                cwd=home,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
            ) as child:
                try:
                    assert child.stdin is not None
                    child.stdin.write(freeze.encode())
                    child.stdin.close()
                    limit = time.monotonic() + 90
                    while not list(root.glob("glitnir-check-*/inputs")):
                        if child.poll() is not None or time.monotonic() > limit:
                            raise RuntimeError("Did not reach capture")
                        time.sleep(0.05)
                    child.send_signal(stop)
                    code = child.wait(timeout=45)
                    assert child.stdout is not None
                    response = child.stdout.read()
                    if stop == signal.SIGTERM:
                        if code or json.loads(response).get("status") != "unavailable":
                            raise ValueError("Cancelled capture returned a result")
                    elif code != -signal.SIGKILL or response:
                        raise ValueError("Unexpected response after owner death")
                finally:
                    if child.poll() is None:
                        child.kill()
            stale = [p for p in root.iterdir() if p.is_dir()]
            if stop == signal.SIGKILL and not stale:
                raise RuntimeError("Missing stale capture control")
            result = json.loads(
                subprocess.check_output(
                    command,
                    cwd=home,
                    env=env,
                    timeout=30,
                    input=json.dumps(dict(base, op="inspect")).encode(),
                )
            )
            if (
                result["goal_id"] is not None
                or result["generation"] != 0
                or any(p.is_dir() for p in root.iterdir())
            ):
                raise ValueError("Restart retained an interrupted check")
            print(
                "PASS",
                stop.name,
                "restart with no active goal or leftover job",
                flush=True,
            )


if __name__ == "__main__":
    main()
