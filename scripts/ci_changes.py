"""Conservative CI routing. Unrecognized or invalid changes require full E2E."""
import json
import os
import re
import subprocess
from pathlib import Path

DOCUMENTATION = frozenset({
    "README.md", "CONTRIBUTING.md", "AGENTS.md", "CLAUDE.md", "CHANGELOG.md",
    "e2e/README.md", "docs/REPOSITORY_SETUP.md",
    ".github/pull_request_template.md", ".github/rulesets/README.md",
})
RELEASE_FILES = frozenset({
    "package.json", "package-lock.json", ".release-please-manifest.json", "CHANGELOG.md",
})


def changed_paths(repo, base, head):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args])

    common = git("merge-base", base, head).decode("ascii").strip()
    # Treat a rename as deletion + addition, so moving source to a docs path
    # cannot disguise the behavior change. -z preserves whitespace in names.
    raw = git("diff", "--no-renames", "--name-only", "-z", common, head)
    return common, {os.fsdecode(path) for path in raw.split(b"\0") if path}


def release_version_only(read_json):
    def normalized(after):
        package = read_json("package.json", after)
        lock = read_json("package-lock.json", after)
        manifest = read_json(".release-please-manifest.json", after)
        version = package.pop("version")
        versions = [lock.pop("version"), lock["packages"][""].pop("version"), manifest.pop(".")]
        if not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
            raise ValueError("invalid release version")
        if any(other != version for other in versions):
            raise ValueError("inconsistent release versions")
        return version, (package, lock, manifest)

    try:
        old_version, old = normalized(False)
        new_version, new = normalized(True)
    except (AttributeError, KeyError, TypeError, ValueError):
        return False
    return old_version != new_version and old == new


def requires_e2e(paths, release_candidate, read_json):
    if paths and paths <= DOCUMENTATION:
        return False
    if release_candidate and paths == RELEASE_FILES and release_version_only(read_json):
        return False
    return True


def main():
    repo = Path.cwd()
    head = os.environ["HEAD_SHA"]
    common, paths = changed_paths(repo, os.environ["BASE_SHA"], head)

    def read_json(path, after):
        revision = head if after else common
        content = subprocess.check_output(["git", "show", f"{revision}:{path}"])
        return json.loads(content)

    required = requires_e2e(paths, os.environ.get("RELEASE_CANDIDATE") == "true", read_json)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"e2e={str(required).lower()}\n")
    print("Full E2E required." if required else "Only allowlisted documentation or verified release version metadata changed.")


if __name__ == "__main__":
    main()
