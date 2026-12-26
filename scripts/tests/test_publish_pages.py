"""Exercise the shared publisher against a real local git remote, not GitHub."""

import json
import os
import shutil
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
if args[:2] == ["pr", "comment"]:
    with Path(os.environ["TEST_COMMENTS"]).open("a") as out:
        out.write(args[args.index("--body") + 1] + "\\n")
    sys.exit(0)
assert args[0] == "api", args
url = args[2] if args[1] == "--paginate" else args[1]
if url.endswith("/actions/runs/" + os.environ["RUN_ID"]):
    count = Path(os.environ["TEST_V1_RUN_COUNT"])
    current = int(count.read_text()) + 1 if count.exists() else 1
    count.write_text(str(current))
    attempt = 2 if current == int(os.environ["TEST_FAIL_V1_RECHECK"]) else 1
    number = int(os.environ["TEST_NUMBER"])
    repo = {"id": 123, "full_name": os.environ["GITHUB_REPOSITORY"]}
    base = {"repo": repo, "ref": "main", "sha": os.environ["GITHUB_SHA"]}
    head = {"repo": repo, "ref": f"feature-{number}", "sha": os.environ["RUN_SHA"]}
    print(json.dumps({"id": int(os.environ["RUN_ID"]), "run_attempt": attempt, "workflow_id": 464118794,
        "path": ".github/workflows/preview-build.yml", "event": "pull_request",
        "status": "completed", "conclusion": "success", "repository": repo, "head_repository": repo,
        "head_sha": head["sha"], "head_branch": head["ref"],
        "pull_requests": [{"id": number + 1000, "number": number, "base": base, "head": head}]}))
elif "/actions/runs/" in url:
    print("1")
elif "/actions/artifacts/1/zip" in url: sys.stdout.buffer.write(Path(os.environ["TEST_ARCHIVE"]).read_bytes())
elif "/pulls?" in url:
    for number in json.loads(os.environ["TEST_OPEN"]): print(number)
elif "/pulls/" in url:
    number = int(url.split("/")[-1])
    repo = {"id": 123, "full_name": os.environ["GITHUB_REPOSITORY"]}
    print(json.dumps({"id": number + 1000, "number": number,
        "state": "open" if number in json.loads(os.environ["TEST_OPEN"]) else "closed",
        "base": {"repo": repo, "ref": "main", "sha": os.environ["GITHUB_SHA"]},
        "head": {"repo": repo, "ref": f"feature-{number}", "sha": os.environ["RUN_SHA"]}}))
else: raise AssertionError(args)
''')
        gh.chmod(0o755)
        self.counter = 0
        actual_node = shutil.which("node")
        node = self.bin / "node"
        node.write_text(f"""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
if Path(sys.argv[1]).name != "prepare-preview-v2.ts":
    os.execv({actual_node!r}, [{actual_node!r}, *sys.argv[1:]])
if sys.argv[2] == "--recheck":
    assert len(sys.argv) == 12, sys.argv
    count = Path(os.environ["TEST_RECHECK_COUNT"])
    current = int(count.read_text()) + 1 if count.exists() else 1
    count.write_text(str(current))
    if current == int(os.environ["TEST_FAIL_RECHECK"]): sys.exit(1)
else:
    print(Path(os.environ["TEST_PREPARED"]).read_text())
""")
        node.chmod(0o755)
        curl = self.bin / "curl"
        curl.write_text("""#!/usr/bin/env python3
import os, subprocess, sys
url = sys.argv[-1]
prefix = "https://example.github.io/match-planner/"
assert url.startswith(prefix)
path = url[len(prefix):]
if os.environ.get("TEST_BAD_MARKER") and path.endswith(os.environ["TEST_BAD_MARKER"]):
    data = b'{"unexpected":true}'
else:
    data = subprocess.check_output(["git", "--git-dir", os.environ["TEST_REMOTE"], "show", "pages-state:site/" + path])
    if os.environ.get("TEST_NEWLINE_MARKER") and path.endswith(os.environ["TEST_NEWLINE_MARKER"]):
        data += bytes([10])
from pathlib import Path
Path(sys.argv[sys.argv.index("--output") + 1]).write_bytes(data)
""")
        curl.chmod(0o755)
        sleep = self.bin / "sleep"
        sleep.write_text("#!/bin/sh\nexit 0\n")
        sleep.chmod(0o755)


    def git(self, *args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Test", "-c", "user.email=test@example.test", *args],
            text=True, stderr=subprocess.PIPE,
        )

    def publish(self, operation, *, number=12, sha=None, open_prs=(12, 13), ok=True, sports=(), invalid_sport=None, fail_recheck=0, explicit=True, event_number=None, fail_v1_recheck=0):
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
        prepared = {"directory": str(temp), "pr": number, "baseSha": self.sha, "headSha": sha or self.sha,
                    "football": None, "basketball": None, "handball": None}
        for sport in sports:
            site = temp / sport
            site.mkdir()
            (site / "index.html").write_text(sport)
            sidecar = temp / (sport + ".json")
            subprocess.run(["node", str(REPO / "scripts/sport-preview-artifact.ts"), "create",
                            str(site), str(sidecar), sport, "1.0.0", sha or self.sha,
                            "match-planner", str(number)], check=True, capture_output=True)
            bundle = temp / (sport + ".zip")
            with ZipFile(bundle, "w") as zipped:
                zipped.writestr("site/index.html", "tampered" if sport == invalid_sport else sport)
                zipped.writestr("manifest.json", sidecar.read_bytes())
            prepared[sport] = {"version": "1.0.0", "archivePath": str(bundle)}
        prepared_file = temp / "prepared-fixture.json"
        prepared_file.write_text(json.dumps(prepared))
        env = os.environ | {
            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": f"url.{self.remote.as_uri()}.insteadOf",
            "GIT_CONFIG_VALUE_0": f"https://github.com/{REMOTE}.git",
            "GITHUB_REPOSITORY": REMOTE,
            "GITHUB_EVENT_NAME": "push" if operation in ("release", "recover") else "workflow_run",
            "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": self.sha,
            "GITHUB_RUN_ID": "42", "RUN_ID": "42", "RUN_SHA": sha or self.sha,
            "PR_NUMBER": str(number if event_number is None else event_number) if explicit else "", "RELEASE_VERSION": "1.0.0", "OPERATION": operation,
            "DEFAULT_BRANCH": "main", "RUNNER_TEMP": str(temp),
            "GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": str(temp / "summary"),
            "TEST_OPEN": json.dumps(open_prs), "TEST_ARCHIVE": str(archive),
            "TEST_NUMBER": str(number), "HEAD_BRANCH": f"feature-{number}",
            "REPOSITORY_ID": "123", "RUN_ATTEMPT": "1", "RUN_WORKFLOW_ID": "464118794",
            "TEST_V1_RUN_COUNT": str(temp / "v1-run-count"),
            "TEST_FAIL_V1_RECHECK": str(fail_v1_recheck),
            "TEST_PREPARED": str(prepared_file), "TEST_RECHECK_COUNT": str(temp / "recheck-count"),
            "TEST_FAIL_RECHECK": str(fail_recheck),
            "TEST_REMOTE": str(self.remote), "TEST_COMMENTS": str(temp / "comments"),
            "PAGE_URL": "https://example.github.io/match-planner/",
        }
        self.last_env = env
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

    def seed(self):
        self.assertIn("release=true", self.publish("release"))
        checkout = self.root / "confirm"
        self.git("clone", "-b", "pages-state", str(self.remote), str(checkout))
        marker = checkout / "release.json"
        marker.write_text(json.dumps(json.loads(marker.read_text()) | {"published": True}))
        self.git("-C", str(checkout), "add", "release.json")
        self.git("-C", str(checkout), "commit", "-m", "confirm release")
        self.git("-C", str(checkout), "push", "origin", "pages-state")

    def test_v2_scoped_atomic_write_preserves_v1_and_other_prs(self):
        self.seed()
        self.assertIn("preview=true", self.publish("preview", sha="a" * 40))
        self.assertIn("preview=true", self.publish("preview", number=13, sha="b" * 40))
        original = self.content("site/index.html")
        v2 = self.publish("preview-v2", sha="c" * 40, sports=("football", "handball"), open_prs=(12,))
        self.assertIn("preview-v2=true", v2)
        prefix = "site/pulls/12/commits/sha-" + "c" * 40
        self.assertEqual(self.content(prefix + "/football/index.html"), "football")
        self.assertEqual(self.content(prefix + "/handball/index.html"), "handball")
        paths = self.git("--git-dir", str(self.remote), "ls-tree", "-r", "--name-only", "pages-state")
        self.assertNotIn(prefix + "/basketball", paths)
        self.assertIn("site/pulls/13/", paths)
        self.assertIn("site/pulls/12/commits/sha-" + "a" * 40, paths)
        self.assertEqual(self.content("site/index.html"), original)
        self.assertIn("deploy=true", self.publish("cleanup", open_prs=(13,)))
        paths = self.git("--git-dir", str(self.remote), "ls-tree", "-r", "--name-only", "pages-state")
        self.assertNotIn("site/pulls/12/", paths)
        self.assertIn("site/pulls/13/", paths)

    def test_v2_failure_and_empty_selection_never_change_remote(self):
        self.seed()
        before = self.git("--git-dir", str(self.remote), "rev-parse", "pages-state")
        self.assertEqual(self.publish("preview-v2"), "")
        self.publish("preview-v2", sports=("football", "handball"), invalid_sport="handball", ok=False)
        self.publish("preview-v2", sports=("football",), fail_recheck=1, ok=False)
        self.publish("preview-v2", sports=("football",), fail_recheck=2, ok=False)
        self.publish("preview", explicit=False, ok=False)
        self.assertEqual(self.git("--git-dir", str(self.remote), "rev-parse", "pages-state"), before)

    def verify(self, *, bad_marker="", newline_marker="", ok=True, event_number=None):
        env = self.last_env | {"OPERATION": "verify-preview-v2", "TEST_BAD_MARKER": bad_marker, "TEST_NEWLINE_MARKER": newline_marker}
        if event_number is not None:
            env["PR_NUMBER"] = str(event_number)
        result = subprocess.run(["bash", "scripts/publish-pages.sh"], cwd=REPO,
                                env=env, text=True, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr + result.stdout)
        comments = Path(env["TEST_COMMENTS"])
        return comments.read_text() if comments.exists() else ""

    def test_v2_comment_requires_all_served_markers_and_current_source(self):
        self.seed()
        self.publish("preview-v2", sports=("football", "handball"))
        self.assertEqual(self.verify(bad_marker="handball/preview-version.json", ok=False), "")
        self.publish("preview-v2", sports=("football", "handball"))
        self.assertEqual(self.verify(newline_marker="handball/preview-version.json", ok=False), "")
        # A fresh operation gives a new isolated prepared file and counter.
        self.publish("preview-v2", sports=("football", "handball"), fail_recheck=4)
        self.assertEqual(self.verify(ok=False), "")
        self.publish("preview-v2", sports=("football", "handball"))
        comment = self.verify()
        self.assertEqual(comment.count("[football]"), 1)
        self.assertEqual(comment.count("[handball]"), 1)
        self.assertNotIn("basketball", comment)

    def test_v2_requires_same_explicit_event_pr_before_write_and_comment(self):
        self.seed()
        before = self.git("--git-dir", str(self.remote), "rev-parse", "pages-state")
        self.publish("preview-v2", sports=("football",), event_number=13, ok=False)
        self.publish("preview-v2", sports=("football",), explicit=False, ok=False)
        self.assertEqual(self.git("--git-dir", str(self.remote), "rev-parse", "pages-state"), before)
        self.publish("preview-v2", sports=("football",))
        self.assertEqual(self.verify(event_number=13, ok=False), "")
        self.assertEqual(self.verify(event_number="", ok=False), "")

    def test_v1_requires_current_source_attempt_before_download_push_and_comment(self):
        self.seed()
        before = self.git("--git-dir", str(self.remote), "rev-parse", "pages-state")
        self.publish("preview", sha="a" * 40, fail_v1_recheck=1, ok=False)
        self.publish("preview", sha="a" * 40, fail_v1_recheck=2, ok=False)
        self.assertEqual(self.git("--git-dir", str(self.remote), "rev-parse", "pages-state"), before)
        self.publish("preview", sha="a" * 40, fail_v1_recheck=3)
        result = subprocess.run(["bash", "scripts/publish-pages.sh"], cwd=REPO,
                                env=self.last_env | {"OPERATION": "check-preview-v1"},
                                text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(Path(self.last_env["TEST_COMMENTS"]).exists())

    def test_closed_v1_source_cannot_implicitly_clean_existing_preview(self):
        self.seed()
        self.publish("preview", sha="a" * 40)
        self.publish("preview", number=13, sha="b" * 40)
        before = self.git("--git-dir", str(self.remote), "rev-parse", "pages-state")
        self.assertEqual(self.publish("preview", sha="a" * 40, open_prs=(13,)), "")
        self.assertEqual(self.git("--git-dir", str(self.remote), "rev-parse", "pages-state"), before)
        self.assertIn("deploy=true", self.publish("cleanup", open_prs=(13,)))
        paths = self.git("--git-dir", str(self.remote), "ls-tree", "-r", "--name-only", "pages-state")
        self.assertNotIn("site/pulls/12/", paths)
        self.assertIn("site/pulls/13/", paths)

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
