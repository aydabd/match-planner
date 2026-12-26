import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	createSportArtifactManifest,
	type SportArtifactManifest,
	serializeSportArtifactManifest,
} from "./sport-artifact.ts";
import { selectSportBuildMetadata } from "./sport-build-metadata.ts";

/** Read metadata from the selected profile in a stable, trusted checkout.
 * The caller must bind the supplied commit and base to the actual build run. */
export function manifestForSelectedBuild(
	root: string,
	commit: string,
	requestedSport: string | undefined,
	requestedBasePath: string | undefined,
): SportArtifactManifest {
	const profile = selectSportBuildMetadata(requestedSport);
	const basePath = requestedBasePath;
	if (basePath === undefined)
		throw new Error("Expected explicit artifact base mount");
	if (!root || !lstatSync(resolve(root)).isDirectory()) {
		throw new Error("Expected a real source root directory");
	}
	const sourceRoot = realpathSync(resolve(root));
	const versionPath = join(sourceRoot, profile.versionFile);
	const stat = lstatSync(versionPath);
	if (
		!stat.isFile() ||
		stat.nlink !== 1 ||
		realpathSync(versionPath) !== versionPath
	) {
		throw new Error("Expected a real build version file");
	}
	const contents = readFileSync(versionPath, "utf8");
	let version: unknown;
	if (profile.versionFormat === "text") {
		version = contents.endsWith("\n") ? contents.slice(0, -1) : contents;
	} else {
		let metadata: unknown;
		try {
			metadata = JSON.parse(contents);
		} catch {
			throw new Error("Invalid build version file");
		}
		if (
			metadata &&
			typeof metadata === "object" &&
			Object.hasOwn(metadata, "version") &&
			"version" in metadata
		) {
			version = metadata.version;
		}
	}
	if (typeof version !== "string")
		throw new Error("Invalid build version metadata");
	const output = join(sourceRoot, profile.outputDir);
	if (!lstatSync(output).isDirectory() || realpathSync(output) !== output) {
		throw new Error("Expected a real build output directory");
	}
	return createSportArtifactManifest(output, {
		sport: profile.sport,
		version,
		commit,
		basePath,
	});
}

if (import.meta.main) {
	try {
		const commit = process.argv[2];
		if (!commit || process.argv.length !== 3)
			throw new Error("Expected one commit");
		const manifest = manifestForSelectedBuild(
			process.cwd(),
			commit,
			process.env.MATCHPLANNER_SPORT,
			process.env.BASE_PATH,
		);
		process.stdout.write(serializeSportArtifactManifest(manifest));
	} catch {
		console.error(
			"Sport artifact manifest failed; check the selected sport, version, full commit SHA, base path and build output.",
		);
		process.exitCode = 1;
	}
}
