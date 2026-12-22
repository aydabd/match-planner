"""Exercise the shared publisher against a real local git remote, not GitHub."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

REPO = Path(__file__).resolve().parents[2]
REMOTE = "example/match-planner"


class PublisherTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.remote = self.root / "remote.git"
        self.git("init", "--bare", str(self.remote))
        self.source = self.root / "source"
        self.git("init", "-b", "main", str(self.source))
        self.git("-C", str(self.source), "commit", "--allow-empty", "-m", "release")
        self.sha = self.git("-C", str(self.source), "rev-parse", "HEAD").strip()
        self.git("-C", str(self.source), "tag", "matchplanner-v1.0.0")
        self.git("-C", str(self.source), "push", str(self.remote), "main", "--tags")
        self.bin = self.root / "bin"
        self.bin.mkdir()
        gh = self.bin / "gh"
        gh.write_text('''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
if args[:2] == ["auth", "setup-git"]: sys.exit(0)
assert args[0] == "api", args
url = args[2] if args[1] == "--paginate" else args[1]
if "/actions/runs/" in url:
    if args[-1].endswith("| .name"): print(f"preview-{os.environ['TEST_NUMBER']}-{os.environ['RUN_SHA']}")
    else: print("1")
elif "/actions/artifacts/1/zip" in url: sys.stdout.buffer.write(Path(os.environ["TEST_ARCHIVE"]).read_bytes())
elif "/pulls?" in url:
    for number in json.loads(os.environ["TEST_OPEN"]): print(number)
elif "/pulls/" in url:
    number = int(url.split("/")[-1])
    repo = {"full_name": os.environ["GITHUB_REPOSITORY"]}
    print(json.dumps({"state": "open" if number in json.loads(os.environ["TEST_OPEN"]) else "closed", "base": {"repo": repo, "ref": "main"}, "head": {"repo": repo, "ref": f"feature-{number}"}}))
else: raise AssertionError(args)
''')
        gh.chmod(0o755)
        self.counter = 0

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Test", "-c", "user.email=test@example.test", *args],
            text=True, stderr=subprocess.PIPE,
        )

    def publish(self, operation, *, number=12, sha=None, open_prs=(12, 13), ok=True):
        self.counter += 1
        temp = self.root / f"run-{self.counter}"
        temp.mkdir()
        output = temp / "output"
        output.touch()
        archive = temp / "artifact.zip"
        with ZipFile(archive, "w") as zipped:
            zipped.writestr("index.html", operation + (sha or self.sha))
            if operation == "release":
                zipped.writestr("sw.js", "worker")
        env = os.environ | {
            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": f"url.{self.remote.as_uri()}.insteadOf",
            "GIT_CONFIG_VALUE_0": f"https://github.com/{REMOTE}.git",
            "GITHUB_REPOSITORY": REMOTE,
            "GITHUB_EVENT_NAME": "push" if operation in ("release", "recover") else "workflow_run",
            "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": self.sha,
            "GITHUB_RUN_ID": "42", "RUN_ID": "42", "RUN_SHA": sha or self.sha,
            "PR_NUMBER": "" if operation == "preview" else str(number), "RELEASE_VERSION": "1.0.0", "OPERATION": operation,
            "DEFAULT_BRANCH": "main", "RUNNER_TEMP": str(temp),
            "GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": str(temp / "summary"),
            "TEST_OPEN": json.dumps(open_prs), "TEST_ARCHIVE": str(archive),
            "TEST_NUMBER": str(number), "HEAD_BRANCH": f"feature-{number}",
        }
        result = subprocess.run(["bash", "scripts/publish-pages.sh"], cwd=REPO,
                                env=env, text=True, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr + result.stdout)
        return output.read_text()

    def content(self, path):
        return self.git("--git-dir", str(self.remote), "show", f"pages-state:{path}")

    def test_recover_exact_pending_tagged_release_without_rebuild(self):
        self.assertIn("release=true", self.publish("release"))
        original = self.content("site/index.html")
        release_sha = self.sha
        self.git("-C", str(self.source), "commit", "--allow-empty", "-m", "recovery workflow fix")
        self.sha = self.git("-C", str(self.source), "rev-parse", "HEAD").strip()
        self.git("-C", str(self.source), "push", str(self.remote), "main")
        self.assertNotEqual(self.sha, release_sha)
        self.assertIn("release=true", self.publish("recover"))
        self.assertEqual(json.loads(self.content("release.json"))["commit"], release_sha)
        self.assertEqual(self.content("site/index.html"), original)
        self.assertFalse(json.loads(self.content("release.json"))["published"])

    def test_seed_release_then_publish_and_cleanup(self):
        self.assertEqual(self.publish("preview", sha="a" * 40), "")
        self.assertIn("release=true", self.publish("release"))
        self.assertFalse(json.loads(self.content("release.json"))["published"])
        self.publish("preview", sha="a" * 40, ok=False)
        # Emulate confirmation after the Pages deploy step succeeds.
        checkout = self.root / "confirm"
        self.git("clone", "-b", "pages-state", str(self.remote), str(checkout))
        marker = checkout / "release.json"
        marker.write_text(json.dumps(json.loads(marker.read_text()) | {"published": True}))
        self.git("-C", str(checkout), "add", "release.json")
        self.git("-C", str(checkout), "commit", "-m", "confirm release")
        self.git("-C", str(checkout), "push", "origin", "pages-state")
        production = self.content("site/index.html")
        self.assertIn("preview=true", self.publish("preview", sha="a" * 40))
        self.assertIn("preview=true", self.publish("preview", number=13, sha="b" * 40))
        self.assertEqual(self.content("site/index.html"), production)
        self.assertIn("deploy=true", self.publish("cleanup", open_prs=(13,)))
        # Delayed build completion for the closed PR must not restore it.
        self.publish("preview", sha="a" * 40, open_prs=(13,))
        paths = self.git("--git-dir", str(self.remote), "ls-tree", "-r", "--name-only", "pages-state")
        self.assertNotIn("site/pulls/12/", paths)
        self.assertIn("site/pulls/13/", paths)
        self.assertEqual(self.content("site/index.html"), production)


if __name__ == "__main__":
    unittest.main()
