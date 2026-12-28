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

/** Bounded journal plus a small envelope of committed coach preferences. */
export const MAX_HANDBALL_SNAPSHOT_BYTES = MAX_HANDBALL_JOURNAL_BYTES + 1024;

export interface HandballReviewSettings {
	readonly enabled: boolean;
	readonly intervalMinutes: number | null;
	readonly estimateEnabled: boolean;
}

export type HandballRecoverySnapshot = HandballMatchIdentity & {
	readonly confirmed: true;
	readonly journal: HandballJournal;
	readonly attackPlan: AttackPlan;
	readonly review: HandballReviewSettings;
};

type ReadResult =
	| {
			readonly status: "valid";
			readonly snapshot: HandballRecoverySnapshot;
			readonly session: HandballSession;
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

/** Decode the confirmed numeric journal and preferences, never live timer anchors. */
export function readHandballSnapshot(raw: string): ReadResult {
	if (
		typeof raw !== "string" ||
		raw.length > MAX_HANDBALL_SNAPSHOT_BYTES ||
		new TextEncoder().encode(raw).length > MAX_HANDBALL_SNAPSHOT_BYTES
	)
		return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 1 && value.version !== 2)
			return { status: "unsupported" };
		const fields = ["version", "confirmed", "journal", "attackPlan", "review"];
		if (
			!exactRecord(
				value,
				value.version === 1 ? fields : [...fields, "matchId"],
			) ||
			value.confirmed !== true
		)
			return { status: "invalid" };

		let identity: HandballMatchIdentity;
		if (value.version === 1) identity = { version: 1 };
		else {
			if (value.matchId !== null && !isHandballIdentity(value.matchId))
				return { status: "invalid" };
			identity = { version: 2, matchId: value.matchId };
		}

		const replay = readHandballJournal(JSON.stringify(value.journal));
		if (replay.status !== "valid") return replay;
		const attackPlan = readAttackPlan(value.attackPlan, replay.session);
		const review = readReviewSettings(value.review, replay.session);
		if (attackPlan === undefined || review === undefined)
			return { status: "invalid" };
		return {
			status: "valid",
			snapshot: {
				...identity,
				confirmed: true,
				journal: replay.journal,
				attackPlan,
				review,
			},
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
