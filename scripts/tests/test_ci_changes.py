import copy
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import ci_changes


def release_documents(version):
    return {
        "package.json": {"version": version, "scripts": {"test": "test"}},
        "package-lock.json": {
            "version": version,
            "packages": {"": {"version": version}, "node_modules/example": {"version": "1.0.0"}},
        },
        ".release-please-manifest.json": {".": version},
    }


class RoutingTest(unittest.TestCase):
    def setUp(self):
        self.before = release_documents("0.28.0")
        self.after = release_documents("0.29.0")
        self.paths = set(self.before) | {"CHANGELOG.md"}

    def read(self, path, after):
        return copy.deepcopy((self.after if after else self.before)[path])

    def test_only_exact_documentation_paths_skip(self):
        self.assertFalse(ci_changes.requires_e2e({"README.md", "e2e/README.md"}, False, self.read))
        for path in ("LICENSE", "src/unexpected.md", "tests/support/matchFiles.ts",
                     ".github/workflows/ci.yml", "scripts/ci_changes.py", "future.config",
                     "public/a\nREADME.md", "tests/scheduler.test.ts"):
            with self.subTest(path=path):
                self.assertTrue(ci_changes.requires_e2e({path}, False, self.read))
        self.assertTrue(ci_changes.requires_e2e(set(), False, self.read))

    def test_genuine_release_can_skip_only_version_metadata(self):
        self.assertFalse(ci_changes.requires_e2e(self.paths, True, self.read))
        self.assertTrue(ci_changes.requires_e2e(self.paths, False, self.read))
        self.assertTrue(ci_changes.requires_e2e(self.paths | {"src/core/clock.ts"}, True, self.read))
        self.assertTrue(ci_changes.requires_e2e(self.paths - {"package-lock.json"}, True, self.read))

    def test_release_with_changed_scripts_dependencies_or_inconsistent_versions_runs(self):
        self.after["package.json"]["scripts"]["test"] = "evil"
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))
        self.after = release_documents("0.29.0")
        self.after["package-lock.json"]["packages"]["node_modules/example"]["version"] = "2.0.0"
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))
        self.after = release_documents("0.29.0")
        self.after[".release-please-manifest.json"]["."] = "0.30.0"
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))
        self.after = release_documents("0.28.0")
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))

    def test_missing_or_invalid_release_documents_run_e2e(self):
        del self.after["package.json"]["version"]
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))
        self.after = release_documents("0.29.0")
        self.after["package-lock.json"] = []
        self.assertTrue(ci_changes.requires_e2e(self.paths, True, self.read))

    def test_git_rename_preserves_both_paths_and_failure_never_returns_skip(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            def git(*args):
                return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.DEVNULL).decode().strip()
            git("init", "-q")
            git("config", "user.email", "test@example.invalid")
            git("config", "user.name", "CI fixture")
            (repo / "source.ts").write_text("code")
            git("add", ".")
            git("commit", "-qm", "base")
            base = git("rev-parse", "HEAD")
            git("mv", "source.ts", "README.md")
            git("commit", "-qm", "rename")
            head = git("rev-parse", "HEAD")
            common, paths = ci_changes.changed_paths(repo, base, head)
            self.assertEqual(common, base)
            self.assertEqual(paths, {"README.md", "source.ts"})
            self.assertTrue(ci_changes.requires_e2e(paths, False, self.read))
            with self.assertRaises(subprocess.CalledProcessError):
                ci_changes.changed_paths(repo, "invalid", head)
