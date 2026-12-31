"""Private per-user SQLite custody of reviewed Init challenges and selections."""

import hashlib
import json
import os
import re
import sqlite3
import stat
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from glitnir.lean.environment import LEAN_AXIOM_ALLOWLIST
from glitnir.lean.goal_checker import REVISION
from glitnir.lean.observer import goal_high_water
from glitnir.lean.project_inspection import TOOLCHAIN

SCHEMA = "glitnir.goal/v1"


def canonical(value: object) -> bytes:
    """Encode the closed ASCII manifest vocabulary."""
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def digest(data: bytes) -> str:
    """Identify exact bytes."""
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class FrozenGoal:
    """Reconstruct only the manifest, never the challenge export."""

    specification: str
    challenge: bytes
    policy: str
    baseline: bytes
    manifest: bytes

    @property
    def id(self) -> str:
        """Bind this profile's domain and all manifest bytes."""
        return digest(SCHEMA.encode() + b"\0" + self.manifest)

    @classmethod
    def create(cls, specification: str, challenge: bytes, policy: str) -> "FrozenGoal":
        """Fix names before assigning an identity."""
        if policy not in ("standard", "empty") or not challenge:
            raise ValueError("Invalid goal policy or empty challenge.")
        baseline = canonical(
            dict(
                imports=["Init"],
                options={},
                revision=REVISION,
                specification_sha256=digest(specification.encode()),
            )
        )
        manifest = canonical(
            dict(
                schema=SCHEMA,
                wrapper="standalone-init/v1",
                module=["GlitnirStandalone"],
                definition=["Goal", "target"],
                targets=[["Goal", "answer"]],
                toolchain=TOOLCHAIN,
                revision=REVISION,
                export_format="lean-4.36-export/v1",
                baseline_sha256=digest(baseline),
                challenge_sha256=digest(challenge),
                policy=dict(
                    comparison="lean-lake-exact/v1",
                    definition_holes=[],
                    permitted_axioms=(
                        LEAN_AXIOM_ALLOWLIST if policy == "standard" else []
                    ),
                    kernels=["leanchecker-export/v1"],
                ),
            )
        )
        return cls(specification, challenge, policy, baseline, manifest)


class GoalStore:
    """One trusted OS account owns the store. Never select its path from input."""

    def __init__(self, root: Path) -> None:
        """Keep goals outside the workspace in a private directory."""
        root.mkdir(mode=0o700, exist_ok=True)
        self.path = root / "goals.sqlite"
        if root.resolve() != root.absolute():
            raise ValueError("Expected a private goal directory.")
        with self._transaction() as db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, "
                "specification TEXT, challenge BLOB, policy TEXT, baseline "
                "BLOB, manifest BLOB, created INTEGER)",
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS deleted(scope TEXT PRIMARY KEY, "
                "generation INTEGER)"
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, "
                "scope TEXT, generation INTEGER, goal TEXT REFERENCES goals, "
                "action TEXT, approval TEXT, event TEXT UNIQUE)",
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS receipts(seq INTEGER PRIMARY KEY, "
                "scope TEXT, generation INTEGER, goal TEXT REFERENCES goals, "
                "body BLOB, proof BLOB, solution BLOB, provenance BLOB)",
            )

    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Connection]:
        """Serialize approval, replacement, revocation and receipt publication."""
        parent = self.path.parent
        for path in (parent, self.path):
            if path == self.path and not os.path.lexists(path):
                continue
            info = path.lstat()
            regular = (
                stat.S_ISDIR(info.st_mode)
                if path == parent
                else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            )
            if (
                not regular
                or info.st_uid != os.getuid()
                or (path == parent and info.st_mode & 0o077)
                or path.resolve() != path
            ):
                raise ValueError("Unsafe local goal store.")
        db = sqlite3.connect(self.path, timeout=10)
        try:
            self.path.chmod(0o600)
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("BEGIN IMMEDIATE")
            with db:
                yield db
        finally:
            db.close()

    def stage(
        self, goal: FrozenGoal, *, gate: Callable[[], int] | None = None
    ) -> int | None:
        """Atomically publish a proposal without authorizing it."""
        with self._transaction() as db:
            db.execute(
                "INSERT OR IGNORE INTO goals VALUES(?,?,?,?,?,?,?)",
                (
                    goal.id,
                    goal.specification,
                    goal.challenge,
                    goal.policy,
                    goal.baseline,
                    goal.manifest,
                    int(time.time()),
                ),
            )
            self._read(db, goal.id)
            return gate() if gate else None

    @staticmethod
    def _read(db: sqlite3.Connection, key: str) -> FrozenGoal:
        """Recompute all commitments over the bytes retrieved in this transaction."""
        row = db.execute(
            "SELECT specification,challenge,policy,baseline,manifest FROM "
            "goals WHERE id=?",
            (key,),
        ).fetchone()
        if row is None:
            raise ValueError("Goal unavailable.")
        goal = FrozenGoal(*row)
        if goal.id != key or goal != FrozenGoal.create(*row[:3]):
            raise ValueError("Goal integrity check failed.")
        return goal

    def load(self, key: str) -> FrozenGoal:
        """Load a verified proposal or historical version."""
        with self._transaction() as db:
            return self._read(db, key)

    @staticmethod
    def _current(db: sqlite3.Connection, scope: str) -> tuple[int, str | None, str]:
        """Recover the active approval from append-only events."""
        if not re.fullmatch(r"[a-zA-Z0-9._-]{1,100}", scope):
            raise ValueError("Invalid goal scope.")
        row = db.execute(
            "SELECT generation,goal,action,approval FROM events WHERE "
            "scope=? ORDER BY seq DESC LIMIT 1",
            (scope,),
        ).fetchone()
        if not row:
            floor = db.execute(
                "SELECT generation FROM deleted WHERE scope=?", (scope,)
            ).fetchone()
            return floor[0] if floor else 0, None, ""
        if row[2] == "approve":
            return row[0], row[1], row[3]
        return row[0] + 1, None, ""

    def selection(self, scope: str) -> tuple[int, str | None]:
        """Return the generation even after retirement to prevent stale writes."""
        with self._transaction() as db:
            return self._current(db, scope)[:2]

    def specification(self, key: str) -> str:
        """Read only display text for revocation, never verifier input."""
        with self._transaction() as db:
            row = db.execute(
                "SELECT specification FROM goals WHERE id=?", (key,)
            ).fetchone()
            if not row:
                raise ValueError("Goal unavailable.")
            return str(row[0])

    def select(
        self,
        scope: str,
        expected: int,
        key: str | None,
        *,
        gate: Callable[[], int] | None = None,
    ) -> int:
        """Trusted UI action only. Compare and swap the reviewed selection."""
        with self._transaction() as db:
            generation, old, approval = self._current(db, scope)
            if type(expected) is not int or expected != generation or old == key:
                raise ValueError("Selection unchanged or stale. Inspect it again.")
            if key:
                self._read(db, key)
            if old:
                db.execute(
                    "INSERT INTO "
                    "events(scope,generation,goal,action,approval,event) "
                    "VALUES(?,?,?,?,?,?)",
                    (
                        scope,
                        generation,
                        old,
                        "supersede" if key else "revoke",
                        approval,
                        uuid.uuid4().hex,
                    ),
                )
            if key:
                db.execute(
                    "INSERT INTO "
                    "events(scope,generation,goal,action,approval,event) "
                    "VALUES(?,?,?,?,?,?)",
                    (
                        scope,
                        generation + 1,
                        key,
                        "approve",
                        uuid.uuid4().hex,
                        uuid.uuid4().hex,
                    ),
                )
            if gate:
                gate()
            return generation + 1

    def approved(self, scope: str, generation: int, key: str) -> tuple[FrozenGoal, str]:
        """Bind a dispatch to a live approval."""
        with self._transaction() as db:
            current, active, approval = self._current(db, scope)
            if (
                type(generation) is not int
                or (generation, key) != (current, active)
                or not approval
            ):
                raise ValueError("Missing or superseded approval.")
            return self._read(db, key), approval

    def record(
        self,
        scope: str,
        generation: int,
        key: str,
        receipt: dict[str, Any],
        *,
        cancel: threading.Event,
        deadline: float,
        proof: bytes = b"",
        solution: bytes = b"",
        provenance: bytes = b"",
    ) -> int:
        """Commit a local result only while its approval remains active."""
        with self._transaction() as db:
            current, active, approval = self._current(db, scope)
            job = receipt.get("assignment", {})
            if (current, active, approval, scope) != (
                generation,
                key,
                job.get("authorization_id"),
                job.get("scope"),
            ) or (job.get("generation"), job.get("goal_id")) != (generation, key):
                raise ValueError("Goal changed during verification.")
            goal = self._read(db, key)
            if (
                not approval
                or receipt["challenge_sha256"] != digest(goal.challenge)
                or job["submission_sha256"] != digest(proof)
            ):
                raise ValueError("Invalid receipt binding.")
            if receipt["status"] == "verified" and (
                not solution
                or not provenance
                or receipt.get("solution_sha256") != digest(solution)
                or receipt.get("provenance_sha256") != digest(provenance)
            ):
                raise ValueError("Missing sealed evidence.")
            db.execute(
                "INSERT INTO receipts(scope,generation,goal,body,proof,solution,"
                "provenance) VALUES(?,?,?,?,?,?,?)",
                (
                    scope,
                    generation,
                    key,
                    canonical(receipt),
                    proof,
                    solution,
                    provenance,
                ),
            )
            if cancel.is_set() or time.monotonic() >= deadline:
                raise ValueError("Check stopped before publication.")
            bound = goal_high_water()
            if cancel.is_set() or time.monotonic() >= deadline:
                raise ValueError("Check stopped before publication.")
            return bound

    def latest(self, scope: str, *, success: bool = False) -> dict[str, Any] | None:
        """Read historical evidence, never granting a current-file status."""
        with self._transaction() as db:
            for row in db.execute(
                "SELECT body,goal,generation,proof,solution,provenance FROM "
                "receipts WHERE scope=? ORDER BY seq DESC",
                (scope,),
            ):
                body, key, generation, proof, solution, provenance = row
                receipt: dict[str, Any] = json.loads(body)
                if success and receipt.get("status") != "verified":
                    continue
                goal = self._read(db, key)
                job = receipt["assignment"]
                if (
                    (scope, key, generation)
                    != (job["scope"], job["goal_id"], job["generation"])
                    or job["submission_sha256"] != digest(proof)
                    or receipt["challenge_sha256"] != digest(goal.challenge)
                    or (solution and receipt["solution_sha256"] != digest(solution))
                    or (
                        receipt["status"] == "verified"
                        and (
                            not solution
                            or not provenance
                            or receipt["provenance_sha256"] != digest(provenance)
                        )
                    )
                ):
                    raise ValueError("Invalid historical evidence.")
                return receipt
            return None

    def delete(self, scope: str, expected: int) -> None:
        """Explicitly erase a retired scope while keeping other references."""
        with self._transaction() as db:
            generation, active, _ = self._current(db, scope)
            if active or generation != expected or not generation:
                raise ValueError("Retire the current goal before deleting its history.")
            keys = list(
                db.execute("SELECT DISTINCT goal FROM events WHERE scope=?", (scope,))
            )
            db.execute("DELETE FROM receipts WHERE scope=?", (scope,))
            db.execute("DELETE FROM events WHERE scope=?", (scope,))
            db.execute(
                "INSERT OR REPLACE INTO deleted VALUES(?, ?)",
                (scope, generation + 1),
            )
            db.executemany(
                "DELETE FROM goals WHERE id=? AND id NOT IN "
                "(SELECT goal FROM events)",
                keys,
            )

    def history(self, scope: str) -> list[str]:
        """Return the ordered approval history for this scope."""
        with self._transaction() as db:
            return [
                r[0]
                for r in db.execute(
                    "SELECT action FROM events WHERE scope=? ORDER BY seq", (scope,)
                )
            ]

    def collect(self, now: int) -> int:
        """Expire only unreferenced proposals older than thirty days."""
        with self._transaction() as db:
            return db.execute(
                "DELETE FROM goals WHERE created < ? AND id NOT IN (SELECT "
                "goal FROM events) AND id NOT IN (SELECT goal FROM receipts)",
                (now - 30 * 86400,),
            ).rowcount
