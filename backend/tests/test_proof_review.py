"""Contract tests for isolated, complete proof observations."""

import hashlib

import pytest

from glitnir.service.proof_review import review


def test_review_refuses_stale_source(tmp_path):
    """A rejected request must never invoke Lean or edit the notebook."""
    source = tmp_path / "Test.lean"
    source.write_text("theorem t : True := by sorry")
    with pytest.raises(ValueError, match="changed"):
        review(source, "0" * 64, 0, "")
    assert source.read_text().endswith("sorry")


def test_review_refuses_outside_lines(tmp_path):
    """A trial can replace only an actual admission."""
    source = tmp_path / "Test.lean"
    source.write_text("theorem t : True := by\n  trivial")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    for line in [-1, 1, 2, 3]:
        with pytest.raises(ValueError, match="sorry"):
            review(source, digest, line, "  trivial")


def test_review_stages_without_saving(tmp_path, monkeypatch):
    """Keep canonical comparisons separate from source-bound saved keys."""
    from types import SimpleNamespace

    from glitnir.service import proof_review

    source = tmp_path / "Test.lean"
    source.write_text("theorem t : True := by\n  sorry\n")
    sha = hashlib.sha256(source.read_bytes()).hexdigest()

    def check(
        file, text, *, canonical, dependencies, observed_inputs, saved_sha256, **kwargs
    ):
        assert saved_sha256 == sha
        assert file.read_text().endswith("  sorry\n")
        observed_inputs(SimpleNamespace(environment_identity="inputs"))
        canonical["t"] = "unchanged"
        dependencies["t"] = ["sorryAx"] if "sorry" in text else []
        key = hashlib.sha256(text.encode()).hexdigest()
        return dict(
            source_sha256=key,
            environment_sha256=key,
            module="Test",
            toolchain="lean",
            resolution={},
            theorems=[
                dict(
                    name="t",
                    type="True",
                    proposition_sha256=key,
                    start_line=1,
                    end_line=2,
                    uses=[],
                    axioms=(
                        [{"name": "sorryAx", "module": "Init.Prelude"}]
                        if "sorry" in text
                        else []
                    ),
                    status="admitted" if "sorry" in text else "checked",
                )
            ],
        )

    monkeypatch.setattr(proof_review, "describe_project", lambda _: {"kind": "lake"})
    monkeypatch.setattr(proof_review, "_check_text", check)
    before = review(source, sha, 0, "")
    after = review(source, sha, 2, "  trivial")
    assert before["environment"] == after["environment"]
    assert before["claims"][0]["canonical"] == after["claims"][0]["canonical"]
    assert before["claims"][0]["key"] != after["claims"][0]["key"]
    assert after["claims"][0]["status"] == "checked"
    assert before["claims"][0]["dependencies"] == ["sorryAx"]
    assert before["claims"][0]["axioms"][0]["name"] == "sorryAx"
    assert source.read_text().endswith("  sorry\n")


def test_identity_refresh_never_compiles(tmp_path, monkeypatch):
    """Resnapshot the exact proposal, including its original file binding."""
    from contextlib import contextmanager
    from types import SimpleNamespace

    from glitnir.service import proof_review

    source = tmp_path / "Test.lean"
    source.write_text("theorem t : True := by\n  sorry\n")
    sha = hashlib.sha256(source.read_bytes()).hexdigest()

    @contextmanager
    def capture(file, text, *, saved_sha256, **kwargs):
        assert saved_sha256 == sha
        assert text.endswith("  trivial\n")
        yield None, SimpleNamespace(resolution={}, module="Test"), SimpleNamespace(
            identity="bound", snapshot=SimpleNamespace(environment_identity="inputs")
        )

    monkeypatch.setattr(proof_review, "describe_project", lambda _: {"kind": "lake"})
    monkeypatch.setattr(proof_review, "_frozen_text", capture)
    monkeypatch.setattr(proof_review, "_check_text", lambda *_a, **_kw: pytest.fail())
    result = review(source, sha, 2, "  trivial", identity_only=True)
    assert result["snapshot"] == "bound"
    assert "claims" not in result
    assert source.read_text().endswith("  sorry\n")
