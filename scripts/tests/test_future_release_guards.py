import json
import os
import subprocess
import textwrap
import tempfile
import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github/workflows"


def inline_guard(workflow, marker):
    source = (WORKFLOWS / workflow).read_text()
    begin = f"# BEGIN {marker}\n"
    end = f"# END {marker}\n"
    if begin not in source or end not in source:
        raise AssertionError(f"Missing guard: {marker}")
    return textwrap.dedent(source.split(begin, 1)[1].split(end, 1)[0])


def execute(script, **values):
    return subprocess.run(
        ["bash", "-eu", "-c", script],
        env={**os.environ, **values},
        capture_output=True,
        check=False,
    ).returncode


class FutureReleaseGuardTest(unittest.TestCase):
    def test_future_branch_cannot_enter_main(self):
        guard = inline_guard("ci.yml", "FUTURE BRANCH GUARD")
        for source, base, expected in (
            ("future/compatibility", "main", 1),
            ("Future/compatibility", "main", 1),
            ("future/test-preview", "main", 1),
            ("future/compatibility", "future/next", 0),
            ("feat/match", "main", 0),
            ("refactor/future-guard", "main", 0),
            ("", "main", 1),
            ("feat/match", "", 1),
        ):
            with self.subTest(source=source, base=base):
                self.assertEqual(execute(guard, SOURCE_BRANCH=source, BASE_BRANCH=base), expected)

    def test_release_plan_accepts_only_stable_versions(self):
        guard = inline_guard("release.yml", "STABLE VERSION GUARD")
        for version in ("0.28.0", "1.0.0", "12.34.56"):
            with self.subTest(version=version):
                self.assertEqual(execute(guard, version=version), 0)
        for version in ("", "v1.0.0", "1.0", "1.0.0-rc.1", "1.0.0+build", "01.0.0", "1.0.0\nrelease=true"):
            with self.subTest(version=version):
                self.assertNotEqual(execute(guard, version=version), 0)
        release = (WORKFLOWS / "release.yml").read_text()
        self.assertIn("branches: [main]", release)
        self.assertLess(release.index("# END STABLE VERSION GUARD"), release.index('echo "version=$version"'))
        self.assertLess(release.index("# END STABLE VERSION GUARD"), release.index("git ls-remote --tags"))

    def test_raw_package_version_is_not_normalized_by_shell_substitution(self):
        release = (WORKFLOWS / "release.yml").read_text()
        extraction = next(line.strip() for line in release.splitlines() if line.strip().startswith("version=$(node "))
        guard = inline_guard("release.yml", "STABLE VERSION GUARD")
        script = extraction + "\n" + guard
        with tempfile.TemporaryDirectory() as directory:
            for version, valid in (("1.2.3", True), ("1.2.3\n", False), ("1.2.3 ", False), (123, False), (None, False)):
                with self.subTest(version=version):
                    (Path(directory) / "package.json").write_text(json.dumps({"version": version}))
                    result = subprocess.run(
                        ["bash", "-eu", "-c", script],
                        cwd=directory, capture_output=True, check=False,
                    )
                    self.assertEqual(result.returncode == 0, valid)

    def test_future_previews_cannot_reach_privileged_publisher(self):
        build = (WORKFLOWS / "preview-build.yml").read_text()
        publish = (WORKFLOWS / "pr-preview.yml").read_text()
        self.assertIn("branches: [main]", build)
        self.assertIn("!startsWith(github.head_ref, 'future/')", build)
        self.assertIn("!startsWith(github.event.pull_request.head.ref, 'future/')", publish)
        self.assertIn("!startsWith(github.event.workflow_run.head_branch, 'future/')", publish)
        self.assertIn("github.event.workflow_run.head_branch != ''", publish)
        self.assertIn("github.event.workflow_run.path == '.github/workflows/preview-build.yml'", publish)
        self.assertLess(publish.index("!startsWith(github.event.workflow_run.head_branch"), publish.index("pages: write"))

    def test_future_guard_is_in_required_check_before_checkout(self):
        workflow = (WORKFLOWS / "ci.yml").read_text()
        self.assertLess(workflow.index("name: Check"), workflow.index("# BEGIN FUTURE BRANCH GUARD"))
        self.assertLess(workflow.index("# END FUTURE BRANCH GUARD"), workflow.index("uses: actions/checkout"))
        self.assertIn("SOURCE_BRANCH: ${{ github.head_ref }}", workflow)
        self.assertIn("BASE_BRANCH: ${{ github.base_ref }}", workflow)
