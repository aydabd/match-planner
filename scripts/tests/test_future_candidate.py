"""Future candidate generation is isolated from the stable dependency gate."""
import copy
import json
import hashlib
import subprocess
import os
import tempfile
import base64
import unittest
from pathlib import Path
from unittest.mock import patch

from test_dependency_security import empty_audit, security_module
from test_future_versions import INTEGRITY, SHA, pack
import future_versions as fv


def candidate_module():
    try:
        import future_candidate
    except ModuleNotFoundError as e:
        raise AssertionError("Future candidate generator not implemented") from e
    return future_candidate


def fixture():
    manifest = {"name": "test", "version": "1.0.0", "private": True,
                "scripts": {"build": "test"}, "devDependencies": {"tool": "1.0.0"}}
    proof = fv.choose_npm("tool", "1.0.0", pack("tool", {"latest": "1.0.0", "next": "2.0.0-beta.1"}))
    forecast = {"schema_version": 1, "base_commit": SHA, "packages": {"tool": proof}}
    expected = copy.deepcopy(manifest)
    expected["devDependencies"]["tool"] = proof["candidate"]
    lock = {"name": "test", "version": "1.0.0", "lockfileVersion": 3,
            "packages": {"": {"name": "test", "version": "1.0.0", "devDependencies": expected["devDependencies"]},
                         "node_modules/tool": {"version": proof["candidate"], "resolved": proof["tarball"], "integrity": INTEGRITY},
                         "node_modules/tool/node_modules/helper": {"version": "1.2.3", "resolved": "https://registry.npmjs.org/helper/-/helper-1.2.3.tgz", "integrity": INTEGRITY}}}
    return manifest, forecast, expected, lock


class FutureCandidateTest(unittest.TestCase):
    def test_candidate_only_replaces_existing_dependency_versions(self):
        base, forecast, expected, _ = fixture()
        original = copy.deepcopy(base)
        self.assertEqual(candidate_module().candidate_manifest(base, forecast, SHA), expected)
        self.assertEqual(base, original)

    def test_wrong_base_or_direct_package_set_rejected(self):
        module = candidate_module()
        for mutate in (lambda f: f.update(base_commit="b" * 40),
                       lambda f: f.update(schema_version=2),
                       lambda f: f["packages"].clear(),
                       lambda f: f["packages"].update(unknown=f["packages"]["tool"])):
            base, forecast, _, _ = fixture()
            mutate(forecast)
            with self.subTest(forecast=forecast), self.assertRaises(ValueError):
                module.candidate_manifest(base, forecast, SHA)

    def test_direct_proof_fails_closed(self):
        module = candidate_module()
        for key, value in (("candidate", "latest"), ("candidate", "0.9.9"),
                           ("current", "0.9.9"), ("tarball", "https://bad.invalid/x.tgz"),
                           ("integrity", "sha512-invalid"), ("source", "https://bad.invalid")):
            base, forecast, _, _ = fixture()
            forecast["packages"]["tool"][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                module.candidate_manifest(base, forecast, SHA)

    def test_future_exact_lock_accepted_but_stable_gate_still_rejects(self):
        _, forecast, manifest, lock = fixture()
        candidate_module().validate_lock(manifest, lock, forecast)
        self.assertTrue(security_module().lock_errors(manifest, lock))

    def test_prerelease_transitive_can_be_exact_but_not_range(self):
        _, forecast, manifest, lock = fixture()
        entry = lock["packages"]["node_modules/tool/node_modules/helper"]
        entry.update(version="1.3.0-rc.2", resolved="https://registry.npmjs.org/helper/-/helper-1.3.0-rc.2.tgz")
        candidate_module().validate_lock(manifest, lock, forecast)
        entry["version"] = "^1.3.0"
        with self.assertRaises(ValueError):
            candidate_module().validate_lock(manifest, lock, forecast)

    def test_lock_tampering_rejected(self):
        module = candidate_module()
        for key, value in (("integrity", "sha512-" + base64.b64encode(bytes([1]) * 64).decode()), ("resolved", "https://bad.invalid/tool.tgz"),
                           ("version", "2.0.0-beta.2"), ("link", True), ("name", "alias"),
                           ("dependencies", {"untrusted": "git+https://bad.invalid/repo"})):
            _, forecast, manifest, lock = fixture()
            lock["packages"]["node_modules/tool"][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                module.validate_lock(manifest, lock, forecast)

    def test_root_name_group_path_and_integrity_rejected(self):
        module = candidate_module()
        for mutate in (lambda l: l.update(name="different"),
                       lambda l: l["packages"][""].update(devDependencies={}),
                       lambda l: l["packages"].update({"outside/tool": l["packages"]["node_modules/tool"]}),
                       lambda l: l["packages"]["node_modules/tool/node_modules/helper"].update(integrity="bad")):
            _, forecast, manifest, lock = fixture()
            mutate(lock)
            with self.assertRaises(ValueError):
                module.validate_lock(manifest, lock, forecast)

    def test_node_checksum_has_exact_archive_and_no_ambiguity(self):
        module = candidate_module()
        name = "node-v27.0.0-alpha.1-linux-x64.tar.xz"
        digest = "a" * 64
        proof = module.node_distribution("27.0.0-alpha.1", f"{digest}  {name}\n")
        self.assertEqual(proof, {"url": f"https://nodejs.org/dist/v27.0.0-alpha.1/{name}", "sha256": digest})
        for text in ("", f"bad  {name}\n", f"{digest}  {name}\n{digest}  {name}\n"):
            with self.assertRaises(ValueError):
                module.node_distribution("27.0.0-alpha.1", text)

    def test_npm_is_executed_without_credentials_or_external_specs(self):
        module = candidate_module()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            with patch.dict(os.environ, {"PATH": "/bin", "NODE_AUTH_TOKEN": "sentinel", "NPM_CONFIG_REGISTRY": "https://bad.invalid", "GITHUB_TOKEN": "secret"}, clear=True):
                env = module.npm_environment(target)
            self.assertEqual(env["PATH"], "/bin")
            self.assertEqual(env["HOME"], directory)
            self.assertNotIn("NODE_AUTH_TOKEN", env)
            self.assertNotIn("GITHUB_TOKEN", env)
            self.assertNotIn("NPM_CONFIG_REGISTRY", env)
            args = module.npm_args("install")
            for flag in ("--package-lock-only", "--ignore-scripts", "--strict-peer-deps", "--allow-git=none", "--allow-remote=none", "--allow-file=none", "--allow-directory=none", "--registry=https://registry.npmjs.org"):
                self.assertIn(flag, args)
            self.assertNotIn("--force", args)
            self.assertNotIn("--legacy-peer-deps", args)

    def test_anonymous_transport_proxy_and_ca_are_preserved_but_proxy_auth_is_rejected(self):
        module = candidate_module()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            with patch.dict(os.environ, {"PATH": "/bin", "HTTPS_PROXY": "http://proxy.example:8080", "NODE_EXTRA_CA_CERTS": "/etc/ssl/certs/test.pem"}, clear=True):
                env = module.npm_environment(target)
                self.assertEqual(env["HTTPS_PROXY"], "http://proxy.example:8080")
                self.assertEqual(env["NODE_EXTRA_CA_CERTS"], "/etc/ssl/certs/test.pem")
            with patch.dict(os.environ, {"PATH": "/bin", "HTTPS_PROXY": "http://u:secret@proxy.example:8080"}, clear=True):
                with self.assertRaises(ValueError):
                    module.npm_environment(target)

    def test_authenticated_proxy_is_rejected_before_upstream_requests(self):
        module = candidate_module()
        base, _, _, lock = fixture()
        lock["packages"][""]["devDependencies"] = base["devDependencies"]
        lock["packages"]["node_modules/tool"].update(version="1.0.0", resolved="https://registry.npmjs.org/tool/-/tool-1.0.0.tgz")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "root"
            root.mkdir()
            output = Path(directory) / "output"
            def committed(_root, _sha, path):
                return module.json_bytes(base if path == "package.json" else lock)
            with patch.dict(os.environ, {"PATH": "/bin", "HTTPS_PROXY": "http://user:secret@proxy.example:8080"}, clear=True), patch.object(module, "committed", side_effect=committed), patch.object(fv, "clean_input_head", return_value=SHA), patch.object(fv, "forecast") as forecast, patch.object(module, "official_node_distribution") as checksum:
                with self.assertRaisesRegex(ValueError, "anonymous"):
                    module.generate(root, output)
                forecast.assert_not_called()
                checksum.assert_not_called()
            self.assertFalse(output.exists())

    def test_export_rejects_non_candidate_path_without_writing(self):
        module = candidate_module()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "output"
            with self.assertRaises(ValueError):
                module.export_candidate(output, {"../outside": b"bad"}, {})
            self.assertFalse(output.exists())
            self.assertFalse((Path(directory) / "outside").exists())

    def test_failed_export_does_not_leave_partial_candidate(self):
        module = candidate_module()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "output"
            original_open = Path.open
            def fail_second(file, *args, **kwargs):
                if file.name == "package-lock.json":
                    raise OSError("simulated write failure")
                return original_open(file, *args, **kwargs)
            with patch.object(Path, "open", fail_second):
                with self.assertRaises(OSError):
                    module.export_candidate(output, {"package.json": b"{}", "package-lock.json": b"{}"}, {})
            self.assertFalse(output.exists())

    def test_isolated_generation_exports_only_validated_metadata(self):
        module = candidate_module()
        base, forecast, expected, lock = fixture()
        forecast.update(node={"current": "26.1.0", "candidate": "27.0.0-alpha.1"},
                        npm={"current": "11.2.0", "candidate": "12.0.0"}, actions={})
        stable_lock = copy.deepcopy(lock)
        stable_lock["packages"][""]["devDependencies"] = base["devDependencies"]
        stable_lock["packages"]["node_modules/tool"].update(version="1.0.0", resolved="https://registry.npmjs.org/tool/-/tool-1.0.0.tgz")
        distribution = {"url": "https://nodejs.org/dist/v27.0.0-alpha.1/node-v27.0.0-alpha.1-linux-x64.tar.xz", "sha256": "a" * 64}
        for failure in (None, "resolution", "audit", "changed-lock", "changed-manifest"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                root = Path(directory) / "source"
                root.mkdir()
                output = Path(directory) / "output"
                def committed(_root, _sha, path):
                    return module.json_bytes(base if path == "package.json" else stable_lock)
                def run(args, cwd, **_):
                    self.assertNotEqual(cwd, root)
                    if args == ["node", "--version"]:
                        return subprocess.CompletedProcess(args, 0, "v26.1.0\n", "")
                    if args == ["npm", "--version"]:
                        return subprocess.CompletedProcess(args, 0, "11.2.0\n", "")
                    self.assertEqual(json.loads((cwd / "package.json").read_bytes()), expected)
                    if args[1] == "install":
                        (cwd / "package-lock.json").write_bytes(module.json_bytes(lock))
                        return subprocess.CompletedProcess(args, int(failure == "resolution"), "", "ERESOLVE")
                    self.assertEqual(args[1], "audit")
                    if failure == "changed-lock":
                        (cwd / "package-lock.json").write_text("{}")
                    if failure == "changed-manifest":
                        (cwd / "package.json").write_text("{}")
                    return subprocess.CompletedProcess(args, int(failure == "audit"), json.dumps(empty_audit()), "")
                with patch.object(module, "committed", side_effect=committed), patch.object(fv, "clean_input_head", return_value=SHA), patch.object(fv, "forecast", return_value=forecast), patch.object(module, "official_node_distribution", return_value=distribution), patch.object(module.subprocess, "run", side_effect=run):
                    if failure:
                        with self.assertRaises(ValueError):
                            module.generate(root, output)
                        self.assertFalse(output.exists())
                    else:
                        result = module.generate(root, output)
                        self.assertEqual(result["status"], "lock-validated-not-tested")
                        self.assertEqual(set(p.name for p in output.iterdir()), {"candidate.json", "package.json", "package-lock.json"})
                        self.assertEqual(json.loads((output / "package.json").read_bytes()), expected)
                        for name, digest in result["sha256"].items():
                            self.assertEqual(hashlib.sha256((output / name).read_bytes()).hexdigest(), digest)
                self.assertEqual(list(root.iterdir()), [])

    def test_audit_fails_on_any_severity_or_incomplete_response(self):
        module = candidate_module()
        self.assertEqual(module.audit_counts(0, json.dumps(empty_audit())), empty_audit()["metadata"]["vulnerabilities"])
        bad = empty_audit()
        bad["metadata"]["vulnerabilities"]["low"] = 1
        for code, report in ((0, bad), (1, empty_audit()), (0, {}), (0, "bad")):
            with self.assertRaises(ValueError):
                module.audit_counts(code, json.dumps(report))


if __name__ == "__main__":
    unittest.main()
