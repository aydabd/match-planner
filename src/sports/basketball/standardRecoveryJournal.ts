import type { StandardBasketballProfileId } from "./policy.js";
import {
	applyStandardBasketballAction,
	createStandardBasketballSession,
	MAX_STANDARD_BASKETBALL_TRANSITIONS,
	type StandardBasketballAction,
	type StandardBasketballSession,
} from "./standardSession.js";

// ASCII JSON; the size cap also bounds parsing before inspecting action count.
export const MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH = 512 * 1024;

interface StandardBasketballJournal {
	readonly version: 1;
	readonly roster: readonly number[];
	readonly lineup: readonly number[];
	readonly actions: readonly StandardBasketballAction[];
}

export interface StandardBasketballRecording {
	readonly journal: StandardBasketballJournal;
	readonly session: StandardBasketballSession;
}

type ReadResult =
	| ({ readonly status: "valid" } & StandardBasketballRecording)
	| { readonly status: "invalid" | "unsupported" };

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
	const own = Object.keys(value);
	return own.length === keys.length && keys.every((key) => own.includes(key));
}

function integer(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		!Object.is(value, -0)
	);
}

function numericIds(value: unknown): value is number[] {
	return Array.isArray(value) && [...value].every(integer);
}

function clock(value: unknown): value is "running" | "stopped" | "unknown" {
	return value === "running" || value === "stopped" || value === "unknown";
}

/** Copy only an exact command shape. Domain transition rules remain in the reducer. */
function readAction(
	value: unknown,
	rosterSize: number,
): StandardBasketballAction {
	if (record(value)) {
		switch (value.type) {
			case "start-period":
			case "end-period":
			case "confirm-overtime":
			case "finish-incomplete":
			case "confirm-end":
				if (exactKeys(value, ["type"]))
					return Object.freeze({ type: value.type });
				break;
			case "observe-clock":
				if (
					exactKeys(value, ["type", "elapsedTicks", "clock", "coverage"]) &&
					integer(value.elapsedTicks) &&
					clock(value.clock) &&
					(value.coverage === "confirmed-lineup" ||
						value.coverage === "unknown")
				)
					return Object.freeze({
						type: value.type,
						elapsedTicks: value.elapsedTicks,
						clock: value.clock,
						coverage: value.coverage,
					});
				break;
			case "correct-clock":
				if (
					exactKeys(value, ["type", "elapsedTicks", "clock"]) &&
					integer(value.elapsedTicks) &&
					clock(value.clock)
				)
					return Object.freeze({
						type: value.type,
						elapsedTicks: value.elapsedTicks,
						clock: value.clock,
					});
				break;
			case "resynchronize":
				if (
					exactKeys(value, [
						"type",
						"period",
						"elapsedTicks",
						"clock",
						"lineup",
					]) &&
					integer(value.period) &&
					integer(value.elapsedTicks) &&
					(value.clock === "running" || value.clock === "stopped") &&
					Array.isArray(value.lineup) &&
					value.lineup.length <= rosterSize &&
					numericIds(value.lineup)
				)
					return Object.freeze({
						type: value.type,
						period: value.period,
						elapsedTicks: value.elapsedTicks,
						clock: value.clock,
						lineup: Object.freeze([...value.lineup]),
					});
				break;
			case "record-lineup":
				if (
					exactKeys(value, ["type", "lineup", "at", "opportunity"]) &&
					Array.isArray(value.lineup) &&
					value.lineup.length <= rosterSize &&
					numericIds(value.lineup) &&
					(value.at === null || integer(value.at)) &&
					(value.opportunity === "confirmed" ||
						value.opportunity === "denied" ||
						value.opportunity === "unknown")
				)
					return Object.freeze({
						type: value.type,
						lineup: Object.freeze([...value.lineup]),
						at: value.at,
						opportunity: value.opportunity,
					});
				break;
		}
	}
	throw new Error("Invalid standard basketball journal action");
}

/** Start recording at the original confirmed, session-local numeric roster. */
export function beginStandardBasketballJournal(
	roster: readonly number[],
	lineup: readonly number[],
	profileId: StandardBasketballProfileId,
): StandardBasketballRecording {
	if (
		!numericIds(roster) ||
		!roster.every((id, index) => id === index + 1) ||
		!numericIds(lineup)
	)
		throw new Error("Invalid standard basketball journal roster");
	const session = createStandardBasketballSession(roster, lineup, profileId);
	return Object.freeze({
		journal: Object.freeze({
			version: 1,
			roster: Object.freeze([...roster]),
			lineup: Object.freeze([...lineup]),
			actions: Object.freeze([]),
		}),
		session,
	});
}

/** Apply and retain the same accepted observation as one immutable recording. */
export function applyStandardBasketballJournalAction(
	current: StandardBasketballRecording,
	action: StandardBasketballAction,
): StandardBasketballRecording {
	const accepted = readAction(action, current.journal.roster.length);
	const session = applyStandardBasketballAction(current.session, accepted);
	if (session === current.session) return current;
	return Object.freeze({
		journal: Object.freeze({
			...current.journal,
			actions: Object.freeze([...current.journal.actions, accepted]),
		}),
		session,
	});
}

/** Decode observations into historical state only; this does not resume a clock. */
export function parseStandardBasketballJournal(
	raw: unknown,
	profileId: StandardBasketballProfileId,
): ReadResult {
	if (
		typeof raw !== "string" ||
		raw.length > MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH
	)
		return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!integer(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 1)
			return { status: value.version > 1 ? "unsupported" : "invalid" };
		if (
			!exactKeys(value, ["version", "roster", "lineup", "actions"]) ||
			!numericIds(value.roster) ||
			!numericIds(value.lineup) ||
			!Array.isArray(value.actions) ||
			value.actions.length > MAX_STANDARD_BASKETBALL_TRANSITIONS
		)
			return { status: "invalid" };
		let current = beginStandardBasketballJournal(
			value.roster,
			value.lineup,
			profileId,
		);
		for (const action of value.actions) {
			const next = applyStandardBasketballJournalAction(current, action);
			if (next === current) return { status: "invalid" };
			current = next;
		}
		if (JSON.stringify(current.journal) !== raw) return { status: "invalid" };
		return Object.freeze({ status: "valid", ...current });
	} catch {
		return { status: "invalid" };
	}
}

/** Save only an exact, replayable journal that agrees with the actual recording. */
export function encodeStandardBasketballJournal(
	current: StandardBasketballRecording,
): string {
	const raw = JSON.stringify(current.journal);
	const replayed = parseStandardBasketballJournal(
		raw,
		current.session.profileId,
	);
	if (
		replayed.status !== "valid" ||
		JSON.stringify(replayed.session) !== JSON.stringify(current.session)
	)
		throw new Error("Invalid standard basketball journal recording");
	return raw;
}
