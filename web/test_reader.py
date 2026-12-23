"""Contract tests for the local web reader."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from reader import build


class ReaderTests(unittest.TestCase):
    """Keep local export inert and source-bound."""

    def test_recorded_only(self) -> None:
        """A missing recording never launches a proof or a drawing provider."""
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "Example.lean"
            source.write_text(
                "/-!\n# </script><script>alert(1)</script>\n-/\n"
                "theorem a : True := by trivial\n"
            )
            target = Path(folder) / "reader"
            with patch("subprocess.Popen", side_effect=AssertionError), patch(
                "reader.SavedNotebook.draw_view", side_effect=AssertionError
            ):
                build(source, target)
            page = (target / "index.html").read_text()
            self.assertNotIn("<script>alert(1)", page)
            self.assertNotIn("fonts.googleapis", page)
            self.assertLess(page.index("./app.css"), page.index("./reader.css"))
            data = json.loads(page.split('id="revision">')[1].split("</script>")[0])
            self.assertTrue(data["snapshot"]["preview"]["recorded"])
            self.assertNotIn(folder, page)
            self.assertIsNone(data["trace"])
            with self.assertRaises(FileExistsError):
                build(source, target)

    def test_mismatch(self) -> None:
        """Reject a recording if the file changed during export."""
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "Example.lean"
            source.write_text("theorem a : True := by trivial\n")
            with patch(
                "reader.load_observation", return_value={"nodes": ["stale"]}
            ), patch(
                "reader.validate_observation",
                return_value={"source_sha256": "0" * 64, "nodes": ["stale"]},
            ):
                build(source, Path(folder) / "reader")
            self.assertNotIn(
                '"nodes": ["stale"]', (Path(folder) / "reader/index.html").read_text()
            )

    def test_unsupported_renderer(self) -> None:
        """Refuse an incompatible renderer before adding the saved source."""
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "Example.lean"
            source.write_text("theorem a : True := by trivial\n")
            with patch("reader.export_renderer", return_value={"apiVersion": 3}):
                with self.assertRaisesRegex(ValueError, "renderer API"):
                    build(source, Path(folder) / "reader")

    def test_interval(self) -> None:
        """Replay the desktop example and reject the trace after a source edit."""
        fixture = Path(__file__).parent / "examples/interval/Interval.lean"
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "reader"
            build(fixture, target)
            page = (target / "index.html").read_text()
            data = json.loads(page.split('id="revision">')[1].split("</script>")[0])
            claims = data["snapshot"]["project_claims"]
            self.assertEqual(len(claims), 4)
            self.assertTrue(
                all(c["current"] and c["status"] == "checked" for c in claims)
            )
            self.assertEqual(claims[-1]["uses"][0]["name"], "midpoint_step")
            trace = data["trace"]
            self.assertEqual(trace["freshness"]["status"], "recorded")
            self.assertEqual(
                trace["environment"]["toolchain"], "leanprover/lean4:v4.36.0"
            )
            self.assertEqual(trace["source_sha256"], data["snapshot"]["sha256"])
            self.assertNotEqual(trace["id"], trace["source_sha256"])
            self.assertEqual(len(trace["nodes"]), 15)
            changed = Path(folder) / fixture.name
            changed.write_text(fixture.read_text() + "\n-- a new edit\n")
            suffix = ".glitnir-observations.json"
            changed.with_suffix(suffix).write_bytes(
                fixture.with_suffix(suffix).read_bytes()
            )
            build(changed, Path(folder) / "changed")
            page = (Path(folder) / "changed/index.html").read_text()
            self.assertIsNone(
                json.loads(page.split('id="revision">')[1].split("</script>")[0])[
                    "trace"
                ]
            )

    def test_share(self) -> None:
        """The server shell must never contain a local notebook."""
        from reader import revision, shell

        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "reader"
            shell(target)
            page = (target / "index.html").read_text()
            self.assertIn('id="revision">__GLITNIR_REVISION__</script>', page)
            self.assertNotIn("midpoint_step", page)
            source = Path(__file__).parent / "examples/interval/Interval.lean"
            self.assertTrue(revision(source)["snapshot"]["preview"]["recorded"])

    def test_sibling_privacy(self) -> None:
        """A sibling file must not affect the shared revision."""
        from reader import revision

        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "Example.lean"
            source.write_text("theorem a : True := by trivial\n")
            before = revision(source)
            (source.parent / "Secret.lean").write_text("-- private")
            self.assertEqual(revision(source), before)
