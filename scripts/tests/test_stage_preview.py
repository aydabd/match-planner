import hashlib
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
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
                    stage_preview.extract_site_bundle(archive, bundle)
                self.assertFalse(bundle.exists())
        with self.assertWarns(UserWarning):
            duplicate = self.bundle("handball", change=lambda entries: entries + entries[:1])
        with self.assertRaises(ValueError):
            stage_preview.extract_site_bundle(duplicate, self.root / "extracted")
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
                stage_preview.extract_site_bundle(archive, bundle)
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
                    with self.assertRaisesRegex(ValueError, "Unsupported site ZIP compression"):
                        stage_preview.extract_site_bundle(archive, bundle)
                    self.assertFalse(bundle.exists())

    def test_unsupported_zip_flags_are_rejected_before_extraction(self):
        archive = self.bundle("handball")
        original = archive.read_bytes()
        with ZipFile(archive) as zipped:
            offsets = {}
            central = zipped.start_dir
            for item in zipped.infolist():
                offsets[item.filename] = (item.header_offset + 6, central + 8)
                central += 46 + len(item.filename.encode("utf-8")) + len(item.extra) + len(item.comment)

        for member in ("site/assets/", "site/assets/app.js"):
            for flag in (1, 1 << 5, 1 << 6, 1 << 13):
                with self.subTest(member=member, flag=flag):
                    raw = bytearray(original)
                    for offset in offsets[member]:
                        raw[offset:offset + 2] = (
                            int.from_bytes(raw[offset:offset + 2], "little") | flag
                        ).to_bytes(2, "little")
                    archive.write_bytes(raw)
                    bundle = self.root / f"unsupported-flag-{flag}-{member.endswith('/')}"
                    with self.assertRaisesRegex(ValueError, "Unsupported site ZIP flags"):
                        stage_preview.extract_site_bundle(archive, bundle)
                    self.assertFalse(bundle.exists())

    def test_directory_local_name_must_match_central_directory(self):
        archive = self.bundle("handball")
        with ZipFile(archive) as zipped:
            offset = zipped.getinfo("site/assets/").header_offset + 30
        raw = bytearray(archive.read_bytes())
        raw[offset:offset + len("site/assets/")] = b"site/ASSETS/"
        archive.write_bytes(raw)
        bundle = self.root / "extracted"
        with self.assertRaises(ValueError):
            stage_preview.extract_site_bundle(archive, bundle)
        self.assertFalse(bundle.exists())

    def test_archive_byte_budget_is_checked_before_opening_zip(self):
        archive = self.bundle("handball")
        # ZipFile accepts a valid ZIP appended to a preamble. Bound the full file.
        archive.write_bytes(b"x" * (20 * 1024 * 1024) + archive.read_bytes())
        bundle = self.root / "extracted"
        with self.assertRaisesRegex(ValueError, "archive exceeds"):
            stage_preview.extract_site_bundle(archive, bundle)
        self.assertFalse(bundle.exists())

    def test_implicit_directory_budget_is_checked_before_extraction(self):
        path_a = "site/" + "a/" * 250 + "index.html"
        path_b = "site/" + "b/" * 250 + "index.html"
        archive = self.bundle("handball", change=lambda entries: entries + [(path_a, ""), (path_b, "")])
        bundle = self.root / "extracted"
        with self.assertRaisesRegex(ValueError, "entry limit"):
            stage_preview.extract_site_bundle(archive, bundle)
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


class VerifiedReleaseBundleTest(unittest.TestCase):
    def setUp(self):
        PreviewTest.setUp(self)
        self.manifest_digests = {}

    commit = "a" * 40
    repository = "match-planner"
    version = "1.0.0"
    manifest_script = Path(__file__).resolve().parents[1] / "sport-artifact.ts"

    def bundle(self, sport, *, base=None, extra=(), change=None, preview=False):
        with tempfile.TemporaryDirectory(dir=self.root) as directory:
            root = Path(directory)
            site = root / "site"
            site.mkdir()
            entries = [("index.html", "production"),
                       ("assets/app.js", 'throw new Error("must not execute");')]
            if sport == "football":
                entries.append(("sw.js", "worker"))
            if preview:
                entries = [("index.html", "preview"), ("assets/app.js", "preview")]
            entries.extend(extra)
            for name, body in entries:
                target = site / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(body)
            if base is None:
                base = (f"/{self.repository}/" if sport == "football"
                        else f"/{self.repository}/{sport}/")
            generator = ("createPreviewSportArtifactManifest" if preview
                         else "createSportArtifactManifest")
            identity = json.dumps(dict(sport=sport, version=self.version,
                                       commit=self.commit, basePath=base))
            manifest = subprocess.run(
                ["node", "--input-type=module", "--eval",
                 f'import {{ {generator}, serializeSportArtifactManifest }} '
                 f'from {json.dumps(self.manifest_script.as_uri())};'
                 f'process.stdout.write(serializeSportArtifactManifest('
                 f'{generator}({json.dumps(str(site))}, {identity})));'],
                check=True, capture_output=True,
            ).stdout
            archive = root.with_suffix(".zip")
            self.manifest_digests[archive] = json.loads(manifest)["digest"]
            archive_entries = [(f"site/{name}", body) for name, body in entries]
            archive_entries.append(("manifest.json", manifest))
            if change is not None:
                archive_entries = change(archive_entries)
            with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zipped:
                for name, body in archive_entries:
                    zipped.writestr(name, body)
            return archive

    def verified(self, archive, selected_sport, **overrides):
        raw = archive.read_bytes()
        expected = dict(sport=selected_sport, version=self.version, commit=self.commit,
                        repository=self.repository, archive_sha256=hashlib.sha256(raw).hexdigest(),
                        archive_size=len(raw))
        expected.update(overrides)
        if "manifest_digest" not in expected:
            expected["manifest_digest"] = self.manifest_digests[archive]
        return stage_preview.verified_release_bundle(archive, **expected)

    def test_requires_independent_manifest_digest_before_opening_archive(self):
        expected = dict(sport="handball", version=self.version, commit=self.commit,
                        repository=self.repository, archive_sha256="a" * 64, archive_size=1)
        missing = self.root / "missing.zip"
        with self.assertRaises(TypeError):
            stage_preview.verified_release_bundle(missing, **expected)
        for digest in (None, 42, "", "a" * 63, "a" * 65, "A" * 64, "g" * 64, "a" * 64 + "\n"):
            with self.subTest(digest=digest), self.assertRaisesRegex(ValueError, "Expected manifest digest"):
                with stage_preview.verified_release_bundle(missing, **expected, manifest_digest=digest):
                    self.fail("Invalid expected digest accepted")

    def test_wrong_independent_digest_never_yields_and_cleans_private_bundle(self):
        archive = self.bundle("handball")
        before = set(self.root.iterdir())
        real_temp = tempfile.TemporaryDirectory
        with patch.object(stage_preview.tempfile, "TemporaryDirectory",
                          side_effect=lambda: real_temp(dir=self.root)):
            with self.assertRaisesRegex(ValueError, "receipt-bound manifest digest mismatch"):
                with self.verified(archive, "handball", manifest_digest="0" * 64):
                    self.fail("Wrong expected digest yielded a bundle")
        self.assertEqual(set(self.root.iterdir()), before)

    def test_verify_release_bundle_cli_prints_only_digest_and_leaves_no_state(self):
        archive = self.bundle("handball")
        digest = self.manifest_digests[archive]
        raw = archive.read_bytes()
        args = [sys.executable, stage_preview.__file__, "verify-release-bundle",
                str(archive), "handball", self.version, self.commit, self.repository,
                hashlib.sha256(raw).hexdigest(), str(len(raw))]
        env = os.environ | {"TMPDIR": str(self.root)}
        before = set(self.root.iterdir())
        for supplied, success in (([digest], True), (["0" * 64], False),
                                  (["A" * 64], False), ([], False)):
            with self.subTest(supplied=supplied):
                result = subprocess.run(args + supplied, env=env, capture_output=True, timeout=30)
                self.assertEqual(result.returncode == 0, success, result.stderr)
                self.assertEqual(result.stdout, (digest + "\n").encode() if success else b"")
                self.assertEqual(set(self.root.iterdir()), before)
                self.assertEqual(archive.read_bytes(), raw)

    def test_exact_verified_site_has_private_lifetime(self):
        for sport in ("football", "basketball", "handball"):
            with self.subTest(sport=sport):
                archive = self.bundle(sport)
                with self.verified(archive, sport) as (site, digest):
                    self.assertEqual(digest, self.manifest_digests[archive])
                    private_root = site.parent.parent
                    self.assertEqual(stat.S_IMODE(private_root.stat().st_mode) & 0o077, 0)
                    self.assertEqual((site / "index.html").read_text(), "production")
                    self.assertEqual((site / "assets/app.js").read_text(),
                                     'throw new Error("must not execute");')
                    self.assertEqual((site / "sw.js").is_file(), sport == "football")
                    self.assertFalse((site / "manifest.json").exists())
                    archive.write_bytes(b"changed after verification")
                    self.assertEqual((site / "index.html").read_text(), "production")
                self.assertFalse(private_root.exists())
        archive = self.bundle("handball")
        with self.assertRaisesRegex(RuntimeError, "consumer failed"):
            with self.verified(archive, "handball") as (site, _):
                raise RuntimeError("consumer failed")
        self.assertFalse(site.parent.parent.exists())

    def test_rejects_noncanonical_verifier_output_and_cleans_private_bundle(self):
        archive = self.bundle("handball")
        real_temp = tempfile.TemporaryDirectory
        before = set(self.root.iterdir())
        for stdout in (b"", b"a" * 64, b"A" * 64 + b"\n",
                       b"a" * 64 + b"\nextra\n"):
            with self.subTest(stdout=stdout), patch.object(
                    stage_preview.tempfile, "TemporaryDirectory",
                    side_effect=lambda: real_temp(dir=self.root)), patch.object(
                    stage_preview.subprocess, "run", return_value=subprocess.CompletedProcess(
                        [], 0, stdout=stdout, stderr=b"")):
                with self.assertRaisesRegex(ValueError, "Invalid verified manifest digest"):
                    with self.verified(archive, "handball"):
                        self.fail("Invalid digest yielded a verified bundle")
                self.assertEqual(set(self.root.iterdir()), before)

    def test_rejects_mismatched_raw_archive_and_invalid_identity(self):
        archive = self.bundle("handball")
        for overrides in ({"archive_size": archive.stat().st_size + 1},
                          {"archive_size": 0}, {"archive_size": True},
                          {"archive_size": stage_preview.MAX_BYTES + 1},
                          {"archive_sha256": "0" * 64}, {"archive_sha256": "bad"},
                          {"version": "01.0.0"}, {"commit": "abc"},
                          {"sport": "unknown"}, {"repository": "../bad"},
                          {"repository": "invalid."}):
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                with self.verified(archive, "handball", **overrides):
                    self.fail("Invalid identity or raw archive accepted")
        corrupt = self.root / "corrupt.zip"
        corrupt.write_bytes(b"not an archive")
        with self.assertRaisesRegex(ValueError, "digest or size mismatch"):
            with self.verified(corrupt, "handball", archive_sha256="0" * 64,
                               manifest_digest=self.manifest_digests[archive]):
                self.fail("Unverified ZIP bytes reached extraction")
        link = self.root / "symlink.zip"
        link.symlink_to(archive)
        with self.assertRaisesRegex(ValueError, "Invalid release artifact archive"), self.verified(
                link, "handball", manifest_digest=self.manifest_digests[archive]):
            self.fail("Symbolic archive accepted")
        hardlink = self.root / "hardlink.zip"
        hardlink.hardlink_to(archive)
        with self.assertRaisesRegex(ValueError, "not the expected ordinary file"), self.verified(
                hardlink, "handball", manifest_digest=self.manifest_digests[archive]):
            self.fail("Hardlinked archive accepted")

    def test_matching_archive_bytes_do_not_override_manifest_identity(self):
        for overrides in ({"sport": "basketball"}, {"version": "1.0.1"},
                          {"commit": "b" * 40}, {"repository": "another-repo"}):
            archive = self.bundle("handball")
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                with self.verified(archive, "handball", **overrides):
                    self.fail("Wrong manifest identity accepted")
        for sport, base in (("football", "/match-planner/football/"),
                            ("basketball", "/match-planner/"),
                            ("handball", "/match-planner/pulls/12/")):
            archive = self.bundle(sport, base=base)
            with self.subTest(base=base), self.assertRaises(ValueError):
                with self.verified(archive, sport):
                    self.fail("Wrong production base accepted")
        archive = self.bundle("handball", preview=True,
                              base=f"/{self.repository}/pulls/12/commits/sha-{self.commit}/handball/")
        with self.assertRaises(ValueError), self.verified(archive, "handball"):
            self.fail("Preview manifest accepted")

    def test_matching_archive_bytes_do_not_override_manifest_inventory(self):
        for change in (
                lambda entries: [(name, "tampered" if name == "site/index.html" else body)
                                 for name, body in entries],
                lambda entries: entries + [("site/extra.txt", "extra")],
                lambda entries: [(name, body) for name, body in entries
                                 if name != "site/assets/app.js"]):
            archive = self.bundle("handball", change=change)
            with self.assertRaises(ValueError), self.verified(archive, "handball"):
                self.fail("Manifest inventory mismatch accepted")

    def test_rejects_reserved_roots_and_worker_paths_even_with_matching_manifest(self):
        for sport, path in (("football", "Basketball/index.html"),
                            ("football", "Handball/index.html"),
                            ("football", "Football/index.html"),
                            ("football", "Directory/index.html"),
                            ("football", "assets/sw.js"),
                            ("basketball", "assets/SW.js"),
                            ("handball", "assets/sw.js")):
            archive = self.bundle(sport, extra=[(path, "reserved")])
            with self.subTest(sport=sport, path=path), self.assertRaises(ValueError):
                with self.verified(archive, sport):
                    self.fail("Reserved mount or service worker accepted")
        for path in ("site/PuLlS/index.html", "site/assets/Preview-Version.json", "site/SW.js"):
            archive = self.bundle("basketball", change=lambda entries: entries + [(path, "reserved")])
            with self.subTest(path=path), self.assertRaises(ValueError):
                with self.verified(archive, "basketball"):
                    self.fail("Reserved marker or worker accepted")

    def test_exact_matching_bundle_rejects_preview_only_bytes_or_paths(self):
        for sport, path, body in (
                ("football", "assets/hidden.html", "<button hidden>Öva med fiktiva spelare</button>"),
                ("basketball", "assets/leak.JS", 'if(false) button.textContent="Ladda fiktiva exempelmatcher"'),
                ("handball", "assets/leak.css", 'button::after{content:"Till periodslut"}'),
                ("handball", "assets/Practice/index.html", "ordinary text")):
            archive = self.bundle(sport, extra=[(path, body)])
            with self.subTest(sport=sport, path=path), self.assertRaises(ValueError):
                with self.verified(archive, sport):
                    self.fail("Preview-only production bytes accepted")


class ReleaseMountCompositionTest(unittest.TestCase):
    setUp = VerifiedReleaseBundleTest.setUp
    commit = VerifiedReleaseBundleTest.commit
    repository = VerifiedReleaseBundleTest.repository
    version = VerifiedReleaseBundleTest.version
    manifest_script = VerifiedReleaseBundleTest.manifest_script
    bundle = VerifiedReleaseBundleTest.bundle

    def compose(self, site, archive, selected_sport, **overrides):
        raw = archive.read_bytes()
        expected = dict(sport=selected_sport, version=self.version, commit=self.commit,
                        repository=self.repository, archive_sha256=hashlib.sha256(raw).hexdigest(),
                        archive_size=len(raw))
        expected.update(overrides)
        if "manifest_digest" not in expected:
            expected["manifest_digest"] = self.manifest_digests[archive]
        return stage_preview.compose_release_site(site, archive, **expected)

    def put(self, root, name, body):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
        return path

    def snapshot(self, root):
        result = {}
        for path in root.rglob("*"):
            info = path.lstat()
            body = (path.readlink() if stat.S_ISLNK(info.st_mode)
                    else path.read_bytes() if stat.S_ISREG(info.st_mode) else None)
            result[path.relative_to(root).as_posix()] = (info.st_mode, body)
        return result

    def test_sequential_composition_changes_only_the_selected_mount(self):
        self.put(self.site, "assets/stale.js", b"legacy football")
        self.put(self.site, "football/reserved.txt", b"reserved mount")
        self.put(self.site, "directory/index.html", b"directory")
        self.put(self.site, "pulls/12/commits/sha-" + self.commit + "/preview-version.json", b"preview")
        original = self.snapshot(self.site)
        basketball = self.bundle("basketball", extra=[("assets/stale.js", "old basketball")])
        handball = self.bundle("handball", extra=[("assets/stale.js", "old handball")])
        football = self.bundle("football")
        with self.compose(self.site, basketball, "basketball") as (first, _):
            self.assertEqual(self.snapshot(self.site), original)
            first_state = self.snapshot(first)
            self.assertEqual({name: value for name, value in first_state.items()
                              if name != "basketball" and not name.startswith("basketball/")}, original)
            self.assertEqual((first / "basketball/index.html").read_bytes(), b"production")
            self.assertFalse((first / "basketball/sw.js").exists())
            with self.compose(first, handball, "handball") as (second, _):
                self.assertEqual(self.snapshot(first), first_state)
                second_state = self.snapshot(second)
                self.assertEqual({name: value for name, value in second_state.items()
                                  if name != "handball" and not name.startswith("handball/")}, first_state)
                self.assertFalse((second / "handball/sw.js").exists())
                with self.compose(second, football, "football") as (third, _):
                    self.assertEqual(self.snapshot(second), second_state)
                    third_state = self.snapshot(third)
                    for reserved in ("football", "basketball", "handball", "directory", "pulls"):
                        self.assertEqual(self.snapshot(third / reserved), self.snapshot(second / reserved))
                    self.assertFalse((third / "assets/stale.js").exists())
                    self.assertEqual((third / "assets/app.js").read_bytes(), b'throw new Error("must not execute");')
                    self.assertEqual((third / "index.html").read_bytes(), b"production")
                    self.assertEqual((third / "sw.js").read_bytes(), b"worker")
                    for sport in ("basketball", "handball"):
                        with self.subTest(sport=sport), self.compose(third, self.bundle(sport), sport) as (updated, _):
                            self.assertEqual(self.snapshot(third), third_state)
                            updated_state = self.snapshot(updated)
                            self.assertEqual(
                                {name: value for name, value in updated_state.items()
                                 if name != sport and not name.startswith(sport + "/")},
                                {name: value for name, value in third_state.items()
                                 if name != sport and not name.startswith(sport + "/")},
                            )
                            self.assertFalse((updated / sport / "assets/stale.js").exists())
                            self.assertEqual((updated / sport / "index.html").read_bytes(), b"production")
                            self.assertFalse((updated / sport / "sw.js").exists())
                        self.assertFalse(updated.parent.exists())
                self.assertFalse(third.parent.exists())
            self.assertFalse(second.parent.exists())
        self.assertFalse(first.parent.exists())
        self.assertEqual(self.snapshot(self.site), original)

    def test_matching_preview_marker_bundle_never_mutates_seeded_snapshot(self):
        self.put(self.site, "basketball/index.html", b"verified sibling")
        original = self.snapshot(self.site)
        archive = self.bundle("handball", extra=[("assets/hidden.js", 'if(false) button.textContent="Ladda fiktiva exempelmatcher"')])
        with self.assertRaises(ValueError):
            with self.compose(self.site, archive, "handball"):
                self.fail("Invalid production bundle yielded candidate")
        self.assertEqual(self.snapshot(self.site), original)

    def test_bad_archive_and_identity_never_change_source(self):
        original = self.snapshot(self.site)
        archive = self.bundle("handball")
        tampered = self.bundle("handball", change=lambda entries: entries + [("site/extra.txt", "tampered")])
        for bad_archive, overrides in (
                (archive, {"archive_sha256": "0" * 64}),
                (archive, {"manifest_digest": "0" * 64}),
                (archive, {"version": "2.0.0"}),
                (tampered, {}),
                (archive, {"sport": "unknown"}),
                (archive, {"commit": "b" * 40})):
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                with self.compose(self.site, bad_archive, "handball", **overrides):
                    self.fail("Invalid release bundle yielded a candidate")
            self.assertEqual(self.snapshot(self.site), original)

    def test_source_must_be_a_complete_real_seeded_site(self):
        archive = self.bundle("basketball")
        missing = self.root / "missing"
        incomplete = self.root / "incomplete"
        incomplete.mkdir()
        (incomplete / "index.html").write_bytes(b"index")
        alias = self.root / "alias"
        alias.symlink_to(self.site, target_is_directory=True)
        for site in (missing, incomplete, alias):
            with self.subTest(site=site), self.assertRaises(ValueError):
                with self.compose(site, archive, "basketball"):
                    self.fail("Invalid source yielded a candidate")
        self.assertFalse(missing.exists())
        self.assertEqual((incomplete / "index.html").read_bytes(), b"index")
        self.assertTrue(alias.is_symlink())

    def test_unsafe_source_entries_fail_before_composition(self):
        archive = self.bundle("basketball")
        outside = self.root / "outside.txt"
        outside.write_bytes(b"outside")
        cases = (
            ("reserved alias", lambda root: self.put(root, "Handball/index.html", b"alias")),
            ("reserved file", lambda root: self.put(root, "directory", b"not directory")),
            ("selected mount incomplete", lambda root: self.put(root, "basketball/stale.js", b"stale")),
            ("unselected mount incomplete", lambda root: self.put(root, "handball/stale.js", b"stale")),
            ("unselected worker", lambda root: (self.put(root, "handball/index.html", b"index"),
                                                self.put(root, "handball/assets/SW.js", b"worker"))),
            ("production preview marker", lambda root: self.put(root, "assets/preview-version.json", b"marker")),
            ("preview marker alias", lambda root: self.put(root, "pulls/12/Preview-Version.json", b"alias")),
            ("invalid path", lambda root: self.put(root, "assets/end.", b"invalid")),
            ("folded path collision", lambda root: (self.put(root, "assets/one.js", b"1"),
                                                    self.put(root, "assets/ONE.js", b"2"))),
            ("symlink", lambda root: (root / "link").symlink_to(outside)),
            ("hardlink", lambda root: (root / "link").hardlink_to(outside)),
            ("fifo", lambda root: os.mkfifo(root / "pipe")),
        )
        for name, mutate in cases:
            with self.subTest(name=name), tempfile.TemporaryDirectory(dir=self.root) as directory:
                source = Path(directory) / "site"
                shutil.copytree(self.site, source)
                mutate(source)
                original = self.snapshot(source)
                with self.assertRaises(ValueError):
                    with self.compose(source, archive, "basketball"):
                        self.fail("Unsafe source yielded a candidate")
                self.assertEqual(self.snapshot(source), original)
                self.assertEqual(outside.read_bytes(), b"outside")

    def test_preserved_copy_tampering_fails_before_candidate_yield(self):
        self.put(self.site, "handball/index.html", b"verified sibling")
        self.put(self.site, "pulls/12/index.html", b"held preview").chmod(0o644)
        self.put(self.site, "directory/index.html", b"directory")
        original = self.snapshot(self.site)
        archive = self.bundle("football")
        real_copytree = shutil.copytree
        for mutation in ("sibling bytes", "preview mode", "directory missing", "extra preserved root"):
            destinations = []
            def corrupt_copy(source, destination, *args, **kwargs):
                result = real_copytree(source, destination, *args, **kwargs)
                destination = Path(destination)
                if destination.name == "handball" and mutation == "sibling bytes":
                    (destination / "index.html").write_bytes(b"corrupt")
                if destination.name == "pulls" and mutation == "preview mode":
                    (destination / "12/index.html").chmod(0o600)
                if destination.name == "directory" and mutation == "directory missing":
                    (destination / "index.html").unlink()
                if destination.name == "directory" and mutation == "extra preserved root":
                    (destination.parent / "basketball").mkdir()
                    (destination.parent / "basketball/index.html").write_text("extra")
                destinations.append(destination)
                return result
            with self.subTest(mutation=mutation), patch.object(stage_preview.shutil, "copytree", side_effect=corrupt_copy):
                with self.assertRaises(ValueError):
                    with self.compose(self.site, archive, "football"):
                        self.fail("Preserved mutation yielded candidate")
                self.assertEqual(self.snapshot(self.site), original)
                self.assertTrue(all(not path.exists() for path in destinations))

    def test_copy_failure_removes_private_candidate_without_mutating_source(self):
        self.put(self.site, "pulls/12/index.html", b"preview")
        original = self.snapshot(self.site)
        archive = self.bundle("football")
        attempted = []
        real_copytree = shutil.copytree

        def fail_copy(source, destination, *args, **kwargs):
            result = real_copytree(source, destination, *args, **kwargs)
            attempted.append(Path(destination))
            raise OSError("injected partial candidate copy failure")

        with patch.object(stage_preview.shutil, "copytree", side_effect=fail_copy):
            with self.assertRaises(OSError):
                with self.compose(self.site, archive, "football"):
                    self.fail("Failed copy yielded a candidate")
        self.assertTrue(attempted)
        for destination in attempted:
            self.assertFalse(destination.exists())
            self.assertFalse(destination.parent.exists())
        self.assertEqual(self.snapshot(self.site), original)


class ReleaseIntegrationTest(unittest.TestCase):
    setUp = VerifiedReleaseBundleTest.setUp
    commit = VerifiedReleaseBundleTest.commit
    repository = VerifiedReleaseBundleTest.repository
    version = VerifiedReleaseBundleTest.version
    manifest_script = VerifiedReleaseBundleTest.manifest_script
    bundle = VerifiedReleaseBundleTest.bundle
    verified = VerifiedReleaseBundleTest.verified
    put = ReleaseMountCompositionTest.put
    snapshot = ReleaseMountCompositionTest.snapshot
    helper = Path(__file__).with_name("release-integration.ts").resolve()
    repo = {"id": 123, "fullName": "owner/match-planner"}

    def call(self, operation, **inputs):
        result = subprocess.run(
            ["node", str(self.helper)], input=json.dumps(dict(
                operation=operation, repository=self.repo, **inputs)),
            text=True, capture_output=True, timeout=30,
        )
        if result.returncode:
            raise ValueError(result.stderr)
        return json.loads(result.stdout)

    def seed(self):
        records = {}
        for number, sport in enumerate(("football", "basketball", "handball"), start=1):
            archive = self.bundle(sport, extra=[("assets/old.js", sport)])
            raw = archive.read_bytes()
            digest = self.manifest_digests[archive]
            records[sport] = dict(version=self.version, commit=self.commit,
                                  manifestDigest=digest, workflowId=number,
                                  runId=number, runAttempt=1, artifactId=number,
                                  archiveSize=len(raw), archiveSha256=hashlib.sha256(raw).hexdigest())
            with self.verified(archive, sport) as (built, _):
                target = self.site if sport == "football" else self.site / sport
                shutil.copytree(built, target, dirs_exist_ok=True)
            archive.unlink()
        self.put(self.site, "pulls/12/preview-version.json", b"preview marker")
        self.put(self.site, "pulls/12/index.html", b"preview")
        self.put(self.site, "directory/index.html", b"directory")
        marker = self.root / "release.json"
        marker.write_text(json.dumps(dict(schemaVersion=2, repository=self.repo,
                                          pendingSport=None, sports=records),
                                     separators=(",", ":")) + "\n")
        return marker

    def provider(self, archive):
        raw = archive.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        version_blob = json.dumps({"version": self.version})
        blob = version_blob.encode()
        slug = self.repo["fullName"]
        repo = {"id": self.repo["id"], "full_name": slug}
        expected = dict(repositoryId=repo["id"], repositoryFullName=slug,
                        workflowId=10, workflowPath=".github/workflows/release.yml",
                        runId=11, runAttempt=1, sport="football", version=self.version,
                        commit=self.commit, tree="c" * 40, runtimeCommit="d" * 40,
                        artifactId=12, artifactDigest=digest,
                        versionBlobPath="package.json",
                        versionBlobSha=hashlib.sha1(f"blob {len(blob)}\0".encode() + blob).hexdigest(),
                        nowMs=0)
        run = dict(id=11, run_attempt=1, workflow_id=10, path=expected["workflowPath"],
                   event="push", head_branch="main", head_sha=self.commit,
                   status="in_progress", conclusion=None, repository=repo, head_repository=repo)
        receipt = dict(commit=self.commit, tree=expected["tree"], checkRun="14",
                       manifestDigest=self.manifest_digests[archive], artifactId="12",
                       artifactDigest=digest, runId="11", attempt="1",
                       workflowSha=expected["runtimeCommit"],
                       workflowRef=f"{slug}/{expected['workflowPath']}@refs/heads/main")
        job = dict(id=13, name="Check and build", run_id=11, head_sha=self.commit,
                   run_attempt=1, check_run_url=f"https://api.github.com/repos/{slug}/check-runs/14",
                   head_branch="main", status="completed", conclusion="success")
        artifact = dict(id=12, name="release-bundle-football-" + self.commit,
                        size_in_bytes=len(raw), digest="sha256:" + digest,
                        expired=False, expires_at="2030-01-01T00:00:00Z",
                        workflow_run=dict(id=11, repository_id=repo["id"],
                                          head_repository_id=repo["id"], head_branch="main",
                                          head_sha=self.commit))
        tag_absence = dict(status=404, repositoryFullName=slug,
                           ref="refs/tags/matchplanner-v" + self.version)
        return dict(expected=expected, receipt=receipt, run=run, jobs=dict(total_count=1, jobs=[job]),
                    artifacts=dict(total_count=1, artifacts=[artifact]), tagAbsence=tag_absence, versionBlob=version_blob)

    @contextmanager
    def candidate(self, marker, archive, provider):
        prior = self.call("prior", site=str(self.site), marker=str(marker), **provider)
        selected = prior["selected"]
        with stage_preview.compose_release_site(
                self.site, archive, sport=selected["sport"], version=selected["version"],
                commit=selected["commit"], repository=selected["repository"],
                archive_sha256=selected["archiveSha256"], archive_size=selected["archiveSize"],
                manifest_digest=selected["manifestDigest"],
        ) as (site, digest):
            record = dict(version=selected["version"], commit=selected["commit"],
                          manifestDigest=digest, workflowId=provider["expected"]["workflowId"],
                          runId=provider["expected"]["runId"], runAttempt=provider["expected"]["runAttempt"],
                          artifactId=selected["artifactId"], archiveSize=selected["archiveSize"],
                          archiveSha256=selected["archiveSha256"])
            planned = self.call("stage", site=str(site), prior=prior["state"], selected=record)
            yield site, planned, record

    def test_verified_candidate_recovers_from_saved_bytes_only(self):
        marker = self.seed()
        original, marker_bytes = self.snapshot(self.site), marker.read_bytes()
        self.version, self.commit = "2.0.0", "b" * 40
        archive = self.bundle("football", extra=[("assets/new.js", "next")])
        provider = self.provider(archive)
        repo = self.root / "local-git-fixture"
        repo.mkdir()
        git_env = dict(PATH=os.environ["PATH"], HOME=str(self.root), GIT_CONFIG_NOSYSTEM="1",
                       GIT_CONFIG_GLOBAL="/dev/null", GIT_AUTHOR_NAME="Fixture",
                       GIT_AUTHOR_EMAIL="fixture@example.invalid", GIT_COMMITTER_NAME="Fixture",
                       GIT_COMMITTER_EMAIL="fixture@example.invalid")

        def git(*args, check=True):
            return subprocess.run(["git", "-C", str(repo), *args], env=git_env,
                                  check=check, capture_output=True, timeout=30)

        def sha(*args):
            return git(*args).stdout.decode("ascii").strip()

        def tree():
            git("add", "-A", "--", "site", "release.json")
            return sha("write-tree")

        def child(tree_sha, parent, message):
            commit = sha("commit-tree", tree_sha, "-p", parent, "-m", message)
            self.assertEqual(sha("rev-list", "--parents", "-n", "1", commit), f"{commit} {parent}")
            return commit

        def cas(ref, current, expected, proposed):
            self.assertEqual(sha("rev-parse", ref), current)
            result = git("update-ref", ref, proposed, expected, check=False)
            self.assertEqual(result.returncode == 0, current == expected)
            self.assertEqual(sha("rev-parse", ref), proposed if current == expected else current)

        def saved_snapshot(commit, destination):
            destination.mkdir()
            subprocess.run(["tar", "-xf", "-", "-C", str(destination)],
                           input=git("archive", "--format=tar", commit, "site", "release.json").stdout,
                           check=True, capture_output=True, timeout=30)
            return destination / "site", destination / "release.json"

        def race(parent, parent_tree, proposed, name):
            ref = f"refs/heads/{name}"
            git("update-ref", ref, parent, "0" * 40)
            competing = child(parent_tree, parent, f"concurrent {name} fixture")
            cas(ref, parent, parent, competing)
            cas(ref, competing, parent, proposed)

        git("init", "-q", "--initial-branch=state", "--template=")
        shutil.copytree(self.site, repo / "site")
        (repo / "release.json").write_bytes(marker_bytes)
        parent_tree = tree()
        parent = sha("commit-tree", parent_tree, "-m", "verified parent fixture")
        state_ref = "refs/heads/state"
        git("update-ref", state_ref, parent, "0" * 40)
        original_site, original_marker = self.site, marker
        self.site, marker = saved_snapshot(parent, self.root / "approved-parent")
        self.assertEqual(self.snapshot(self.site), original)
        self.assertEqual(marker.read_bytes(), marker_bytes)
        with self.candidate(marker, archive, provider) as (site, planned, record):
            self.assertEqual(planned["kind"], "stage")
            self.assertEqual(json.loads(planned["marker"])["pendingSport"], "football")
            self.assertFalse((site / "assets/old.js").exists())
            self.assertEqual((site / "assets/new.js").read_text(), "next")
            for mount in ("basketball", "handball", "pulls", "directory"):
                self.assertEqual(self.snapshot(site / mount), self.snapshot(self.site / mount))
            shutil.rmtree(repo / "site")
            shutil.copytree(site, repo / "site")
            (repo / "release.json").write_text(planned["marker"])
            pending_tree = tree()
            pending = child(pending_tree, parent, "pending fixture")
            race(parent, parent_tree, pending, "stage-race")
            cas(state_ref, parent, parent, pending)
            self.assertEqual(git("show", f"{pending}:release.json").stdout,
                             planned["marker"].encode())
            for mount in ("basketball", "handball", "pulls", "directory"):
                self.assertEqual(sha("rev-parse", f"{parent}:site/{mount}"),
                                 sha("rev-parse", f"{pending}:site/{mount}"))
        self.assertFalse(site.parent.exists())
        self.assertEqual(self.snapshot(self.site), original)
        self.assertEqual(marker.read_bytes(), marker_bytes)
        # Simulated failed deployment: recover from immutable local Git pending bytes only.
        archive.unlink()
        saved_site, saved_marker = saved_snapshot(pending, self.root / "saved")
        recovery = dict(site=str(saved_site), marker=str(saved_marker), selected=record)
        self.assertEqual(self.call("recover", **recovery), {"kind": "retry"})
        with self.assertRaisesRegex(ValueError, "identity mismatch"):
            self.call("recover", **(recovery | {"selected": record | {"runId": 999}}))
        sibling = saved_site / "handball/index.html"
        content = sibling.read_bytes()
        sibling.write_bytes(b"tampered")
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.call("recover", **recovery)
        sibling.write_bytes(content)
        self.assertEqual(sha("rev-parse", state_ref), pending)
        # Only model the pure confirmation decision after a hypothetical, separately
        # proven deployment. This fixture never calls or claims a Pages deployment.
        confirmed_marker = self.call("confirm", **recovery)
        (repo / "release.json").write_text(confirmed_marker)
        confirmed_tree = tree()
        confirmed = child(confirmed_tree, pending, "hypothetical confirmation fixture")
        self.assertEqual(sha("diff-tree", "--no-commit-id", "--name-only", "-r", confirmed), "release.json")
        self.assertEqual(sha("rev-parse", f"{pending}:site"), sha("rev-parse", f"{confirmed}:site"))
        race(pending, pending_tree, confirmed, "confirmation-race")
        cas(state_ref, pending, pending, confirmed)
        saved_marker.write_text(confirmed_marker)
        self.assertEqual(self.call("recover", **recovery), {"kind": "noop"})
        self.assertEqual(json.loads(saved_marker.read_text())["pendingSport"], None)
        self.assertEqual(self.snapshot(self.site), original)
        self.assertEqual(marker.read_bytes(), marker_bytes)
        self.assertEqual(self.snapshot(original_site), original)
        self.assertEqual(original_marker.read_bytes(), marker_bytes)

    def test_invalid_inputs_never_publish_or_change_saved_snapshot(self):
        marker = self.seed()
        self.version, self.commit = "2.0.0", "b" * 40
        archive = self.bundle("football")
        provider = self.provider(archive)
        initial = marker.read_bytes()
        def reject(inputs, regex):
            before = self.snapshot(self.site)
            marker_before = marker.read_bytes()
            paths_before = set(self.root.iterdir())
            real_temp = tempfile.TemporaryDirectory
            with patch.object(stage_preview.tempfile, "TemporaryDirectory",
                              side_effect=lambda: real_temp(dir=self.root)):
                with self.assertRaisesRegex(ValueError, regex), self.candidate(marker, archive, inputs):
                    self.fail("Invalid candidate accepted")
            self.assertEqual(self.snapshot(self.site), before)
            self.assertEqual(marker.read_bytes(), marker_before)
            self.assertEqual(set(self.root.iterdir()), paths_before)
        reject(provider | {"run": provider["run"] | {"head_sha": "c" * 40}}, "run identity")
        reject(provider | {"tagAbsence": provider["tagAbsence"] | {"ref": "refs/tags/wrong"}}, "absence")
        reject(provider | {"tagAbsence": provider["tagAbsence"] | {"status": 200}}, "absence")
        reject(provider | {"receipt": provider["receipt"] | {"manifestDigest": "0" * 64}},
               "receipt-bound manifest digest mismatch")
        artifact = provider["artifacts"]["artifacts"][0]
        reject(provider | {"artifacts": {"total_count": 1, "artifacts": [
            artifact | {"size_in_bytes": artifact["size_in_bytes"] + 1}]}}, "ordinary file")
        reject(provider | {
            "expected": provider["expected"] | {"artifactDigest": "0" * 64},
            "receipt": provider["receipt"] | {"artifactDigest": "0" * 64},
            "artifacts": {"total_count": 1, "artifacts": [artifact | {"digest": "sha256:" + "0" * 64}]},
        }, "digest or size mismatch")
        with ZipFile(archive, "a") as zipped:
            zipped.writestr("site/tampered.txt", "extra")
        reject(self.provider(archive), "manifest mismatch")
        archive.unlink()
        self.version = "0.9.0"
        archive = self.bundle("football")
        reject(self.provider(archive), "stale")
        self.version = "1.0.0"
        archive = self.bundle("football")
        reject(self.provider(archive), "identity collision")
        pending = json.loads(initial)
        pending["pendingSport"] = "basketball"
        marker.write_text(json.dumps(pending, separators=(",", ":")) + "\n")
        reject(self.provider(archive), "pending deployment")
        marker.write_bytes(initial)
        sibling = self.site / "basketball/index.html"
        sibling.write_bytes(b"tampered")
        reject(self.provider(archive), "digest mismatch")
        self.assertEqual(marker.read_bytes(), initial)


if __name__ == "__main__":
    unittest.main()
