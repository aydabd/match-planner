"""Stable required E2E check: accept only the two explicitly valid outcomes."""
import os


def passed(detection, decision, phone, tablet):
    return detection == "success" and (
        (decision == "true" and phone == tablet == "success")
        or (decision == "false" and phone == tablet == "skipped")
    )


def main():
    detection, decision, phone, tablet = (
        os.environ.get(key, "") for key in ("DETECTION", "DECISION", "PHONE", "TABLET")
    )
    if not passed(detection, decision, phone, tablet):
        print("E2E gate failed: classification or device checks did not complete as required.")
        return 1
    print("Both device suites passed." if decision == "true" else "E2E safely skipped by classification.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
