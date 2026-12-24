"""Fail closed on unstable/unlocked dependencies, unpinned Actions or npm advisories."""
import base64
import binascii
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SEVERITIES = ("info", "low", "moderate", "high", "critical", "total")
STABLE = re.compile(r"\d+\.\d+\.\d+")
EXTERNAL_ACTION = re.compile(r"[\w.-]+/[\w./-]+@[0-9a-f]{40}")


def integrity_ok(value):
    if not isinstance(value, str) or not value.startswith("sha512-"):
        return False
    try:
        return len(base64.b64decode(value[7:], validate=True)) == 64
    except (ValueError, binascii.Error):
        return False


def registry_ok(value):
    if not isinstance(value, str):
        return False
    try:
        url = urlsplit(value)
        return (
            url.scheme == "https"
            and url.netloc == "registry.npmjs.org"
            and url.path.endswith(".tgz")
            and not url.query
            and not url.fragment
        )
    except ValueError:
        return False


def lock_errors(manifest, lock):
    packages = lock.get("packages", {})
    if lock.get("lockfileVersion") != 3 or "" not in packages:
        return ["Expected npm lockfile v3 with root package"]
    errors = []
    for group in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        expected = manifest.get(group, {})
        if packages[""].get(group, {}) != expected:
            errors.append(f"{group} differs between manifest and lock")
        for name, version in expected.items():
            if not isinstance(version, str) or not STABLE.fullmatch(version):
                errors.append(f"{name}: direct version must be exact and stable")
    for path, entry in packages.items():
        if not path:
            continue
        version = entry.get("version")
        if not isinstance(version, str) or not STABLE.fullmatch(version):
            errors.append(f"{path}: locked version must be stable")
        if not registry_ok(entry.get("resolved")):
            errors.append(f"{path}: expected approved npm registry tarball")
        if not integrity_ok(entry.get("integrity")):
            errors.append(f"{path}: missing or invalid SHA-512 integrity")
    return errors


def workflow_errors(source):
    errors = []
    for line in source.splitlines():
        match = re.match(r"^\s*(?:-\s*)?uses:\s*(.*?)\s*$", line)
        if not match:
            continue
        target = match.group(1).split(" #", 1)[0].strip().strip("'\"")
        if target.startswith("./"):
            continue  # Local workflows are part of the checked-out commit.
        if not EXTERNAL_ACTION.fullmatch(target):
            errors.append(f"External Action must use a full commit SHA: {target}")
    return errors


def audit_errors(returncode, report):
    if not isinstance(report, dict) or report.get("auditReportVersion") != 2:
        return ["Missing or unsupported npm audit report"]
    metadata = report.get("metadata")
    counts = metadata.get("vulnerabilities") if isinstance(metadata, dict) else None
    if not isinstance(counts, dict) or any(
        type(counts.get(level)) is not int or counts[level] < 0
        for level in SEVERITIES
    ) or not isinstance(report.get("vulnerabilities"), dict):
        return ["Incomplete npm audit report"]
    errors = []
    if any(counts[level] for level in SEVERITIES) or report["vulnerabilities"]:
        errors.append("Known advisories: " + ", ".join(
            f"{level}={counts[level]}" for level in SEVERITIES
        ))
    if returncode != 0:
        errors.append(f"npm audit failed with exit status {returncode}")
    return errors


def main():
    errors = lock_errors(
        json.loads((ROOT / "package.json").read_text()),
        json.loads((ROOT / "package-lock.json").read_text()),
    )
    for path in sorted((ROOT / ".github/workflows").glob("*.y*ml")):
        errors.extend(f"{path.name}: {error}" for error in workflow_errors(path.read_text()))
    if not errors:
        audit = subprocess.run(
            ["npm", "audit", "--package-lock-only", "--ignore-scripts",
             "--include=dev", "--include=optional", "--audit-level=low", "--json"],
            cwd=ROOT, capture_output=True, text=True, check=False,
        )
        try:
            report = json.loads(audit.stdout)
        except json.JSONDecodeError:
            report = None
        errors.extend(audit_errors(audit.returncode, report))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Dependency lock, Action pins and all-severity npm audit passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
