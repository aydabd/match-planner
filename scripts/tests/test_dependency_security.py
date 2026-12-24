import base64
import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def security_module():
    path = ROOT / "scripts/check-dependencies.py"
    if not path.exists():
        raise AssertionError("dependency security gate not implemented")
    spec = importlib.util.spec_from_file_location("dependency_security", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def empty_audit():
    return {
        "auditReportVersion": 2,
        "vulnerabilities": {},
        "metadata": {
            "vulnerabilities": dict.fromkeys(
                ("info", "low", "moderate", "high", "critical", "total"), 0
            )
        },
    }


class DependencySecurityTest(unittest.TestCase):
    def test_only_complete_zero_advisory_report_passes(self):
        check = security_module().audit_errors
        self.assertEqual(check(0, empty_audit()), [])
        for severity in ("info", "low", "moderate", "high", "critical"):
            with self.subTest(severity=severity):
                report = empty_audit()
                report["metadata"]["vulnerabilities"][severity] = 1
                report["metadata"]["vulnerabilities"]["total"] = 1
                report["vulnerabilities"]["example"] = {"severity": severity}
                self.assertTrue(check(0, report))
        self.assertTrue(check(1, empty_audit()))
        self.assertTrue(check(0, {}))
        self.assertTrue(check(0, None))
        invalid = empty_audit()
        del invalid["metadata"]["vulnerabilities"]["low"]
        self.assertTrue(check(0, invalid))

    def test_exact_stable_and_integrity_lock(self):
        check = security_module().lock_errors
        manifest = {"devDependencies": {"tool": "1.2.3"}}
        lock = {
            "lockfileVersion": 3,
            "packages": {
                "": {"devDependencies": {"tool": "1.2.3"}},
                "node_modules/tool": {
                    "version": "1.2.3",
                    "resolved": "https://registry.npmjs.org/tool/-/tool-1.2.3.tgz",
                    "integrity": "sha512-" + base64.b64encode(bytes(64)).decode(),
                },
            },
        }
        self.assertEqual(check(manifest, lock), [])
        for field, value in (
            ("integrity", None),
            ("integrity", "sha1-deadbeef"),
            ("resolved", "https://untrusted.invalid/tool.tgz"),
            ("resolved", "https://registry.npmjs.org/other/-/other-1.2.3.tgz"),
            ("resolved", "https://registry.npmjs.org/tool/-/tool-1.2.4.tgz"),
            ("version", "1.2.4"),
            ("version", "1.2.3-rc.1"),
        ):
            with self.subTest(field=field, value=value):
                original = lock["packages"]["node_modules/tool"][field]
                lock["packages"]["node_modules/tool"][field] = value
                self.assertTrue(check(manifest, lock))
                lock["packages"]["node_modules/tool"][field] = original

        manifest["devDependencies"]["tool"] = "^1.2.3"
        self.assertTrue(check(manifest, lock))
        manifest["devDependencies"]["tool"] = "1.2.4"
        self.assertTrue(check(manifest, lock))

    def test_external_actions_are_immutable(self):
        check = security_module().workflow_errors
        sha = "a" * 40
        self.assertEqual(check(f"      - uses: actions/checkout@{sha} # v7.0.1"), [])
        self.assertEqual(check("    uses: ./.github/workflows/e2e-device.yml"), [])
        self.assertTrue(check("      - uses: actions/checkout@v7"))
        self.assertTrue(check("      - uses: actions/checkout@abcdefg"))
        self.assertTrue(check("      - uses: docker://example:latest"))
        self.assertTrue(check('      - "uses": actions/checkout@v7'))
        self.assertTrue(check("      - {uses: actions/checkout@v7}"))
        self.assertTrue(check("      - uses: ./../../outside"))
        self.assertTrue(check("      - uses: ./.github/workflows/missing.yml"))
        self.assertTrue(check(r'      - "\u0075ses": actions/checkout@v7'))

    def test_each_install_is_preceded_by_the_gate_and_ignores_scripts(self):
        workflow_dir = ROOT / ".github/workflows"
        for path in workflow_dir.glob("*.yml"):
            content = path.read_text()
            with self.subTest(workflow=path.name):
                self.assertEqual(security_module().workflow_errors(content), [])
                if "- run: npm ci" in content:
                    self.assertIn("- run: python3 scripts/check-dependencies.py", content)
                    self.assertLess(
                        content.index("- run: python3 scripts/check-dependencies.py"),
                        content.index("- run: npm ci"),
                    )
                    self.assertIn("- run: npm ci --ignore-scripts", content)
