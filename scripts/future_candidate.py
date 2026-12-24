"""Generate and validate future dependency metadata without installing or publishing it.

The stable interpreter and npm resolve a fresh isolated lock. A successful result
is diagnostic input to a later compatibility workflow, never a production release.
"""
import argparse
import copy
import hashlib
from http.client import HTTPException
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import future_versions as fv

ROOT = Path(__file__).resolve().parents[1]
GROUPS = ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")
PACKAGE_PATH = re.compile(r"node_modules/(?:@[a-z0-9._-]+/)?[a-z0-9._-]+"
                          r"(?:/node_modules/(?:@[a-z0-9._-]+/)?[a-z0-9._-]+)*")
REGISTRY_RANGE = re.compile(r"[a-zA-Z0-9.*^~<>=|+ -]*")

# Share the stable gate's integrity and audit checks, but never its version
# policy: the production entry point cannot opt in to prerelease validation.
_spec = importlib.util.spec_from_file_location("dependency_security", ROOT / "scripts/check-dependencies.py")
_security = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_security)


def tarball(name, version):
    if not fv.valid_package(name):
        raise ValueError(f"Invalid registry package name: {name}")
    fv.semver(version)
    return f"{fv.REGISTRY}{name}/-/{name.split('/')[-1]}-{version}.tgz"


def candidate_manifest(baseline, forecast, base):
    if (forecast.get("schema_version") != 1 or not fv.SHA.fullmatch(base)
            or forecast.get("base_commit") != base):
        raise ValueError("Forecast is not for the exact stable base")
    selected = forecast["packages"]
    expected = {name for group in GROUPS for name in baseline.get(group, {})}
    if set(selected) != expected or "npm" in selected:
        raise ValueError("Forecast direct package set differs from baseline")
    manifest = copy.deepcopy(baseline)
    for group in GROUPS:
        for name, current in baseline.get(group, {}).items():
            record = selected[name]
            version = record["candidate"]
            if (not fv.stable(current) or record["current"] != current
                    or fv.semver(version) < fv.semver(current)
                    or record["source"] != fv.npm_url(name)
                    or record["tarball"] != tarball(name, version)
                    or not _security.integrity_ok(record["integrity"])):
                raise ValueError(f"{name}: invalid candidate provenance or version")
            manifest[group][name] = version
    return manifest


def validate_lock(manifest, lock, forecast):
    packages = lock.get("packages", {})
    if lock.get("lockfileVersion") != 3 or "" not in packages:
        raise ValueError("Expected candidate npm lockfile v3")
    root = packages[""]
    for key in ("name", "version"):
        if lock.get(key) != manifest.get(key) or root.get(key) != manifest.get(key):
            raise ValueError(f"Candidate lock {key} differs from manifest")
    for group in GROUPS:
        if root.get(group, {}) != manifest.get(group, {}):
            raise ValueError(f"Candidate lock {group} differs from manifest")
        for name, version in manifest.get(group, {}).items():
            proof = forecast["packages"][name]
            entry = packages.get(f"node_modules/{name}", {})
            if (entry.get("version") != version or proof["candidate"] != version
                    or entry.get("resolved") != proof["tarball"]
                    or entry.get("integrity") != proof["integrity"]):
                raise ValueError(f"{name}: direct locked package differs from forecast")
    for path, entry in packages.items():
        if not path:
            continue
        if not PACKAGE_PATH.fullmatch(path):
            raise ValueError(f"Unsupported lock package path: {path}")
        names = path.removeprefix("node_modules/").split("/node_modules/")
        name = names[-1]
        if (any(not fv.valid_package(part) for part in names)
                or entry.get("name", name) != name or entry.get("link")
                or entry.get("resolved") != tarball(name, entry["version"])
                or not _security.integrity_ok(entry.get("integrity"))):
            raise ValueError(f"{path}: expected canonical exact registry lock with SHA-512")
        # Git, URLs, file/link/workspace, aliases and other external specs
        # must not sneak into an optional dependency either.
        for group in GROUPS:
            for dependency, spec in entry.get(group, {}).items():
                if (not fv.valid_package(dependency) or not isinstance(spec, str)
                        or not REGISTRY_RANGE.fullmatch(spec)):
                    raise ValueError(f"{path}: unsupported dependency specification for {dependency}")


def node_distribution(version, checksums):
    fv.semver(version)
    filename = f"node-v{version}-linux-x64.tar.xz"
    matches = [line.split()[0] for line in checksums.splitlines()
               if len(line.split()) == 2 and line.split()[1] == filename]
    if len(matches) != 1 or not re.fullmatch(r"[0-9a-f]{64}", matches[0]):
        raise ValueError(f"Missing or ambiguous official checksum for {filename}")
    return {"url": f"https://nodejs.org/dist/v{version}/{filename}", "sha256": matches[0]}


def official_node_distribution(version):
    fv.semver(version)
    url = f"https://nodejs.org/dist/v{version}/SHASUMS256.txt"
    with urllib.request.build_opener(fv.NoRedirect()).open(url, timeout=30) as response:
        if response.geturl() != url:
            raise ValueError("Unexpected Node checksum endpoint")
        checksums = response.read(128 * 1024 + 1)
    if len(checksums) > 128 * 1024:
        raise ValueError("Node checksum metadata too large")
    return node_distribution(version, checksums.decode("ascii"))


def npm_environment(directory):
    env = {"PATH": os.environ["PATH"], "HOME": str(directory), "CI": "true",
           "NPM_CONFIG_USERCONFIG": str(directory / "empty-user-npmrc"),
           "NPM_CONFIG_GLOBALCONFIG": str(directory / "empty-global-npmrc"),
           "NPM_CONFIG_CACHE": str(directory / "cache")}
    # Some isolated runners require an anonymous outbound proxy and a trusted
    # CA bundle. Do not copy npm configuration, tokens, or proxy credentials.
    for key in ("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "https_proxy", "http_proxy", "all_proxy"):
        if key in os.environ:
            proxy = urllib.parse.urlsplit(os.environ[key])
            schemes = ("http", "https", "socks5", "socks5h") if key.lower() == "all_proxy" else ("http", "https")
            if (proxy.scheme not in schemes or not proxy.hostname
                    or proxy.username is not None or proxy.password is not None
                    or proxy.query or proxy.fragment or proxy.path not in ("", "/")):
                raise ValueError("Only anonymous transport proxies are supported")
            env[key] = os.environ[key]
    for key in ("NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"):
        if key in os.environ:
            env[key] = os.environ[key]
    return env


def npm_args(action):
    common = ["npm", action, "--package-lock-only", "--ignore-scripts", "--strict-peer-deps",
              "--allow-git=none", "--allow-remote=none", "--allow-file=none", "--allow-directory=none",
              "--registry=https://registry.npmjs.org", "--fetch-retries=1", "--fetch-timeout=30000", "--include=dev", "--include=optional", "--include=peer"]
    if action == "install":
        return common + ["--no-audit", "--no-fund", "--lockfile-version=3"]
    if action == "audit":
        return common + ["--audit-level=low", "--json"]
    raise ValueError("Unexpected npm action")


def audit_counts(returncode, stdout):
    try:
        report = json.loads(stdout)
    except json.JSONDecodeError:
        report = None
    errors = _security.audit_errors(returncode, report)
    if errors:
        raise ValueError("; ".join(errors))
    return report["metadata"]["vulnerabilities"]


def json_bytes(value):
    return (json.dumps(value, indent="\t", ensure_ascii=False) + "\n").encode()


def committed(root, head, path):
    return subprocess.check_output(["git", "show", f"{head}:{path}"], cwd=root)


def export_candidate(output, files, evidence):
    # candidate.json is the completion marker, written last. On I/O failure,
    # remove only the files created by this invocation, not any preexisting data.
    if set(files) != {"package.json", "package-lock.json"}:
        raise ValueError("Only the two candidate dependency manifests may be exported")
    output.mkdir()
    created = []
    try:
        for name, data in (*files.items(), ("candidate.json", json_bytes(evidence))):
            path = output / name
            with path.open("xb") as stream:
                created.append(path)
                stream.write(data)
    except OSError:
        for path in created:
            path.unlink(missing_ok=True)
        output.rmdir()
        raise


def generate(root, output, *, diagnostics=None):
    if diagnostics is None:
        diagnostics = {}
    diagnostics["stage"] = "baseline"
    output = output.resolve()
    if output.is_relative_to(root.resolve()) or output.exists():
        raise ValueError("Output must be a new directory outside the checkout")
    base = fv.clean_input_head(root)
    baseline = json.loads(committed(root, base, "package.json"))
    lock_bytes = committed(root, base, "package-lock.json")
    errors = _security.lock_errors(baseline, json.loads(lock_bytes))
    if errors:
        raise ValueError("Invalid stable baseline: " + "; ".join(errors))
    with tempfile.TemporaryDirectory(prefix="matchplanner-future-") as temp:
        directory = Path(temp)
        # Reject authenticated proxies before urllib or npm can contact upstream.
        env = npm_environment(directory)
        diagnostics["stage"] = "forecast"
        forecast = fv.forecast(root)
        diagnostics["forecast"] = forecast
        manifest = candidate_manifest(baseline, forecast, base)
        node_proof = official_node_distribution(forecast["node"]["candidate"])
        diagnostics["node_distribution"] = node_proof
        diagnostics["stage"] = "generator"
        def run(args):
            return subprocess.run(args, cwd=directory, env=env, capture_output=True,
                                  text=True, timeout=180, check=False)
        node, npm = run(["node", "--version"]), run(["npm", "--version"])
        if (node.returncode or npm.returncode or node.stdout.strip() != "v" + forecast["node"]["current"]
                or npm.stdout.strip() != forecast["npm"]["current"]):
            raise ValueError("Generation requires the exact trusted stable Node and bundled npm")
        candidate_bytes = json_bytes(manifest)
        (directory / "package.json").write_bytes(candidate_bytes)
        (directory / "package-lock.json").write_bytes(lock_bytes)
        diagnostics["stage"] = "resolution"
        resolution = run(npm_args("install"))
        if resolution.returncode:
            raise ValueError(f"Candidate lock resolution failed (exit {resolution.returncode}): "
                             + resolution.stderr[-4000:])
        if (directory / "package.json").read_bytes() != candidate_bytes or (directory / "node_modules").exists():
            raise ValueError("Lock resolution modified manifest or installed packages")
        resolved_bytes = (directory / "package-lock.json").read_bytes()
        diagnostics["stage"] = "lock-validation"
        validate_lock(manifest, json.loads(resolved_bytes), forecast)
        diagnostics["stage"] = "audit"
        audit = run(npm_args("audit"))
        counts = audit_counts(audit.returncode, audit.stdout)
        if ((directory / "package-lock.json").read_bytes() != resolved_bytes
                or (directory / "package.json").read_bytes() != candidate_bytes
                or (directory / "node_modules").exists()):
            raise ValueError("Audit changed validated metadata or installed packages")
        if fv.clean_input_head(root) != base:
            raise ValueError("Stable input changed during candidate generation")
        files = {"package.json": candidate_bytes, "package-lock.json": resolved_bytes}
        evidence = {"schema_version": 1, "base_commit": base, "forecast": forecast,
                    "node_distribution": node_proof, "generator": {"node": node.stdout.strip()[1:], "npm": npm.stdout.strip()},
                    "sha256": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()},
                    "audit": counts, "status": "lock-validated-not-tested"}
        # Build everything in isolation. Only validated metadata is exported.
        diagnostics["stage"] = "export"
        export_candidate(output, files, evidence)
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        evidence = generate(ROOT, args.output)
    except (ValueError, KeyError, TypeError, AttributeError, OSError, HTTPException, subprocess.SubprocessError) as error:
        print(f"Future candidate unavailable: {error}", file=sys.stderr)
        return 1
    print(json.dumps(evidence, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
