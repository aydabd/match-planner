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
    root = site
    for component in ("match-planner", "pulls", pr):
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

    site.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=site) as directory, ZipFile(archive) as zipped:
        staged = Path(directory) / "dist"
        files = zipped.infolist()
        if len(files) > MAX_FILES or sum(f.file_size for f in files) > MAX_BYTES:
            raise ValueError("Preview exceeds its file or size limit")
        seen = set()
        for item in files:
            parts = item.filename.rstrip("/").split("/")
            if any(not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", p) for p in parts):
                raise ValueError("Unexpected artifact path")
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
        if not (staged / "index.html").is_file() or (staged / "sw.js").exists():
            raise ValueError("Expected a web preview with offline caching disabled")
        (staged / "preview-version.json").write_text(json.dumps({"commit": commit}))
        commits.mkdir(parents=True, exist_ok=True)
        staged.rename(target)
    (site / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    parser.add_argument("pr")
    parser.add_argument("commit", nargs="?")
    parser.add_argument("archive", nargs="?", type=Path)
    args = parser.parse_args()
    stage(args.site, args.pr, args.commit, args.archive)
