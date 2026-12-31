import { readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
	LEGACY_IDENTITY,
	readLegacyArchiveInventory,
} from "./legacy-release.ts";
import {
	parseReleaseState,
	type ReleaseRecord,
	type ReleaseRepository,
	type ReleaseSport,
	type ReleaseState,
	serializeReleaseState,
} from "./release-state.ts";
import {
	createSavedReleaseArtifactManifests,
	type SportArtifactManifest,
} from "./sport-artifact.ts";
import { compareVersions, stableVersion } from "./versions.ts";

/** Content-only comparison. The bootstrap caller obtains the expected manifest from the pinned archive. */
export function verifyLegacySavedSite(
	siteRoot: string,
	expected: SportArtifactManifest,
) {
	const actual = createSavedReleaseArtifactManifests(siteRoot, {
		football: LEGACY_IDENTITY,
		basketball: null,
		handball: null,
	}).football;
	if (!isDeepStrictEqual(actual, expected))
		throw new Error("Legacy production root inventory mismatch");
	const directories = new Set(
		expected.files.flatMap(({ path }) => {
			const segments = path.split("/");
			return segments
				.slice(0, -1)
				.map((_, index) => segments.slice(0, index + 1).join("/"));
		}),
	);
	function visit(prefix: string) {
		for (const entry of readdirSync(join(siteRoot, prefix), {
			withFileTypes: true,
		})) {
			if (!entry.isDirectory()) continue;
			if (!prefix && entry.name === "pulls") continue;
			const path = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (!directories.has(path))
				throw new Error("Unexpected legacy production directory");
			visit(path);
		}
	}
	visit("");
}

/** Prepare state only: the trusted caller independently establishes selected
 * artifact provenance, approval and the actual same-snapshot marker/site.
 * No old V2 record is constructed and nothing is published or written. */
export function prepareLegacyBootstrap(
	siteRoot: string,
	rawMarker: Uint8Array,
	archive: string,
	repository: ReleaseRepository,
	sport: ReleaseSport,
	selected: ReleaseRecord,
): ReleaseState {
	const marker = Buffer.from(
		`${JSON.stringify({ version: LEGACY_IDENTITY.version, commit: LEGACY_IDENTITY.commit, published: true }, null, 2)}\n`,
	);
	if (
		!(rawMarker instanceof Uint8Array) ||
		rawMarker.byteLength !== marker.byteLength ||
		!Buffer.from(rawMarker).equals(marker)
	)
		throw new Error("Invalid published legacy release marker");
	if (sport !== "football")
		throw new Error("First release must select Football");
	if (
		!stableVersion(selected.version) ||
		selected.version.includes("+") ||
		compareVersions(selected.version, LEGACY_IDENTITY.version) <= 0
	)
		throw new Error("Expected higher stable Football version");
	const state: ReleaseState = {
		schemaVersion: 2,
		repository,
		pendingSport: "football",
		sports: { football: selected, basketball: null, handball: null },
	};
	const checked = parseReleaseState(
		Buffer.from(serializeReleaseState(state)),
		repository,
	);
	if (
		repository.fullName !== "aydabd/match-planner" ||
		repository.id !== 1389752766
	)
		throw new Error("Unexpected legacy repository");
	verifyLegacySavedSite(siteRoot, readLegacyArchiveInventory(archive).manifest);
	return checked;
}
