"""Fail closed on unstable/unlocked dependencies, unpinned Actions or npm advisories."""
import base64
import binascii
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEVERITIES = ("info", "low", "moderate", "high", "critical", "total")
STABLE = re.compile(r"\d+\.\d+\.\d+")
EXTERNAL_ACTION = re.compile(r"[\w.-]+/[\w./-]+@[0-9a-f]{40}")
PACKAGE = re.compile(r"(?:@[a-z0-9._-]+/)?[a-z0-9._-]+")
LOCAL_WORKFLOW = re.compile(r"\./\.github/workflows/[a-zA-Z0-9_.-]+\.ya?ml")


def integrity_ok(value):
    if not isinstance(value, str) or not value.startswith("sha512-"):
        return False
    try:
        return len(base64.b64decode(value[7:], validate=True)) == 64
    except (ValueError, binascii.Error):
        return False


def registry_ok(path, entry):
    # npm lock keys encode the installed package name (including scope).
    # Alias/link/git packages are not supported by this registry-only policy.
    name = path.rsplit("node_modules/", 1)[-1]
    version = entry.get("version")
    if not PACKAGE.fullmatch(name) or entry.get("name", name) != name:
        return False
    if not isinstance(version, str) or not STABLE.fullmatch(version):
        return False
    expected = f"https://registry.npmjs.org/{name}/-/{name.split('/')[-1]}-{version}.tgz"
    return entry.get("resolved") == expected and not entry.get("link")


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
            elif packages.get(f"node_modules/{name}", {}).get("version") != version:
                errors.append(f"{name}: direct resolved version differs from manifest")
    for path, entry in packages.items():
        if not path:
            continue
        version = entry.get("version")
        if not isinstance(version, str) or not STABLE.fullmatch(version):
            errors.append(f"{path}: locked version must be stable")
        if not registry_ok(path, entry):
            errors.append(f"{path}: expected canonical npm registry tarball for name and version")
        if not integrity_ok(entry.get("integrity")):
            errors.append(f"{path}: missing or invalid SHA-512 integrity")
    return errors


def workflow_errors(source, root=ROOT):
    # Canonical block-style workflow convention, in addition to GitHub's
    # native full-SHA rule (which is the authoritative YAML-aware enforcement).
    errors = []
    for line in source.splitlines():
        # Reject alternative key syntax/flow uses rather than silently ignoring
        # it. The repository uses plain keys, not YAML aliases or complex keys.
        if re.search(r"""(?:^\s*(?:-\s*)?|[{,]\s*)["'](?:\\.|[^"'])*["']\s*:""", line) or re.match(r"^\s*(?:-\s*)?(?:[?]\s|[&*][\w-])", line):
            errors.append("Use canonical plain YAML workflow keys")
            continue
        match = re.match(r"^\s*(?:-\s*)?uses:\s*(.*?)\s*$", line)
        if not match:
            if re.search(r"(?:^|[\s{,])uses\s*:", line):
                errors.append("Use canonical block-style Action references")
            continue
        target = match.group(1).split(" #", 1)[0].strip().strip("'\"")
        if target.startswith("./"):
            # Only repository-local reusable workflows are allowed for now.
            # Composite actions need a separate validation design.
            if not LOCAL_WORKFLOW.fullmatch(target) or not (root / target).is_file():
                errors.append(f"Unsupported local Action reference: {target}")
        elif not EXTERNAL_ACTION.fullmatch(target):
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
             "--include=dev", "--include=optional", "--include=peer",
             "--registry=https://registry.npmjs.org", "--audit-level=low", "--json"],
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
