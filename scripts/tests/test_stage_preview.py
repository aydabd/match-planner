import importlib.util
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location(
    "stage_preview", Path(__file__).resolve().parents[1] / "stage-preview.py"
)
stage_preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage_preview)


class PreviewTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.site = self.root / "site"
        self.site.mkdir()
        self.archive = self.root / "preview.zip"
        self.pulls = self.site / "pulls"
        (self.site / "index.html").write_text("production")
        (self.site / "sw.js").write_text("worker")

    def write_zip(self, entries):
        with ZipFile(self.archive, "w") as archive:
            for name, body in entries.items():
                archive.writestr(name, body)

    def test_commits_are_immutable_and_close_does_not_remove_other_prs(self):
        self.write_zip({"index.html": "first"})
        stage_preview.stage(self.site, "12", "a" * 40, self.archive)
        self.write_zip({"index.html": "second"})
        stage_preview.stage(self.site, "12", "a" * 40, self.archive)
        stage_preview.stage(self.site, "12", "b" * 40, self.archive)
        stage_preview.stage(self.site, "13", "b" * 40, self.archive)
        self.assertEqual((self.pulls / "12" / "commits" / ("sha-" + "a" * 40) / "index.html").read_text(), "first")
        self.assertEqual((self.pulls / "12" / "commits" / ("sha-" + "b" * 40) / "index.html").read_text(), "second")
        stage_preview.stage(self.site, "12", None, None)
        self.assertEqual((self.site / "index.html").read_text(), "production")
        self.assertEqual((self.site / "sw.js").read_text(), "worker")
        self.assertFalse((self.pulls / "12").exists())
        self.assertTrue((self.pulls / "13" / "commits" / ("sha-" + "b" * 40) / "index.html").exists())

    def test_invalid_archive_never_creates_a_live_preview(self):
        for name in ("../outside", ".git/config", "sw.js"):
            with self.subTest(name=name):
                self.write_zip({"index.html": "preview", name: "invalid"})
                with self.assertRaises(ValueError):
                    stage_preview.stage(self.site, "12", "a" * 40, self.archive)
                self.assertFalse((self.pulls / "12").exists())

    def test_bad_pr_number_is_never_used_for_cleanup(self):
        with self.assertRaises(ValueError):
            stage_preview.stage(self.site, "../site", None, None)


class ReleaseTest(unittest.TestCase):
    setUp = PreviewTest.setUp
    write_zip = PreviewTest.write_zip
    def test_release_preserves_previews_and_refuses_regression(self):
        state = self.root / "state"
        state.mkdir()
        self.write_zip({"index.html": "v1", "sw.js": "worker"})
        stage_preview.stage_release(state, "1.0.0", "a" * 40, self.archive)
        self.write_zip({"index.html": "preview"})
        stage_preview.stage(state / "site", "12", "b" * 40, self.archive)
        self.write_zip({"index.html": "v2", "sw.js": "worker2"})
        stage_preview.stage_release(state, "1.1.0", "c" * 40, self.archive)
        self.assertEqual((state / "site/index.html").read_text(), "v2")
        self.assertEqual((state / "site/pulls/12/commits" / ("sha-" + "b" * 40) / "index.html").read_text(), "preview")
        stage_preview.stage_release(state, "1.0.0", "a" * 40, self.archive)
        self.assertEqual((state / "site/index.html").read_text(), "v2")

    def test_release_rejects_reserved_preview_path(self):
        state = self.root / "state"
        state.mkdir()
        self.write_zip({"index.html": "bad", "sw.js": "worker", "pulls/12/index.html": "bad"})
        with self.assertRaisesRegex(ValueError, "Reserved artifact path"):
            stage_preview.stage_release(state, "1.0.0", "a" * 40, self.archive)
        self.assertFalse((state / "site").exists())

    def test_preview_requires_production(self):
        self.write_zip({"index.html": "preview"})
        with self.assertRaises(ValueError):
            stage_preview.stage(self.root / "missing", "12", "a" * 40, self.archive)


if __name__ == "__main__":
    unittest.main()
