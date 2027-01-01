import {
	type BasketballCheckpoint,
	readBasketballCheckpoint,
	wallTime,
} from "./clockRecovery.js";
import {
	EasyAvailabilityCapacityError,
	type EasyBasketballCheckpoint,
	readEasyBasketballCheckpoint,
} from "./easyAvailability.js";
import { isBasketballIdentity } from "./matchIdentity.js";
import {
	STANDARD_BASKETBALL_PROFILES,
	type StandardBasketballProfileId,
} from "./policy.js";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	type SchematicPlan,
} from "./schematicPlan.js";
import {
	encodeStandardBasketballJournal,
	parseStandardBasketballJournal,
	type StandardBasketballRecording,
} from "./standardRecoveryJournal.js";
import {
	emptySeniorTacticalHistory,
	emptyTacticalHistory,
	readSeniorTacticalHistory,
	readTacticalHistory,
	type SeniorTacticalHistory,
	type TacticalHistory,
} from "./tacticalHistory.js";

// One MiB of ASCII JSON (measured in UTF-16 code units before parsing).
export const MAX_BASKETBALL_SNAPSHOT_LENGTH = 1024 * 1024;

interface SnapshotFacts {
	readonly confirmed: true;
	readonly checkpoint: BasketballCheckpoint;
	readonly plan: SchematicPlan;
	readonly rotationEnabled: boolean;
}

export type BasketballSnapshotIdentity =
	| { readonly schemaVersion: 1 }
	| { readonly schemaVersion: 2; readonly matchId: string | null };

type TacticalBasketballSnapshot = SnapshotFacts & {
	readonly schemaVersion: 4;
	readonly identity: BasketballSnapshotIdentity;
	readonly tacticalHistory?: unknown;
};
type BasketballSnapshot =
	(SnapshotFacts & BasketballSnapshotIdentity) | TacticalBasketballSnapshot;

type SnapshotResult =
	| {
			readonly kind: "valid";
			readonly snapshot: BasketballSnapshot;
			readonly tacticalRaw?: string;
	  }
	| { readonly kind: "invalid" | "unsupported" };

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function fields(value: Record<string, unknown>, keys: readonly string[]) {
	const own = Object.keys(value);
	return own.length === keys.length && keys.every((key) => own.includes(key));
}

function readSnapshotIdentity(
	identity: unknown,
): BasketballSnapshotIdentity | undefined {
	if (!record(identity)) return undefined;
	if (identity.schemaVersion === 1 && fields(identity, ["schemaVersion"]))
		return { schemaVersion: 1 };
	if (
		identity.schemaVersion === 2 &&
		fields(identity, ["schemaVersion", "matchId"]) &&
		(identity.matchId === null || isBasketballIdentity(identity.matchId))
	)
		return { schemaVersion: 2, matchId: identity.matchId };
	return undefined;
}

function readPlan(
	value: unknown,
	lineup: readonly number[],
): SchematicPlan | undefined {
	if (!record(value)) return undefined;
	if (value.enabled === false)
		return fields(value, ["enabled"]) ? disabledSchematicPlan : undefined;
	if (
		value.enabled !== true ||
		!fields(value, ["enabled", "lineup", "placements"]) ||
		!Array.isArray(value.lineup) ||
		value.lineup.length !== lineup.length ||
		!Array.isArray(value.placements) ||
		value.placements.length > lineup.length
	)
		return undefined;
	const storedLineup = value.lineup;
	if (lineup.some((id, index) => id !== storedLineup[index])) return undefined;
	const draft: { player: number; spot: string }[] = [];
	for (const item of value.placements) {
		if (
			!record(item) ||
			!fields(item, ["player", "spot"]) ||
			typeof item.player !== "number" ||
			typeof item.spot !== "string"
		) {
			return undefined;
		}
		draft.push({ player: item.player, spot: item.spot });
	}
	const plan = enableSchematicPlan(lineup);
	try {
		return applySchematicDraft(plan, plan, draft);
	} catch {
		return undefined;
	}
}

function readSnapshot(value: unknown): SnapshotResult {
	if (!record(value)) return { kind: "invalid" };
	if (
		value.schemaVersion !== 1 &&
		value.schemaVersion !== 2 &&
		value.schemaVersion !== 4
	) {
		return typeof value.schemaVersion === "number" &&
			Number.isSafeInteger(value.schemaVersion) &&
			value.schemaVersion > 2
			? { kind: "unsupported" }
			: { kind: "invalid" };
	}
	const version = value.schemaVersion;
	if (
		!fields(value, [
			"schemaVersion",
			"confirmed",
			"checkpoint",
			"plan",
			"rotationEnabled",
			...(version === 2 ? ["matchId"] : []),
			...(version === 4
				? [
						"identity",
						...(Object.keys(value).includes("tacticalHistory")
							? ["tacticalHistory"]
							: []),
					]
				: []),
		]) ||
		value.confirmed !== true ||
		typeof value.rotationEnabled !== "boolean"
	) {
		return { kind: "invalid" };
	}
	const matchId = value.matchId;

	const checkpoint = readBasketballCheckpoint(value.checkpoint);
	if (
		!checkpoint ||
		checkpoint.state.players.some((player, index) => player.id !== index + 1)
	)
		return { kind: "invalid" };
	const plan = readPlan(value.plan, checkpoint.state.lineup);
	if (!plan) return { kind: "invalid" };
	const facts = {
		confirmed: true as const,
		checkpoint,
		plan,
		rotationEnabled: value.rotationEnabled,
	};
	if (version === 4) {
		const parsedIdentity = readSnapshotIdentity(value.identity);
		if (!parsedIdentity) return { kind: "invalid" };
		return {
			kind: "valid",
			snapshot: {
				schemaVersion: 4,
				...facts,
				identity: parsedIdentity,
				...(Object.keys(value).includes("tacticalHistory")
					? { tacticalHistory: value.tacticalHistory }
					: {}),
			},
		};
	}
	if (version === 1)
		return { kind: "valid", snapshot: { schemaVersion: 1, ...facts } };
	if (matchId !== null && !isBasketballIdentity(matchId))
		return { kind: "invalid" };
	return { kind: "valid", snapshot: { schemaVersion: 2, ...facts, matchId } };
}

/** Serialize only validated, confirmed numeric state. No labels or pending edits. */
export function encodeBasketballSnapshot(value: unknown): string {
	const result = readSnapshot(value);
	if (result.kind !== "valid")
		throw new Error("Invalid basketball recovery snapshot");
	const snapshot = result.snapshot;
	let raw: string;
	if (snapshot.schemaVersion === 4) {
		const history = readTacticalHistory(
			snapshot.tacticalHistory,
			snapshot.checkpoint.state,
		);
		if (!history) throw new Error("Invalid tactical history");
		raw = JSON.stringify({ ...snapshot, tacticalHistory: history });
	} else raw = JSON.stringify(snapshot);
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new Error("Oversized basketball snapshot");
	return raw;
}

export class BasketballAuditHeadroomError extends Error {}
export class BasketballAuditConflictError extends Error {}

function isCanonicalTacticalHistory(
	value: unknown,
	raw: string,
	state: BasketballCheckpoint["state"],
): boolean {
	const history = readTacticalHistory(value, state);
	return history !== undefined && JSON.stringify(history) === raw;
}

export function encodeDamagedBasketballSnapshot(
	value: unknown,
	retainedAudit?: string,
): string {
	const result = readSnapshot(value);
	if (
		result.kind !== "valid" ||
		result.snapshot.schemaVersion !== 4 ||
		Object.keys(result.snapshot).includes("tacticalHistory")
	)
		throw new Error("Invalid damaged audit core");
	const core = JSON.stringify(result.snapshot);
	if (core.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new Error("Oversized basketball snapshot");
	if (retainedAudit === undefined) return core;
	if (retainedAudit.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new BasketballAuditHeadroomError();
	const literal: unknown = JSON.parse(retainedAudit);
	if (
		isCanonicalTacticalHistory(
			literal,
			retainedAudit,
			result.snapshot.checkpoint.state,
		)
	)
		throw new BasketballAuditConflictError();
	const raw = `${core.slice(0, -1)},"tacticalHistory":${retainedAudit}}`;
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new BasketballAuditHeadroomError();
	return raw;
}

/** Accept only our canonical encoded drafts; parsing does not restore the clock. */
export function parseBasketballSnapshot(raw: unknown): SnapshotResult {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" };
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { kind: "invalid" };
	}
	const result = readSnapshot(value);
	if (result.kind !== "valid") return result;
	if (
		result.snapshot.schemaVersion === 4 &&
		Object.keys(result.snapshot).includes("tacticalHistory")
	) {
		const { tacticalHistory, ...core } = result.snapshot;
		const prefix = `${JSON.stringify(core).slice(0, -1)},"tacticalHistory":`;
		if (!raw.startsWith(prefix) || !raw.endsWith("}"))
			return { kind: "invalid" };
		const tacticalRaw = raw.slice(prefix.length, -1);
		try {
			JSON.parse(tacticalRaw);
		} catch {
			return { kind: "invalid" };
		}
		if (
			!isCanonicalTacticalHistory(
				tacticalHistory,
				tacticalRaw,
				result.snapshot.checkpoint.state,
			)
		)
			return { kind: "valid", snapshot: core, tacticalRaw };
		return result;
	}
	return JSON.stringify(result.snapshot) === raw ? result : { kind: "invalid" };
}

type TacticalAudit =
	| { readonly kind: "available"; readonly history: TacticalHistory }
	| {
			readonly kind: "damaged";
			readonly stored: { readonly raw?: string };
	  };

export function sameBasketballRecoveryRecord(
	identity: BasketballSnapshotIdentity,
	raw: string,
	associatedRaw?: string,
): boolean {
	const parsed = parseBasketballSnapshot(raw);
	if (parsed.kind !== "valid") return false;
	const saved =
		parsed.snapshot.schemaVersion === 4
			? parsed.snapshot.identity
			: parsed.snapshot;
	const currentId = identity.schemaVersion === 2 ? identity.matchId : null;
	const savedId = saved.schemaVersion === 2 ? saved.matchId : null;
	return currentId !== null || savedId !== null
		? currentId !== null && currentId === savedId
		: raw === associatedRaw;
}

export function readBasketballTacticalAudit(
	snapshot: BasketballSnapshot,
	tacticalRaw?: string,
): TacticalAudit {
	if (snapshot.schemaVersion !== 4)
		return {
			kind: "available",
			history: emptyTacticalHistory("unknown-prefix"),
		};
	if (tacticalRaw !== undefined)
		return { kind: "damaged", stored: { raw: tacticalRaw } };
	const history = readTacticalHistory(
		snapshot.tacticalHistory,
		snapshot.checkpoint.state,
	);
	return history
		? { kind: "available", history }
		: {
				kind: "damaged",
				stored: {},
			};
}

export interface EasyBasketballSnapshot {
	readonly schemaVersion: 6;
	readonly confirmed: true;
	readonly identity: BasketballSnapshotIdentity;
	readonly checkpoint: EasyBasketballCheckpoint;
	readonly plan: SchematicPlan;
	readonly rotationEnabled: boolean;
	readonly tacticalHistory: TacticalHistory;
}

type EasySnapshotResult =
	| { kind: "valid"; snapshot: EasyBasketballSnapshot }
	| { kind: "invalid" | "unsupported" };

function readEasySnapshot(value: unknown): EasySnapshotResult {
	if (!record(value)) return { kind: "invalid" };
	if (
		typeof value.schemaVersion === "number" &&
		Number.isSafeInteger(value.schemaVersion) &&
		value.schemaVersion > 6
	)
		return { kind: "unsupported" };
	if (
		value.schemaVersion !== 6 ||
		!fields(value, [
			"schemaVersion",
			"confirmed",
			"identity",
			"checkpoint",
			"plan",
			"rotationEnabled",
			"tacticalHistory",
		]) ||
		value.confirmed !== true ||
		typeof value.rotationEnabled !== "boolean"
	)
		return { kind: "invalid" };
	const identity = readSnapshotIdentity(value.identity);
	const parsed = readEasyBasketballCheckpoint(value.checkpoint);
	if (!identity || !parsed) return { kind: "invalid" };
	const session = parsed.recording.projection.session;
	const plan = readPlan(value.plan, session.lineup);
	const tacticalHistory = readTacticalHistory(value.tacticalHistory, session);
	if (!plan || !tacticalHistory) return { kind: "invalid" };
	return {
		kind: "valid",
		snapshot: {
			schemaVersion: 6,
			confirmed: true,
			identity,
			checkpoint: parsed.checkpoint,
			plan,
			rotationEnabled: value.rotationEnabled,
			tacticalHistory,
		},
	};
}

export function encodeEasyBasketballSnapshot(value: unknown): string {
	const result = readEasySnapshot(value);
	if (result.kind !== "valid")
		throw new Error("Invalid Easy Basket recovery snapshot");
	const raw = JSON.stringify(result.snapshot);
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new EasyAvailabilityCapacityError("Oversized basketball snapshot");
	return raw;
}

export function parseEasyBasketballSnapshot(raw: unknown): EasySnapshotResult {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" };
	try {
		const result = readEasySnapshot(JSON.parse(raw));
		return result.kind !== "valid" || JSON.stringify(result.snapshot) === raw
			? result
			: { kind: "invalid" };
	} catch {
		return { kind: "invalid" };
	}
}

export function isEasyRecoveryContinuation(
	prior: string,
	candidate: string,
): boolean {
	const before = parseEasyBasketballSnapshot(prior);
	const after = parseEasyBasketballSnapshot(candidate);
	if (before.kind !== "valid" || after.kind !== "valid") return false;
	const a = before.snapshot;
	const b = after.snapshot;
	const first = a.checkpoint;
	const next = b.checkpoint;
	return (
		JSON.stringify(a.identity) === JSON.stringify(b.identity) &&
		JSON.stringify(first.baseline) === JSON.stringify(next.baseline) &&
		first.elapsedMs <= next.elapsedMs &&
		first.savedWallMs <= next.savedWallMs &&
		first.events.length <= next.events.length &&
		first.events.every((event, index) => {
			const later = next.events[index];
			return (
				JSON.stringify(event) === JSON.stringify(later) ||
				(index === first.events.length - 1 &&
					event.type === "clock" &&
					event.action.type === "advance-clock" &&
					later?.type === "clock" &&
					later.action.type === "advance-clock" &&
					event.period === later.period &&
					event.at <= later.at)
			);
		}) &&
		a.tacticalHistory.coverage === b.tacticalHistory.coverage &&
		a.tacticalHistory.revisions.every(
			(revision, index) =>
				JSON.stringify(revision) ===
				JSON.stringify(b.tacticalHistory.revisions[index]),
		)
	);
}

export interface StandardBasketballSnapshot {
	readonly schemaVersion: 3;
	readonly confirmed: true;
	readonly profileId: StandardBasketballProfileId;
	readonly savedWallMs: number;
	readonly recording: StandardBasketballRecording;
}
type StandardSnapshotResult =
	| { kind: "valid"; snapshot: StandardBasketballSnapshot }
	| { kind: "invalid" | "unsupported" };

export function encodeStandardBasketballSnapshot(
	recording: StandardBasketballRecording,
	savedWallMs: number,
): string {
	if (!wallTime(savedWallMs))
		throw new Error("Invalid standard snapshot timestamp");
	const raw = JSON.stringify({
		schemaVersion: 3,
		confirmed: true,
		profileId: recording.session.profileId,
		savedWallMs,
		journal: encodeStandardBasketballJournal(recording),
	});
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new Error("Oversized standard snapshot");
	return raw;
}
export function parseStandardBasketballSnapshot(
	raw: unknown,
): StandardSnapshotResult {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			record(value) &&
			typeof value.schemaVersion === "number" &&
			Number.isSafeInteger(value.schemaVersion) &&
			value.schemaVersion > 3
		)
			return { kind: "unsupported" };
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			value.schemaVersion !== 3 ||
			!fields(value, [
				"schemaVersion",
				"confirmed",
				"profileId",
				"savedWallMs",
				"journal",
			]) ||
			value.confirmed !== true ||
			!wallTime(value.savedWallMs)
		)
			return { kind: "invalid" };
		const profile = STANDARD_BASKETBALL_PROFILES.find(
			(candidate) => candidate.id === value.profileId,
		);
		if (!profile) return { kind: "unsupported" };
		const parsed = parseStandardBasketballJournal(value.journal, profile.id);
		if (parsed.status !== "valid") return { kind: parsed.status };
		const recording = { journal: parsed.journal, session: parsed.session };
		if (encodeStandardBasketballSnapshot(recording, value.savedWallMs) !== raw)
			return { kind: "invalid" };
		return {
			kind: "valid",
			snapshot: {
				schemaVersion: 3,
				confirmed: true,
				profileId: recording.session.profileId,
				savedWallMs: value.savedWallMs,
				recording,
			},
		};
	} catch {
		return { kind: "invalid" };
	}
}

type SeniorTacticalAudit =
	| {
			readonly kind: "available";
			readonly plan: SchematicPlan;
			readonly history: SeniorTacticalHistory;
	  }
	| { readonly kind: "damaged"; readonly stored: { readonly raw?: string } };
export interface SeniorBasketballSnapshot {
	readonly schemaVersion: 5;
	readonly identity: BasketballSnapshotIdentity;
	readonly actual: StandardBasketballSnapshot;
	readonly audit: SeniorTacticalAudit;
}
type SeniorSnapshotResult =
	| { readonly kind: "valid"; readonly snapshot: SeniorBasketballSnapshot }
	| { readonly kind: "invalid" | "unsupported" };

function readSeniorTactics(
	value: unknown,
	recording: StandardBasketballRecording,
) {
	if (!record(value) || !fields(value, ["plan", "history"])) return undefined;
	const plan = readPlan(value.plan, recording.session.lineup);
	const history = readSeniorTacticalHistory(value.history, recording);
	return plan && history ? { plan, history } : undefined;
}

function seniorCore(identity: BasketballSnapshotIdentity, actualRaw: string) {
	const core = `{"schemaVersion":5,"identity":${JSON.stringify(identity)},"actual":${actualRaw}}`;
	if (core.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new Error("Oversized senior basketball snapshot");
	return core;
}
function seniorTacticalPrefix(core: string) {
	return `${core.slice(0, -1)},"tactical":`;
}
function withSeniorTactics(core: string, tacticalRaw?: string) {
	if (tacticalRaw === undefined) return core;
	const raw = `${seniorTacticalPrefix(core)}${tacticalRaw}}`;
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		throw new BasketballAuditHeadroomError();
	return raw;
}

export function encodeSeniorBasketballSnapshot(
	recording: StandardBasketballRecording,
	savedWallMs: number,
	identityValue: unknown,
	plan: unknown,
	history: unknown,
): string {
	const identity = readSnapshotIdentity(identityValue);
	if (!identity) throw new Error("Invalid senior basketball identity");
	const core = seniorCore(
		identity,
		encodeStandardBasketballSnapshot(recording, savedWallMs),
	);
	const tactical = readSeniorTactics({ plan, history }, recording);
	if (!tactical) throw new Error("Invalid senior tactical audit");
	return withSeniorTactics(core, JSON.stringify(tactical));
}

/** A valid exact v3 core is recoverable even when the optional tactical tail is damaged. */
export function parseSeniorBasketballSnapshot(
	raw: unknown,
): SeniorSnapshotResult {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (!record(value)) return { kind: "invalid" };
		if (
			typeof value.schemaVersion === "number" &&
			Number.isSafeInteger(value.schemaVersion) &&
			value.schemaVersion > 5
		)
			return { kind: "unsupported" };
		const hasTactics = Object.keys(value).includes("tactical");
		if (
			value.schemaVersion !== 5 ||
			!fields(value, [
				"schemaVersion",
				"identity",
				"actual",
				...(hasTactics ? ["tactical"] : []),
			])
		)
			return { kind: "invalid" };
		const identity = readSnapshotIdentity(value.identity);
		if (!identity || !record(value.actual)) return { kind: "invalid" };
		const actualRaw = JSON.stringify(value.actual);
		const actual = parseStandardBasketballSnapshot(actualRaw);
		if (actual.kind !== "valid") return { kind: actual.kind };
		const core = seniorCore(identity, actualRaw);
		const snapshot = {
			schemaVersion: 5 as const,
			identity,
			actual: actual.snapshot,
		};
		if (!hasTactics)
			return raw === core
				? {
						kind: "valid",
						snapshot: { ...snapshot, audit: { kind: "damaged", stored: {} } },
					}
				: { kind: "invalid" };
		const prefix = seniorTacticalPrefix(core);
		if (!raw.startsWith(prefix) || !raw.endsWith("}"))
			return { kind: "invalid" };
		const tacticalRaw = raw.slice(prefix.length, -1);
		JSON.parse(tacticalRaw);
		const tactical = readSeniorTactics(
			value.tactical,
			actual.snapshot.recording,
		);
		const audit: SeniorTacticalAudit =
			tactical && JSON.stringify(tactical) === tacticalRaw
				? { kind: "available", ...tactical }
				: { kind: "damaged", stored: { raw: tacticalRaw } };
		return { kind: "valid", snapshot: { ...snapshot, audit } };
	} catch {
		return { kind: "invalid" };
	}
}

/** Reparse an associated stored record, never accept a standalone untrusted audit literal. */
export function encodeDamagedSeniorBasketballSnapshot(
	recording: StandardBasketballRecording,
	savedWallMs: number,
	identityValue: unknown,
	priorRaw: unknown,
): string {
	const identity = readSnapshotIdentity(identityValue);
	const prior = parseSeniorBasketballSnapshot(priorRaw);
	if (
		!identity ||
		prior.kind !== "valid" ||
		prior.snapshot.audit.kind !== "damaged" ||
		JSON.stringify(prior.snapshot.identity) !== JSON.stringify(identity) ||
		prior.snapshot.actual.profileId !== recording.session.profileId ||
		JSON.stringify(prior.snapshot.actual.recording.journal.roster) !==
			JSON.stringify(recording.journal.roster)
	)
		throw new Error("Invalid retained senior tactical audit scope");
	const core = seniorCore(
		identity,
		encodeStandardBasketballSnapshot(recording, savedWallMs),
	);
	const tacticalRaw = prior.snapshot.audit.stored.raw;
	if (tacticalRaw !== undefined) {
		const tactical = readSeniorTactics(JSON.parse(tacticalRaw), recording);
		if (tactical && JSON.stringify(tactical) === tacticalRaw)
			throw new BasketballAuditConflictError();
	}
	return withSeniorTactics(core, tacticalRaw);
}

export function sameSeniorRecoveryRecord(
	recording: StandardBasketballRecording,
	identity: BasketballSnapshotIdentity,
	raw: string,
	associatedRaw?: string,
): boolean {
	const senior = parseSeniorBasketballSnapshot(raw);
	const legacy =
		senior.kind === "valid" ? undefined : parseStandardBasketballSnapshot(raw);
	const actual =
		senior.kind === "valid"
			? senior.snapshot.actual
			: legacy?.kind === "valid"
				? legacy.snapshot
				: undefined;
	if (
		!actual ||
		actual.profileId !== recording.session.profileId ||
		JSON.stringify(actual.recording.journal.roster) !==
			JSON.stringify(recording.journal.roster)
	)
		return false;
	const saved =
		senior.kind === "valid"
			? senior.snapshot.identity
			: ({ schemaVersion: 1 } as const);
	const currentId = identity.schemaVersion === 2 ? identity.matchId : null;
	const savedId = saved.schemaVersion === 2 ? saved.matchId : null;
	return currentId !== null || savedId !== null
		? currentId !== null && currentId === savedId
		: raw === associatedRaw;
}

export function readStandardBasketballTacticalAudit(
	snapshot: StandardBasketballSnapshot | SeniorBasketballSnapshot,
): SeniorTacticalAudit {
	return snapshot.schemaVersion === 5
		? snapshot.audit
		: {
				kind: "available",
				plan: disabledSchematicPlan,
				history: emptySeniorTacticalHistory(
					"unknown-prefix",
					snapshot.recording,
				),
			};
}
