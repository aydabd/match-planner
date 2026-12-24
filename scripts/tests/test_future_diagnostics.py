"""Exercise diagnostic report and read-only workflow boundaries without network."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from test_future_versions import SHA
import future_candidate as fc
import future_versions as fv

ROOT = Path(__file__).resolve().parents[2]


def diagnostic_module():
    try:
        import future_diagnostics
    except ModuleNotFoundError as e:
        raise AssertionError("Future diagnostic runner not implemented") from e
    return future_diagnostics


class FutureDiagnosticTest(unittest.TestCase):
    def test_strict_peer_conflict_keeps_forecast_and_safe_structured_signature(self):
        module = diagnostic_module()
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "out"
            forecast = {"base_commit": SHA, "packages": {"vite": {"candidate": "8.5.0-beta.0"}, "vitest": {"candidate": "5.2.0-beta.3"}}}
            def generate(root, target, *, diagnostics):
                diagnostics.update(stage="resolution", forecast=forecast)
                raise ValueError('Candidate lock resolution failed (exit 1): npm error code ERESOLVE\nnpm error peer vite@"^8.0.0" from vitest@5.2.0-beta.3\n::set-output name=bad::secret')
            with patch.object(fv, "clean_input_head", return_value=SHA), patch.object(fc, "generate", side_effect=generate):
                self.assertEqual(module.run_diagnostic(ROOT, SHA, output), 1)
            report = json.loads((output / "report.json").read_bytes())
            self.assertEqual(report["base_commit"], SHA)
            self.assertEqual(report["forecast"], forecast)
            self.assertEqual(report["failure"]["category"], "peer-conflict")
            self.assertEqual(report["failure"]["peer"], {"name": "vite", "range": "^8.0.0", "required_by": "vitest", "version": "5.2.0-beta.3"})
            self.assertNotIn("set-output", json.dumps(report))
            self.assertFalse((output / "candidate").exists())

    def test_wrong_expected_sha_fails_before_network(self):
        module = diagnostic_module()
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "out"
            with patch.object(fv, "clean_input_head", return_value=SHA), patch.object(fc, "generate") as generator:
                self.assertEqual(module.run_diagnostic(ROOT, "b" * 40, output), 1)
                generator.assert_not_called()
            self.assertEqual(json.loads((output / "report.json").read_bytes())["failure"]["category"], "invalid-baseline")

    def test_success_requires_all_three_files_and_matching_hashes(self):
        module = diagnostic_module()
        for tamper in (None, "missing", "digest", "base", "extra", "advisory", "missing-proof"):
            with self.subTest(tamper=tamper), tempfile.TemporaryDirectory() as temp:
                output = Path(temp) / "out"
                def generate(root, target, *, diagnostics):
                    diagnostics.update(stage="export", forecast={"base_commit": SHA})
                    files = {"package.json": b"{}", "package-lock.json": b"{}"}
                    evidence = {"schema_version": 1, "base_commit": SHA if tamper != "base" else "b" * 40, "status": "lock-validated-not-tested", "forecast": {"base_commit": SHA}, "audit": dict.fromkeys(("info", "low", "moderate", "high", "critical", "total"), 0), "sha256": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
                    if tamper == "advisory":
                        evidence["audit"]["low"] = 1
                    if tamper == "missing-proof":
                        del evidence["forecast"]
                    fc.export_candidate(target, files, evidence)
                    if tamper == "missing":
                        (target / "candidate.json").unlink()
                    if tamper == "digest":
                        (target / "package.json").write_bytes(b"changed")
                    if tamper == "extra":
                        (target / "other.txt").write_text("no")
                    return evidence
                with patch.object(fv, "clean_input_head", return_value=SHA), patch.object(fc, "generate", side_effect=generate):
                    self.assertEqual(module.run_diagnostic(ROOT, SHA, output), int(tamper is not None))
                report = json.loads((output / "report.json").read_bytes())
                self.assertEqual(report["status"], "blocked" if tamper else "lock-validated-not-tested")
                self.assertEqual("candidate" in report, tamper is None)

    def test_peer_fingerprint_ignores_unrelated_version_changes(self):
        module = diagnostic_module()
        failure = {"category": "peer-conflict", "code": "ERESOLVE", "peer": {"name": "vite", "range": "^8.0.0", "required_by": "vitest", "version": "5.2.0-beta.3"}}
        forecast = {"packages": {"vite": {"candidate": "8.5.0-beta.0"}, "vitest": {"candidate": "5.2.0-beta.3"}, "typescript": {"candidate": "7.2.0-dev.1"}}}
        signature = module.failure_fingerprint(failure, forecast)
        forecast["packages"]["typescript"]["candidate"] = "7.2.0-dev.2"
        self.assertEqual(module.failure_fingerprint(failure, forecast), signature)
        forecast["packages"]["vite"]["candidate"] = "8.5.0-beta.1"
        self.assertNotEqual(module.failure_fingerprint(failure, forecast), signature)

    def test_advisory_infrastructure_and_validation_are_distinct(self):
        module = diagnostic_module()
        for stage, error, category in (("audit", ValueError("Known advisories: low=1"), "known-advisory"), ("audit", ValueError("Missing report"), "audit-unavailable"), ("forecast", OSError("network"), "infrastructure"), ("lock-validation", ValueError("bad proof"), "invalid-candidate")):
            with self.subTest(stage=stage):
                self.assertEqual(module.classify(stage, error)["category"], category)

    def test_workflow_only_runs_trusted_main_and_never_grants_write_access(self):
        path = ROOT / ".github/workflows/future-compatibility.yml"
        self.assertTrue(path.is_file(), "future workflow missing")
        source = path.read_text()
        self.assertIn("  schedule:", source)
        self.assertIn("  workflow_dispatch:", source)
        self.assertIn("  contents: read", source)
        self.assertIn("github.ref == 'refs/heads/main' && github.ref_protected", source)
        self.assertIn("ref: ${{ github.sha }}", source)
        self.assertIn("persist-credentials: false", source)
        self.assertIn("EXPECTED_SHA: ${{ github.sha }}", source)
        self.assertIn('if: ${{ always() }}', source)
        self.assertIn('if: ${{ success() }}', source)
        self.assertEqual(source.count("retention-days: 7"), 2)
        self.assertEqual(source.count("if-no-files-found: error"), 2)
        for forbidden in ("pull_request", "workflow_run", "contents: write", "pages:", "id-token:", "secrets.", "npm ci", "git push", "deploy-pages"):
            self.assertNotIn(forbidden, source)
        self.assertIn("future_diagnostics.py", source)


if __name__ == "__main__":
    unittest.main()
