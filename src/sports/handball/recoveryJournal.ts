import {
	applyHandballAction,
	createHandballSession,
	type HandballAction,
	type HandballSession,
	markHandballSessionRecovered,
} from "./matchSession.js";
import {
	getHandballProfile,
	type HandballProfileId,
	readHandballSubstitutionObservation,
} from "./policy.js";

export const MAX_HANDBALL_JOURNAL_BYTES = 256 * 1024;
export const MAX_HANDBALL_JOURNAL_ACTIONS = 1024;

type Keeper = HandballSession["goalkeeper"];
type JournalAction = HandballAction | { readonly type: "mark-recovered" };

export interface HandballJournal {
	readonly version: 1 | 2;
	readonly profileId: HandballProfileId;
	readonly roster: readonly number[];
	readonly lineup: readonly number[];
	readonly goalkeeper: Keeper;
	readonly actions: readonly JournalAction[];
}

type ReadResult =
	| {
			readonly status: "valid";
			readonly journal: HandballJournal;
			readonly session: HandballSession;
	  }
	| { readonly status: "invalid" | "unsupported" };

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
	const actual = Object.keys(value);
	return (
		actual.length === keys.length && actual.every((key) => keys.includes(key))
	);
}

function numericIds(value: unknown): value is number[] {
	return Array.isArray(value) && value.every(Number.isSafeInteger);
}

function goalkeeper(value: unknown): value is Keeper {
	return (
		value === "empty" || value === "unknown" || Number.isSafeInteger(value)
	);
}

function validAction(value: unknown): value is JournalAction {
	if (!record(value)) return false;
	if (value.type === "mark-recovered") return exactKeys(value, ["type"]);
	if (!Number.isSafeInteger(value.elapsedSeconds)) return false;
	const base = ["type", "elapsedSeconds"];
	switch (value.type) {
		case "start-half":
		case "advance-clock":
		case "resume-clock":
		case "end-half":
		case "correct-clock":
		case "abandon":
			return exactKeys(value, base);
		case "stop-clock":
			return (
				exactKeys(value, [...base, "reason"]) &&
				(value.reason === "education" || value.reason === "other")
			);
		case "observe-availability":
			return (
				exactKeys(value, [
					...base,
					"ids",
					"from",
					"to",
					"remove",
					"half",
					"phase",
					"clock",
					"previousElapsedSeconds",
					"eventCount",
					"lineup",
					"goalkeeper",
				]) &&
				numericIds(value.ids) &&
				numericIds(value.lineup) &&
				goalkeeper(value.goalkeeper) &&
				(value.from === "unknown" ||
					value.from === "available" ||
					value.from === "expected" ||
					value.from === "unavailable") &&
				(value.to === "available" ||
					value.to === "expected" ||
					value.to === "unavailable") &&
				typeof value.remove === "boolean" &&
				Number.isSafeInteger(value.half) &&
				Number.isSafeInteger(value.previousElapsedSeconds) &&
				Number.isSafeInteger(value.eventCount) &&
				(value.phase === "ready" ||
					value.phase === "active-half" ||
					value.phase === "half-pause") &&
				(value.clock === "running" ||
					value.clock === "stopped" ||
					value.clock === "education-timeout")
			);
		case "set-lineup": {
			const keys = [...base, "lineup", "goalkeeper"];
			if (!numericIds(value.lineup) || !goalkeeper(value.goalkeeper))
				return false;
			if (!Object.keys(value).includes("observation"))
				return exactKeys(value, keys);
			return (
				exactKeys(value, [...keys, "observation"]) &&
				record(value.observation) &&
				exactKeys(value.observation, [
					"possession",
					"replacedPlayerExited",
					"officialException",
				]) &&
				readHandballSubstitutionObservation(value.observation) !== undefined
			);
		}
		case "recover-sync":
			return (
				exactKeys(value, [
					...base,
					"half",
					"phase",
					"clock",
					"lineup",
					"goalkeeper",
				]) &&
				Number.isSafeInteger(value.half) &&
				(value.phase === "active-half" || value.phase === "half-pause") &&
				(value.clock === "running" ||
					value.clock === "stopped" ||
					value.clock === "education-timeout") &&
				numericIds(value.lineup) &&
				goalkeeper(value.goalkeeper)
			);
		default:
			return false;
	}
}

/**
 * Replay only a compact JSON.stringify journal from the start of a session.
 * The caller records accepted official actions, not estimated clock ticks;
 * never reconstruct the journal from aggregate reports. Before saving, compare
 * replay to the actual session. Opening a live match requires a separate
 * explicit mark-recovered action before recording more observations.
 */
export function readHandballJournal(raw: string): ReadResult {
	if (
		typeof raw !== "string" ||
		raw.length > MAX_HANDBALL_JOURNAL_BYTES ||
		new TextEncoder().encode(raw).length > MAX_HANDBALL_JOURNAL_BYTES
	)
		return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		// Exact serialization prevents duplicate fields from disappearing on parse.
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 1 && value.version !== 2)
			return { status: "unsupported" };
		if (
			!exactKeys(value, [
				"version",
				"profileId",
				"roster",
				"lineup",
				"goalkeeper",
				"actions",
			]) ||
			!numericIds(value.roster) ||
			!value.roster.every((id, index) => id === index + 1) ||
			!numericIds(value.lineup) ||
			!goalkeeper(value.goalkeeper) ||
			!Array.isArray(value.actions) ||
			value.actions.length > MAX_HANDBALL_JOURNAL_ACTIONS
		)
			return { status: "invalid" };
		const profileId = getHandballProfile(value.profileId).id;
		let session = createHandballSession(
			value.roster,
			value.lineup,
			value.goalkeeper,
			profileId,
		);
		const actions: JournalAction[] = [];
		for (const action of value.actions) {
			if (
				!validAction(action) ||
				(value.version === 1 && action.type === "observe-availability")
			)
				return { status: "invalid" };
			if (action.type === "mark-recovered") {
				const marked = markHandballSessionRecovered(session);
				if (marked === session) return { status: "invalid" };
				session = marked;
			} else {
				session = applyHandballAction(session, action);
			}
			actions.push(action);
		}
		if (
			value.version === 2 &&
			!actions.some((action) => action.type === "observe-availability")
		)
			return { status: "invalid" };
		return {
			status: "valid",
			journal: {
				version: value.version,
				profileId,
				roster: value.roster,
				lineup: value.lineup,
				goalkeeper: value.goalkeeper,
				actions,
			},
			session,
		};
	} catch {
		return { status: "invalid" };
	}
}

/** Start at the confirmed numeric session, before recording official actions. */
export function beginHandballJournal(
	session: HandballSession,
): HandballJournal {
	return {
		version: 1,
		profileId: session.profileId,
		roster: session.players.map(({ id }) => id),
		lineup: [...session.lineup],
		goalkeeper: session.goalkeeper,
		actions: [],
	};
}
/** Call only after a successful domain transition. */
export function appendHandballJournal(
	journal: HandballJournal,
	action: JournalAction,
): HandballJournal {
	return {
		...journal,
		version: action.type === "observe-availability" ? 2 : journal.version,
		actions: [...journal.actions, action],
	};
}
