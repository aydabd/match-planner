import { execFileSync } from "node:child_process";
import { changedPaths } from "./ci-changes.ts";
import { selectSportBuildMetadata } from "./sport-build-metadata.ts";
import { type SportImpact, sportImpact } from "./sport-impact.ts";
import { stableVersion } from "./versions.ts";

const SHA = /^[a-f0-9]{40}$/;
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const PR = /^[1-9][0-9]*$/;
const MAX_VERSION_BYTES = 64 * 1024;
type Sport = keyof SportImpact;

function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

function git(repo: string, ...args: string[]): Buffer {
	return execFileSync("git", ["-C", repo, ...args], {
		timeout: 30_000,
		maxBuffer: MAX_VERSION_BYTES,
	});
}

function decode(bytes: Buffer): string {
	return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
		bytes,
	);
}

function requireCommit(repo: string, sha: string): void {
	if (
		!exact(SHA, sha) ||
		decode(git(repo, "cat-file", "-t", sha)) !== "commit\n"
	) {
		throw new Error("Expected an exact Git commit SHA");
	}
}

function readSportVersionAtCommit(
	repo: string,
	head: string,
	sport: Sport,
): string {
	const profile = selectSportBuildMetadata(sport);
	const entry = decode(
		git(repo, "ls-tree", "-z", "--full-tree", head, "--", profile.versionFile),
	);
	const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry);
	const oid = match?.[1];
	if (!oid || match?.[0] !== entry || match?.[2] !== profile.versionFile) {
		throw new Error("Expected an exact regular version blob");
	}
	const sizeText = decode(git(repo, "cat-file", "-s", oid));
	if (!exact(/^(?:0|[1-9][0-9]*)\n$/, sizeText)) {
		throw new Error("Invalid version blob size");
	}
	const size = Number(sizeText.slice(0, -1));
	if (!Number.isSafeInteger(size) || size === 0 || size > MAX_VERSION_BYTES) {
		throw new Error("Version blob exceeds size or is empty");
	}
	const bytes = git(repo, "cat-file", "blob", oid);
	if (bytes.length !== size) throw new Error("Version blob size mismatch");
	const contents = decode(bytes);
	if (contents.includes("\0")) throw new Error("Invalid version blob");
	let version: unknown;
	if (profile.versionFormat === "text") {
		version = contents.endsWith("\n") ? contents.slice(0, -1) : contents;
	} else {
		const metadata: unknown = JSON.parse(contents);
		if (
			metadata &&
			typeof metadata === "object" &&
			!Array.isArray(metadata) &&
			Object.hasOwn(metadata, "version") &&
			"version" in metadata
		) {
			version = metadata.version;
		}
	}
	if (
		typeof version !== "string" ||
		version.includes("+") ||
		!stableVersion(version)
	) {
		throw new Error("Expected a stable version");
	}
	return version;
}

export function previewPlan(
	repo: string,
	base: string,
	head: string,
	repository: string,
	pr: string,
) {
	if (
		!repo ||
		!exact(SEGMENT, repository) ||
		repository.endsWith(".") ||
		!exact(PR, pr)
	) {
		throw new Error("Expected explicit preview identity");
	}
	requireCommit(repo, base);
	requireCommit(repo, head);
	const { common, paths } = changedPaths(repo, base, head);
	const impact = sportImpact(paths);
	function selection(sport: Sport) {
		const result = impact[sport];
		if (!result.affected) return result;
		return {
			...result,
			version: readSportVersionAtCommit(repo, head, sport),
			basePath: `/${repository}/pulls/${pr}/commits/sha-${head}/${sport}/`,
		};
	}
	return {
		common,
		base,
		commit: head,
		repository,
		pr,
		football: selection("football"),
		basketball: selection("basketball"),
		handball: selection("handball"),
	};
}

if (import.meta.main) {
	try {
		const [repo, base, head, repository, pr] = process.argv.slice(2);
		if (
			process.argv.length !== 7 ||
			!repo ||
			!base ||
			!head ||
			!repository ||
			!pr
		) {
			throw new Error("Expected explicit preview plan arguments");
		}
		process.stdout.write(
			`${JSON.stringify(previewPlan(repo, base, head, repository, pr))}\n`,
		);
	} catch {
		console.error("Preview planning failed.");
		process.exitCode = 1;
	}
}
