"""Read-only, fail-closed forecast of published future toolchain versions.

No package install, workflow modification or branch operation is performed.
The report describes candidates, not security approval or compatibility.
"""
import base64
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException, IncompleteRead
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHANNELS = ("alpha", "beta", "rc", "next", "canary", "preview", "experimental", "nightly")
VERSION = re.compile(
    r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
)
PACKAGE = re.compile(r"(?:@[a-z0-9._-]+/)?[a-z0-9._-]+")
REPO = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
SHA = re.compile(r"[0-9a-f]{40}")
NODE_INDEX = "https://nodejs.org/dist/index.json"
GITHUB = "https://api.github.com/repos/"
REGISTRY = "https://registry.npmjs.org/"


def semver(version):
    """Sort by SemVer precedence; build metadata does not change precedence."""
    match = VERSION.fullmatch(version) if isinstance(version, str) else None
    if not match:
        raise ValueError(f"Invalid exact SemVer: {version!r}")
    core = tuple(map(int, match.groups()[:3]))
    prerelease = match.group(4)
    identifiers = []
    for part in prerelease.split(".") if prerelease else ():
        if part.isdigit():
            if len(part) > 1 and part.startswith("0"):
                raise ValueError(f"Invalid numeric prerelease: {version!r}")
            identifiers.append((0, int(part)))
        else:
            identifiers.append((1, part))
    return (*core, prerelease is None, tuple(identifiers))


def version_order(version):
    # Build metadata has no SemVer precedence. Use its exact text only as a
    # deterministic tie-break when two published identifiers have equal precedence.
    return semver(version), version


def stable(version):
    return semver(version)[3]


def channel(tag):
    return tag == "latest" or tag.split("-", 1)[0] in CHANNELS


def prerelease_channel(version):
    prefix = VERSION.fullmatch(version).group(4)
    return prefix is None or any(re.match(rf"{label}(?:[.0-9-]|$)", prefix, re.IGNORECASE)
                                 for label in CHANNELS)


def result(current, candidate, status, **proof):
    return {"current": current, "candidate": candidate, "changed": candidate != current,
            "status": status, **proof}


def selection_status(current, candidate, versions):
    if stable(candidate):
        if any(not stable(v) and semver(v) < semver(candidate) for v in versions):
            return "stale-prerelease"
        return "stable-fallback"
    return "candidate"


def valid_package(name):
    return PACKAGE.fullmatch(name) and all(part not in (".", "..") for part in name.removeprefix("@").split("/"))


def npm_url(name):
    if not valid_package(name):
        raise ValueError(f"Invalid npm package: {name!r}")
    return REGISTRY + urllib.parse.quote(name, safe="@")


def npm_proof(name, version, data):
    entry = data["versions"].get(version)
    if not isinstance(entry, dict) or entry.get("name") != name or entry.get("version") != version:
        raise ValueError(f"{name}@{version}: missing/mismatched registry record")
    dist = entry.get("dist", {})
    expected = f"{REGISTRY}{name}/-/{name.split('/')[-1]}-{version}.tgz"
    integrity = dist.get("integrity")
    try:
        valid = isinstance(integrity, str) and integrity.startswith("sha512-") and len(
            base64.b64decode(integrity[7:], validate=True)
        ) == 64
    except ValueError:
        valid = False
    if dist.get("tarball") != expected or not valid:
        raise ValueError(f"{name}@{version}: untrusted tarball or missing SHA-512")
    if entry.get("deprecated"):
        raise ValueError(f"{name}@{version}: deprecated published version")
    return {"source": npm_url(name), "tarball": expected, "integrity": integrity}


def npm_candidates(name, data):
    npm_url(name)
    if data.get("name") != name or not isinstance(data.get("versions"), dict):
        raise ValueError(f"{name}: invalid package metadata")
    tags = data.get("dist-tags")
    if not isinstance(tags, dict) or "latest" not in tags or not stable(tags["latest"]):
        raise ValueError(f"{name}: missing stable latest tag")
    versions = {}
    for tag, version in sorted(tags.items()):
        if channel(tag):
            semver(version)
            # Dist-tags, not arbitrary package versions or Git HEAD, nominate candidates.
            # Historical tags may lack modern integrity; only candidates we can select
            # require archive proof. Every nominated tag must still refer to a release.
            entry = data["versions"].get(version)
            if not isinstance(entry, dict) or entry.get("name") != name or entry.get("version") != version:
                raise ValueError(f"{name}@{version}: missing/mismatched registry record")
            versions.setdefault(version, tag)
    return versions


def choose_npm(name, current, data):
    if not stable(current):
        raise ValueError(f"{name}: current baseline is not stable")
    versions = npm_candidates(name, data)
    eligible = [v for v in versions if semver(v) >= semver(current)]
    if not eligible:
        raise ValueError(f"{name}: published tags below current baseline")
    for version in eligible:
        npm_proof(name, version, data)
    candidate = max(eligible, key=version_order)
    return result(current, candidate, selection_status(current, candidate, versions),
                  tag=versions[candidate], **npm_proof(name, candidate, data))


def choose_vitest(current, coverage_current, vitest, coverage):
    first = npm_candidates("vitest", vitest)
    second = npm_candidates("@vitest/coverage-v8", coverage)
    # A tag from either registry may nominate; both must publish an exact copy.
    eligible = [v for v in first.keys() | second.keys()
                if v in vitest["versions"] and v in coverage["versions"]
                and semver(v) >= max(semver(current), semver(coverage_current))]
    if not eligible:
        raise ValueError("Vitest and coverage: no common non-downgrade published candidate")
    candidate = max(eligible, key=version_order)
    output = []
    for name, baseline, data, tags in (
        ("vitest", current, vitest, first),
        ("@vitest/coverage-v8", coverage_current, coverage, second),
    ):
        status = "pair-aligned" if candidate != max(tags, key=version_order) else selection_status(
            baseline, candidate, tags)
        output.append(result(baseline, candidate, status, tag=tags.get(candidate),
                             **npm_proof(name, candidate, data)))
    return output


def choose_node_types(current, node, data):
    tags = npm_candidates("@types/node", data)
    eligible = [v for v in data["versions"] if semver(v)[0] == semver(node)[0]
                and semver(v) >= semver(current) and (stable(v) or v in tags)]
    if not eligible:
        # Keep the checked-in types; compatibility of a future Node major is unverified.
        return result(current, current, "types-gap", tag=tags.get(current),
                      **npm_proof("@types/node", current, data))
    candidate = max(eligible, key=version_order)
    return result(current, candidate, selection_status(current, candidate, tags),
                  tag=tags.get(candidate), **npm_proof("@types/node", candidate, data))


def choose_node(current, rows):
    if not stable(current) or not isinstance(rows, list) or not rows:
        raise ValueError("Invalid Node baseline or dist index")
    choices = {}
    for row in rows:
        tag = row["version"]
        if not tag.startswith("v"):
            raise ValueError(f"Unexpected Node release version: {tag}")
        ver = tag[1:]
        precedence = semver(ver)
        if precedence >= semver(current) and prerelease_channel(ver):
            if not isinstance(row.get("files"), list):
                raise ValueError(f"Node {tag}: missing files")
            if "linux-x64" in row["files"]:
                if ver in choices:
                    raise ValueError(f"Duplicate Node version: {tag}")
                choices[ver] = row
    if not choices:
        raise ValueError("Node: no eligible published Linux x64 candidate")
    candidate = max(choices, key=version_order)
    bundled = choices[candidate].get("npm")
    semver(bundled)
    return result(current, candidate, selection_status(current, candidate, choices),
                  tag="v" + candidate, source=NODE_INDEX, bundled_npm=bundled)


def github_url(repo, suffix):
    if not REPO.fullmatch(repo) or any(part in (".", "..") for part in repo.split("/")):
        raise ValueError(f"Invalid Action repository: {repo!r}")
    return GITHUB + repo + "/" + suffix


def peel_tag(repo, tag, fetch):
    semver(tag.removeprefix("v"))
    url = github_url(repo, "git/ref/tags/" + urllib.parse.quote(tag, safe=""))
    entry = fetch(url)["object"]
    visited = set()
    for _ in range(10):
        sha = entry.get("sha")
        if not isinstance(sha, str) or not SHA.fullmatch(sha) or sha in visited:
            raise ValueError(f"{repo}: invalid/cyclic tag object for {tag}")
        if entry.get("type") == "commit":
            return sha
        if entry.get("type") != "tag":
            break
        visited.add(sha)
        entry = fetch(github_url(repo, "git/tags/" + sha))["object"]
    raise ValueError(f"{repo}: {tag} does not resolve to a commit")


def choose_action(repo, current_tag, current_sha, releases, fetch):
    baseline = current_tag.removeprefix("v")
    if not stable(baseline) or not SHA.fullmatch(current_sha):
        raise ValueError(f"{repo}: invalid stable Action baseline")
    if peel_tag(repo, current_tag, fetch) != current_sha:
        raise ValueError(f"{repo}: upstream tag {current_tag} differs from pinned commit")
    choices = {}
    for release in releases:
        if type(release.get("draft")) is not bool or type(release.get("prerelease")) is not bool:
            raise ValueError(f"{repo}: incomplete release metadata")
        if release["draft"]:
            continue
        tag = release["tag_name"]
        version = tag.removeprefix("v")
        # Moving aliases and non-version releases are not eligible.
        if not VERSION.fullmatch(version):
            if re.match(r"[0-9]+\.[0-9]+\.[0-9]+", version):
                raise ValueError(f"{repo}: malformed release tag {tag!r}")
            continue
        version_key = semver(version)
        if not prerelease_channel(version) or version_key < semver(baseline):
            continue
        if release["prerelease"] == stable(version):
            raise ValueError(f"{repo}: release prerelease metadata disagrees with {tag}")
        if version in choices and choices[version] != tag:
            raise ValueError(f"{repo}: ambiguous release version {version}")
        choices[version] = tag
    if not choices:
        raise ValueError(f"{repo}: no eligible non-downgrade published release")
    candidate = max(choices, key=version_order)
    tag = choices[candidate]
    sha = current_sha if tag == current_tag else peel_tag(repo, tag, fetch)
    return result(baseline, candidate, selection_status(baseline, candidate, choices),
                  tag=tag, source=github_url(repo, "releases"), current_commit=current_sha,
                  commit=sha)


def action_pins(source):
    pins = {}
    canonical = re.compile(r"^\s*(?:-\s*)?uses:\s*(.*?)\s*$")
    for line in source.splitlines():
        # Reject alternative key syntax/flow uses instead of silently ignoring them.
        if re.search(r"""(?:^\s*(?:-\s*)?|[{,]\s*)["'](?:\\.|[^"'])*["']\s*:""", line) or re.match(
                r"^\s*(?:-\s*)?(?:[?]\s|[&*][\w-])", line):
            raise ValueError("Use canonical workflow keys")
        match = canonical.match(line)
        if not match:
            if re.search(r"(?:^|[\s{,])uses\s*:", line):
                raise ValueError("Use canonical Action references")
            continue
        value = match.group(1)
        if re.fullmatch(r"\./\.github/workflows/[A-Za-z0-9_.-]+\.ya?ml", value):
            continue
        pin = re.fullmatch(r"([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)@([0-9a-f]{40}) # (v?\S+)", value)
        if not pin:
            raise ValueError(f"Action requires canonical SHA and exact version comment: {value}")
        repo, sha, tag = pin.groups()
        if not stable(tag.removeprefix("v")):
            raise ValueError(f"Action baseline is not stable: {value}")
        if repo in pins and pins[repo] != (tag, sha):
            raise ValueError(f"Conflicting pins for {repo}")
        pins[repo] = (tag, sha)
    return pins


def allowed_url(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.fragment:
        return False
    if parsed.netloc == "registry.npmjs.org":
        name = urllib.parse.unquote(parsed.path.removeprefix("/"))
        return not parsed.query and valid_package(name)
    if url == NODE_INDEX:
        return True
    if parsed.netloc != "api.github.com":
        return False
    path = re.fullmatch(r"/repos/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(.*)", parsed.path)
    if not path or any(p in (".", "..") for p in path.group(1).split("/")):
        return False
    suffix = path.group(2)
    if suffix == "releases":
        return bool(re.fullmatch(r"per_page=100&page=[1-9][0-9]*", parsed.query))
    if parsed.query:
        return False
    if suffix.startswith("git/ref/tags/"):
        try:
            semver(urllib.parse.unquote(suffix.removeprefix("git/ref/tags/")).removeprefix("v"))
            return True
        except ValueError:
            return False
    return bool(re.fullmatch(r"git/tags/[0-9a-f]{40}", suffix))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected upstream redirect")


def fetch_json(url):
    if not allowed_url(url):
        raise ValueError(f"Unapproved official metadata endpoint: {url}")
    accept = "application/vnd.npm.install-v1+json" if url.startswith(REGISTRY) else "application/json"
    request = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "MatchPlanner-future-versions"})
    for attempt in range(2):
        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
                if not allowed_url(response.geturl()):
                    raise ValueError("Unexpected upstream response URL")
                return json.load(response)
        except IncompleteRead:
            # A truncated transport response may be retried once; never accept
            # partial or malformed metadata or silently fall back to another source.
            if attempt:
                raise


def github_releases(repo, fetch):
    releases = []
    for page in range(1, 21):
        data = fetch(github_url(repo, f"releases?per_page=100&page={page}"))
        if not isinstance(data, list):
            raise ValueError(f"{repo}: invalid release response")
        releases.extend(data)
        if len(data) < 100:
            return releases
    raise ValueError(f"{repo}: release pagination limit reached")


def clean_input_head(root):
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    if not SHA.fullmatch(head):
        raise ValueError("Invalid input commit")
    changes = subprocess.check_output(
        ["git", "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all",
         "--ignored=matching", "--", "package.json", "mise.toml", ".github/workflows"],
        cwd=root, text=True)
    if changes:
        raise ValueError("Forecast inputs are dirty or untracked relative to HEAD")
    return head


def parallel_collect(keys, read):
    # Independent requests only. Executor.map preserves key order and raises
    # upstream errors, so no partial report is published when any request fails.
    keys = list(keys)
    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(zip(keys, pool.map(read, keys)))


def forecast(root, fetch=fetch_json):
    base_commit = clean_input_head(root)
    manifest = json.loads((root / "package.json").read_text())
    dependencies = {}
    for group in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        for name, version in manifest.get(group, {}).items():
            if name in dependencies and dependencies[name] != version:
                raise ValueError(f"{name}: conflicting direct versions")
            dependencies[name] = version
    mise = (root / "mise.toml").read_text()
    node_current = re.search(r'^node = "([^"]+)"$', mise, re.MULTILINE)
    npm_current = re.search(r"includes npm (\d+\.\d+\.\d+)\.", mise)
    if not node_current or not npm_current or "npm" in dependencies:
        raise ValueError("Expected explicit Node and bundled npm versions in mise.toml")
    names = sorted((*dependencies, "npm"))
    upstream = parallel_collect([NODE_INDEX, *(npm_url(name) for name in names)], fetch)
    node = choose_node(node_current.group(1), upstream[NODE_INDEX])
    data = {name: upstream[npm_url(name)] for name in names}
    packages = {}
    for name, current in sorted(dependencies.items()):
        if name in ("vitest", "@vitest/coverage-v8"):
            continue
        if name == "@types/node":
            packages[name] = choose_node_types(current, node["candidate"], data[name])
        else:
            packages[name] = choose_npm(name, current, data[name])
    if "vitest" in dependencies or "@vitest/coverage-v8" in dependencies:
        packages["vitest"], packages["@vitest/coverage-v8"] = choose_vitest(
            dependencies["vitest"], dependencies["@vitest/coverage-v8"],
            data["vitest"], data["@vitest/coverage-v8"])
    npm = choose_npm("npm", npm_current.group(1), data["npm"])
    pins = {}
    for path in sorted((root / ".github/workflows").glob("*.y*ml")):
        for repo, pin in action_pins(path.read_text()).items():
            if repo in pins and pins[repo] != pin:
                raise ValueError(f"Conflicting action pins across workflows: {repo}")
            pins[repo] = pin
    def read_action(repo):
        tag, sha = pins[repo]
        return choose_action(repo, tag, sha, github_releases(repo, fetch), fetch)
    actions = parallel_collect(sorted(pins), read_action)
    if clean_input_head(root) != base_commit:
        raise ValueError("Input commit changed during forecast")
    return {"schema_version": 1, "base_commit": base_commit,
        "node": node, "npm": npm, "packages": packages, "actions": actions,
        "limitations": ["Published candidates are not tested or approved for production.",
                        "Preview compatibility, advisories and lock resolution require separate checks."]}


def main():
    try:
        print(json.dumps(forecast(ROOT), indent=2, sort_keys=True))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, HTTPException, subprocess.SubprocessError) as error:
        print(f"Future version forecast unavailable: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
