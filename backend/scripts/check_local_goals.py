"""Rehearse the installed, offline goal pipe in a fresh home across restarts."""

import hashlib
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from glitnir.lean.observer import _job_rss
from glitnir.lean.project_inspection import _toolchain


def _sample(pid: int, root: Path) -> tuple[int, int]:
    """Sample the entire job tree and allocated bytes in its private home."""
    rows = subprocess.check_output(["/bin/ps", "-axo", "pid=,ppid=,rss="], timeout=10)
    # The child may have exited between a timeout and the process sample.
    total = (
        _job_rss(rows, pid)
        if any(int(row.split()[0]) == pid for row in rows.splitlines())
        else 0
    )
    du = subprocess.run(
        ["/usr/bin/du", "-sk", str(root)], capture_output=True, timeout=30
    )
    return total, int(du.stdout.split()[0]) * 1024


def exercise(helper: Path, pin: str, output: Path) -> None:
    """Require the exact expected outcome of each stage. Write no production state."""
    output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        env = {
            "PATH": "/usr/bin:/bin",
            "HOME": tmp,
            "TMPDIR": tmp,
            "ELAN_HOME": str(_toolchain().parents[1]),
            "GLITNIR_GOAL_PREVIEW": "1",
            "GLITNIR_GOAL_JUDGE": str(helper),
            "GLITNIR_GOAL_SHA256": pin,
        }

        def call(
            label: str,
            op: str,
            *,
            owner: bool = False,
            expected: str = "ok",
            **payload: Any,
        ) -> dict[str, Any]:
            request = dict(schema="glitnir.goal/v1", op=op, scope="example", **payload)
            start = time.monotonic()
            process = subprocess.Popen(
                [
                    sys.executable,
                    "-I",
                    "-B",
                    "-m",
                    "glitnir.service.local_goals",
                    *(["--owner"] if owner else []),
                ],
                cwd=tmp,
                env=env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            peak = disk = 0
            payload_bytes: bytes | None = json.dumps(request).encode()
            try:
                while True:
                    try:
                        stdout, stderr = process.communicate(payload_bytes, timeout=0.5)
                        break
                    except subprocess.TimeoutExpired:
                        payload_bytes = None
                        rss, size = _sample(process.pid, Path(tmp))
                        peak, disk = max(peak, rss), max(disk, size)
                        if (
                            max(peak, disk) > 8 * 1024**3
                            or time.monotonic() - start > 630
                        ):
                            raise RuntimeError("Rehearsal exceeded release budget")
                if process.returncode:
                    raise RuntimeError(stderr[-500:])
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
            reply: dict[str, Any] = json.loads(stdout)
            receipt = reply.get("receipt", {})
            status = receipt.get(
                "reason", receipt.get("status", reply.get("status", "ok"))
            )
            print(
                label,
                status,
                round(time.monotonic() - start, 2),
                "seconds",
                peak,
                "sampled tree RSS bytes",
                disk,
                "sampled home bytes",
                flush=True,
            )
            (output / (label + ".json")).write_bytes(stdout)
            if status != expected:
                raise RuntimeError(str(reply)[:600])
            return reply

        first = call(
            "freeze",
            "freeze",
            specification="Nat.zero ≠ Nat.succ Nat.zero",
            policy="standard",
        )
        if first["target_axioms"] != []:
            raise RuntimeError("Challenge placeholder or unused axiom counted.")
        key = first["goal_id"]
        call(
            "no-authority", "approve", generation=0, goal_id=key, expected="unavailable"
        )
        active = call("approve", "approve", generation=0, goal_id=key, owner=True)
        binding = dict(generation=active["generation"], goal_id=key)
        if call("reopen", "inspect")["goal_id"] != key:
            raise RuntimeError("The frozen goal did not survive restart.")
        for label, term, verdict in [
            ("direct", "Nat.zero_ne_one", "verified"),
            ("cases", "by intro h; cases h", "verified"),
            ("admission", "by sorry", "forbidden_axiom"),
            ("bad-proof", "rfl", "elaboration_error"),
            ("extra-command", "by sorry\n#check True", "elaboration_error"),
        ]:
            text = first["skeleton"].replace("by sorry", term)
            receipt = call(label, "verify", source=text, expected=verdict, **binding)[
                "receipt"
            ]
            if (
                receipt["assignment"]["source_sha256"]
                != hashlib.sha256(text.encode()).hexdigest()
            ):
                raise RuntimeError("Receipt lost source binding")
        call(
            "changed-wrapper",
            "verify",
            source=first["skeleton"].replace("Goal.answer", "Alias"),
            expected="unavailable",
            **binding,
        )
        for label, spec in [
            ("trailing", "True\n#check Nat"),
            ("hole", "_"),
            ("non-prop", "Nat"),
            ("hidden", "(by sorry : Prop)"),
        ]:
            call(
                label,
                "freeze",
                specification=spec,
                policy="empty",
                expected="unavailable",
            )
        generated = call(
            "auxiliary",
            "freeze",
            policy="standard",
            expected="unavailable",
            specification="Classical.choice (show Nonempty Prop from ⟨True⟩)",
        )
        if "unsupported auxiliary" not in generated["error"]:
            raise RuntimeError("Unexpected local declaration diagnostic")
        choice = "∀ h : Nonempty Prop, Classical.choice h"
        classical = call("classical", "freeze", specification=choice, policy="standard")
        if "Classical.choice" not in classical["target_axioms"]:
            raise RuntimeError("Missing axiom in resolved target.")
        call(
            "no-choice",
            "freeze",
            specification=choice,
            policy="empty",
            expected="unavailable",
        )
        env["GLITNIR_UNSANDBOXED"] = "1"
        call("opt-out", "inspect", expected="unavailable")
        del env["GLITNIR_UNSANDBOXED"]
        env["GLITNIR_GOAL_SHA256"] = "0" * 64
        call("wrong-build", "inspect", expected="unavailable")
        env["GLITNIR_GOAL_SHA256"] = pin
        if call("restored", "inspect")["goal_id"] != key:
            raise RuntimeError("Lost approved goal during helper rollback.")
        call("retire", "retire", owner=True, **binding)
        call(
            "obsolete",
            "verify",
            source=first["skeleton"],
            expected="unavailable",
            **binding,
        )
        if call("history", "history")["latest"]["status"] != "verified":
            raise RuntimeError("Historical success lost after later failures.")


if __name__ == "__main__":
    exercise(Path(sys.argv[1]).resolve(), sys.argv[2], Path(sys.argv[3]))
