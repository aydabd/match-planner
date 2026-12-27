import { isDeepStrictEqual } from "node:util";
import {
	DIGEST,
	exact,
	MAX_ARCHIVE_BYTES,
	positiveInteger,
	record,
	SHA,
} from "./github-publication-metadata.ts";
import type {
	SportArtifactIdentity,
	SportArtifactManifest,
} from "./sport-artifact.ts";
import { compareVersions, stableVersion } from "./versions.ts";

export type ReleaseSport = SportArtifactIdentity["sport"];
export type ReleaseRecord = Readonly<
	Pick<SportArtifactManifest, "version" | "commit"> & {
		manifestDigest: string;
		workflowId: number;
		runId: number;
		runAttempt: 1;
		artifactId: number;
		archiveSize: number;
		archiveSha256: string;
	}
>;
export type ReleaseRepository = Readonly<{ id: number; fullName: string }>;
export type ReleaseState = Readonly<{
	schemaVersion: 2;
	repository: ReleaseRepository;
	pendingSport: ReleaseSport | null;
	sports: Readonly<{
		football: ReleaseRecord;
		basketball: ReleaseRecord | null;
		handball: ReleaseRecord | null;
	}>;
}>;

const MAX_STATE_BYTES = 16 * 1024;
const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

function exactObject(value: unknown, keys: readonly string[]) {
	const object = record(value);
	if (
		Reflect.ownKeys(object).length !== keys.length ||
		!keys.every((key) => Object.hasOwn(object, key))
	) {
		throw new Error("Unexpected release state fields");
	}
	return object;
}

function isSport(value: unknown): value is ReleaseSport {
	return value === "football" || value === "basketball" || value === "handball";
}

function checkedRepository(value: unknown): ReleaseRepository {
	const { id, fullName } = exactObject(value, ["id", "fullName"]);
	if (
		!positiveInteger(id) ||
		!exact(REPOSITORY, fullName) ||
		fullName.endsWith(".")
	) {
		throw new Error("Invalid release repository");
	}
	return { id, fullName };
}

function hexDigest(value: unknown): value is string {
	return typeof value === "string" && exact(DIGEST, `sha256:${value}`);
}

function checkedRecord(value: unknown): ReleaseRecord {
	const fields = [
		"version",
		"commit",
		"manifestDigest",
		"workflowId",
		"runId",
		"runAttempt",
		"artifactId",
		"archiveSize",
		"archiveSha256",
	];
	const {
		version,
		commit,
		manifestDigest,
		workflowId,
		runId,
		runAttempt,
		artifactId,
		archiveSize,
		archiveSha256,
	} = exactObject(value, fields);
	if (
		typeof version !== "string" ||
		version.includes("+") ||
		!stableVersion(version) ||
		!exact(SHA, commit) ||
		!hexDigest(manifestDigest) ||
		!positiveInteger(workflowId) ||
		!positiveInteger(runId) ||
		runAttempt !== 1 ||
		!positiveInteger(artifactId) ||
		!positiveInteger(archiveSize) ||
		archiveSize > MAX_ARCHIVE_BYTES ||
		!hexDigest(archiveSha256)
	) {
		throw new Error("Invalid release record");
	}
	return {
		version,
		commit,
		manifestDigest,
		workflowId,
		runId,
		runAttempt,
		artifactId,
		archiveSize,
		archiveSha256,
	};
}

function checkedState(value: unknown) {
	const {
		schemaVersion,
		repository,
		pendingSport,
		sports: rawSports,
	} = exactObject(value, [
		"schemaVersion",
		"repository",
		"pendingSport",
		"sports",
	]);
	if (
		schemaVersion !== 2 ||
		(pendingSport !== null && !isSport(pendingSport))
	) {
		throw new Error("Invalid release state schema or pending sport");
	}
	const { football, basketball, handball } = exactObject(rawSports, [
		"football",
		"basketball",
		"handball",
	]);
	const sports = {
		football: checkedRecord(football),
		basketball: basketball === null ? null : checkedRecord(basketball),
		handball: handball === null ? null : checkedRecord(handball),
	};
	if (pendingSport !== null && sports[pendingSport] === null) {
		throw new Error("Pending release must select a record");
	}
	const ids = Object.values(sports).flatMap((entry) =>
		entry === null ? [] : [entry.artifactId],
	);
	if (new Set(ids).size !== ids.length) {
		throw new Error("Release artifact IDs must be distinct across sports");
	}
	const state: ReleaseState = {
		schemaVersion: 2,
		repository: checkedRepository(repository),
		pendingSport,
		sports,
	};
	const text = `${JSON.stringify(state)}\n`;
	if (Buffer.byteLength(text) > MAX_STATE_BYTES) {
		throw new Error("Release state exceeds its size limit");
	}
	return { state, text };
}

/** Canonical marker only; no provider, deployment, or file verification. */
export function serializeReleaseState(state: ReleaseState): string {
	return checkedState(state).text;
}

export function parseReleaseState(
	raw: Uint8Array,
	expectedRepository: ReleaseRepository,
): ReleaseState {
	if (!(raw instanceof Uint8Array) || raw.byteLength > MAX_STATE_BYTES) {
		throw new Error("Invalid release state bytes");
	}
	const bytes = Buffer.from(raw);
	const { state, text } = checkedState(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
	);
	if (
		!isDeepStrictEqual(
			state.repository,
			checkedRepository(expectedRepository),
		) ||
		!bytes.equals(Buffer.from(text))
	) {
		throw new Error("Release state repository or canonical bytes mismatch");
	}
	return state;
}

function assertIdle(state: ReleaseState): void {
	if (state.pendingSport !== null) {
		throw new Error("A release is pending deployment");
	}
}

export function requireIdleReleaseState(state: ReleaseState): void {
	assertIdle(checkedState(state).state);
}

export function planReleaseStage(
	state: ReleaseState,
	sport: ReleaseSport,
	selected: ReleaseRecord,
): { kind: "stage"; state: ReleaseState } | { kind: "noop" } {
	const current = checkedState(state).state;
	assertIdle(current);
	if (!isSport(sport)) throw new Error("Invalid release sport");
	const incoming = checkedRecord(selected);
	const prior = current.sports[sport];
	if (prior !== null) {
		const order = compareVersions(incoming.version, prior.version);
		if (order < 0) throw new Error("Release version is stale");
		if (order === 0) {
			if (!isDeepStrictEqual(prior, incoming))
				throw new Error("Release version identity collision");
			return { kind: "noop" };
		}
	}
	return {
		kind: "stage",
		state: checkedState({
			...current,
			pendingSport: sport,
			sports: { ...current.sports, [sport]: incoming },
		}).state,
	};
}

function exactSelection(
	state: ReleaseState,
	sport: ReleaseSport,
	selected: ReleaseRecord,
): ReleaseState {
	const current = checkedState(state).state;
	if (
		!isSport(sport) ||
		!isDeepStrictEqual(current.sports[sport], checkedRecord(selected))
	) {
		throw new Error("Release record identity mismatch");
	}
	return current;
}

/** Recovery is a state decision only, not a proof of the saved site. */
export function planReleaseRecovery(
	state: ReleaseState,
	sport: ReleaseSport,
	exactExpected: ReleaseRecord,
): { kind: "retry" } | { kind: "noop" } {
	const current = exactSelection(state, sport, exactExpected);
	if (current.pendingSport === null) return { kind: "noop" };
	if (current.pendingSport !== sport)
		throw new Error("Another release is pending deployment");
	return { kind: "retry" };
}

/** Only a trusted caller independently proving the exact deployment may confirm it. */
export function confirmDeployedRelease(
	state: ReleaseState,
	sport: ReleaseSport,
	exactExpected: ReleaseRecord,
): ReleaseState {
	const current = exactSelection(state, sport, exactExpected);
	if (current.pendingSport !== sport)
		throw new Error("Expected an exact pending release");
	return { ...current, pendingSport: null };
}
