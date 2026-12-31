"""Workers compile once per dependency identity across separate checkouts."""

import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from glitnir.lean import shared_build
from glitnir.lean.project_inspection import TOOLCHAIN


def test_parallel_builds_share_then_only_rebuild_affected_modules(
    tmp_path, shared_store, monkeypatch
):
    """Two build workers racing for the same graph divide the independent work."""
    root, key, _ = shared_store
    project = tmp_path / "first"
    project.mkdir()
    (project / "A.lean").write_text("a")
    (project / "B.lean").write_text("b")
    (project / "Main.lean").write_text("A B")
    (project / "lakefile.toml").write_text("name = 'project'")
    (project / "lake-manifest.json").write_text('{"packages":[]}')
    (project / "lean-toolchain").write_text(TOOLCHAIN)
    peer = shutil.copytree(project, tmp_path / "second")
    barrier = threading.Barrier(2)
    calls = []

    def fake(tool, src, out, file, *, deps):
        text = (src / file).read_text()
        if deps:
            return [Path(name + ".lean") for name in text.split() if name.isupper()]
        calls.append(file.name)
        if len(calls) <= 2:
            barrier.wait(timeout=5)
        (out / file.with_suffix(".olean")).write_text(text)
        return []

    monkeypatch.setattr(shared_build, "_lean", fake)
    monkeypatch.setattr(shared_build, "_toolchain", lambda: tmp_path / "tool")
    (tmp_path / "tool").mkdir()
    with ThreadPoolExecutor(2) as workers:
        results = list(
            workers.map(lambda p: shared_build.build(p, key, 1), [project, peer])
        )
    assert sorted(calls) == ["A.lean", "B.lean", "Main.lean"]
    assert all("built" in result.values() for result in results)
    barrier = threading.Barrier(1)
    calls.clear()
    (peer / "A.lean").write_text("changed")
    shared_build.build(peer, key, 2)
    assert calls == ["A.lean", "Main.lean"]
    calls.clear()
    shared_build.build(peer, None, 2)
    assert not calls
    (peer / "lake-manifest.json").write_text('{"packages":[]}')
    (peer / "lakefile.toml").write_text("name = 'renamed'")
    shared_build.build(peer, key, 1)
    assert len(calls) == 3
    (peer / "A.lean").write_text("A")
    with pytest.raises(ValueError):
        shared_build.build(peer, key, 1)


def test_non_import_input_rejected(tmp_path):
    """A module reading another source outside the DAG is not cacheable."""
    (tmp_path / "A.lean").write_text('def text := include_str "B.lean"')
    with pytest.raises(ValueError, match="import-only"):
        shared_build._inputs(tmp_path)


def test_live_restore_build_and_signed_imports(
    tmp_path, shared_store, fresh_replay_cache, project_toolchain, monkeypatch
):
    """Lake must accept the restored traces before Glitnir replays a new declaration."""
    import hashlib
    import subprocess

    from glitnir.lean import project_checking
    from glitnir.lean.project_inspection import TOOLCHAIN

    _, issuer, _ = shared_store
    source = tmp_path / "publisher"
    source.mkdir()
    (source / "Value.lean").write_text("def value := 5\n")
    (source / "Extra.lean").write_text("def extra := 6\n")
    (source / "Total.lean").write_text(
        "import Value\nimport Extra\ntheorem total : value + extra = 11 := by rfl\n"
    )
    (source / "lean-toolchain").write_text(TOOLCHAIN + "\n")
    (source / "lakefile.toml").write_text(
        'name = "total"\n[[lean_lib]]\n'
        'name = "Total"\nroots = ["Value","Extra","Total"]\n'
    )
    subprocess.run(
        [project_toolchain / "bin/lake", "update"], cwd=source, check=True, timeout=60
    )
    peer = shutil.copytree(source, tmp_path / "reader")
    assert set(shared_build.build(source, issuer, 2).values()) == {"built"}
    assert set(shared_build.build(peer, None, 2).values()) == {"reused"}

    def check(root):
        path = root / "Total.lean"
        result = project_checking.check_project(
            path, expected_sha256=hashlib.sha256(path.read_bytes()).hexdigest()
        )
        assert result["status"] == "checked_snapshot", result
        return result

    monkeypatch.setenv("GLITNIR_REPLAY_SIGNING_KEY", str(issuer))
    assert check(source)["replay"] == "full"
    monkeypatch.delenv("GLITNIR_REPLAY_SIGNING_KEY")
    with (peer / "Total.lean").open("a") as out:
        out.write("theorem nextValue : value = 5 := by rfl\n")
    result = check(peer)
    assert result["replay"] == "imports cached"
    assert result["theorems"][-1]["name"] == "nextValue"
    assert "replay_imports" not in result["stage_ms"]
    (peer / "Value.lean").write_text("def value := 4\n")
    with pytest.raises(ValueError, match="Total.lean"):
        shared_build.build(peer, issuer, 2)
    (peer / "Total.lean").write_text(
        "#lang lean4\nimport Value\ntheorem stale : value = 5 := rfl\n"
    )
    with pytest.raises(ValueError, match="import-only"):
        shared_build.build(peer, issuer, 2)


@pytest.mark.parametrize("prefix", ["#lang lean4\n", "#lang lean4\r\n"])
def test_language_header_cannot_hide_dependencies(tmp_path, prefix):
    """Lean src-deps ignores imports after a language header."""
    (tmp_path / "B.lean").write_text(prefix + "import A\ntheorem b : a = 3 := rfl\n")
    with pytest.raises(ValueError, match="import-only"):
        shared_build._inputs(tmp_path)


@pytest.mark.parametrize("pin", [None, "leanprover/lean4:v4.35.0"])
def test_preparation_refuses_wrong_toolchain(tmp_path, shared_store, pin):
    """Reject incompatible enrollment before compiling or installing outputs."""
    (tmp_path / "A.lean").write_text("def a := 3\n")
    (tmp_path / "lakefile.toml").write_text("name = 'project'")
    (tmp_path / "lake-manifest.json").write_text('{"packages":[]}')
    if pin:
        (tmp_path / "lean-toolchain").write_text(pin)
    with pytest.raises(ValueError, match="Lean"):
        shared_build.build(tmp_path, None, 1)
    assert not (tmp_path / ".lake/build").exists()


def test_plain_tree_refused_for_worker_preparation(tmp_path, shared_store):
    """Successful preparation must produce an enrollable Lake project."""
    (tmp_path / "A.lean").write_text("def a := 3\n")
    with pytest.raises(ValueError, match="Lake"):
        shared_build.build(tmp_path, None, 1)


def test_replay_publication_failure_is_visible(shared_store, monkeypatch, caplog):
    """An issuer must report failed publication without leaking key paths."""
    from glitnir.lean.shared_cache import SharedCache

    root, issuer, signers = shared_store
    cache = SharedCache(root, signers)
    key = "a" * 64
    monkeypatch.delenv("GLITNIR_REPLAY_SIGNING_KEY", raising=False)
    cache.record_replay(key)
    assert not caplog.records
    monkeypatch.setenv("GLITNIR_REPLAY_SIGNING_KEY", str(issuer.with_name("missing")))
    cache.record_replay(key)
    assert not cache.replayed(key)
    assert "Failed to publish shared replay receipt" in caplog.text
    assert str(issuer.parent) not in caplog.text
    caplog.clear()
    monkeypatch.setenv("GLITNIR_REPLAY_SIGNING_KEY", str(issuer))
    cache.record_replay(key)
    assert cache.replayed(key)
    assert not caplog.records


@pytest.mark.parametrize("name", ["GLITNIR_SHARED_CACHE", "GLITNIR_CACHE_SIGNERS"])
def test_incomplete_replay_issuer_configuration(
    shared_store, monkeypatch, caplog, name
):
    """Report partial issuer configuration even if private cache reuse is possible."""
    from glitnir.lean.shared_cache import SharedCache

    _, issuer, _ = shared_store
    monkeypatch.setenv(name, "relative")
    monkeypatch.delenv("GLITNIR_REPLAY_SIGNING_KEY", raising=False)
    assert SharedCache.configured() is None
    assert not caplog.records
    monkeypatch.setenv("GLITNIR_REPLAY_SIGNING_KEY", str(issuer))
    assert SharedCache.configured() is None
    assert "Shared replay issuer requires absolute paths" in caplog.text
    assert str(issuer) not in caplog.text
