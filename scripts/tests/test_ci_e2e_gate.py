import itertools
import os
import subprocess
import textwrap
import unittest
from pathlib import Path


class E2EGateTest(unittest.TestCase):
    def gate_job(self):
        workflow = (Path(__file__).resolve().parents[2] / ".github/workflows/ci.yml").read_text()
        self.assertEqual(workflow.count("\n  e2e:\n"), 1)
        return workflow.split("\n  e2e:\n", 1)[1]

    def test_required_gate_has_no_external_action(self):
        gate = self.gate_job()
        self.assertIn("name: E2E", gate)
        self.assertIn("needs: [changes, e2e_phone, e2e_tablet]", gate)
        self.assertIn("if: ${{ always() }}", gate)
        self.assertNotIn("uses:", gate)

    def test_all_status_combinations(self):
        # Exercise the actual inline gate, not a second implementation.
        script = self.gate_job().split("# BEGIN E2E GATE\n", 1)[1].split("# END E2E GATE", 1)[0]
        script = textwrap.dedent(script)
        statuses = ("success", "failure", "cancelled", "skipped", "")
        for detection, decision, phone, tablet in itertools.product(
            statuses, ("true", "false", "", "unexpected"), statuses, statuses
        ):
            with self.subTest(detection=detection, decision=decision, phone=phone, tablet=tablet):
                expected = detection == "success" and (
                    (decision == "true" and phone == tablet == "success")
                    or (decision == "false" and phone == tablet == "skipped")
                )
                result = subprocess.run(
                    ["bash", "-e", "-u", "-c", script],
                    env={**os.environ, "DETECTION": detection, "DECISION": decision,
                         "PHONE": phone, "TABLET": tablet},
                    capture_output=True, check=False,
                )
                self.assertEqual(result.returncode, 0 if expected else 1)
