import { isHandballIdentity } from "./matchIdentity.js";
import {
	applyHandballAction,
	createHandballSession,
	type HandballAction,
	type HandballSession,
	MAX_HANDBALL_ROSTER_AMENDMENTS,
	markHandballSessionRecovered,
	replaceReadyHandballMember,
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

function boundedJournal(raw: unknown): raw is string {
	return (
		typeof raw === "string" &&
		raw.length <= MAX_HANDBALL_JOURNAL_BYTES &&
		new TextEncoder().encode(raw).length <= MAX_HANDBALL_JOURNAL_BYTES
	);
}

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

function replayAction(
	session: HandballSession,
	action: JournalAction,
): HandballSession {
	if (action.type !== "mark-recovered")
		return applyHandballAction(session, action);
	const marked = markHandballSessionRecovered(session);
	if (marked === session) throw new Error("Invalid handball recovery marker");
	return marked;
}

/**
 * Replay only a compact JSON.stringify journal from the start of a session.
 * The caller records accepted official actions, not estimated clock ticks;
 * never reconstruct the journal from aggregate reports. Before saving, compare
 * replay to the actual session. Opening a live match requires a separate
 * explicit mark-recovered action before recording more observations.
 */
export function readHandballJournal(raw: string): ReadResult {
	return replayLegacyJournal(raw);
}

function replayLegacyJournal(
	raw: string,
	checkpoint?: (index: number, session: HandballSession) => void,
): ReadResult {
	if (!boundedJournal(raw)) return { status: "invalid" };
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
		checkpoint?.(0, session);
		for (const action of value.actions) {
			if (
				!validAction(action) ||
				(value.version === 1 && action.type === "observe-availability")
			)
				return { status: "invalid" };
			session = replayAction(session, action);
			actions.push(action);
			checkpoint?.(actions.length, session);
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

type MembershipAction = Readonly<{
	type: "roster-amendment";
	outgoing: number;
	incoming: number;
}>;
type OrderedAction = JournalAction | MembershipAction;
type OrderedEntry = Readonly<{
	matchId: string;
	profileId: HandballProfileId;
	actionIndex: number;
	rosterRevision: number;
	action: OrderedAction;
}>;
export type OrderedHandballJournal = Readonly<{
	version: 3;
	matchId: string;
	legacy: HandballJournal;
	actions: readonly OrderedEntry[];
}>;
type ObservedAmendment = MembershipAction &
	Readonly<{
		actionIndex: number;
		afterEventCount: number;
	}>;
type OrderedReadResult =
	| {
			readonly status: "valid";
			readonly journal: OrderedHandballJournal;
			readonly session: HandballSession;
			readonly rosterRevision: number;
			readonly amendments: readonly ObservedAmendment[];
			readonly checkpoints: ReadonlyMap<number, HandballSession>;
	  }
	| { readonly status: "invalid" | "unsupported" };

function validOrderedAction(value: unknown): value is OrderedAction {
	return (
		validAction(value) ||
		(record(value) &&
			value.type === "roster-amendment" &&
			exactKeys(value, ["type", "outgoing", "incoming"]) &&
			typeof value.outgoing === "number" &&
			Number.isSafeInteger(value.outgoing) &&
			value.outgoing > 0 &&
			typeof value.incoming === "number" &&
			Number.isSafeInteger(value.incoming) &&
			value.incoming > 0)
	);
}

export function readOrderedHandballJournal(
	raw: string,
	anchors?: ReadonlySet<number>,
): OrderedReadResult {
	const invalid = { status: "invalid" } as const;
	if (!boundedJournal(raw)) return invalid;
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return invalid;
		if (value.version !== 3) return { status: "unsupported" };
		if (
			!exactKeys(value, ["version", "matchId", "legacy", "actions"]) ||
			!isHandballIdentity(value.matchId) ||
			!record(value.legacy) ||
			!Array.isArray(value.actions)
		)
			return invalid;
		const checkpoints = new Map<number, HandballSession>();
		const checkpoint = (index: number, session: HandballSession) => {
			if (anchors?.has(index)) checkpoints.set(index, session);
		};
		const legacy = replayLegacyJournal(
			JSON.stringify(value.legacy),
			checkpoint,
		);
		if (
			legacy.status !== "valid" ||
			legacy.journal.actions.length + value.actions.length >
				MAX_HANDBALL_JOURNAL_ACTIONS
		)
			return invalid;
		let session = legacy.session;
		const usedIds = new Set(legacy.journal.roster);
		const amendments: ObservedAmendment[] = [];
		const actions: OrderedEntry[] = [];
		for (const [offset, entry] of value.actions.entries()) {
			const actionIndex = legacy.journal.actions.length + offset;
			if (
				!record(entry) ||
				!exactKeys(entry, [
					"matchId",
					"profileId",
					"actionIndex",
					"rosterRevision",
					"action",
				]) ||
				entry.matchId !== value.matchId ||
				entry.profileId !== session.profileId ||
				entry.actionIndex !== actionIndex ||
				entry.rosterRevision !== amendments.length + 1 ||
				!validOrderedAction(entry.action)
			)
				return invalid;
			const action = entry.action;
			if (action.type === "roster-amendment") {
				if (amendments.length >= MAX_HANDBALL_ROSTER_AMENDMENTS) return invalid;
				if (anchors) checkpoints.set(actionIndex, session);
				const afterEventCount = session.events.length;
				session = replaceReadyHandballMember(
					session,
					usedIds,
					action.outgoing,
					action.incoming,
				);
				usedIds.add(action.incoming);
				amendments.push({ ...action, actionIndex, afterEventCount });
			} else session = replayAction(session, action);
			actions.push({
				...entry,
				matchId: value.matchId,
				profileId: session.profileId,
				actionIndex,
				rosterRevision: entry.rosterRevision,
				action,
			});
			checkpoint(actionIndex + 1, session);
		}
		return {
			status: "valid",
			journal: {
				...value,
				version: 3,
				matchId: value.matchId,
				legacy: { ...value.legacy, ...legacy.journal },
				actions,
			},
			session,
			checkpoints,
			amendments,
			rosterRevision: amendments.length + 1,
		};
	} catch {
		return invalid;
	}
}

export function beginOrderedHandballJournal(
	matchId: string,
	legacyRaw: string,
): string {
	if (
		!isHandballIdentity(matchId) ||
		readHandballJournal(legacyRaw).status !== "valid"
	)
		throw new Error("Invalid ordered handball journal scope");
	const raw = JSON.stringify({
		version: 3,
		matchId,
		legacy: JSON.parse(legacyRaw),
		actions: [],
	});
	if (readOrderedHandballJournal(raw).status !== "valid")
		throw new Error("Invalid ordered handball journal");
	return raw;
}

type PreparedOrderedAction = Readonly<{ source: string; entry: string }>;
export function prepareOrderedHandballAction(
	raw: string,
	action: OrderedAction,
): PreparedOrderedAction {
	const current = readOrderedHandballJournal(raw);
	if (current.status !== "valid" || !validOrderedAction(action))
		throw new Error("Invalid ordered handball action");
	return Object.freeze({
		source: raw,
		entry: JSON.stringify({
			matchId: current.journal.matchId,
			profileId: current.session.profileId,
			actionIndex:
				current.journal.legacy.actions.length + current.journal.actions.length,
			rosterRevision: current.rosterRevision,
			action,
		}),
	});
}
export function appendOrderedHandballAction(
	raw: string,
	prepared: PreparedOrderedAction,
): string {
	const current = readOrderedHandballJournal(raw);
	if (current.status !== "valid" || prepared.source !== raw)
		throw new Error("Stale ordered handball action");
	if (!boundedJournal(prepared.entry))
		throw new Error("Invalid ordered handball action");
	const entry: unknown = JSON.parse(prepared.entry);
	if (JSON.stringify(entry) !== prepared.entry)
		throw new Error("Invalid ordered handball action");
	const next = JSON.stringify({
		...current.journal,
		actions: [...current.journal.actions, entry],
	});
	if (readOrderedHandballJournal(next).status !== "valid")
		throw new Error("Invalid ordered handball action");
	return next;
}
