"""Stage or remove one MatchPlanner preview without executing artifact contents."""

import argparse
import json
import re
import shutil
import stat
import tempfile
from pathlib import Path
from zipfile import ZipFile

MAX_FILES = 500
MAX_BYTES = 20 * 1024 * 1024


def stage(site: Path, pr: str, commit: str | None, archive: Path | None) -> None:
    if not re.fullmatch(r"[1-9][0-9]*", pr):
        raise ValueError("Invalid pull request number")
    if not (site / "index.html").is_file() or not (site / "sw.js").is_file():
        raise ValueError("A normal production release must seed Pages first")
    root = site
    for component in ("pulls", pr):
        root /= component
        if root.is_symlink() or (root.exists() and not root.is_dir()):
            raise ValueError("Preview path must be a directory, not a symlink")
    if commit is None:
        if root.exists():
            shutil.rmtree(root)
        return
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or archive is None:
        raise ValueError("Expected the full Git SHA and its artifact")
    commits = root / "commits"
    if commits.is_symlink() or (commits.exists() and not commits.is_dir()):
        raise ValueError("Commit parent must be a directory, not a symlink")
    target = commits / f"sha-{commit}"
    if target.is_symlink():
        raise ValueError("Commit path must not be a symlink")
    if target.exists():
        marker = target / "preview-version.json"
        if marker.is_file() and json.loads(marker.read_text()) == {"commit": commit}:
            return  # immutable: a CI rerun cannot replace the original files
        raise ValueError("Commit path already exists without the expected marker")

    with tempfile.TemporaryDirectory(dir=site.parent) as directory:
        staged = Path(directory) / "dist"
        extract(archive, staged, preview=True)
        (staged / "preview-version.json").write_text(json.dumps({"commit": commit}))
        commits.mkdir(parents=True, exist_ok=True)
        staged.rename(target)


def extract(archive: Path, staged: Path, *, preview: bool) -> None:
    """Validate the entire artifact before it can enter the deployed tree."""
    with ZipFile(archive) as zipped:
        files = zipped.infolist()
        if len(files) > MAX_FILES or sum(f.file_size for f in files) > MAX_BYTES:
            raise ValueError("Site exceeds its file or size limit")
        seen = set()
        for item in files:
            parts = item.filename.rstrip("/").split("/")
            if any(not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", p) for p in parts):
                raise ValueError("Unexpected artifact path")
            if parts[0] == "pulls" or parts[-1] == "preview-version.json":
                raise ValueError("Reserved artifact path")
            if item.filename in seen or stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError("Duplicate or symbolic artifact entry")
            seen.add(item.filename)
            path = staged.joinpath(*parts)
            if item.is_dir():
                path.mkdir(exist_ok=True, parents=True)
            else:
                path.parent.mkdir(exist_ok=True, parents=True)
                with zipped.open(item) as source, path.open("xb") as destination:
                    shutil.copyfileobj(source, destination)
    if not (staged / "index.html").is_file() or (staged / "sw.js").is_file() == preview:
        raise ValueError("Expected the correct site build and service worker mode")


def version_tuple(version: str) -> tuple[int, ...]:
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version):
        raise ValueError("Expected a stable release version")
    return tuple(map(int, version.split(".")))


def stage_release(state: Path, version: str, commit: str, archive: Path) -> bool:
    """Replace only production files, keeping all published previews immutable."""
    incoming = version_tuple(version)
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Expected the release commit SHA")
    marker = state / "release.json"
    site = state / "site"
    if marker.is_file():
        previous = json.loads(marker.read_text())
        current = version_tuple(previous["version"])
        if not (site / "index.html").is_file() or not (site / "sw.js").is_file():
            raise ValueError("Production state is incomplete")
        if incoming < current:
            return False  # a late rerun must never roll back production
        if incoming == current:
            if previous["commit"] != commit:
                raise ValueError("Release version cannot be reused for another commit")
            return True  # permit retry of an interrupted Pages deployment
    elif site.exists():
        raise ValueError("Production state has no release marker")
    with tempfile.TemporaryDirectory(dir=state) as directory:
        staged = Path(directory) / "dist"
        extract(archive, staged, preview=False)
        if (site / "pulls").exists():
            shutil.copytree(site / "pulls", staged / "pulls")
        if site.exists():
            shutil.rmtree(site)
        staged.rename(site)
    marker.write_text(json.dumps({"version": version, "commit": commit, "published": False}) + "\n")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    preview = sub.add_parser("preview")
    preview.add_argument("site", type=Path)
    preview.add_argument("pr")
    preview.add_argument("commit", nargs="?")
    preview.add_argument("archive", nargs="?", type=Path)
    release = sub.add_parser("release")
    release.add_argument("state", type=Path)
    release.add_argument("version")
    release.add_argument("commit")
    release.add_argument("archive", type=Path)
    args = parser.parse_args()
    if args.operation == "release":
        print("deploy" if stage_release(args.state, args.version, args.commit, args.archive) else "stale")
    else:
        stage(args.site, args.pr, args.commit, args.archive)
