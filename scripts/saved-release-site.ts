import {
	parseReleaseState,
	planReleaseRecovery,
	type ReleaseRecord,
	type ReleaseRepository,
	type ReleaseSport,
	type ReleaseState,
} from "./release-state.ts";
import {
	createSavedReleaseArtifactManifests,
	type SportArtifactIdentity,
} from "./sport-artifact.ts";

function identity(
	sport: ReleaseSport,
	selected: ReleaseRecord,
	slug: string,
): SportArtifactIdentity {
	return {
		sport,
		version: selected.version,
		commit: selected.commit,
		basePath: sport === "football" ? `/${slug}/` : `/${slug}/${sport}/`,
	};
}

/** Verifies recorded mount content from a stable saved site only. A trusted
 * caller must load marker and site from the same independently approved Git
 * snapshot; this function does not establish provenance or live deployment. */
export function verifySavedReleaseSite(
	siteRoot: string,
	rawMarker: Uint8Array,
	expectedRepository: ReleaseRepository,
): ReleaseState {
	const state = parseReleaseState(rawMarker, expectedRepository);
	const slug = state.repository.fullName.split("/")[1];
	if (!slug) throw new Error("Missing saved release repository slug");
	const { football, basketball, handball } = state.sports;
	const actual = createSavedReleaseArtifactManifests(siteRoot, {
		football: identity("football", football, slug),
		basketball:
			basketball === null ? null : identity("basketball", basketball, slug),
		handball: handball === null ? null : identity("handball", handball, slug),
	});
	if (
		actual.football.digest !== football.manifestDigest ||
		actual.basketball?.digest !== basketball?.manifestDigest ||
		actual.handball?.digest !== handball?.manifestDigest
	) {
		throw new Error("Saved sport artifact manifest digest mismatch");
	}
	return state;
}

/** State recovery uses verified saved bytes, not a downloaded or rebuilt
 * artifact. Actual deployment success remains a separate caller obligation. */
export function planSavedReleaseRecovery(
	siteRoot: string,
	rawMarker: Uint8Array,
	expectedRepository: ReleaseRepository,
	sport: ReleaseSport,
	exactExpected: ReleaseRecord,
): { kind: "retry" } | { kind: "noop" } {
	return planReleaseRecovery(
		verifySavedReleaseSite(siteRoot, rawMarker, expectedRepository),
		sport,
		exactExpected,
	);
}
