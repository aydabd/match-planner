import importlib.util
import json
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZIP_BZIP2, ZIP_DEFLATED, ZIP_LZMA, ZIP_STORED, ZipFile, ZipInfo

spec = importlib.util.spec_from_file_location(
    "stage_preview", Path(__file__).resolve().parents[1] / "stage-preview.py"
)
stage_preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage_preview)


class PreviewTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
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


class SportPreviewTest(unittest.TestCase):
    setUp = PreviewTest.setUp
    write_zip = PreviewTest.write_zip
    commit = "a" * 40
    repository = "match-planner"
    version = "1.0.0"
    pr = "12"
    script = Path(__file__).resolve().parents[1] / "sport-preview-artifact.ts"

    def bundle(self, sport, *, content="preview", identity=None, change=None, compression=ZIP_DEFLATED):
        with tempfile.TemporaryDirectory(dir=self.root) as directory:
            root = Path(directory)
            site = root / "site"
            site.mkdir()
            (site / "index.html").write_text(content)
            (site / "assets").mkdir()
            (site / "assets/app.js").write_text('throw new Error("must not execute");')
            manifest = root / "manifest.json"
            expected = [sport, self.version, self.commit, self.repository, self.pr]
            if identity is not None:
                expected = identity
            subprocess.run(
                ["node", str(self.script), "create", str(site), str(manifest), *expected],
                check=True, capture_output=True,
            )
            entries = [("site/index.html", content), ("manifest.json", manifest.read_bytes()),
                       ("site/assets/app.js", (site / "assets/app.js").read_bytes()), ("site/assets/", "")]
            if change is not None:
                entries = change(entries)
            archive = root.with_suffix(".zip")
            with ZipFile(archive, "w", compression=compression) as zipped:
                for name, body in entries:
                    zipped.writestr(name, body)
            return archive

    def publish(self, *, pr=None, commit=None, repository=None, version=None, **archives):
        stage_preview.stage_v2(
            self.site, self.pr if pr is None else pr, self.commit if commit is None else commit,
            self.repository if repository is None else repository,
            **{sport: (self.version if version is None else version, archive)
               for sport, archive in archives.items()},
        )

    def target(self, pr=None, commit=None):
        return self.pulls / (pr or self.pr) / "commits" / ("sha-" + (commit or self.commit))

    def marker(self, path):
        return json.loads((path / "preview-version.json").read_text())

    def test_explicit_sports_publish_only_verified_sites_and_markers(self):
        football = self.bundle("football", content="football")
        basketball = self.bundle("basketball", content="basketball")
        self.publish(football=football, basketball=basketball)
        target = self.target()
        self.assertEqual({p.name for p in target.iterdir()}, {
            "football", "basketball", "preview-version.json",
        })
        self.assertEqual(self.marker(target), {
            "schemaVersion": 2, "pr": self.pr, "repository": self.repository,
            "commit": self.commit, "sports": [{"sport": sport, "version": self.version}
                                              for sport in ("football", "basketball")],
        })
        for sport in ("football", "basketball"):
            self.assertEqual((target / sport / "index.html").read_text(), sport)
            self.assertEqual(self.marker(target / sport), {"commit": self.commit, "sport": sport})
            self.assertEqual((target / sport / "assets/app.js").read_text(), 'throw new Error("must not execute");')
            self.assertFalse((target / sport / "manifest.json").exists())
        self.assertEqual((self.site / "index.html").read_text(), "production")
        self.assertEqual((self.site / "sw.js").read_text(), "worker")

    def test_three_sport_publication_is_atomic_when_last_bundle_fails(self):
        football = self.bundle("football")
        basketball = self.bundle("basketball")
        invalid = self.bundle("handball", change=lambda entries: entries + [("site/extra.txt", "tampered")])
        with self.assertRaises(ValueError):
            self.publish(football=football, basketball=basketball, handball=invalid)
        self.assertFalse((self.pulls / self.pr).exists())
        handball = self.bundle("handball")
        self.publish(football=football, basketball=basketball, handball=handball)
        self.assertEqual(self.marker(self.target())["sports"], [{"sport": sport, "version": self.version}
                                                               for sport in ("football", "basketball", "handball")])

    def test_manifests_must_match_each_independently_supplied_identity_field(self):
        expected = ["handball", self.version, self.commit, self.repository, self.pr]
        for index, value in enumerate(("basketball", "1.0.1", "b" * 40, "another-repo", "13")):
            with self.subTest(field=index):
                identity = expected.copy()
                identity[index] = value
                archive = self.bundle("handball", identity=identity)
                with self.assertRaises(ValueError):
                    self.publish(handball=archive)
                self.assertFalse((self.pulls / self.pr).exists())

    def test_zip_validation_rejects_bad_envelopes_and_aliases_before_publication(self):
        symlink = ZipInfo("site/link")
        symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        device = ZipInfo("site/device")
        device.create_system = 3
        device.external_attr = stat.S_IFCHR << 16
        invalid = (
            [("site/../outside", "bad")], [("unrelated.txt", "bad")],
            [("site/assets/a.txt", "a"), ("site/ASSETS/b.txt", "b")],
            [("site/assets", "file"), ("site/assets/a.txt", "child")],
            [("site/alias//", "")], [(symlink, "index.html")], [(device, "")],
        )
        for extra in invalid:
            with self.subTest(extra=extra):
                archive = self.bundle("handball", change=lambda entries: entries + extra)
                bundle = self.root / "extracted"
                with self.assertRaises(ValueError):
                    stage_preview.extract_preview_bundle(archive, bundle)
                self.assertFalse(bundle.exists())
        with self.assertWarns(UserWarning):
            duplicate = self.bundle("handball", change=lambda entries: entries + entries[:1])
        with self.assertRaises(ValueError):
            stage_preview.extract_preview_bundle(duplicate, self.root / "extracted")
        self.assertFalse((self.root / "extracted").exists())
        for bad in ("site/pulls/index.html", "site/a/Preview-Version.json", "site/assets/SW.js"):
            archive = self.bundle("handball", change=lambda entries: entries + [(bad, "")])
            with self.assertRaises(ValueError):
                self.publish(handball=archive)
            self.assertFalse((self.pulls / self.pr).exists())
        for change in (lambda entries: entries[:1], lambda entries: entries[1:]):
            archive = self.bundle("handball", change=change)
            with self.assertRaises(ValueError):
                self.publish(handball=archive)
            self.assertFalse((self.pulls / self.pr).exists())

    def test_archive_budget_counts_envelope_and_all_entries(self):
        for extra in (
            [(f"site/{number}.txt", "") for number in range(499)],
            [("site/oversize.txt", b"x" * (20 * 1024 * 1024))],
        ):
            archive = self.bundle("handball", change=lambda entries: entries + extra)
            with self.assertRaises(ValueError):
                self.publish(handball=archive)
            self.assertFalse((self.pulls / self.pr).exists())

    def test_only_stored_and_deflated_preview_members_are_supported(self):
        for compression in (ZIP_STORED, ZIP_DEFLATED):
            with self.subTest(supported=compression):
                archive = self.bundle("handball", compression=compression)
                bundle = self.root / f"supported-{compression}"
                stage_preview.extract_preview_bundle(archive, bundle)
                self.assertEqual((bundle / "site/index.html").read_text(), "preview")
        for compression in (ZIP_LZMA, ZIP_BZIP2):
            for name in ("site/assets/app.js", "site/assets/"):
                with self.subTest(unsupported=compression, member=name):
                    member = ZipInfo(name)
                    member.compress_type = compression
                    archive = self.bundle("handball", change=lambda entries: [
                        (member if path == name else path, body) for path, body in entries
                    ])
                    bundle = self.root / f"unsupported-{compression}-{name.endswith('/')}"
                    with self.assertRaisesRegex(ValueError, "Unsupported preview ZIP compression"):
                        stage_preview.extract_preview_bundle(archive, bundle)
                    self.assertFalse(bundle.exists())

    def test_archive_byte_budget_is_checked_before_opening_zip(self):
        archive = self.bundle("handball")
        # ZipFile accepts a valid ZIP appended to a preamble. Bound the full file.
        archive.write_bytes(b"x" * (20 * 1024 * 1024) + archive.read_bytes())
        bundle = self.root / "extracted"
        with self.assertRaisesRegex(ValueError, "archive exceeds"):
            stage_preview.extract_preview_bundle(archive, bundle)
        self.assertFalse(bundle.exists())

    def test_implicit_directory_budget_is_checked_before_extraction(self):
        path_a = "site/" + "a/" * 250 + "index.html"
        path_b = "site/" + "b/" * 250 + "index.html"
        archive = self.bundle("handball", change=lambda entries: entries + [(path_a, ""), (path_b, "")])
        bundle = self.root / "extracted"
        with self.assertRaisesRegex(ValueError, "entry limit"):
            stage_preview.extract_preview_bundle(archive, bundle)
        self.assertFalse(bundle.exists())

    def test_immutable_rerun_requires_valid_bundle_and_exact_scope(self):
        first = self.bundle("handball", content="first")
        self.publish(handball=first)
        second = self.bundle("handball", content="second")
        self.publish(handball=second)
        self.assertEqual((self.target() / "handball/index.html").read_text(), "first")
        wrong = self.bundle("handball", change=lambda entries: entries[:1])
        with self.assertRaises(ValueError):
            self.publish(handball=wrong)
        with self.assertRaises(ValueError):
            self.publish(football=self.bundle("football"), handball=second)
        (self.target() / "handball/preview-version.json").unlink()
        with self.assertRaises(ValueError):
            self.publish(handball=second)
        self.assertEqual((self.target() / "handball/index.html").read_text(), "first")

    def test_noncanonical_or_aliased_existing_marker_and_site_are_refused(self):
        archive = self.bundle("handball")
        self.publish(handball=archive)
        marker = self.target() / "preview-version.json"
        original = marker.read_text()
        marker.write_text(original.replace('"schemaVersion": 2', '"schemaVersion": 2.0'))
        with self.assertRaises(ValueError):
            self.publish(handball=archive)
        marker.write_text(original)
        index = self.target() / "handball/index.html"
        index.unlink()
        index.symlink_to(self.site / "index.html")
        with self.assertRaises(ValueError):
            self.publish(handball=archive)

    def test_v1_and_v2_coexist_without_fallback_and_cleanup_stays_pr_scoped(self):
        self.write_zip({"index.html": "legacy"})
        stage_preview.stage(self.site, self.pr, "b" * 40, self.archive)
        stage_preview.stage(self.site, "13", "b" * 40, self.archive)
        self.publish(handball=self.bundle("handball"))
        with self.assertRaises(ValueError):
            stage_preview.stage(self.site, self.pr, self.commit, self.archive)
        legacy_identity = ["handball", self.version, "b" * 40, self.repository, self.pr]
        with self.assertRaises(ValueError):
            self.publish(commit="b" * 40, handball=self.bundle("handball", identity=legacy_identity))
        self.assertEqual((self.target(commit="b" * 40) / "index.html").read_text(), "legacy")
        stage_preview.stage(self.site, self.pr, None, None)
        self.assertFalse((self.pulls / self.pr).exists())
        self.assertTrue((self.target(pr="13", commit="b" * 40) / "index.html").is_file())

    def test_missing_archive_or_invalid_scope_is_refused(self):
        archive = self.bundle("handball")
        corrupt = self.root / "corrupt.zip"
        corrupt.write_text("not a zip")
        for args in ({}, {"handball": self.root / "missing.zip"}, {"handball": corrupt},
                     {"handball": archive, "pr": "01"}, {"handball": archive, "commit": "short"},
                     {"handball": archive, "repository": "bad/repo"}, {"handball": archive, "version": "1.0"}):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    self.publish(**args)
                self.assertFalse(self.pulls.exists())

    def test_normal_release_preserves_v2_commit_and_markers(self):
        state = self.root / "state"
        state.mkdir()
        self.write_zip({"index.html": "first release", "sw.js": "worker"})
        stage_preview.stage_release(state, "1.0.0", self.commit, self.archive)
        stage_preview.stage_v2(state / "site", self.pr, self.commit, self.repository,
                               handball=(self.version, self.bundle("handball")))
        target = state / "site/pulls" / self.pr / "commits" / ("sha-" + self.commit)
        marker = self.marker(target)
        self.write_zip({"index.html": "second release", "sw.js": "new worker"})
        stage_preview.stage_release(state, "1.1.0", "b" * 40, self.archive)
        self.assertEqual(self.marker(target), marker)
        self.assertEqual((target / "handball/index.html").read_text(), "preview")
        self.assertEqual((state / "site/index.html").read_text(), "second release")

    def test_cli_binds_independent_sport_versions_and_preserves_immutable_scope(self):
        versions = {"football": "0.28.0", "basketball": "0.1.0", "handball": "0.2.0"}
        archives = {sport: self.bundle(sport, identity=[sport, version, self.commit, self.repository, self.pr])
                    for sport, version in versions.items()}
        command = ["python3", str(Path(stage_preview.__file__)), "preview-v2", str(self.site),
                   self.pr, self.commit, self.repository]
        for sport in versions:
            command.extend(["--" + sport, versions[sport], str(archives[sport])])
        mismatch = command.copy()
        mismatch[-2] = "0.2.1"
        self.assertNotEqual(subprocess.run(mismatch, capture_output=True).returncode, 0)
        self.assertFalse(self.pulls.exists())
        result = subprocess.run(command, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        marker = self.marker(self.target())
        self.assertEqual(marker, {"schemaVersion": 2, "pr": self.pr, "repository": self.repository,
                                 "commit": self.commit, "sports": [
                                     {"sport": sport, "version": version} for sport, version in versions.items()
                                 ]})
        subprocess.run(command, check=True, capture_output=True)
        mismatch[-1] = str(self.bundle("handball", content="changed", identity=[
            "handball", "0.2.1", self.commit, self.repository, self.pr,
        ]))
        self.assertNotEqual(subprocess.run(mismatch, capture_output=True).returncode, 0)
        self.assertEqual(self.marker(self.target()), marker)
        self.assertEqual((self.target() / "handball/index.html").read_text(), "preview")

    def test_cli_is_explicit_and_rejects_repeated_sport_option(self):
        archive = self.bundle("handball")
        command = ["python3", str(Path(stage_preview.__file__)), "preview-v2", str(self.site),
                   self.pr, self.commit, self.repository, "--handball", self.version, str(archive)]
        repeated = subprocess.run(command + ["--handball", self.version, str(archive)], capture_output=True)
        self.assertNotEqual(repeated.returncode, 0)
        self.assertFalse(self.pulls.exists())
        abbreviated = subprocess.run(command[:-3] + ["--hand", self.version, str(archive)], capture_output=True)
        self.assertNotEqual(abbreviated.returncode, 0)
        self.assertFalse(self.pulls.exists())
        for partial in (command[:-1], command[:-2]):
            self.assertNotEqual(subprocess.run(partial, capture_output=True).returncode, 0)
            self.assertFalse(self.pulls.exists())
        subprocess.run(command, check=True, capture_output=True)
        self.assertEqual(self.marker(self.target())["sports"], [{"sport": "handball", "version": self.version}])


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
