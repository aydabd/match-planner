import {
	type BasketballCheckpoint,
	readBasketballCheckpoint,
	wallTime,
} from "./clockRecovery.js";
import {
	applyBasketballAction,
	type BasketballAction,
	type BasketballSession,
	MAX_EASY_ROSTER_SIZE,
} from "./matchSession.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

export type ObservedEligibility =
	"unknown" | "notArrived" | "available" | "unavailable";
interface Baseline {
	profileId: BasketballProfileId;
	selected: readonly number[];
	expectedLater: readonly number[];
	observed: Record<number, ObservedEligibility>;
	lineup: readonly number[];
}
export type EasyAvailabilityBaseline = Baseline &
	({ kind: "fresh" } | { kind: "legacy"; checkpoint: BasketballCheckpoint });
interface EventPoint {
	revision: number;
	at: number;
	period: number;
}
type ClockAction = Exclude<BasketballAction, { type: "set-lineup" }>;
export type EasyAvailabilityEvent = EventPoint &
	(
		| { type: "clock"; action: ClockAction }
		| {
				type: "observed";
				id: number;
				status: ObservedEligibility;
				lineup: readonly number[];
		  }
		| { type: "assignment"; lineup: readonly number[] }
	);
interface ElapsedFacts {
	played: number;
	rest: number;
	notArrived: number;
	unavailable: number;
	unknown: number;
}
interface EligibilityPool {
	kind: "eligible" | "insufficient";
	ids: readonly number[];
	required: number;
	revision: number;
}
export interface AvailabilityProjection {
	session: BasketballSession;
	revision: number;
	observed: Record<number, ObservedEligibility>;
	seconds: Record<number, ElapsedFacts>;
	eligibility: EligibilityPool;
}
export interface EasyAvailabilityRecording {
	baseline: EasyAvailabilityBaseline;
	events: readonly EasyAvailabilityEvent[];
	projection: AvailabilityProjection;
}

export const MAX_EASY_AVAILABILITY_EVENTS = 4096;
const transitions: Record<ObservedEligibility, readonly ObservedEligibility[]> =
	{
		unknown: ["notArrived", "available", "unavailable"],
		notArrived: ["available", "unavailable"],
		available: ["unavailable"],
		unavailable: ["available"],
	};
const own = (object: object, key: string | number) =>
	Object.getOwnPropertyDescriptor(object, key) !== undefined;
const validStatus = (value: unknown): value is ObservedEligibility =>
	typeof value === "string" && own(transitions, value);
const uniqueIds = (ids: readonly number[]) => new Set(ids).size === ids.length;
const same = (left: readonly number[], right: readonly number[]) =>
	left.length === right.length &&
	left.every((id, index) => id === right[index]);
const lineupValid = (
	lineup: readonly number[],
	roster: readonly number[],
	observed: Record<number, ObservedEligibility>,
	onCourt: number,
) =>
	lineup.length <= onCourt &&
	uniqueIds(lineup) &&
	lineup.every((id) => roster.includes(id) && observed[id] === "available");

function observedLineup(
	before: readonly number[],
	id: number,
	status: ObservedEligibility,
	after: readonly number[],
): boolean {
	const index = before.indexOf(id);
	if (index === -1 || status === "available") return same(before, after);
	const removed = before.filter((current) => current !== id);
	if (same(removed, after)) return true;
	const cover = after[index];
	if (cover === undefined || before.includes(cover)) return false;
	const covered = [...before];
	covered[index] = cover;
	return same(covered, after);
}

function assignLineup(
	state: BasketballSession,
	lineup: readonly number[],
	onCourt: number,
): BasketballSession {
	if (state.lineup.length === onCourt && lineup.length === onCourt) {
		const next = applyBasketballAction(state, { type: "set-lineup", lineup });
		if (next !== state) return next;
	}
	return { ...state, lineup: [...lineup] };
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const fields = (value: Record<string, unknown>, keys: readonly string[]) => {
	const actual = Object.keys(value);
	return (
		actual.length === keys.length && keys.every((key) => actual.includes(key))
	);
};
const boundedArray = (value: unknown, limit: number): value is unknown[] =>
	Array.isArray(value) &&
	value.length <= limit &&
	Object.keys(value).length === value.length;
const numericIds = (value: unknown): value is number[] =>
	boundedArray(value, MAX_EASY_ROSTER_SIZE) &&
	[...value].every((id) => wallTime(id) && id > 0);

function readBaseline(value: unknown): {
	baseline: EasyAvailabilityBaseline;
	profile: ReturnType<typeof basketballProfile>;
} | null {
	if (!record(value) || (value.kind !== "fresh" && value.kind !== "legacy"))
		return null;
	const keys = [
		"kind",
		"profileId",
		"selected",
		"expectedLater",
		"observed",
		"lineup",
	];
	if (value.kind === "legacy") keys.push("checkpoint");
	if (
		!fields(value, keys) ||
		!numericIds(value.selected) ||
		!numericIds(value.expectedLater) ||
		!numericIds(value.lineup) ||
		!record(value.observed) ||
		Object.keys(value.observed).length > MAX_EASY_ROSTER_SIZE
	)
		return null;
	let profile: ReturnType<typeof basketballProfile>;
	try {
		profile = basketballProfile(value.profileId);
	} catch {
		return null;
	}
	const observed: Record<number, ObservedEligibility> = {};
	for (const [key, status] of Object.entries(value.observed)) {
		const id = Number(key);
		if (!wallTime(id) || id === 0 || String(id) !== key || !validStatus(status))
			return null;
		observed[id] = status;
	}
	const common = {
		profileId: profile.id,
		selected: [...value.selected],
		expectedLater: [...value.expectedLater],
		observed,
		lineup: [...value.lineup],
	};
	if (value.kind === "fresh")
		return { baseline: { ...common, kind: "fresh" }, profile };
	const checkpoint = readBasketballCheckpoint(value.checkpoint);
	return checkpoint
		? { baseline: { ...common, kind: "legacy", checkpoint }, profile }
		: null;
}

function readClockAction(value: unknown): ClockAction | null {
	if (!record(value)) return null;
	switch (value.type) {
		case "start-period":
		case "stop-clock":
		case "resume-clock":
		case "end-period":
			return fields(value, ["type"]) ? { type: value.type } : null;
		case "advance-clock":
			return fields(value, ["type", "elapsedSeconds"]) &&
				wallTime(value.elapsedSeconds)
				? { type: value.type, elapsedSeconds: value.elapsedSeconds }
				: null;
		default:
			return null;
	}
}

function readEvent(value: unknown): EasyAvailabilityEvent | null {
	if (
		!record(value) ||
		!wallTime(value.revision) ||
		!wallTime(value.at) ||
		!wallTime(value.period)
	)
		return null;
	const point = {
		revision: value.revision,
		at: value.at,
		period: value.period,
	};
	const keys = ["type", "revision", "at", "period"];
	switch (value.type) {
		case "clock": {
			if (!fields(value, [...keys, "action"])) return null;
			const action = readClockAction(value.action);
			return action ? { ...point, type: "clock", action } : null;
		}
		case "observed":
			return fields(value, [...keys, "id", "status", "lineup"]) &&
				wallTime(value.id) &&
				value.id > 0 &&
				validStatus(value.status) &&
				numericIds(value.lineup)
				? {
						...point,
						type: "observed",
						id: value.id,
						status: value.status,
						lineup: [...value.lineup],
					}
				: null;
		case "assignment":
			return fields(value, [...keys, "lineup"]) && numericIds(value.lineup)
				? { ...point, type: "assignment", lineup: [...value.lineup] }
				: null;
		default:
			return null;
	}
}

export function readEasyAvailability(
	value: unknown,
): EasyAvailabilityRecording | null {
	if (
		!record(value) ||
		!fields(value, ["baseline", "events"]) ||
		!boundedArray(value.events, MAX_EASY_AVAILABILITY_EVENTS)
	)
		return null;
	const decoded = readBaseline(value.baseline);
	if (!decoded) return null;
	const events: EasyAvailabilityEvent[] = [];
	for (const raw of value.events) {
		const event = readEvent(raw);
		if (!event) return null;
		events.push(event);
	}
	const { baseline, profile } = decoded;
	const projection = projectEasyAvailability(baseline, events, profile);
	return projection ? { baseline, events, projection } : null;
}

export interface EasyBasketballCheckpoint {
	readonly baseline: EasyAvailabilityBaseline;
	readonly events: readonly EasyAvailabilityEvent[];
	readonly elapsedMs: number;
	readonly savedWallMs: number;
}

export function readEasyBasketballCheckpoint(value: unknown): {
	checkpoint: EasyBasketballCheckpoint;
	recording: EasyAvailabilityRecording;
} | null {
	if (
		!record(value) ||
		!fields(value, ["baseline", "events", "elapsedMs", "savedWallMs"]) ||
		!wallTime(value.savedWallMs) ||
		typeof value.elapsedMs !== "number" ||
		!Number.isFinite(value.elapsedMs) ||
		value.elapsedMs < 0
	)
		return null;
	const recording = readEasyAvailability({
		baseline: value.baseline,
		events: value.events,
	});
	if (!recording) return null;
	const { baseline, events, projection } = recording;
	const session = projection.session;
	const profile = basketballProfile(session.profileId);
	if (
		Math.floor(value.elapsedMs / 1000) !== session.elapsedSeconds ||
		value.elapsedMs > session.period * profile.periodSeconds * 1000 ||
		(baseline.kind === "legacy" &&
			(value.elapsedMs < baseline.checkpoint.elapsedMs ||
				value.savedWallMs < baseline.checkpoint.savedWallMs))
	)
		return null;
	return {
		checkpoint: {
			baseline,
			events,
			elapsedMs: value.elapsedMs,
			savedWallMs: value.savedWallMs,
		},
		recording,
	};
}

export class EasyAvailabilityCapacityError extends Error {}

export function replayEasyAvailability(
	baseline: unknown,
	events: unknown,
): AvailabilityProjection | null {
	return readEasyAvailability({ baseline, events })?.projection ?? null;
}

function projectEasyAvailability(
	baseline: EasyAvailabilityBaseline,
	events: readonly EasyAvailabilityEvent[],
	profile: ReturnType<typeof basketballProfile>,
): AvailabilityProjection | null {
	const roster = [...baseline.selected, ...baseline.expectedLater];
	if (
		baseline.selected.length === 0 ||
		roster.length > MAX_EASY_ROSTER_SIZE ||
		!uniqueIds(roster) ||
		Object.keys(baseline.observed).length !== roster.length ||
		roster.some((id) => !own(baseline.observed, id)) ||
		!lineupValid(baseline.lineup, roster, baseline.observed, profile.onCourt)
	)
		return null;
	const observed = { ...baseline.observed };
	let state: BasketballSession;
	if (baseline.kind === "fresh") {
		state = {
			profileId: profile.id,
			phase: "ready",
			period: 0,
			clockRunning: false,
			elapsedSeconds: 0,
			players: roster.map((id) => ({ id, playedSeconds: 0 })),
			lineup: [...baseline.lineup],
			substitutions: [],
		};
	} else {
		const cp = baseline.checkpoint;
		if (
			baseline.expectedLater.length !== 0 ||
			cp.state.phase === "complete" ||
			cp.state.profileId !== profile.id ||
			!same(
				cp.state.players.map((p) => p.id),
				baseline.selected,
			) ||
			!same(cp.state.lineup, baseline.lineup)
		)
			return null;
		state = cp.state;
	}
	const seconds = Object.fromEntries(
		state.players.map((player) => [
			player.id,
			{
				played: player.playedSeconds,
				rest: 0,
				notArrived: 0,
				unavailable: 0,
				unknown: state.elapsedSeconds - player.playedSeconds,
			} satisfies ElapsedFacts,
		]),
	);
	let projection = availabilityProjection(state, observed, seconds, 0, 0);
	for (const event of events) {
		const next = applyEasyAvailabilityEvent(projection, event);
		if (!next) return null;
		projection = next;
	}
	return projection;
}

export function applyEasyAvailabilityEvent(
	current: AvailabilityProjection,
	event: EasyAvailabilityEvent,
): AvailabilityProjection | null {
	let state = current.session;
	let observed = current.observed;
	const seconds = { ...current.seconds };
	const roster = state.players.map(({ id }) => id);
	const profile = basketballProfile(state.profileId);
	if (event.revision !== current.revision || state.phase === "complete")
		return null;
	switch (event.type) {
		case "clock": {
			const action = event.action;
			if (
				action.type === "start-period" &&
				state.lineup.length !== profile.onCourt
			)
				return null;
			let next: BasketballSession;
			try {
				next = applyBasketballAction(state, action);
			} catch {
				return null;
			}
			if (
				next === state ||
				event.at !== next.elapsedSeconds ||
				event.period !== next.period
			)
				return null;
			const delta = next.elapsedSeconds - state.elapsedSeconds;
			for (const player of next.players) {
				const previous = seconds[player.id];
				if (!previous) return null;
				const value = { ...previous };
				seconds[player.id] = value;
				value.played = player.playedSeconds;
				if (!state.lineup.includes(player.id)) {
					const status = observed[player.id];
					if (!status) return null;
					value[status === "available" ? "rest" : status] += delta;
				}
			}
			state = next;
			break;
		}
		case "observed": {
			const old = observed[event.id];
			if (
				event.at !== state.elapsedSeconds ||
				event.period !== state.period ||
				!roster.includes(event.id) ||
				!old ||
				!transitions[old].includes(event.status)
			)
				return null;
			const next = { ...observed, [event.id]: event.status };
			if (
				!lineupValid(event.lineup, roster, next, profile.onCourt) ||
				!observedLineup(state.lineup, event.id, event.status, event.lineup)
			)
				return null;
			observed = next;
			state = assignLineup(state, event.lineup, profile.onCourt);
			break;
		}
		case "assignment":
			if (
				event.at !== state.elapsedSeconds ||
				event.period !== state.period ||
				!lineupValid(event.lineup, roster, observed, profile.onCourt) ||
				same(state.lineup, event.lineup) ||
				!(
					(state.lineup.length === profile.onCourt &&
						event.lineup.length === profile.onCourt) ||
					(event.lineup.length === state.lineup.length + 1 &&
						same(
							state.lineup,
							event.lineup.filter((id) => state.lineup.includes(id)),
						))
				)
			)
				return null;
			state = assignLineup(state, event.lineup, profile.onCourt);
			break;
	}

	return availabilityProjection(
		state,
		observed,
		seconds,
		current.revision + 1,
		current.eligibility.revision +
			(event.type === "clock" && event.action.type === "advance-clock" ? 0 : 1),
	);
}

function availabilityProjection(
	state: BasketballSession,
	observed: Record<number, ObservedEligibility>,
	seconds: Record<number, ElapsedFacts>,
	revision: number,
	eligibilityRevision: number,
): AvailabilityProjection {
	const profile = basketballProfile(state.profileId);
	const roster = state.players.map(({ id }) => id);
	const ids = roster.filter((id) => observed[id] === "available");
	return {
		session: state,
		revision,
		observed,
		seconds,
		eligibility: {
			kind: ids.length >= profile.onCourt ? "eligible" : "insufficient",
			ids,
			required: profile.onCourt,
			revision: eligibilityRevision,
		},
	};
}
