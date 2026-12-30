"""One cancellable, historical proof observation owned by an editor preview."""

import hashlib
import threading
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

from glitnir.lean.environment import MAX_SOURCE_BYTES
from glitnir.lean.project import describe_project, read_regular
from glitnir.lean.project_inspection import lean_support
from glitnir.lean.proof_trace import producer_identity, trace_file, trace_freshness
from glitnir.notebook.proof_observations import (
    foreign_recorder,
    load_observation,
    observation_path,
    save_observation,
    validate_observation,
)


class ProofSteps:
    """Run Lean only for explicit requests; keep no independent proof status."""

    @staticmethod
    def _public_trace(
        trace: dict[str, Any], freshness: dict[str, str]
    ) -> dict[str, Any]:
        """Withhold recorded content until its inputs have been compared."""
        visible = {**trace, "freshness": freshness}
        if freshness["status"] in ("checking", "stale"):
            visible.update(nodes=[], explanations=[], errors=[], warnings=[])
        return visible

    def __init__(self, path: Path, *, timeout_ms: int | None = None) -> None:
        """Create an idle observer without starting a worker."""
        self.path = path
        self._timeout_ms = timeout_ms
        self._changed = threading.Condition()
        self._cancel = threading.Event()
        self._worker: threading.Thread | None = None
        self._freshness_cancel = threading.Event()
        self._freshness_worker: threading.Thread | None = None
        self._freshness_result: tuple[dict[str, Any], dict[str, str]] | None = None
        self._closed = False
        self._saved_trace = load_observation(path)
        try:
            self._recorder_changed = (
                self._saved_trace is not None
                and self._saved_trace["producer"] != producer_identity()
            )
        except OSError:
            # Leave a missing helper to the normal comparison error path.
            self._recorder_changed = False
        self._result: dict[str, Any] = (
            {
                **{
                    key: self._saved_trace[key]
                    for key in (
                        "id",
                        "status",
                        "source_sha256",
                        "environment",
                        "producer",
                        "created",
                    )
                },
                "nodes": [],
                "explanations": [],
                "errors": [],
                "warnings": [],
                "saved": True,
                "message": "Saved proof observation; comparing its inputs.",
            }
            if self._saved_trace is not None
            else {"status": "idle", "nodes": []}
        )

    def busy(self) -> bool:
        """Give explicit recording and comparison priority over preview scans."""
        with self._changed:
            return any(
                worker is not None and worker.is_alive()
                for worker in (self._worker, self._freshness_worker)
            )

    def snapshot(self, *, wait: bool = False) -> dict[str, Any]:
        """Optionally wait for completion, returning progress at least every 750 ms."""
        with self._changed:
            if wait and not self._closed:
                if self._result.get("status") in ("running", "saving"):
                    self._changed.wait_for(
                        lambda: self._closed
                        or self._result.get("status") not in ("running", "saving"),
                        timeout=0.75,
                    )
                elif (
                    self._freshness_result is None
                    and self._freshness_worker is not None
                    and self._freshness_worker.is_alive()
                ):
                    cancel = self._freshness_cancel
                    identity = self._result.get("id")
                    # An immediate retry may find the previous reader draining.
                    # Its cancellation belongs to the old request only.
                    draining = cancel.is_set()
                    self._changed.wait_for(
                        lambda: self._closed
                        or self._freshness_worker is None
                        or self._freshness_result is not None
                        or self._freshness_cancel is not cancel
                        or (not draining and cancel.is_set()),
                        timeout=0.75,
                    )
                    if not draining and cancel.is_set():
                        return {"id": identity, "status": "cancelled", "nodes": []}
            result = dict(self._result)
            if self._closed and result.get("status") in (
                "running",
                "saving",
                "ready",
                "partial",
            ):
                return {"id": result.get("id"), "status": "cancelled", "nodes": []}
            if result.get("status") not in ("ready", "partial"):
                return result
            # Recorder mismatches are known before any dependency comparison.
            # Only an explicit Show request may start a replacement recording.
            if self._saved_trace is not None and self._recorder_changed:
                return self._public_trace(
                    result,
                    {
                        "status": "stale",
                        "reason": "recorder_changed",
                        "message": "The proof recorder changed.",
                    },
                )
            if self._freshness_result is not None:
                visible, freshness = self._freshness_result
                self._freshness_result = None
                return self._public_trace(visible, freshness)
            if self._freshness_worker is None or not self._freshness_worker.is_alive():
                self._freshness_cancel = threading.Event()
                self._freshness_worker = threading.Thread(
                    target=self._compare,
                    args=(result, self._freshness_cancel, self._saved_trace),
                    daemon=True,
                )
                self._freshness_worker.start()
            return self._public_trace(
                result,
                {
                    "status": "checking",
                    "message": "Comparing captured inputs with the saved project.",
                },
            )

    def _compare(
        self,
        result: dict[str, Any],
        cancel: threading.Event,
        saved_trace: dict[str, Any] | None,
    ) -> None:
        """Keep expensive input comparison separate from HTTP and Lean runs."""
        visible = result
        try:
            if saved_trace is not None:
                try:
                    validated = validate_observation(self.path, saved_trace)
                except Exception:
                    visible = {
                        "id": result["id"],
                        "source_sha256": result["source_sha256"],
                        "status": "unavailable",
                        "nodes": [],
                        "message": (
                            "Saved proof observation is invalid. "
                            "Select Show proof steps to record it again."
                        ),
                    }
                else:
                    if validated is not None:
                        visible = {**validated, "created": saved_trace["created"]}
                    else:
                        visible = {
                            **result,
                            "nodes": [],
                            "explanations": [],
                            "errors": [],
                            "warnings": [],
                        }
            if visible["status"] != "unavailable":
                freshness = trace_freshness(
                    self.path, visible, timeout_ms=self._timeout_ms, cancel=cancel
                )
            else:
                freshness = {"status": "unavailable", "message": visible["message"]}
        except Exception as error:
            freshness = {"status": "unavailable", "message": str(error)}
        if freshness["status"] == "unavailable":
            try:
                saved = (
                    read_regular(self.path, MAX_SOURCE_BYTES)
                    .decode()
                    .replace("\r\n", "\n")
                )
                source_matches = hashlib.sha256(
                    saved.encode()
                ).hexdigest() == visible.get("source_sha256")
            except (OSError, UnicodeError, ValueError):
                source_matches = False
            if not source_matches and visible["status"] in ("ready", "partial"):
                freshness = {
                    "status": "stale",
                    "message": "The saved source is unavailable or changed.",
                }
        with self._changed:
            if not cancel.is_set() and self._result.get("id") == result.get("id"):
                self._result = visible
                self._freshness_result = (visible, freshness)
            elif cancel is self._freshness_cancel:
                self._freshness_worker = None
            self._changed.notify_all()

    def _protect_recording(self) -> None:
        """Leave other recorder formats intact until the reader moves them aside."""
        if foreign_recorder(self.path):
            raise ValueError(
                f"{observation_path(self.path).name} uses a different proof recorder. "
                "Rename that file to keep it before recording new proof steps."
            )

    def start(self, digest: str) -> dict[str, Any]:
        """Start at most one bounded observation at a time."""
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            raise ValueError("Send the saved source sha256.")
        self._protect_recording()
        # Refused before any worker, slot or Lean run, as every Lean request.
        support = lean_support(describe_project(self.path))
        if not support["supported"]:
            raise ValueError(support["message"])
        with self._changed:
            if self._closed:
                raise ValueError("This preview is closed.")
            if self._worker is not None and self._worker.is_alive():
                raise ValueError(
                    "A proof observation is running. Cancel or wait first."
                )
            self._freshness_cancel.set()
            self._changed.notify_all()
            self._freshness_result = None
            self._saved_trace = None
            self._cancel = threading.Event()
            identity = uuid4().hex
            self._result = {
                "id": identity,
                "status": "running",
                "source_sha256": digest,
                "nodes": [],
                "message": "Preparing proof steps",
            }
            self._worker = threading.Thread(
                target=self._work, args=(digest, identity), daemon=False
            )
            self._worker.start()
            return dict(self._result)

    def _work(self, digest: str, identity: str) -> None:
        def progress(message: str) -> None:
            with self._changed:
                self._result = {**self._result, "message": message}

        try:
            result = trace_file(
                self.path,
                expected_sha256=digest,
                timeout_ms=self._timeout_ms,
                cancel=self._cancel,
                progress=progress,
            )
        except Exception as error:
            result = {"status": "unavailable", "nodes": [], "message": str(error)}
        result = {**result, "id": identity, "source_sha256": digest}
        finished = result.get("status") in ("ready", "partial")
        with self._changed:
            cancelled = self._cancel.is_set()
            if finished and not cancelled:
                self._result = {
                    "id": identity,
                    "source_sha256": digest,
                    "status": "saving",
                    "nodes": [],
                    "message": "Saving proof observation",
                }
        if finished and not cancelled:
            try:
                self._protect_recording()
                created = save_observation(self.path, result)
                result = {**result, "saved": True, "created": created}
            except (OSError, ValueError, TypeError) as error:
                result = {**result, "save_error": str(error)[:500]}
        with self._changed:
            if not finished:
                cancelled = self._cancel.is_set()
            self._result = result
            if cancelled:
                self._result.update(
                    status="cancelled", nodes=[], message="Proof observation cancelled."
                )

            self._changed.notify_all()

    def cancel(self) -> str:
        """Report whether recording, comparison or no active work was stopped."""
        with self._changed:
            status = self._result.get("status", "idle")
            if status == "running":
                self._cancel.set()
                answer = "cancelling"
            elif status in ("ready", "partial"):
                answer = "comparison_stopped"
            else:
                answer = status
            self._freshness_cancel.set()
            self._changed.notify_all()
            self._freshness_result = None
            return answer

    def close(self) -> None:
        """Cancel the process before deleting its private snapshot."""
        with self._changed:
            self._closed = True
            self._cancel.set()
            self._freshness_cancel.set()
            self._changed.notify_all()
            worker = self._worker
            freshness_worker = self._freshness_worker
        deadline = time.monotonic() + 55
        for active in (worker, freshness_worker):
            if active is not None:
                active.join(timeout=max(0, deadline - time.monotonic()))
