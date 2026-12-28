import { createHash } from "node:crypto";
import { lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

export interface SportArtifactIdentity {
	sport: "football" | "basketball" | "handball";
	version: string;
	commit: string;
	basePath: string;
}

interface ArtifactFile {
	path: string;
	bytes: number;
	sha256: string;
}

export interface SportArtifactManifest extends SportArtifactIdentity {
	schemaVersion: 1;
	files: ArtifactFile[];
	digest: string;
}

export interface PreviewSportArtifactManifest extends SportArtifactIdentity {
	schemaVersion: 2;
	mode: "preview";
	files: ArtifactFile[];
	digest: string;
}

// Match the existing Pages staging budgets, without changing its ZIP boundary.
const MAX_ENTRIES = 500;
const MAX_BYTES = 20 * 1024 * 1024;
const SHA = /^[a-f0-9]{40}$/;
const STABLE_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

// Root artifact shape, not a guarantee about worker registration at runtime.
const ROOT_WORKER_REQUIRED = {
	football: true,
	basketball: false,
	handball: false,
} as const satisfies Record<SportArtifactIdentity["sport"], boolean>;

function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

function safeSegment(value: string): boolean {
	return exact(SEGMENT, value) && !value.endsWith(".");
}

function safeBase(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(value === "/" ||
			(value.startsWith("/") &&
				value.endsWith("/") &&
				value.slice(1, -1).split("/").every(safeSegment)))
	);
}

function validateIdentity(
	identity: SportArtifactIdentity,
): SportArtifactIdentity {
	if (
		!identity ||
		typeof identity !== "object" ||
		Object.getPrototypeOf(identity) !== Object.prototype ||
		!isDeepStrictEqual(Object.keys(identity).sort(), [
			"basePath",
			"commit",
			"sport",
			"version",
		]) ||
		Reflect.ownKeys(identity).length !== 4 ||
		typeof identity.sport !== "string" ||
		!Object.hasOwn(ROOT_WORKER_REQUIRED, identity.sport) ||
		!exact(STABLE_VERSION, identity.version) ||
		!exact(SHA, identity.commit) ||
		!safeBase(identity.basePath)
	) {
		throw new Error("Invalid sport artifact identity");
	}
	const { sport, version, commit, basePath } = identity;
	return { sport, version, commit, basePath };
}

function sha256(bytes: Buffer | string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

type SavedInventory =
	| { kind: "legacy"; basketball: boolean; handball: boolean }
	| { kind: "child" };

export function reservedRoot(name: string): boolean {
	return (
		name === "football" ||
		name === "basketball" ||
		name === "handball" ||
		name === "pulls" ||
		name === "directory"
	);
}

/** Read only the caller's stable local build directory. This is not a ZIP
 * extractor or protection against simultaneous hostile filesystem writers. */
function inventory(
	root: string,
	worker: "required" | "absent" | "preview",
	saved?: SavedInventory,
): ArtifactFile[] {
	if (!root || !lstatSync(resolve(root)).isDirectory()) {
		throw new Error("Expected a real artifact directory");
	}
	const directory = realpathSync(resolve(root));
	if (saved && directory !== resolve(root)) {
		throw new Error("Expected a real saved site directory");
	}
	const files: ArtifactFile[] = [];
	const seen = new Set<string>();
	const mounted = { basketball: false, handball: false };
	let totalBytes = 0;

	function visit(
		parent: string,
		prefix: string,
		opaque: "pulls" | "directory" | null = null,
	): void {
		const dir = opendirSync(parent);
		const names = new Set<string>();
		try {
			for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
				const name = entry.name;
				const path = prefix ? `${prefix}/${name}` : name;
				const lower = name.toLowerCase();
				if (!safeSegment(name) || names.has(lower)) {
					throw new Error("Invalid or duplicate artifact path");
				}
				names.add(lower);
				const absolute = join(parent, name);
				const stat = lstatSync(absolute);
				if (
					stat.isSymbolicLink() ||
					(!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) ||
					realpathSync(absolute) !== absolute
				) {
					throw new Error("Unexpected artifact entry or link");
				}

				if (saved?.kind === "legacy" && !prefix && reservedRoot(lower)) {
					if (name !== lower || !stat.isDirectory() || name === "football") {
						throw new Error("Invalid reserved production mount");
					}
					if (name === "basketball" || name === "handball") {
						mounted[name] = true;
						continue; // Verified independently, using its own artifact budget.
					}
					if (name === "pulls" || name === "directory") {
						visit(absolute, path, name);
						continue;
					}
				}
				if (
					(!prefix &&
						(lower === "pulls" ||
							(saved?.kind === "child" && reservedRoot(lower)))) ||
					(lower === "preview-version.json" &&
						(opaque !== "pulls" || name !== lower || !stat.isFile()))
				) {
					throw new Error("Invalid or duplicate artifact path");
				}
				if (lower === "sw.js") {
					if (worker === "preview")
						throw new Error("Preview must not contain a service worker");
					if (
						saved &&
						(prefix ||
							name !== lower ||
							worker !== "required" ||
							!stat.isFile())
					) {
						throw new Error("Unexpected saved site service worker");
					}
				}
				if (opaque !== null) {
					// Opaque preview/directory paths are structurally checked only.
					if (stat.isDirectory()) visit(absolute, path, opaque);
					continue;
				}

				seen.add(path.toLowerCase());
				if (seen.size > MAX_ENTRIES) {
					throw new Error("Artifact exceeds entry limit");
				}
				if (stat.isDirectory()) {
					visit(absolute, path);
					continue;
				}
				totalBytes += stat.size;
				if (totalBytes > MAX_BYTES)
					throw new Error("Artifact exceeds byte limit");
				const bytes = readFileSync(absolute);
				if (bytes.length !== stat.size)
					throw new Error("Artifact entry changed during inventory");
				files.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
			}
		} finally {
			dir.closeSync();
		}
	}

	visit(directory, "");
	if (
		saved?.kind === "legacy" &&
		(mounted.basketball !== saved.basketball ||
			mounted.handball !== saved.handball)
	) {
		throw new Error("Saved sport mount presence mismatch");
	}
	if (
		!files.some((f) => f.path === "index.html") ||
		(worker === "required"
			? !files.some((f) => f.path === "sw.js")
			: seen.has("sw.js"))
	) {
		throw new Error("Expected a production-shaped site");
	}
	return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function productionManifest(
	root: string,
	identity: SportArtifactIdentity,
	saved?: SavedInventory,
): SportArtifactManifest {
	const checked = validateIdentity(identity);
	const files = inventory(
		root,
		ROOT_WORKER_REQUIRED[checked.sport] ? "required" : "absent",
		saved,
	);
	return {
		schemaVersion: 1,
		...checked,
		files,
		digest: manifestDigest(checked, files, 1),
	};
}

/** Digest is out-of-band integrity metadata, not trusted provenance. */
export function createSportArtifactManifest(
	root: string,
	identity: SportArtifactIdentity,
): SportArtifactManifest {
	return productionManifest(root, identity);
}

/** Inventories the explicit saved mounts without copying the site or hashing
 * opaque preview/directory trees. The caller still verifies expected digests. */
export function createSavedReleaseArtifactManifests(
	root: string,
	identities: Readonly<{
		football: SportArtifactIdentity;
		basketball: SportArtifactIdentity | null;
		handball: SportArtifactIdentity | null;
	}>,
) {
	const { football, basketball, handball } = identities;
	if (
		football.sport !== "football" ||
		(basketball !== null && basketball.sport !== "basketball") ||
		(handball !== null && handball.sport !== "handball")
	) {
		throw new Error("Unexpected saved sport identity");
	}
	return {
		football: productionManifest(root, football, {
			kind: "legacy",
			basketball: basketball !== null,
			handball: handball !== null,
		}),
		basketball:
			basketball === null
				? null
				: productionManifest(join(root, "basketball"), basketball, {
						kind: "child",
					}),
		handball:
			handball === null
				? null
				: productionManifest(join(root, "handball"), handball, {
						kind: "child",
					}),
	};
}

function manifestDigest(
	checked: SportArtifactIdentity,
	files: ArtifactFile[],
	schemaVersion: 1 | 2,
): string {
	return sha256(
		JSON.stringify([
			"matchplanner-sport-artifact",
			schemaVersion,
			...(schemaVersion === 2 ? ["preview"] : []),
			checked.sport,
			checked.version,
			checked.commit,
			checked.basePath,
			files.map((f) => [f.path, f.bytes, f.sha256]),
		]),
	);
}

/** Preview uses its own immutable mount and never contains a worker. */
export function createPreviewSportArtifactManifest(
	root: string,
	identity: SportArtifactIdentity,
): PreviewSportArtifactManifest {
	const checked = validateIdentity(identity);
	const [repository, pulls, pr, commits, commit, sport] = checked.basePath
		.slice(1, -1)
		.split("/");
	if (
		!repository ||
		pulls !== "pulls" ||
		!exact(/^[1-9][0-9]*$/, pr) ||
		commits !== "commits" ||
		commit !== `sha-${checked.commit}` ||
		sport !== checked.sport ||
		checked.basePath !==
			`/${repository}/pulls/${pr}/commits/${commit}/${sport}/`
	) {
		throw new Error("Invalid preview mount");
	}
	const files = inventory(root, "preview");
	return {
		schemaVersion: 2,
		mode: "preview",
		...checked,
		files,
		digest: manifestDigest(checked, files, 2),
	};
}

/** Canonical sidecar format shared by the build and read-only verifier. */
export function serializeSportArtifactManifest(
	manifest: SportArtifactManifest | PreviewSportArtifactManifest,
): string {
	return `${JSON.stringify(manifest)}\n`;
}

/** Candidate is parsed JSON data; its file names are never used for reads.
 * The caller must independently obtain the expected release identity. */
export function verifySportArtifactManifest(
	root: string,
	expected: SportArtifactIdentity,
	candidate: unknown,
): SportArtifactManifest {
	const actual = createSportArtifactManifest(root, expected);
	if (!isDeepStrictEqual(candidate, actual))
		throw new Error("Sport artifact manifest mismatch");
	return actual;
}

/** Verify preview bytes against independently supplied identity, not manifest paths. */
export function verifyPreviewSportArtifactManifest(
	root: string,
	expected: SportArtifactIdentity,
	candidate: unknown,
): PreviewSportArtifactManifest {
	const actual = createPreviewSportArtifactManifest(root, expected);
	if (!isDeepStrictEqual(candidate, actual))
		throw new Error("Preview sport artifact manifest mismatch");
	return actual;
}
