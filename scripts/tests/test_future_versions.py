"""Offline resolver fixtures: no network or installed npm required."""
import base64
import json
from http.client import IncompleteRead
import tempfile
import threading
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import future_versions as fv

INTEGRITY = "sha512-" + base64.b64encode(bytes(64)).decode()
SHA = "a" * 40
OTHER = "b" * 40


def pack(name, tags, versions=None):
    versions = versions or tags.values()
    return {
        "name": name,
        "dist-tags": tags,
        "versions": {
            version: {
                "name": name,
                "version": version,
                "dist": {
                    "tarball": f"https://registry.npmjs.org/{name}/-/{name.split('/')[-1]}-{version}.tgz",
                    "integrity": INTEGRITY,
                },
            } for version in versions
        },
    }


class FutureVersionsTest(unittest.TestCase):
    def test_semver_order(self):
        ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta",
                   "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11",
                   "1.0.0-rc.1", "1.0.0", "1.0.1-alpha"]
        self.assertEqual(sorted(reversed(ordered), key=fv.semver), ordered)
        self.assertEqual(fv.semver("1.0.0+a"), fv.semver("1.0.0+b"))
        for bad in ("v1.0.0", "01.0.0", "1.0", "1.0.0-01", "1.0.0-", "latest"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                fv.semver(bad)

    def test_incomplete_response_retries_once_then_fails_closed(self):
        url = fv.npm_url("foo")
        response = MagicMock()
        response.geturl.return_value = url
        response.read.side_effect = [IncompleteRead(b"partial"), b'{"ok": true}']
        opener = MagicMock()
        opener.open.return_value.__enter__.return_value = response
        with patch.object(fv.urllib.request, "build_opener", return_value=opener):
            self.assertEqual(fv.fetch_json(url), {"ok": True})
            self.assertEqual(opener.open.call_count, 2)
            response.read.side_effect = IncompleteRead(b"partial")
            with self.assertRaises(IncompleteRead):
                fv.fetch_json(url)
            self.assertEqual(opener.open.call_count, 4)

    def test_parallel_collect_overlaps_reads_and_preserves_input_order(self):
        barrier = threading.Barrier(2)
        def read(key):
            barrier.wait(timeout=5)
            return key.upper()
        self.assertEqual(list(fv.parallel_collect(["b", "a"], read).items()),
                         [("b", "B"), ("a", "A")])

    def test_parallel_collect_propagates_upstream_error(self):
        def read(key):
            if key == "bad":
                raise ValueError("invalid metadata")
            return key
        with self.assertRaisesRegex(ValueError, "invalid metadata"):
            fv.parallel_collect(["ok", "bad"], read)

    def test_equal_precedence_build_metadata_has_deterministic_tie_break(self):
        tags = {"latest": "1.0.0", "beta": "2.0.0-beta.1+aaa", "next": "2.0.0-beta.1+zzz"}
        outcome = fv.choose_npm("foo", "1.0.0", pack("foo", tags))
        self.assertEqual(outcome["candidate"], "2.0.0-beta.1+zzz")
        rows = [{"version": "v" + v, "files": ["linux-x64"], "npm": "12.0.0"}
                for v in tags.values()]
        self.assertEqual(fv.choose_node("1.0.0", rows)["candidate"], "2.0.0-beta.1+zzz")
        releases = [{"tag_name": "v" + v, "draft": False, "prerelease": v != "1.0.0"}
                    for v in tags.values()]
        outcome = fv.choose_action("actions/foo", "v1.0.0", SHA, releases,
                                   lambda _: {"object": {"type": "commit", "sha": SHA}})
        self.assertEqual(outcome["candidate"], "2.0.0-beta.1+zzz")

    def test_dirty_inputs_fail_before_any_network_access(self):
        for changes in (" M mise.toml\n", "?? .github/workflows/test.yml\n",
                        "!! .github/workflows/ignored.yml\n", "M  package.json\n"):
            with self.subTest(changes=changes):
                with patch.object(fv.subprocess, "check_output", side_effect=[SHA + "\n", changes]):
                    with self.assertRaisesRegex(ValueError, "dirty|untracked"):
                        fv.forecast(Path("."), lambda _: self.fail("Unexpected network access"))

    def test_stale_prerelease_and_unsupported_tags_not_selected(self):
        data = pack("foo", {"latest": "3.0.0", "next": "3.0.0-rc.1",
                            "untrusted": "99.0.0"})
        out = fv.choose_npm("foo", "3.0.0", data)
        self.assertEqual(out["candidate"], "3.0.0")
        self.assertEqual(out["status"], "stale-prerelease")

    def test_candidate_from_eligible_tag_with_verified_metadata(self):
        data = pack("@foo/bar", {"latest": "3.0.0", "beta": "4.0.0-beta.2",
                                  "next": "4.0.0-beta.11"})
        out = fv.choose_npm("@foo/bar", "3.0.0", data)
        self.assertEqual(out["candidate"], "4.0.0-beta.11")
        self.assertEqual(out["tag"], "next")
        self.assertEqual(out["integrity"], INTEGRITY)
        self.assertTrue(out["changed"])

    def test_invalid_metadata_fails_closed(self):
        for key, value in (("tarball", "https://evil.invalid/foo.tgz"),
                           ("integrity", "sha512-nope")):
            data = pack("foo", {"latest": "1.0.0", "next": "2.0.0-rc.1"})
            data["versions"]["2.0.0-rc.1"]["dist"][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                fv.choose_npm("foo", "1.0.0", data)
        for data in (pack("foo", {"latest": "1.0.0", "next": "broken"}),
                     pack("foo", {"latest": "1.0.0", "next": "2.0.0"}, ["1.0.0"]),
                     pack("foo", {"latest": "0.9.0"}), pack("other", {"latest": "1.0.0"})):
            with self.assertRaises(ValueError):
                fv.choose_npm("foo", "1.0.0", data)

    def test_vitest_pair_uses_common_version(self):
        tags = {"latest": "5.0.0", "next": "6.0.0-beta.2"}
        first = pack("vitest", tags, ["5.0.0", "6.0.0-beta.1", "6.0.0-beta.2"])
        second = pack("@vitest/coverage-v8", {"latest": "5.0.0", "next": "6.0.0-beta.1"})
        a, b = fv.choose_vitest("5.0.0", "5.0.0", first, second)
        self.assertEqual(a["candidate"], "6.0.0-beta.1")
        self.assertEqual(a["candidate"], b["candidate"])
        self.assertEqual(a["status"], "pair-aligned")

    def test_types_gap_is_explicit(self):
        data = pack("@types/node", {"latest": "26.5.0", "next": "26.6.0"}, ["26.4.0", "26.5.0", "26.6.0"])
        result = fv.choose_node_types("26.4.0", "27.0.0-alpha.1", data)
        self.assertEqual(result["candidate"], "26.4.0")
        self.assertEqual(result["status"], "types-gap")

    def test_node_selection_requires_published_linux_x64(self):
        data = [{"version": "v27.0.0-alpha.2", "files": ["linux-x64"], "npm": "12.0.0"},
                {"version": "v27.0.0-alpha.11", "files": ["linux-x64"], "npm": "12.0.0"},
                {"version": "v28.0.0", "files": ["win-x64"], "npm": "12.0.0"},
                {"version": "v26.15.1", "files": ["linux-x64"], "npm": "11.1.0"}]
        out = fv.choose_node("26.15.1", data)
        self.assertEqual(out["candidate"], "27.0.0-alpha.11")
        self.assertEqual(out["bundled_npm"], "12.0.0")

    def test_actions_annotated_tag_and_no_draft(self):
        data = [{"tag_name": "v2.0.0-rc.11", "draft": False, "prerelease": True},
                {"tag_name": "v3.0.0", "draft": True, "prerelease": False},
                {"tag_name": "v0.9.0-node.24", "draft": False, "prerelease": False},
                {"tag_name": "v1.0.0", "draft": False, "prerelease": False}]
        def fetch(url):
            if url.endswith("/git/ref/tags/v1.0.0"):
                return {"object": {"type": "commit", "sha": SHA}}
            if url.endswith("/git/ref/tags/v2.0.0-rc.11"):
                return {"object": {"type": "tag", "sha": SHA}}
            if url.endswith("/git/tags/" + SHA):
                return {"object": {"type": "commit", "sha": OTHER}}
            raise AssertionError(url)
        result = fv.choose_action("actions/foo", "v1.0.0", SHA, data, fetch)
        self.assertEqual(result["candidate"], "2.0.0-rc.11")
        self.assertEqual(result["commit"], OTHER)

    def test_malformed_version_like_action_release_fails_closed(self):
        releases = [{"tag_name": "v2.0.0-?", "draft": False, "prerelease": True},
                    {"tag_name": "v1.0.0", "draft": False, "prerelease": False}]
        with self.assertRaises(ValueError):
            fv.choose_action("actions/foo", "v1.0.0", SHA, releases,
                             lambda _: {"object": {"type": "commit", "sha": SHA}})

    def test_action_moved_baseline_rejected(self):
        data = [{"tag_name": "v1.0.0", "draft": False, "prerelease": False}]
        with self.assertRaises(ValueError):
            fv.choose_action("actions/foo", "v1.0.0", SHA, data,
                             lambda _: {"object": {"type": "commit", "sha": OTHER}})

    def test_workflow_requires_canonical_version_comment(self):
        self.assertEqual(fv.action_pins(f"  - uses: actions/foo@{SHA} # v1.2.3"),
                         {"actions/foo": ("v1.2.3", SHA)})
        for bad in ("  - uses: actions/foo@v1", f"  - uses: actions/foo@{SHA}",
                    f"  - 'uses': actions/foo@{SHA} # v1.2.3"):
            with self.assertRaises(ValueError):
                fv.action_pins(bad)

    def test_historical_tag_without_modern_integrity_does_not_block(self):
        data = pack("foo", {"latest": "3.0.0", "next-2": "2.0.0-rc.1"})
        data["versions"]["2.0.0-rc.1"]["dist"] = {}
        result = fv.choose_npm("foo", "3.0.0", data)
        self.assertEqual(result["candidate"], "3.0.0")
        self.assertEqual(result["status"], "stale-prerelease")

    def test_types_matching_published_major_not_latest(self):
        data = pack("@types/node", {"latest": "28.0.0"},
                    ["26.5.0", "27.0.0", "27.1.0", "28.0.0"])
        result = fv.choose_node_types("26.5.0", "27.0.0-alpha.1", data)
        self.assertEqual(result["candidate"], "27.1.0")

    def test_forecast_reads_every_direct_package_and_deduplicates_actions(self):
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            (root / "package.json").write_text(json.dumps({
                "devDependencies": {"foo": "1.0.0"}, "dependencies": {"bar": "2.0.0"}
            }))
            (root / "mise.toml").write_text('# Node 26.0.0 includes npm 11.0.0.\nnode = "26.0.0"\n')
            workflows = root / ".github/workflows"
            workflows.mkdir(parents=True)
            for name in ("ci.yml", "release.yaml"):
                (workflows / name).write_text(f"  - uses: actions/foo@{SHA} # v1.0.0")
            urls = {
                fv.NODE_INDEX: [{"version": "v26.0.0", "files": ["linux-x64"], "npm": "11.0.0"}],
                fv.npm_url("foo"): pack("foo", {"latest": "1.0.0"}),
                fv.npm_url("bar"): pack("bar", {"latest": "2.1.0"}),
                fv.npm_url("npm"): pack("npm", {"latest": "11.0.0"}),
                "https://api.github.com/repos/actions/foo/releases?per_page=100&page=1":
                    [{"tag_name": "v1.0.0", "draft": False, "prerelease": False}],
                "https://api.github.com/repos/actions/foo/git/ref/tags/v1.0.0":
                    {"object": {"type": "commit", "sha": SHA}},
            }
            def fetch(url):
                self.assertTrue(fv.allowed_url(url))
                return urls.pop(url)
            with patch.object(fv.subprocess, "check_output", side_effect=[SHA + "\n", "", SHA + "\n", ""]):
                report = fv.forecast(root, fetch)
            self.assertEqual(urls, {})
            self.assertEqual(report["base_commit"], SHA)
            self.assertEqual(set(report["packages"]), {"foo", "bar"})
            self.assertEqual(set(report["actions"]), {"actions/foo"})
            self.assertEqual(report["packages"]["bar"]["candidate"], "2.1.0")

    def test_allowlist_rejects_untrusted_endpoints(self):
        for url in ("http://registry.npmjs.org/foo", "https://registry.npmjs.org.evil/foo",
                    "https://api.github.com@evil.invalid/repos/actions/foo/releases",
                    "https://api.github.com/users/foo", "https://registry.npmjs.org/..", "https://nodejs.org/dist/index.json?other=1"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                fv.fetch_json(url)


if __name__ == "__main__":
    unittest.main()
