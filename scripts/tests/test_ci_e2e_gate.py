import itertools
import unittest

from scripts import ci_e2e_gate


class E2EGateTest(unittest.TestCase):
    def test_all_status_combinations(self):
        statuses = ("success", "failure", "cancelled", "skipped", "")
        for detection, decision, phone, tablet in itertools.product(
            statuses, ("true", "false", "", "unexpected"), statuses, statuses
        ):
            with self.subTest(detection=detection, decision=decision, phone=phone, tablet=tablet):
                expected = detection == "success" and (
                    (decision == "true" and phone == tablet == "success")
                    or (decision == "false" and phone == tablet == "skipped")
                )
                self.assertEqual(ci_e2e_gate.passed(detection, decision, phone, tablet), expected)
