/** Exact Git change inventory for CI and previews. */
import { execFileSync } from "node:child_process";

const SHA = /^[a-f0-9]{40}$/;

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
