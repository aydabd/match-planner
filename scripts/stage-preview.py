"""Stage or remove one MatchPlanner preview without executing artifact contents."""

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile, ZipInfo

MAX_FILES = 500
MAX_BYTES = 20 * 1024 * 1024
RESERVED_SITE_ROOTS = frozenset({"pulls", "football", "basketball", "handball", "directory"})


def safe_site_segment(name: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", name) is not None and not name.endswith(".")


def preview_root(site: Path, pr: str) -> Path:
    if not re.fullmatch(r"[1-9][0-9]*", pr):
        raise ValueError("Invalid pull request number")
    if not (site / "index.html").is_file() or not (site / "sw.js").is_file():
        raise ValueError("A normal production release must seed Pages first")
    root = site
    for component in ("pulls", pr):
        root /= component
        if root.is_symlink() or (root.exists() and not root.is_dir()):
            raise ValueError("Preview path must be a directory, not a symlink")
    return root


def preview_target(root: Path, commit: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Expected the full Git SHA and its artifact")
    commits = root / "commits"
    if commits.is_symlink() or (commits.exists() and not commits.is_dir()):
        raise ValueError("Commit parent must be a directory, not a symlink")
    target = commits / f"sha-{commit}"
    if target.is_symlink():
        raise ValueError("Commit path must not be a symlink")
    return target


def stage(site: Path, pr: str, commit: str | None, archive: Path | None) -> None:
    root = preview_root(site, pr)
    if commit is None:
        if root.exists():
            shutil.rmtree(root)
        return
    if archive is None:
        raise ValueError("Expected the full Git SHA and its artifact")
    target = preview_target(root, commit)
    if target.exists():
        marker = target / "preview-version.json"
        if marker.is_file() and json.loads(marker.read_text()) == {"commit": commit}:
            return  # immutable: a CI rerun cannot replace the original files
        raise ValueError("Commit path already exists without the expected marker")

    with tempfile.TemporaryDirectory(dir=site.parent) as directory:
        staged = Path(directory) / "dist"
        extract(archive, staged, preview=True)
        (staged / "preview-version.json").write_text(json.dumps({"commit": commit}))
        target.parent.mkdir(parents=True, exist_ok=True)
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


def extract_site_bundle(archive: Path, bundle: Path) -> None:
    """Validate the V2 envelope and all ZIP paths before extracting any entries."""
    if not archive.is_file() or archive.is_symlink():
        raise ValueError("Missing or invalid site artifact archive")
    if archive.stat().st_size > MAX_BYTES:
        raise ValueError("Site archive exceeds its size limit")
    try:
        with ZipFile(archive) as zipped:
            files = zipped.infolist()
            if len(files) > MAX_FILES or sum(f.file_size for f in files) > MAX_BYTES:
                raise ValueError("Site exceeds its file or size limit")
            seen = set()
            paths: dict[str, tuple[str, bool]] = {}
            validated: list[tuple[ZipInfo, Path]] = []
            for item in files:
                if item.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
                    raise ValueError("Unsupported site ZIP compression")
                # Encryption, compressed patch data, strong encryption, masked local headers.
                if item.flag_bits & (1 | (1 << 5) | (1 << 6) | (1 << 13)):
                    raise ValueError("Unsupported site ZIP flags")
                directory = item.is_dir()
                name = item.filename[:-1] if directory else item.filename
                parts = name.split("/")
                mode = stat.S_IFMT(item.external_attr >> 16)
                if (item.orig_filename != item.filename or name in seen
                        or any(not safe_site_segment(p) for p in parts)
                        or mode not in (0, stat.S_IFDIR if directory else stat.S_IFREG)
                        or (directory and item.file_size != 0)
                        or (not directory and item.external_attr & 0x10)):
                    raise ValueError("Unexpected, duplicate or non-regular artifact path")
                seen.add(name)
                if not ((parts[0] == "site" and (directory or len(parts) > 1))
                        or (name == "manifest.json" and not directory)):
                    raise ValueError("Unexpected site bundle envelope")
                for index in range(1, len(parts) + 1):
                    path = "/".join(parts[:index])
                    entry = (path, directory or index < len(parts))
                    if paths.setdefault(path.lower(), entry) != entry:
                        raise ValueError("Conflicting site artifact paths")
                    if len(paths) > MAX_FILES:
                        raise ValueError("Artifact exceeds entry limit")
                # Even empty directories must pass ZipFile's local-header checks.
                if directory:
                    with zipped.open(item):
                        pass
                validated.append((item, bundle.joinpath(*parts)))
            if (paths.get("site/index.html") != ("site/index.html", False)
                    or paths.get("manifest.json") != ("manifest.json", False)):
                raise ValueError("Incomplete site bundle")
            for item, path in validated:
                if item.is_dir():
                    path.mkdir(parents=True, exist_ok=True)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with zipped.open(item) as source, path.open("xb") as destination:
                        shutil.copyfileobj(source, destination)
    except (BadZipFile, OSError, RuntimeError) as error:
        raise ValueError("Invalid site artifact archive") from error


def verify_preview_bundle(bundle: Path, sport: str, version: str, commit: str,
                          repository: str, pr: str) -> None:
    node = shutil.which("node")
    if node is None:
        raise ValueError("Expected the trusted Node runtime")
    script = Path(__file__).resolve().with_name("sport-preview-artifact.ts")
    try:
        subprocess.run([
            str(Path(node).resolve()), str(script), "verify", str(bundle / "site"),
            str(bundle / "manifest.json"), sport, version, commit, repository, pr,
        ], cwd=script.parent, env={}, check=True, capture_output=True, timeout=30)
    except (OSError, subprocess.SubprocessError) as error:
        raise ValueError("Preview sport artifact manifest mismatch") from error


def regular_file(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def has_marker(directory: Path, expected: dict[str, object]) -> bool:
    marker = directory / "preview-version.json"
    canonical = json.dumps(expected).encode()
    return (directory.is_dir() and not directory.is_symlink() and regular_file(marker)
            and marker.stat().st_size == len(canonical) and marker.read_bytes() == canonical)


def stage_v2(site: Path, pr: str, commit: str, repository: str, *,
             football: tuple[str, Path] | None = None, basketball: tuple[str, Path] | None = None,
             handball: tuple[str, Path] | None = None) -> None:
    """Stage the independently selected and verified sport set as one immutable commit."""
    # The trusted publisher supplies the expected scope, not the artifact listing.
    selected = [(sport, selection) for sport, selection in (
        ("football", football), ("basketball", basketball), ("handball", handball),
    ) if selection is not None]
    if not selected:
        raise ValueError("Expected at least one explicitly selected sport")
    for _, selection in selected:
        if (not isinstance(selection, tuple) or len(selection) != 2
                or not isinstance(selection[0], str) or not isinstance(selection[1], Path)):
            raise ValueError("Expected an explicit version and archive for each selected sport")
        version_tuple(selection[0])
    if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", repository) or repository.endswith("."):
        raise ValueError("Invalid repository slug")
    if not site.is_dir() or site.resolve() != site.absolute():
        raise ValueError("Expected real publication site directory")
    site = site.resolve()
    target = preview_target(preview_root(site, pr), commit)
    sports = [sport for sport, _ in selected]
    scope: dict[str, object] = {
        "schemaVersion": 2, "pr": pr, "repository": repository, "commit": commit,
        "sports": [{"sport": sport, "version": version} for sport, (version, _) in selected],
    }
    with tempfile.TemporaryDirectory(dir=site.parent) as directory:
        staged = Path(directory) / "dist"
        staged.mkdir()
        for sport, (version, archive) in selected:
            bundle = Path(directory) / sport
            extract_site_bundle(archive, bundle)
            verify_preview_bundle(bundle, sport, version, commit, repository, pr)
            built = bundle / "site"
            (built / "preview-version.json").write_text(json.dumps({"commit": commit, "sport": sport}))
            built.rename(staged / sport)
        (staged / "preview-version.json").write_text(json.dumps(scope))
        if target.exists():
            if (not has_marker(target, scope)
                    or {p.name for p in target.iterdir()} != {"preview-version.json", *sports}
                    or any(not has_marker(target / sport, {"commit": commit, "sport": sport})
                           or not regular_file(target / sport / "index.html")
                           for sport in sports)):
                raise ValueError("Immutable preview already exists with a different or incomplete scope")
            return
        target.parent.mkdir(parents=True, exist_ok=True)
        staged.rename(target)


def version_tuple(version: str) -> tuple[int, ...]:
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version):
        raise ValueError("Expected a stable release version")
    return tuple(map(int, version.split(".")))


@contextmanager
def verified_release_bundle(archive: Path, *, sport: str, version: str, commit: str,
                            repository: str, archive_sha256: str,
                            archive_size: int, manifest_digest: str) -> Iterator[tuple[Path, str]]:
    """Verify a production bundle in isolation; its site is valid only inside the context.

    The caller must independently verify provider provenance and supply the expected
    raw ZIP identity and manifest digest. No release state or publication operation
    is performed here.
    """
    if sport not in ("football", "basketball", "handball"):
        raise ValueError("Expected an explicit supported release sport")
    if (not isinstance(repository, str)
            or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", repository)
            or repository.endswith(".")):
        raise ValueError("Invalid repository slug")
    if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Expected the release commit SHA")
    if not isinstance(version, str):
        raise ValueError("Expected a stable release version")
    version_tuple(version)
    if (type(archive_size) is not int or not 0 < archive_size <= MAX_BYTES
            or not isinstance(archive_sha256, str)
            or not re.fullmatch(r"[0-9a-f]{64}", archive_sha256)):
        raise ValueError("Expected bounded raw archive size and SHA-256")
    if not isinstance(manifest_digest, str) or not re.fullmatch(r"[0-9a-f]{64}", manifest_digest):
        raise ValueError("Expected manifest digest as lowercase SHA-256")

    # Open only an ordinary, non-symbolic input and bound any concurrent growth.
    # Extract the private bytes actually hashed, never reopen the source path.
    try:
        with open(archive, "rb", opener=lambda path, flags: os.open(
                path, flags | os.O_NOFOLLOW | os.O_NONBLOCK)) as source:
            info = os.fstat(source.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or info.st_size != archive_size):
                raise ValueError("Release archive is not the expected ordinary file")
            raw = source.read(archive_size + 1)
    except OSError as error:
        raise ValueError("Invalid release artifact archive") from error
    if len(raw) != archive_size or hashlib.sha256(raw).hexdigest() != archive_sha256:
        raise ValueError("Release archive digest or size mismatch")

    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        snapshot = root / "verified.zip"
        snapshot.write_bytes(raw)
        bundle = root / "bundle"
        extract_site_bundle(snapshot, bundle)
        site = bundle / "site"
        node = shutil.which("node")
        if node is None:
            raise ValueError("Expected the trusted Node runtime")
        script = Path(__file__).resolve().with_name("sport-verify-artifact.ts")
        base = f"/{repository}/" if sport == "football" else f"/{repository}/{sport}/"
        try:
            verified = subprocess.run([
                str(Path(node).resolve()), str(script), str(site),
                str(bundle / "manifest.json"), sport, version, commit, base,
            ], cwd=script.parent, env={}, check=True, capture_output=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as error:
            raise ValueError("Production sport artifact manifest mismatch") from error
        if not re.fullmatch(rb"[0-9a-f]{64}\n", verified.stdout):
            raise ValueError("Invalid verified manifest digest")
        digest = verified.stdout[:-1].decode("ascii")
        if digest != manifest_digest:
            raise ValueError("receipt-bound manifest digest mismatch")
        yield site, digest


def validated_release_roots(site: Path) -> list[Path]:
    if not site.is_dir() or site.resolve() != site.absolute():
        raise ValueError("Expected a real, seeded publication site")

    def visit(entries: list[Path], mount: str | None) -> None:
        seen: set[str] = set()
        for path in entries:
            folded = path.name.lower()
            info = path.lstat()
            directory = stat.S_ISDIR(info.st_mode)
            regular = stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            if (not safe_site_segment(path.name) or folded in seen
                    or not (directory or regular)):
                raise ValueError("Unexpected or conflicting existing site entry")
            seen.add(folded)
            if (mount is None and folded in RESERVED_SITE_ROOTS
                    and (path.name != folded or not directory)):
                raise ValueError("Invalid reserved production mount")
            if (folded == "preview-version.json"
                    and (mount != "pulls" or path.name != folded or not regular)):
                raise ValueError("Unexpected existing preview marker")
            if folded == "sw.js" and (path != site / "sw.js" or not regular):
                raise ValueError("Unexpected existing service worker")
            if directory:
                visit(list(path.iterdir()), path.name if mount is None else mount)

    roots = list(site.iterdir())
    visit(roots, None)
    if not regular_file(site / "index.html") or not regular_file(site / "sw.js"):
        raise ValueError("Production site is incomplete")
    for sport in ("basketball", "handball"):
        mount = site / sport
        if mount.exists() and not regular_file(mount / "index.html"):
            raise ValueError("Existing sport mount is incomplete")
    return roots


def preserved_release_roots(roots: list[Path], sport: str) -> list[Path]:
    if sport == "football":
        return [path for path in roots if path.name in RESERVED_SITE_ROOTS]
    return [path for path in roots if path.name != sport]


def verify_preserved_release_roots(prior: list[Path], candidate: Path, sport: str) -> None:
    """Compare retained paths, modes and streamed bytes of stable private trees."""
    expected = preserved_release_roots(prior, sport)
    actual = preserved_release_roots(validated_release_roots(candidate), sport)
    if {path.name for path in expected} != {path.name for path in actual}:
        raise ValueError("Preserved release roots mismatch")

    def compare(source: Path, target: Path) -> None:
        before, after = source.lstat(), target.lstat()
        if before.st_mode != after.st_mode:
            raise ValueError("Preserved release mode mismatch")
        if stat.S_ISDIR(before.st_mode):
            children = list(source.iterdir())
            if {path.name for path in children} != {path.name for path in target.iterdir()}:
                raise ValueError("Preserved release paths mismatch")
            for path in children:
                compare(path, target / path.name)
        elif before.st_size != after.st_size:
            raise ValueError("Preserved release size mismatch")
        else:
            with source.open("rb") as left, target.open("rb") as right:
                if hashlib.file_digest(left, "sha256").digest() != hashlib.file_digest(right, "sha256").digest():
                    raise ValueError("Preserved release bytes mismatch")

    for path in expected:
        compare(path, candidate / path.name)


@contextmanager
def compose_release_site(site: Path, archive: Path, *, sport: str, version: str,
                         commit: str, repository: str, archive_sha256: str,
                         archive_size: int, manifest_digest: str) -> Iterator[tuple[Path, str]]:
    """Prepare one complete private candidate from a trusted, stable serialized site.

    Provider provenance and publication state remain the caller's responsibility.
    The input site is never replaced: the candidate lives only inside the context.
    """
    with verified_release_bundle(
        archive, sport=sport, version=version, commit=commit,
        repository=repository, archive_sha256=archive_sha256, archive_size=archive_size,
        manifest_digest=manifest_digest,
    ) as (built, digest):
        roots = validated_release_roots(site)
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory).resolve() / "site"
            if sport == "football":
                # The legacy Football root does not own any reserved mount.
                shutil.copytree(built, candidate)
            else:
                candidate.mkdir()
                shutil.copytree(built, candidate / sport)
            for path in preserved_release_roots(roots, sport):
                target = candidate / path.name
                if path.is_dir():
                    shutil.copytree(path, target)
                else:
                    shutil.copy2(path, target)
            verify_preserved_release_roots(roots, candidate, sport)
            yield candidate, digest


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
    preview_v2 = sub.add_parser("preview-v2", allow_abbrev=False)
    preview_v2.add_argument("site", type=Path)
    preview_v2.add_argument("pr")
    preview_v2.add_argument("commit")
    preview_v2.add_argument("repository")
    preview_v2.add_argument("--football", nargs=2, metavar=("VERSION", "ZIP"), action="append")
    preview_v2.add_argument("--basketball", nargs=2, metavar=("VERSION", "ZIP"), action="append")
    preview_v2.add_argument("--handball", nargs=2, metavar=("VERSION", "ZIP"), action="append")
    release = sub.add_parser("release")
    release.add_argument("state", type=Path)
    release.add_argument("version")
    release.add_argument("commit")
    release.add_argument("archive", type=Path)
    verify_release = sub.add_parser("verify-release-bundle", allow_abbrev=False)
    verify_release.add_argument("archive", type=Path)
    verify_release.add_argument("sport")
    verify_release.add_argument("version")
    verify_release.add_argument("commit")
    verify_release.add_argument("repository")
    verify_release.add_argument("archive_sha256")
    verify_release.add_argument("archive_size", type=int)
    verify_release.add_argument("manifest_digest")
    args = parser.parse_args()
    if args.operation == "release":
        print("deploy" if stage_release(args.state, args.version, args.commit, args.archive) else "stale")
    elif args.operation == "verify-release-bundle":
        with verified_release_bundle(
            args.archive, sport=args.sport, version=args.version, commit=args.commit,
            repository=args.repository, archive_sha256=args.archive_sha256,
            archive_size=args.archive_size, manifest_digest=args.manifest_digest,
        ) as (_, digest):
            pass
        print(digest)
    elif args.operation == "preview-v2":
        def single(archives: list[list[str]] | None) -> tuple[str, Path] | None:
            if archives is None:
                return None
            if len(archives) != 1:
                parser.error("Expected one archive per explicitly selected sport")
            version, archive = archives[0]
            return version, Path(archive)

        stage_v2(args.site, args.pr, args.commit, args.repository,
                 football=single(args.football), basketball=single(args.basketball),
                 handball=single(args.handball))
    else:
        stage(args.site, args.pr, args.commit, args.archive)
