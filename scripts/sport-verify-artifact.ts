import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
	createSportArtifactManifest,
	type SportArtifactIdentity,
	type SportArtifactManifest,
	serializeSportArtifactManifest,
} from "./sport-artifact.ts";

// A 500-entry manifest fits this bound even with long supported paths.
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

/**
 * Verify a canonical raw sidecar against a stable, isolated, already extracted
 * site and independently supplied expected identity. Neither this helper nor
 * the digest establishes run provenance or performs archive extraction.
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
