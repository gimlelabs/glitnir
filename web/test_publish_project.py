"""Portable project pages must remain source-bound, inert and local."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from glitnir.lean.project_inspection import TOOLCHAIN
from publish_project import publish


class PublicationTests(unittest.TestCase):
    """Build from an exported revision without changing trust or project files."""

    def setUp(self) -> None:
        """Prepare two modules in a temporary directory."""
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name).resolve()
        self.source = self.root / "private.json"
        self.dest = self.root / "preview"
        self.config = {
            "lean-toolchain": TOOLCHAIN + "\n",
            "lakefile.toml": 'name="demo"\n[[lean_lib]]\nname="Demo"\n',
            "lake-manifest.json": '{"packages":[]}',
        }
        self.modules = []
        for path, code in [
            ("Demo/A.lean", "/-!\n# First\n-/\ntheorem a : True := by trivial\n"),
            ("Demo.lean", "import Demo.A\ntheorem b : True := by exact a\n"),
        ]:
            self.modules.append(
                {
                    "path": path,
                    "source": code,
                    "digest": hashlib.sha256(code.encode()).hexdigest(),
                }
            )

    def save(self) -> None:
        """Write an exact source-bound test export."""
        source = json.dumps(
            {
                "config": self.config,
                "files": self.modules,
                "title": "<script>unsafe()</script>",
            }
        )
        version = hashlib.sha256(source.encode()).hexdigest()
        bundle = {
            "format": "glitnir.replay/v1",
            "source": source,
            "version": version,
            "evidence": {"version": version, "checks": []},
        }
        self.source.write_text(json.dumps(bundle))

    def test_build(self) -> None:
        """Use one canonical reader and preserve all downloads byte for byte."""
        self.save()
        with patch("subprocess.Popen", side_effect=AssertionError), patch(
            "reader.SavedNotebook.draw_view", side_effect=AssertionError
        ):
            publish(self.source, self.dest)
        self.assertEqual(self.dest.stat().st_mode & 0o077, 0)
        index = (self.dest / "index.html").read_text()
        self.assertNotIn("<script>", index)
        self.assertIn("historical", index)
        self.assertIn("project.zip", index)
        self.assertIn("revision.json", index)
        self.assertEqual(
            self.source.read_bytes(), (self.dest / "revision.json").read_bytes()
        )
        with ZipFile(self.dest / "project.zip") as archive:
            for path, contents in self.config.items():
                self.assertEqual(archive.read(path), contents.encode())
            for i, module in enumerate(self.modules):
                self.assertEqual(
                    archive.read(module["path"]), module["source"].encode()
                )
                page = (self.dest / f"reader/module-{i}.html").read_text()
                self.assertIn(f"reader/module-{i}.html", index)
                self.assertIn(module["digest"], page)
                self.assertNotIn(str(self.root), page)
                self.assertIn("./bridge.js", page)
                self.assertNotIn("fonts.googleapis", page)
        with self.assertRaises(FileExistsError):
            publish(self.source, self.dest)

    def test_reject_unsafe_paths(self) -> None:
        """Reject unsafe module names before creating the destination."""
        for path in [
            "../A.lean",
            "/tmp/A.lean",
            "Demo/../B.lean",
            "Demo\\B.lean",
            "Demo.lean",
            "demo.lean",
            "Demo/CON.lean",
        ]:
            with self.subTest(path=path):
                self.modules[0]["path"] = path
                self.save()
                with self.assertRaises(ValueError):
                    publish(self.source, self.dest)
                self.assertFalse(self.dest.exists())

    def test_reject_links(self) -> None:
        """Reject symlinked source and output paths."""
        self.save()
        link = self.root / "link"
        link.symlink_to(self.source)
        with self.assertRaises((ValueError, OSError)):
            publish(link, self.dest)
        link = self.root / "folder"
        link.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises((ValueError, OSError)):
            publish(self.source, link / "preview")
        self.assertFalse(self.dest.exists())

    def test_mismatch_and_config(self) -> None:
        """Reject altered modules and unsupported builds."""
        for key in ["version", "source", "format", "evidence"]:
            self.save()
            data = json.loads(self.source.read_text())
            data[key] = "forged"
            self.source.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                publish(self.source, self.dest)
        for key, value in [
            ("lakefile.lean", "#eval 1"),
            ("lakefile.toml", 'name="demo"\n[[require]]\nname="dependency"'),
            ("lake-manifest.json", '{"packages":[{"path":"../other"}]}'),
            ("lean-toolchain", "untrusted"),
        ]:
            with patch.dict(self.config, {key: value}):
                self.save()
                with self.assertRaises(ValueError):
                    publish(self.source, self.dest)
        self.modules[0]["digest"] = "0" * 64
        self.save()
        with self.assertRaises(ValueError):
            publish(self.source, self.dest)
        self.assertFalse(self.dest.exists())


class ReplayTests(unittest.TestCase):
    """Saved evidence cannot substitute for fresh kernel checks."""

    def test_offline_replay(self) -> None:
        """Bind every module and claim to the complete exported source."""
        from replay_project import replay

        code = "theorem demo : True := by trivial\n"
        digest = hashlib.sha256(code.encode()).hexdigest()
        claim = {"name": "demo", "start": 1, "end": 1, "canonical": "c" * 64}
        module = {
            "path": "Demo.lean",
            "source": code,
            "digest": digest,
            "claims": [claim],
        }
        source = json.dumps(
            {
                "title": "Example",
                "files": [module],
                "config": {
                    "lean-toolchain": TOOLCHAIN,
                    "lake-manifest.json": '{"packages":[]}',
                    "lakefile.toml": 'name="demo"\n[[lean_lib]]\nname="Demo"',
                },
            }
        )
        version = hashlib.sha256(source.encode()).hexdigest()
        receipt = {"version": version, "checks": [{"verdict": "checked"}]}
        bundle = {
            "format": "glitnir.replay/v1",
            "version": version,
            "source": source,
            "evidence": receipt,
        }
        checked = {
            "status": "checked",
            "name": "demo",
            "start_line": 1,
            "end_line": 1,
            "canonical_type_sha256": claim["canonical"],
            "axioms": [],
        }
        result = {
            "source_sha256": digest,
            "status": "checked_snapshot",
            "toolchain": TOOLCHAIN,
            "module": "Demo",
            "theorems": [checked],
        }
        with tempfile.TemporaryDirectory() as directory, patch(
            "replay_project.check_library"
        ) as run:
            file = Path(directory).resolve() / "revision.json"
            file.write_text(json.dumps(bundle))
            run.return_value = {"Demo.lean": result}
            self.assertEqual(
                replay(file),
                {"version": version, "modules": 1, "claims": 1, "axioms": []},
            )
            run.assert_called_once_with("demo", {"Demo.lean": code})
            for bad in [
                {},
                {"withheld": {"from_line": 2}},
                {"module": "Other"},
                {"source_sha256": "a" * 64},
                {"theorems": []},
                {"theorems": [checked, checked]},
                {"theorems": [dict(checked, axioms=[{"name": "sorryAx"}])]},
                {"theorems": [dict(checked, canonical_type_sha256="b" * 64)]},
                {"theorems": [dict(checked, status="admitted")]},
            ]:
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    run.return_value = {"Demo.lean": result | bad} if bad else {}
                    replay(file)
            bundle["version"] = "0" * 64
            file.write_text(json.dumps(bundle))
            run.reset_mock()
            with self.assertRaises(ValueError):
                replay(file)
            run.assert_not_called()
