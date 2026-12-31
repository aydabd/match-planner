import {
	type AttackPlan,
	assignRole,
	createPlan,
	isAttackRole,
} from "./attackingPlan.js";
import {
	type HandballMatchIdentity,
	isHandballIdentity,
} from "./matchIdentity.js";
import type { HandballSession } from "./matchSession.js";
import {
	type HandballJournal,
	MAX_HANDBALL_JOURNAL_ACTIONS,
	MAX_HANDBALL_JOURNAL_BYTES,
	readHandballJournal,
} from "./recoveryJournal.js";
import { createReviewSchedule } from "./reviewReminder.js";
import {
	readTacticalHistory,
	type TacticalHistory,
} from "./tacticalRevisions.js";

/** Bounded journal plus a small envelope of committed coach preferences. */
export const MAX_HANDBALL_SNAPSHOT_BYTES = MAX_HANDBALL_JOURNAL_BYTES + 1024;

export interface HandballReviewSettings {
	readonly enabled: boolean;
	readonly intervalMinutes: number | null;
	readonly estimateEnabled: boolean;
}

type SnapshotCore = {
	readonly confirmed: true;
	readonly journal: HandballJournal;
	readonly attackPlan: AttackPlan;
	readonly review: HandballReviewSettings;
};
type LegacySnapshot = HandballMatchIdentity & SnapshotCore;
type TacticalSnapshot = SnapshotCore & {
	readonly version: 3;
	readonly identity: HandballMatchIdentity;
	readonly tacticalHistory?: unknown;
};
export type HandballRecoverySnapshot = LegacySnapshot | TacticalSnapshot;
export function handballSnapshotIdentity(
	snapshot: HandballRecoverySnapshot,
): HandballMatchIdentity {
	return snapshot.version === 3
		? snapshot.identity
		: snapshot.version === 1
			? { version: 1 }
			: { version: 2, matchId: snapshot.matchId };
}
export function sameHandballRecoveryIdentity(
	current: HandballMatchIdentity,
	snapshot: HandballRecoverySnapshot,
): boolean {
	const stored = handballSnapshotIdentity(snapshot);
	return (
		current.version === 2 &&
		current.matchId !== null &&
		stored.version === 2 &&
		current.matchId === stored.matchId
	);
}

type AuditResult =
	| { readonly status: "valid"; readonly history: TacticalHistory }
	| { readonly status: "damaged" };

type ReadResult =
	| {
			readonly status: "valid";
			readonly snapshot: LegacySnapshot;
			readonly session: HandballSession;
	  }
	| {
			readonly status: "valid";
			readonly snapshot: TacticalSnapshot;
			readonly session: HandballSession;
			readonly tactical: AuditResult;
	  }
	| { readonly status: "invalid" | "unsupported" };

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRecord(
	value: unknown,
	keys: readonly string[],
): value is Record<string, unknown> {
	if (!record(value)) return false;
	const actual = Object.keys(value);
	return (
		actual.length === keys.length && actual.every((key) => keys.includes(key))
	);
}

function readAttackPlan(
	value: unknown,
	session: HandballSession,
): AttackPlan | undefined {
	if (
		!exactRecord(value, ["enabled", "placements"]) ||
		typeof value.enabled !== "boolean" ||
		!record(value.placements)
	)
		return undefined;
	const entries = Object.entries(value.placements);
	if (!value.enabled && entries.length !== 0) return undefined;
	let plan = createPlan(value.enabled);
	const assigned = new Set<number>();
	for (const [role, player] of entries) {
		if (
			!isAttackRole(role) ||
			typeof player !== "number" ||
			!Number.isSafeInteger(player) ||
			assigned.has(player)
		)
			return undefined;
		plan = assignRole(plan, session, player, role);
		assigned.add(player);
	}
	return plan;
}

function readReviewSettings(
	value: unknown,
	session: HandballSession,
): HandballReviewSettings | undefined {
	if (
		!exactRecord(value, ["enabled", "intervalMinutes", "estimateEnabled"]) ||
		typeof value.enabled !== "boolean" ||
		typeof value.estimateEnabled !== "boolean"
	)
		return undefined;
	const { enabled, intervalMinutes, estimateEnabled } = value;
	if (intervalMinutes === null) {
		if (estimateEnabled) return undefined;
	} else {
		if (!enabled || typeof intervalMinutes !== "number") return undefined;
		// Delegate interval validity to the existing profile-aware domain rule.
		createReviewSchedule(session, intervalMinutes);
	}
	return { enabled, intervalMinutes, estimateEnabled };
}

export function handballSnapshotFits(raw: unknown): raw is string {
	return (
		typeof raw === "string" &&
		raw.length <= MAX_HANDBALL_SNAPSHOT_BYTES &&
		new TextEncoder().encode(raw).length <= MAX_HANDBALL_SNAPSHOT_BYTES
	);
}

/** Decode the confirmed numeric journal and preferences, never live timer anchors. */
export function readHandballSnapshot(raw: string): ReadResult {
	if (!handballSnapshotFits(raw)) return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 1 && value.version !== 2 && value.version !== 3)
			return { status: "unsupported" };
		const fields = ["version", "confirmed", "journal", "attackPlan", "review"];
		if (
			!exactRecord(
				value,
				value.version === 1
					? fields
					: value.version === 2
						? [...fields, "matchId"]
						: [
								...fields,
								"identity",
								...(Object.keys(value).includes("tacticalHistory")
									? ["tacticalHistory"]
									: []),
							],
			) ||
			value.confirmed !== true
		)
			return { status: "invalid" };

		const identityInput = value.version === 3 ? value.identity : value;
		if (!record(identityInput)) return { status: "invalid" };
		let identity: HandballMatchIdentity;
		if (identityInput.version === 1) {
			if (value.version === 3 && !exactRecord(identityInput, ["version"]))
				return { status: "invalid" };
			identity = { version: 1 };
		} else {
			if (
				identityInput.version !== 2 ||
				(identityInput.matchId !== null &&
					!isHandballIdentity(identityInput.matchId)) ||
				(value.version === 3 &&
					!exactRecord(identityInput, ["version", "matchId"]))
			)
				return { status: "invalid" };
			identity = { version: 2, matchId: identityInput.matchId };
		}

		const replay = readHandballJournal(JSON.stringify(value.journal));
		if (replay.status !== "valid") return replay;
		const attackPlan = readAttackPlan(value.attackPlan, replay.session);
		const review = readReviewSettings(value.review, replay.session);
		if (attackPlan === undefined || review === undefined)
			return { status: "invalid" };
		const core: SnapshotCore = {
			confirmed: true,
			journal: replay.journal,
			attackPlan,
			review,
		};
		if (value.version === 3) {
			const history = readTacticalHistory(
				value.tacticalHistory,
				replay.journal.roster,
				replay.journal.actions.length,
			);
			return {
				status: "valid",
				snapshot: {
					version: 3,
					identity,
					...core,
					...(Object.keys(value).includes("tacticalHistory")
						? { tacticalHistory: value.tacticalHistory }
						: {}),
				},
				session: replay.session,
				tactical: history
					? { status: "valid", history }
					: { status: "damaged" },
			};
		}
		return {
			status: "valid",
			snapshot: { ...identity, ...core },
			session: replay.session,
		};
	} catch {
		return { status: "invalid" };
	}
}

/**
 * Serialize own in-memory values only after the journal agrees with the actual
 * domain session. The caller must explicitly mark recovered live matches and
 * synchronize official time before recording further actions.
 */
export function encodeHandballSnapshot(
	snapshot: HandballRecoverySnapshot,
	session: HandballSession,
): string {
	if (snapshot.journal.actions.length > MAX_HANDBALL_JOURNAL_ACTIONS)
		throw new Error("Invalid handball recovery snapshot");
	const raw = JSON.stringify(snapshot);
	const replay = readHandballSnapshot(raw);
	if (
		replay.status !== "valid" ||
		JSON.stringify(replay.session) !== JSON.stringify(session)
	)
		throw new Error("Invalid handball recovery snapshot");
	return raw;
}
