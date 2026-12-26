/** Conservative CI routing. Unrecognized or invalid changes require full E2E. */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const DOCUMENTATION: ReadonlySet<string> = new Set([
	"README.md",
	"CONTRIBUTING.md",
	"AGENTS.md",
	"CLAUDE.md",
	"CHANGELOG.md",
	"e2e/README.md",
	"docs/REPOSITORY_SETUP.md",
	".github/pull_request_template.md",
	".github/rulesets/README.md",
]);
const RELEASE_FILES: ReadonlySet<string> = new Set([
	"package.json",
	"package-lock.json",
	".release-please-manifest.json",
	"CHANGELOG.md",
]);
const SHA = /^[a-f0-9]{40}$/;
const STABLE_VERSION =
	/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;

type JsonObject = Record<string, unknown>;
type ReadJson = (path: string, after: boolean) => unknown;

function record(value: unknown): JsonObject {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Invalid release document");
	return value as JsonObject;
}

function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

function git(repo: string, ...args: string[]): Buffer {
	return execFileSync("git", ["-C", repo, ...args], {
		timeout: 30_000,
		maxBuffer: 8 * 1024 * 1024,
	});
}

export function changedPaths(
	repo: string,
	base: string,
	head: string,
): { common: string; paths: Set<string> } {
	if (!exact(SHA, base) || !exact(SHA, head))
		throw new Error("Expected exact base and head commit SHAs");
	const common = git(repo, "merge-base", base, head).toString("ascii").trim();
	if (!exact(SHA, common)) throw new Error("Unexpected merge base");
	// Rename = deletion + addition. NUL separates names containing whitespace.
	const raw = git(
		repo,
		"diff",
		"--no-renames",
		"--name-only",
		"-z",
		common,
		head,
	);
	// Do not collapse distinct raw filenames into replacement characters.
	const decoded = new TextDecoder("utf-8", {
		fatal: true,
		ignoreBOM: true,
	}).decode(raw);
	if (!decoded) return { common, paths: new Set() };
	if (!decoded.endsWith("\0")) throw new Error("Incomplete Git path list");
	const paths = decoded.slice(0, -1).split("\0");
	if (paths.includes("")) throw new Error("Invalid Git path list");
	return { common, paths: new Set(paths) };
}

function releaseVersionOnly(readJson: ReadJson): boolean {
	function normalized(after: boolean) {
		const { version, ...manifest } = record(readJson("package.json", after));
		const {
			version: lockVersion,
			packages,
			...lock
		} = record(readJson("package-lock.json", after));
		const { "": root, ...entries } = record(packages);
		const { version: rootVersion, ...rootMetadata } = record(root);
		const { ".": releaseVersion, ...release } = record(
			readJson(".release-please-manifest.json", after),
		);
		if (
			!exact(STABLE_VERSION, version) ||
			[lockVersion, rootVersion, releaseVersion].some(
				(other) => other !== version,
			)
		)
			throw new Error("Inconsistent release versions");
		return {
			version,
			content: [
				manifest,
				{ ...lock, packages: { ...entries, "": rootMetadata } },
				release,
			],
		};
	}
	try {
		const before = normalized(false);
		const after = normalized(true);
		return (
			before.version !== after.version &&
			isDeepStrictEqual(before.content, after.content)
		);
	} catch {
		return false;
	}
}

export function requiresE2E(
	paths: ReadonlySet<string>,
	releaseCandidate: boolean,
	readJson: ReadJson,
): boolean {
	if (paths.size && [...paths].every((path) => DOCUMENTATION.has(path)))
		return false;
	if (
		releaseCandidate &&
		paths.size === RELEASE_FILES.size &&
		[...paths].every((path) => RELEASE_FILES.has(path)) &&
		releaseVersionOnly(readJson)
	)
		return false;
	return true;
}

export function main(): number {
	try {
		const repo = process.cwd();
		const base = process.env.BASE_SHA ?? "";
		const head = process.env.HEAD_SHA ?? "";
		const output = process.env.GITHUB_OUTPUT;
		if (!output) throw new Error("Missing workflow output");
		const { common, paths } = changedPaths(repo, base, head);
		const readJson: ReadJson = (path, after) =>
			JSON.parse(
				git(repo, "show", `${after ? head : common}:${path}`).toString("utf8"),
			);
		const required = requiresE2E(
			paths,
			process.env.RELEASE_CANDIDATE === "true",
			readJson,
		);
		appendFileSync(output, `e2e=${required}\n`, "utf8");
		console.log(
			required
				? "Full E2E required."
				: "Only allowlisted documentation or verified release version metadata changed.",
		);
		return 0;
	} catch {
		// No skip output; the aggregate gate treats classifier failure as failure.
		console.error("Change classification failed; refusing to skip E2E.");
		return 1;
	}
}

if (import.meta.main) process.exitCode = main();
