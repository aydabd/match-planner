import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
	createPreviewSportArtifactManifest,
	serializeSportArtifactManifest,
} from "./sport-artifact.ts";

// The caller obtains the expected identity independently of the sidecar and
// supplies a stable, isolated site that has already passed archive validation.
if (import.meta.main) {
	try {
		const [mode, root, manifest, sport, version, commit, repository, pr] =
			process.argv.slice(2);
		if (
			process.argv.length !== 10 ||
			(mode !== "create" && mode !== "verify") ||
			!root ||
			!manifest ||
			!version ||
			!commit ||
			!repository ||
			!pr ||
			(sport !== "football" && sport !== "basketball" && sport !== "handball")
		)
			throw new Error("Expected explicit preview identity and paths");
		const site = resolve(root);
		const sidecar = resolve(manifest);
		const parent = dirname(sidecar);
		if (
			!lstatSync(site).isDirectory() ||
			realpathSync(site) !== site ||
			!lstatSync(parent).isDirectory() ||
			realpathSync(parent) !== parent
		)
			throw new Error("Expected real artifact directories");
		const rel = relative(site, sidecar);
		if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
			throw new Error("Manifest must be outside the site");
		const canonical = Buffer.from(
			serializeSportArtifactManifest(
				createPreviewSportArtifactManifest(site, {
					sport,
					version,
					commit,
					basePath: `/${repository}/pulls/${pr}/commits/sha-${commit}/${sport}/`,
				}),
			),
		);
		if (mode === "create") {
			writeFileSync(sidecar, canonical, { flag: "wx" });
		} else {
			const stat = lstatSync(sidecar);
			if (
				!stat.isFile() ||
				stat.nlink !== 1 ||
				stat.size !== canonical.length ||
				!readFileSync(sidecar).equals(canonical)
			)
				throw new Error("Preview sport artifact manifest mismatch");
			process.stdout.write("Preview sport artifact manifest verified.\n");
		}
	} catch {
		console.error("Preview sport artifact operation failed.");
		process.exitCode = 1;
	}
}
