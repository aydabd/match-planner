"""Read-only future compatibility diagnostic. A blocked candidate is a failed run."""
import argparse
import hashlib
from http.client import HTTPException
import json
import re
import subprocess
import sys
from pathlib import Path

import future_candidate as fc
import future_versions as fv

FILES = {"package.json", "package-lock.json"}
ERRORS = (ValueError, KeyError, TypeError, AttributeError, OSError, HTTPException, subprocess.SubprocessError)


def classify(stage, error):
    # Never print raw upstream/npm output or exception text into workflow logs.
    # Only extract narrowly validated diagnostic fields from known error forms.
    message = str(error)
    code = re.search(r"(?m)^.*npm error code ([A-Z0-9_]+)\s*$", message) if stage == "resolution" else None
    if code and code.group(1) == "ERESOLVE":
        failure = {"category": "peer-conflict", "code": "ERESOLVE"}
        peer = re.search(r'(?m)^npm error peer (@?[a-z0-9._/-]+)@"([^"\n]+)" from (@?[a-z0-9._/-]+)@([^\s]+)$', message)
        if peer:
            name, constraint, required_by, version = peer.groups()
            if fv.valid_package(name) and fv.valid_package(required_by) and fc.REGISTRY_RANGE.fullmatch(constraint):
                try:
                    fv.semver(version)
                except ValueError:
                    pass
                else:
                    failure["peer"] = {"name": name, "range": constraint, "required_by": required_by, "version": version}
        return failure
    if stage == "audit":
        counts = re.search(r"Known advisories: ((?:[a-z]+=[0-9]+(?:, )?)+)", message)
        if counts:
            levels = {key: int(count) for key, count in re.findall(r"([a-z]+)=([0-9]+)", counts.group(1))}
            return {"category": "known-advisory", "counts": levels}
        return {"category": "audit-unavailable"}
    if stage == "baseline":
        return {"category": "invalid-baseline"}
    if isinstance(error, (OSError, HTTPException, subprocess.SubprocessError)):
        return {"category": "infrastructure"}
    if stage == "resolution":
        return {"category": "dependency-resolution-failed", **({"code": code.group(1)} if code else {})}
    return {"category": "invalid-candidate"}


def verify_export(directory, evidence, base):
    audit = evidence.get("audit", {})
    if (evidence.get("schema_version") != 1 or evidence.get("base_commit") != base
            or evidence.get("forecast", {}).get("base_commit") != base
            or evidence.get("status") != "lock-validated-not-tested"
            or set(audit) != {"info", "low", "moderate", "high", "critical", "total"}
            or any(type(value) is not int or value != 0 for value in audit.values())
            or set(evidence.get("sha256", {})) != FILES
            or not directory.is_dir() or directory.is_symlink()
            or {path.name for path in directory.iterdir()} != FILES | {"candidate.json"}):
        raise ValueError("Missing or inconsistent candidate completion evidence")
    for name in FILES | {"candidate.json"}:
        path = directory / name
        if path.is_symlink() or not path.is_file():
            raise ValueError("Unexpected candidate file type")
        if name in FILES and hashlib.sha256(path.read_bytes()).hexdigest() != evidence["sha256"][name]:
            raise ValueError("Candidate digest mismatch")
    if json.loads((directory / "candidate.json").read_bytes()) != evidence:
        raise ValueError("Candidate completion marker differs from result")


def failure_fingerprint(failure, forecast):
    # Peer conflicts are keyed to the involved tools, not unrelated upgrades.
    # Generic failures without a component use the complete candidate set.
    versions = {name: record["candidate"] for name, record in forecast.get("packages", {}).items()}
    if "peer" in failure:
        peer = failure["peer"]
        versions = {name: versions.get(name) for name in (peer["name"], peer["required_by"])}
    else:
        for name in ("node", "npm"):
            if name in forecast:
                versions[name] = forecast[name]["candidate"]
        versions.update({f"action:{name}": record["commit"] for name, record in forecast.get("actions", {}).items()})
    fingerprint = json.dumps({"versions": versions, "failure": failure}, sort_keys=True)
    return hashlib.sha256(fingerprint.encode()).hexdigest()


def run_diagnostic(root, expected_sha, output):
    output = output.resolve()
    if output.is_relative_to(root.resolve()) or output.exists():
        raise ValueError("Diagnostic directory must be new and outside checkout")
    output.mkdir()
    details = {"stage": "baseline"}
    report = {"schema_version": 1, "status": "blocked", "base_commit": None}
    try:
        actual = fv.clean_input_head(root)
        report["base_commit"] = actual
        if not fv.SHA.fullmatch(expected_sha) or actual != expected_sha:
            raise ValueError("Unexpected checkout SHA")
        evidence = fc.generate(root, output / "candidate", diagnostics=details)
        details["stage"] = "export"
        verify_export(output / "candidate", evidence, actual)
        if fv.clean_input_head(root) != actual:
            raise ValueError("Input commit changed after generation")
        report.update(status="lock-validated-not-tested", candidate=evidence)
    except ERRORS as error:
        report.update(details, failure=classify(details["stage"], error))
        report["failure_fingerprint"] = failure_fingerprint(report["failure"], details.get("forecast", {}))
    with (output / "report.json").open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2, sort_keys=True)
        stream.write("\n")
    print("Future candidate lock validated (not runtime-tested)." if "candidate" in report else "Future candidate blocked. See diagnostic artifact.")
    return int(report["status"] == "blocked")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected-sha", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        return run_diagnostic(fc.ROOT, args.expected_sha, args.output)
    except ERRORS:
        print("Future diagnostic unavailable; no complete report.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
