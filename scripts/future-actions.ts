/** Forecast published Action releases; never load or execute their code. */
import {
	compareVersions,
	exactVersion,
	newest,
	parseVersion,
	stableVersion,
} from "./versions.ts";

type Pin = { tag: string; sha: string };
type FetchJson = (url: string) => Promise<unknown>;
const SHA = /^[a-f0-9]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PRE =
	/^(alpha|beta|rc|next|canary|preview|experimental|nightly)(?:[0-9-]|$)/i;
function repoOk(repo: string) {
	return (
		REPO.exec(repo)?.[0] === repo &&
		repo.split("/").every((p) => p !== "." && p !== "..")
	);
}
function object(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Invalid Action metadata");
	return value as Record<string, unknown>;
}
function version(tag: string) {
	return tag.replace(/^v/, "");
}
function shaOk(value: unknown): value is string {
	return typeof value === "string" && SHA.exec(value)?.[0] === value;
}
export function actionPins(sources: string[]): Map<string, Pin> {
	const pins = new Map<string, Pin>();
	for (const source of sources)
		for (const line of source.split(/\r?\n/)) {
			const value = /^\s*(?:-\s*)?uses:\s*(.*?)\s*$/.exec(line)?.[1];
			if (value === undefined) {
				if (/(?:^|[\s{,])uses\s*:/.test(line))
					throw new Error("Noncanonical Action reference");
				continue;
			}
			if (/^\.\/\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(value))
				continue;
			const pin =
				/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([a-f0-9]{40}) # (v?\S+)$/.exec(
					value,
				);
			const repo = pin?.[1],
				sha = pin?.[2],
				tag = pin?.[3];
			if (
				!repo ||
				!repoOk(repo) ||
				!shaOk(sha) ||
				!tag ||
				!stableVersion(version(tag))
			)
				throw new Error("Expected exact stable Action pin and version comment");
			const existing = pins.get(repo);
			if (existing && (existing.tag !== tag || existing.sha !== sha))
				throw new Error("Conflicting Action pins");
			pins.set(repo, { sha, tag });
		}
	return pins;
}
export async function forecastAction(repo: string, pin: Pin, fetch: FetchJson) {
	if (!repoOk(repo) || !shaOk(pin.sha) || !stableVersion(version(pin.tag)))
		throw new Error("Invalid Action baseline");
	const base = `https://api.github.com/repos/${repo}/`;
	async function peel(tag: string) {
		if (!exactVersion(version(tag)))
			throw new Error("Invalid Action release tag");
		let entry = object(
			object(await fetch(`${base}git/ref/tags/${encodeURIComponent(tag)}`))
				.object,
		);
		const seen = new Set<string>();
		for (let depth = 0; depth < 10; depth++) {
			const sha = entry.sha;
			if (!shaOk(sha) || seen.has(sha))
				throw new Error("Invalid or cyclic Action tag");
			if (entry.type === "commit") return sha;
			if (entry.type !== "tag") break;
			seen.add(sha);
			entry = object(object(await fetch(`${base}git/tags/${sha}`)).object);
		}
		throw new Error("Action release tag did not resolve to a commit");
	}
	if ((await peel(pin.tag)) !== pin.sha)
		throw new Error("Pinned Action release tag moved");
	const candidates = new Map<string, string>();
	let complete = false;
	for (let page = 1; page <= 20; page++) {
		const rows = await fetch(`${base}releases?per_page=100&page=${page}`);
		if (!Array.isArray(rows) || rows.length > 100)
			throw new Error("Invalid Action releases page");
		for (const raw of rows) {
			const row = object(raw);
			if (
				typeof row.draft !== "boolean" ||
				typeof row.prerelease !== "boolean" ||
				typeof row.tag_name !== "string"
			)
				throw new Error("Invalid Action release metadata");
			if (row.draft) continue;
			const tag = row.tag_name,
				v = version(tag);
			if (!exactVersion(v)) {
				if (/^\d+\.\d+\.\d+/.test(v))
					throw new Error("Malformed Action release version");
				continue;
			}
			const pre = parseVersion(v).pre[0];
			if (
				compareVersions(v, version(pin.tag)) < 0 ||
				(pre !== undefined && !PRE.test(pre))
			)
				continue;
			if (row.prerelease === stableVersion(v))
				throw new Error("Inconsistent Action release metadata");
			if (candidates.has(v) && candidates.get(v) !== tag)
				throw new Error("Ambiguous Action release version");
			candidates.set(v, tag);
		}
		if (rows.length < 100) {
			complete = true;
			break;
		}
	}
	if (!complete) throw new Error("Action release pagination limit reached");
	const candidate = candidates.get(newest([...candidates.keys()]));
	if (!candidate) throw new Error("Missing Action candidate tag");
	return {
		current: pin.tag,
		candidate,
		currentCommit: pin.sha,
		commit: candidate === pin.tag ? pin.sha : await peel(candidate),
		source: `${base}releases`,
		status: "forecast-only" as const,
	};
}
