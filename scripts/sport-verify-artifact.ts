import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { hasPreviewPracticeMarker } from "./production-practice-markers.ts";
import {
	createSportArtifactManifest,
	reservedRoot,
	type SportArtifactIdentity,
	type SportArtifactManifest,
	serializeSportArtifactManifest,
} from "./sport-artifact.ts";

// A 500-entry manifest fits this bound even with long supported paths.
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

/**
 * Verify a canonical raw sidecar against a stable, isolated, already extracted
 * site and independently supplied expected identity. Known preview-only marker
 * checks are bounded to JS/CSS/HTML text; they do not prove arbitrary code absent.
 * Neither this helper nor the digest establishes run provenance or extraction safety.
 */
export function verifySportArtifactFile(
	root: string,
	manifestFile: string,
	expected: SportArtifactIdentity,
): SportArtifactManifest {
	if (!root || !manifestFile) throw new Error("Missing artifact input");
	const site = resolve(root);
	const sidecar = resolve(manifestFile);
	if (!lstatSync(site).isDirectory() || realpathSync(site) !== site)
		throw new Error("Expected a real staged site");
	const rel = relative(site, sidecar);
	if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
		throw new Error("Manifest must be outside staged site");
	const stat = lstatSync(sidecar);
	if (
		!stat.isFile() ||
		stat.nlink !== 1 ||
		realpathSync(sidecar) !== sidecar ||
		stat.size === 0 ||
		stat.size > MAX_MANIFEST_BYTES
	)
		throw new Error("Expected a bounded ordinary manifest file");

	const actual = createSportArtifactManifest(site, expected);
	const canonical = Buffer.from(serializeSportArtifactManifest(actual));
	if (stat.size !== canonical.length)
		throw new Error("Sport artifact manifest mismatch");
	const supplied = readFileSync(sidecar);
	if (!supplied.equals(canonical))
		throw new Error("Sport artifact manifest mismatch");
	for (const path of readdirSync(site, { recursive: true, encoding: "utf8" })) {
		const segments = path.toLowerCase().split(/[/\\]/);
		if (
			reservedRoot(segments[0] ?? "") ||
			segments.includes("practice") ||
			segments.includes("preview-version.json") ||
			(segments.includes("sw.js") &&
				(expected.sport !== "football" || path !== "sw.js"))
		)
			throw new Error("Unexpected production artifact path");
	}
	for (const file of actual.files) {
		if (!/\.(?:js|css|html)$/i.test(file.path)) continue;
		const bytes = readFileSync(join(site, file.path));
		if (
			bytes.length !== file.bytes ||
			createHash("sha256").update(bytes).digest("hex") !== file.sha256
		)
			throw new Error(
				"Production artifact bytes changed during marker verification",
			);
		if (hasPreviewPracticeMarker(bytes.toString("utf8")))
			throw new Error(
				"Production artifact contains a known preview-only practice marker",
			);
	}
	return actual;
}

if (import.meta.main) {
	try {
		const [site, manifest, sport, version, commit, basePath] =
			process.argv.slice(2);
		if (
			process.argv.length !== 8 ||
			!site ||
			!manifest ||
			!version ||
			!commit ||
			!basePath ||
			(sport !== "football" && sport !== "basketball" && sport !== "handball")
		)
			throw new Error("Expected explicit artifact identity and paths");
		const verified = verifySportArtifactFile(site, manifest, {
			sport,
			version,
			commit,
			basePath,
		});
		process.stdout.write(`${verified.digest}\n`);
	} catch {
		console.error("Sport artifact manifest verification failed.");
		process.exitCode = 1;
	}
}
