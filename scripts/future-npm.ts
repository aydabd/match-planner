/** Only published official registry metadata, never arbitrary versions or Git HEAD. */
import { integrityOk, packageName } from "./check-dependencies.ts";
import {
	compareVersions,
	exactVersion,
	newest,
	parseVersion,
	stableVersion,
} from "./versions.ts";

export { compareVersions } from "./versions.ts";

const REGISTRY = "https://registry.npmjs.org/";
/** Canonical package metadata URL; package names are checked before encoding. */
export function registryMetadataUrl(name: string): string {
	if (!packageName(name)) throw new Error("Invalid package name");
	return (
		REGISTRY +
		(name.startsWith("@")
			? `@${encodeURIComponent(name.slice(1))}`
			: encodeURIComponent(name))
	);
}

const CHANNEL =
	/^(?:alpha|beta|rc|next|canary|preview|experimental|nightly)(?:-|$)/;

type JsonObject = Record<string, unknown>;
export type Selection = {
	current: string;
	candidate: string;
	status:
		| "candidate"
		| "stable-fallback"
		| "stale-prerelease"
		| "pair-aligned"
		| "types-gap";
	tag: string | null;
	source: string;
	tarball: string;
	integrity: string;
};

function object(value: unknown): JsonObject {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Invalid registry metadata object");
	return value as JsonObject;
}

function published(name: string, data: unknown, version: string): JsonObject {
	const versions = object(object(data).versions);
	const entry = object(
		Object.hasOwn(versions, version) ? versions[version] : undefined,
	);
	if (entry.name !== name || entry.version !== version)
		throw new Error(`${name}: mismatched registry release`);
	return entry;
}

function tags(name: string, data: unknown): Map<string, string> {
	const metadata = object(data);
	if (!packageName(name) || metadata.name !== name)
		throw new Error("Invalid registry package name");
	const raw = object(metadata["dist-tags"]);
	if (!stableVersion(raw.latest))
		throw new Error(`${name}: missing stable latest tag`);
	const result = new Map<string, string>();
	for (const [tag, version] of Object.entries(raw).sort()) {
		if (tag !== "latest" && !CHANNEL.test(tag)) continue;
		if (!exactVersion(version))
			throw new Error(`${name}: invalid nominated version`);
		published(name, data, version);
		if (!result.has(version)) result.set(version, tag);
	}
	return result;
}

function proof(name: string, data: unknown, version: string) {
	const entry = published(name, data, version);
	const dist = object(entry.dist);
	const tarball = `${REGISTRY}${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
	if (
		entry.deprecated ||
		dist.tarball !== tarball ||
		typeof dist.integrity !== "string" ||
		!integrityOk(dist.integrity)
	)
		throw new Error(
			`${name}@${version}: deprecated or invalid registry provenance`,
		);
	return {
		source: registryMetadataUrl(name),
		tarball,
		integrity: dist.integrity,
	};
}

function selection(
	name: string,
	current: string,
	candidate: string,
	data: unknown,
	nominations: Map<string, string>,
	override?: Selection["status"],
): Selection {
	const status =
		override ??
		(!stableVersion(candidate)
			? "candidate"
			: [...nominations.keys()].some(
						(v) => !stableVersion(v) && compareVersions(v, candidate) < 0,
					)
				? "stale-prerelease"
				: "stable-fallback");
	return {
		current,
		candidate,
		status,
		tag: nominations.get(candidate) ?? null,
		...proof(name, data, candidate),
	};
}

function nonDowngrade(current: string, versions: Iterable<string>): string[] {
	if (!stableVersion(current))
		throw new Error("Candidate requires stable baseline");
	return [...versions].filter((v) => compareVersions(v, current) >= 0);
}

export function selectNpm(
	name: string,
	current: string,
	data: unknown,
): Selection {
	const nominated = tags(name, data);
	const eligible = nonDowngrade(current, nominated.keys());
	// Do not hide invalid eligible upstream releases by falling back.
	for (const version of eligible) proof(name, data, version);
	return selection(name, current, newest(eligible), data, nominated);
}

export function selectPair(
	current: string,
	coverageCurrent: string,
	first: unknown,
	second: unknown,
): [Selection, Selection] {
	const a = tags("vitest", first);
	const b = tags("@vitest/coverage-v8", second);
	const eligible = nonDowngrade(current, new Set([...a.keys(), ...b.keys()]));
	const common = nonDowngrade(coverageCurrent, eligible).filter(
		(v) =>
			Object.hasOwn(object(object(first).versions), v) &&
			Object.hasOwn(object(object(second).versions), v),
	);
	const candidate = newest(common);
	return [
		selection(
			"vitest",
			current,
			candidate,
			first,
			a,
			candidate !== newest([...a.keys()]) ? "pair-aligned" : undefined,
		),
		selection(
			"@vitest/coverage-v8",
			coverageCurrent,
			candidate,
			second,
			b,
			candidate !== newest([...b.keys()]) ? "pair-aligned" : undefined,
		),
	];
}

export function selectNodeTypes(
	current: string,
	node: string,
	data: unknown,
): Selection {
	const name = "@types/node";
	const nominated = tags(name, data);
	const major = parseVersion(node).core[0];
	const eligible = nonDowngrade(
		current,
		Object.keys(object(object(data).versions)),
	).filter(
		(v) =>
			parseVersion(v).core[0] === major &&
			(stableVersion(v) || nominated.has(v)),
	);
	return eligible.length
		? selection(name, current, newest(eligible), data, nominated)
		: selection(name, current, current, data, nominated, "types-gap");
}
