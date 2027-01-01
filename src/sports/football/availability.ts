import { actualAssignmentValid, cloneAssignment } from "../../core/match.js";
import {
	type MatchClock,
	type MatchPlan,
	matchSecond,
} from "../../core/matchClock.js";
import {
	type PlayedSeconds,
	secondsPlayed,
	type TimelineEvent,
} from "../../core/timeline.js";
import type { MutableAssignment, SchedulerState } from "../../core/types.js";

export type ObservedAvailability =
	"unknown" | "notArrived" | "available" | "unavailable";
export interface ActualPlacement {
	assignment: MutableAssignment;
	keeperId: string | null;
}
interface ObservationPoint {
	at: number;
	period: number;
	revision: number;
	actual: ActualPlacement;
}
export interface AvailabilityBaseline extends ObservationPoint {
	type: "availabilityBaseline";
	observed: Record<string, ObservedAvailability>;
}
export interface AvailabilityObservation extends ObservationPoint {
	type: "availabilityObserved";
	playerId: string;
	observed: ObservedAvailability;
}
export interface AvailabilityAssignment extends ObservationPoint {
	type: "availabilityAssignment";
}
export type AvailabilityTimelineEvent =
	| TimelineEvent
	| AvailabilityBaseline
	| AvailabilityObservation
	| AvailabilityAssignment;
interface AvailabilitySeconds {
	played: number;
	rest: number;
	notArrived: number;
	unavailable: number;
	excluded: number;
	unknown: number;
}
interface AvailabilityProjection {
	observed: Record<string, ObservedAvailability>;
	actual: ActualPlacement;
	revision: number;
	played: Record<string, PlayedSeconds>;
	seconds: Record<string, AvailabilitySeconds>;
}

const transitions: Record<
	ObservedAvailability,
	readonly ObservedAvailability[]
> = {
	unknown: ["notArrived", "available", "unavailable"],
	notArrived: ["available", "unavailable"],
	available: ["unavailable"],
	unavailable: ["available"],
};
const own = (value: object, key: string) =>
	Object.getOwnPropertyDescriptor(value, key) !== undefined;
const validStatus = (value: unknown): value is ObservedAvailability =>
	typeof value === "string" && own(transitions, value);
const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;
const copy = (actual: ActualPlacement): ActualPlacement => ({
	keeperId: actual.keeperId,
	assignment: cloneAssignment(actual.assignment),
});
const same = (a: ActualPlacement, b: ActualPlacement): boolean =>
	a.keeperId === b.keeperId &&
	JSON.stringify(a.assignment.bench) === JSON.stringify(b.assignment.bench) &&
	Object.keys(a.assignment.zones).length ===
		Object.keys(b.assignment.zones).length &&
	Object.entries(a.assignment.zones).every(
		([zone, ids]) =>
			own(b.assignment.zones, zone) &&
			JSON.stringify(ids) === JSON.stringify(b.assignment.zones[zone]),
	);
const onPitch = (actual: ActualPlacement, id: string) =>
	actual.keeperId === id ||
	Object.values(actual.assignment.zones).some((ids) => ids.includes(id));
const emptySeconds = (): AvailabilitySeconds => ({
	played: 0,
	rest: 0,
	notArrived: 0,
	unavailable: 0,
	excluded: 0,
	unknown: 0,
});

function observedTransition(
	before: ActualPlacement,
	event: AvailabilityObservation,
): boolean {
	const id = event.playerId;
	const after = event.actual;
	const expected = copy(before);
	if (event.observed === "available") {
		if (same(expected, after)) return true;
		expected.assignment.bench.push(id);
		return same(expected, after);
	}
	const bench = expected.assignment.bench.indexOf(id);
	if (bench !== -1) expected.assignment.bench.splice(bench, 1);
	else if (expected.keeperId === id) {
		const cover = after.keeperId;
		if (cover === null) return false;
		const index = expected.assignment.bench.indexOf(cover);
		if (index !== -1) expected.assignment.bench.splice(index, 1);
		else {
			const seat = Object.values(expected.assignment.zones).find((ids) =>
				ids.includes(cover),
			);
			if (!seat) return false;
			seat.splice(seat.indexOf(cover), 1);
		}
		expected.keeperId = cover;
	} else {
		const seat = Object.entries(expected.assignment.zones).find(([, ids]) =>
			ids.includes(id),
		);
		if (seat) {
			const [zone, ids] = seat;
			const index = ids.indexOf(id);
			const cover = after.assignment.zones[zone]?.[index];
			const coverIndex =
				cover === undefined ? -1 : expected.assignment.bench.indexOf(cover);
			if (cover !== undefined && coverIndex !== -1) {
				ids[index] = cover;
				expected.assignment.bench.splice(coverIndex, 1);
			} else ids.splice(index, 1);
		}
	}
	return same(expected, after);
}

export function replayAvailability(
	state: SchedulerState,
	excluded: readonly string[],
	plan: MatchPlan,
	timeline: readonly AvailabilityTimelineEvent[],
	clock: MatchClock,
): AvailabilityProjection | null {
	const ids = state.order;
	if (
		new Set(ids).size !== ids.length ||
		Object.keys(state.players).length !== ids.length ||
		ids.some(
			(id) =>
				typeof id !== "string" ||
				id.length === 0 ||
				id in Object.prototype ||
				!own(state.players, id) ||
				state.players[id]?.id !== id,
		) ||
		new Set(excluded).size !== excluded.length ||
		excluded.some((id) => !ids.includes(id))
	)
		return null;
	if (
		!integer(plan.periods) ||
		plan.periods < 1 ||
		!integer(plan.periodSeconds) ||
		plan.periodSeconds < 1 ||
		!integer(plan.periods * plan.periodSeconds) ||
		!integer(clock.period) ||
		clock.period < 1 ||
		clock.period > plan.periods ||
		!integer(clock.periodElapsed) ||
		clock.periodElapsed > plan.periodSeconds ||
		!integer(clock.rotationElapsed) ||
		clock.rotationElapsed > clock.periodElapsed
	)
		return null;
	const end = matchSecond(clock, plan);
	const seconds = Object.fromEntries(ids.map((id) => [id, emptySeconds()]));
	const history: TimelineEvent[] = [];
	let actual: ActualPlacement | undefined;
	let observed: Record<string, ObservedAvailability> | undefined;
	let phase: MatchClock["phase"] = "beforeKickoff";
	let period = 1;
	let at = 0;
	let legacyUntil = 0;
	let prefixPlayed: Record<string, PlayedSeconds> = {};
	let lastLegacyLineup: Extract<TimelineEvent, { type: "lineup" }> | undefined;
	const validate = (
		placement: ActualPlacement,
		statuses?: Record<string, ObservedAvailability>,
	) =>
		actualAssignmentValid(
			{
				...state,
				keeperId: placement.keeperId,
				players: Object.fromEntries(
					Object.entries(state.players).map(([id, player]) => [
						id,
						{
							...player,
							unavailable:
								statuses !== undefined && statuses[id] !== "available",
						},
					]),
				),
			},
			placement.assignment,
			excluded,
		) &&
		[
			placement.assignment.bench,
			...Object.values(placement.assignment.zones),
		].every((slots) => Array.from(slots).every((id) => typeof id === "string"));
	const credit = (until: number) => {
		if (phase !== "playing" || !actual || !observed) return;
		for (const [id, value] of Object.entries(seconds)) {
			if (onPitch(actual, id)) continue;
			const bucket = actual.assignment.bench.includes(id)
				? "rest"
				: observed[id] === "notArrived"
					? "notArrived"
					: observed[id] === "unavailable"
						? "unavailable"
						: observed[id] === "available" && excluded.includes(id)
							? "excluded"
							: "unknown";
			value[bucket] += until - at;
		}
	};
	for (const [revision, event] of timeline.entries()) {
		if (
			!integer(event.at) ||
			event.at < at ||
			event.at > end ||
			phase === "finished"
		)
			return null;
		const boundary = period * plan.periodSeconds;
		if (phase === "playing" && event.at > boundary) return null;
		if (phase !== "playing" && event.at !== at) return null;
		credit(event.at);
		at = event.at;
		switch (event.type) {
			case "periodStart":
				if (
					phase === "beforeKickoff"
						? event.period !== 1 || at !== 0
						: phase !== "periodBreak" ||
							event.period !== period + 1 ||
							at !== boundary
				)
					return null;
				if (event.period > plan.periods) return null;
				period = event.period;
				phase = "playing";
				history.push(event);
				break;
			case "periodEnd":
				if (
					phase !== "playing" ||
					event.period !== period ||
					(at !== boundary &&
						(clock.phase !== "finished" ||
							at !== end ||
							clock.period !== period))
				)
					return null;
				phase =
					period === plan.periods || at !== boundary
						? "finished"
						: "periodBreak";
				history.push(event);
				break;
			case "availabilityBaseline": {
				if (
					observed ||
					event.period !== period ||
					event.revision !== revision ||
					Object.keys(event.observed).length !== ids.length ||
					ids.some(
						(id) =>
							!own(event.observed, id) || !validStatus(event.observed[id]),
					) ||
					!validate(event.actual, event.observed)
				)
					return null;
				const last = lastLegacyLineup;
				if (
					last &&
					!same(
						{
							keeperId: last.keeperId,
							assignment: {
								zones: last.zones,
								bench: event.actual.assignment.bench,
							},
						},
						event.actual,
					)
				)
					return null;
				legacyUntil = at;
				prefixPlayed = secondsPlayed(history, at);
				observed = { ...event.observed };
				actual = copy(event.actual);
				break;
			}
			case "availabilityObserved": {
				if (
					!actual ||
					!observed ||
					event.period !== period ||
					event.revision !== revision ||
					!ids.includes(event.playerId) ||
					!validStatus(event.observed)
				)
					return null;
				const old = observed[event.playerId];
				if (!old || !transitions[old].includes(event.observed)) return null;
				const next = { ...observed, [event.playerId]: event.observed };
				if (!validate(event.actual, next) || !observedTransition(actual, event))
					return null;
				observed = next;
				actual = copy(event.actual);
				break;
			}
			case "availabilityAssignment":
				if (
					!actual ||
					!observed ||
					event.period !== period ||
					event.revision !== revision ||
					!validate(event.actual, observed) ||
					same(actual, event.actual) ||
					(actual.keeperId !== null && event.actual.keeperId === null)
				)
					return null;
				actual = copy(event.actual);
				break;
			case "lineup":
				if (
					observed ||
					!validate({
						keeperId: event.keeperId,
						assignment: { zones: event.zones, bench: [] },
					})
				)
					return null;
				lastLegacyLineup = event;
				history.push(event);
				break;
			case "coachChange":
			case "substitution":
			case "keeperChange":
			case "lateArrival":
			case "outForMatch":
				if (event.period !== period || phase === "beforeKickoff") return null;
				if (
					observed &&
					(event.type === "lateArrival" || event.type === "outForMatch")
				)
					return null;
				history.push(event);
				break;
			default:
				return null;
		}
		if (
			actual &&
			(event.type === "availabilityBaseline" ||
				event.type === "availabilityObserved" ||
				event.type === "availabilityAssignment")
		)
			history.push({
				type: "lineup",
				at,
				zones: actual.assignment.zones,
				keeperId: actual.keeperId,
			});
	}
	if (
		!actual ||
		!observed ||
		clock.period !== period ||
		(phase !== clock.phase &&
			!(phase === "periodBreak" && clock.phase === "finished")) ||
		(phase !== "playing" && end !== at) ||
		(phase === "playing" && end >= period * plan.periodSeconds)
	)
		return null;
	credit(end);
	const played = secondsPlayed(history, end);
	for (const [id, value] of Object.entries(seconds)) {
		value.played = played[id]?.total ?? 0;
		value.unknown += legacyUntil - (prefixPlayed[id]?.total ?? 0);
		if (
			Object.values(value).some((v) => !integer(v)) ||
			Object.values(value).reduce((a, b) => a + b, 0) !== end
		)
			return null;
	}
	return { observed, actual, revision: timeline.length, played, seconds };
}
