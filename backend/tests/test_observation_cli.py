"""Read-only, bounded machine access to saved proof observations."""

import hashlib
import json
from pathlib import Path

import pytest

from glitnir.lean.proof_trace import producer_identity
from glitnir.notebook.proof_observations import (
    foreign_recorder,
    observation_path,
    save_observation,
)
from glitnir.service import cli

#: What the report says of an intact observation from another recorder contract.
RECORDER_CHANGED = {"status": "stale", "message": "The proof recorder changed."}
#: What the report says of a sidecar this reader cannot trust.
INVALID = {"status": "unavailable", "message": "Saved proof observation is invalid."}


def _saved_source(tmp_path: Path) -> Path:
    """Write one source and its display-only observation sidecar."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by\n  trivial\n")
    start = source.read_bytes().index(b"trivial")
    save_observation(
        source,
        {
            "id": "a" * 32,
            "status": "ready",
            "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "nodes": [
                {
                    "start": start,
                    "end": start + 7,
                    "parent": None,
                    "before": ["⊢ True"],
                    "after": [],
                    "declaration": "t",
                    "kind": "tactic",
                }
            ],
            "explanations": [],
            "errors": [],
            "warnings": [],
            "producer": producer_identity(),
            "environment": {
                "kind": "read_only_live_dependencies",
                "toolchain": "leanprover/lean4:v4.36.0",
            },
        },
    )
    return source


def test_observation_cli_returns_validated_goals_and_freshness(
    tmp_path, monkeypatch, capsys
):
    """A consumer gets the versioned observation without another Lean run."""
    source = _saved_source(tmp_path)
    calls = []
    monkeypatch.setattr(
        cli,
        "trace_freshness",
        lambda path, trace: calls.append((path, trace)) or {"status": "matched"},
        raising=False,
    )
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["format"] == "glitnir.proof-observation-report/v1"
    assert report["freshness"]["status"] == "matched"
    assert report["observation"]["nodes"][0]["text"] == "trivial"
    assert report["observation"]["created"]
    assert len(calls) == 1
    assert calls[0][0] == source


def test_observation_cli_hides_stale_and_invalid_saved_goals(
    tmp_path, monkeypatch, capsys
):
    """Neither a source mismatch nor malformed sidecar exports old goal text."""
    source = _saved_source(tmp_path)
    monkeypatch.setattr(
        cli,
        "trace_freshness",
        lambda *_args: (_ for _ in ()).throw(AssertionError("unexpected comparison")),
        raising=False,
    )
    source.write_text("theorem t : True := by\n  exact True.intro\n")
    assert cli.main(["observation", str(source)]) == 0
    stale = json.loads(capsys.readouterr().out)
    assert stale["freshness"]["status"] == "stale"
    assert stale["observation"] is None

    source.write_text("theorem t : True := by\n  trivial\n")
    observation_path(source).write_text('{"format":"wrong"}')
    assert cli.main(["observation", str(source)]) == 0
    invalid = json.loads(capsys.readouterr().out)
    assert invalid["freshness"]["status"] == "unavailable"
    assert invalid["observation"] is None


def test_observation_cli_reports_missing_record_without_creating_one(tmp_path, capsys):
    """The read command never starts Lean or writes a sidecar."""
    source = tmp_path / "A.lean"
    source.write_text("theorem t : True := by trivial\n")
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "absent"
    assert report["observation"] is None
    assert not observation_path(source).exists()


def test_observation_cli_distinguishes_missing_source_from_missing_record(
    tmp_path, capsys
):
    """A mistyped notebook path cannot be mistaken for an absent observation."""
    source = tmp_path / "A.lean"
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "unavailable"
    assert "source" in report["freshness"]["message"].lower()
    assert report["observation"] is None

    source = _saved_source(tmp_path)
    source.unlink()
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "unavailable"
    assert "source" in report["freshness"]["message"].lower()
    assert report["observation"] is None


@pytest.mark.parametrize("freshness_status", ["matched", "unavailable"])
def test_observation_cli_rechecks_source_after_input_comparison(
    tmp_path, monkeypatch, capsys, freshness_status
):
    """A source changed during comparison cannot release old recorded goals."""
    source = _saved_source(tmp_path)

    def change_source(*_args):
        source.write_text("theorem t : True := by\n  exact True.intro\n")
        return {"status": freshness_status}

    monkeypatch.setattr(cli, "trace_freshness", change_source)
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "stale"
    assert report["observation"] is None


@pytest.mark.parametrize("mutation", ["remove", "invalid_utf8"])
def test_observation_cli_hides_goals_when_source_becomes_unreadable(
    tmp_path, monkeypatch, capsys, mutation
):
    """An unavailable input sample cannot release goals after losing source."""
    source = _saved_source(tmp_path)

    def change_source(*_args):
        if mutation == "remove":
            source.unlink()
        else:
            source.write_bytes(b"\xff")
        return {"status": "unavailable"}

    monkeypatch.setattr(cli, "trace_freshness", change_source)
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "unavailable"
    assert report["observation"] is None


def test_observation_cli_leaves_loose_source_and_sidecar_unchanged(tmp_path, capsys):
    """A report samples the loose file without editing its project files."""
    source = _saved_source(tmp_path)
    original_source = source.read_bytes()
    original_sidecar = observation_path(source).read_bytes()
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == "unverified"
    assert source.read_bytes() == original_source
    assert observation_path(source).read_bytes() == original_sidecar


@pytest.mark.parametrize(
    "status,exposes_goals",
    [("stale", False), ("unverified", True), ("unavailable", True)],
)
def test_observation_cli_distinguishes_stale_from_historical_inputs(
    tmp_path, monkeypatch, capsys, status, exposes_goals
):
    """Changed dependencies hide goals; unverified inputs keep a clear label."""
    source = _saved_source(tmp_path)
    monkeypatch.setattr(cli, "trace_freshness", lambda *_: {"status": status})
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"]["status"] == status
    assert (report["observation"] is not None) is exposes_goals


def _rewrite_sidecar(
    source: Path,
    producer: dict[str, object],
    *,
    envelope_format: str = "glitnir.proof-observations/v1",
    rehash: bool = True,
) -> None:
    """Edit the saved recorder tags, optionally keeping the digest stale."""
    path = observation_path(source)
    envelope = json.loads(path.read_text())
    envelope["format"] = envelope_format
    envelope["observation"]["producer"].update(producer)
    if rehash:
        envelope["observation_sha256"] = hashlib.sha256(
            json.dumps(
                envelope["observation"],
                sort_keys=True,
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
    path.write_text(json.dumps(envelope))


def _no_comparison(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fail if a report reaches the Lake/Lean input comparison."""
    monkeypatch.setattr(
        cli,
        "trace_freshness",
        lambda *_args: (_ for _ in ()).throw(AssertionError("unexpected comparison")),
    )


@pytest.mark.parametrize(
    "producer",
    [
        {"schema": "glitnir.proof-observation/v2"},
        {"payload": "glitnir.explanation/v2"},
        {"schema": "glitnir.proof-trace/v1", "payload": "glitnir.explain-steps/v3"},
    ],
)
def test_observation_cli_reports_another_recorder_contract_as_stale(
    tmp_path, monkeypatch, capsys, producer
):
    """An intact sidecar from a later recorder contract is historical, not invalid."""
    source = _saved_source(tmp_path)
    _rewrite_sidecar(source, producer)
    _no_comparison(monkeypatch)
    assert foreign_recorder(source) is True
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"] == RECORDER_CHANGED
    assert report["observation"] is None


@pytest.mark.parametrize(
    "producer,options",
    [
        ({"payload": "glitnir.explanation/v2"}, {"rehash": False}),
        (
            {"payload": "glitnir.explanation/v2"},
            {"envelope_format": "glitnir.proof-observations/v2"},
        ),
        ({"payload": "Glitnir.explanation/v2"}, {}),
        ({"payload": "glitnir.explanation/v2 "}, {}),
        ({"schema": None}, {}),
        ({"payload": ["glitnir.explanation/v2"]}, {}),
    ],
    ids=[
        "stale_digest",
        "unknown_format",
        "uppercase_tag",
        "trailing_space",
        "null_schema",
        "non_string_payload",
    ],
)
def test_observation_cli_keeps_an_untrusted_foreign_sidecar_invalid(
    tmp_path, monkeypatch, capsys, producer, options
):
    """A recorder change never excuses a damaged or unrecognised sidecar."""
    source = _saved_source(tmp_path)
    _rewrite_sidecar(source, producer, **options)
    _no_comparison(monkeypatch)
    assert foreign_recorder(source) is False
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"] == INVALID
    assert report["observation"] is None


def test_the_current_recorder_contract_is_not_foreign(tmp_path):
    """Neither a sidecar this reader loads nor a missing one is foreign."""
    source = _saved_source(tmp_path)
    assert foreign_recorder(source) is False
    observation_path(source).unlink()
    assert foreign_recorder(source) is False


@pytest.mark.parametrize("damage", ["extra_producer_key", "missing_created"])
def test_observation_cli_keeps_a_malformed_current_contract_sidecar_invalid(
    tmp_path, monkeypatch, capsys, damage
):
    """Today's recorder tags never turn an otherwise unloadable sidecar stale."""
    source = _saved_source(tmp_path)
    if damage == "extra_producer_key":
        _rewrite_sidecar(source, {"extra": "glitnir.explanation/v2"})
    else:
        path = observation_path(source)
        envelope = json.loads(path.read_text())
        del envelope["created"]
        path.write_text(json.dumps(envelope))
    _no_comparison(monkeypatch)
    producer = json.loads(observation_path(source).read_text())["observation"][
        "producer"
    ]
    assert (producer["schema"], producer["payload"]) == (
        producer_identity()["schema"],
        producer_identity()["payload"],
    )
    assert foreign_recorder(source) is False
    assert cli.main(["observation", str(source)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["freshness"] == INVALID
    assert report["observation"] is None
