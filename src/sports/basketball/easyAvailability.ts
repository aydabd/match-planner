import {
	type BasketballCheckpoint,
	readBasketballCheckpoint,
} from "./clockRecovery.js";
import {
	applyBasketballAction,
	type BasketballAction,
	type BasketballSession,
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
interface AvailabilityProjection {
	profileId: BasketballProfileId;
	clock: Pick<
		BasketballSession,
		"phase" | "period" | "clockRunning" | "elapsedSeconds"
	>;
	revision: number;
	lineup: readonly number[];
	observed: Record<number, ObservedEligibility>;
	seconds: Record<number, ElapsedFacts>;
	eligibility: EligibilityPool;
}
const maxRoster = 20;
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
const uniqueIds = (ids: readonly number[]) =>
	new Set(ids).size === ids.length &&
	[...ids].every((id) => Number.isSafeInteger(id) && id > 0);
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

export function replayEasyAvailability(
	baseline: EasyAvailabilityBaseline,
	events: readonly EasyAvailabilityEvent[],
): AvailabilityProjection | null {
	let profile: ReturnType<typeof basketballProfile>;
	try {
		profile = basketballProfile(baseline.profileId);
	} catch {
		return null;
	}
	const roster = [...baseline.selected, ...baseline.expectedLater];
	if (
		baseline.selected.length === 0 ||
		roster.length > maxRoster ||
		!uniqueIds(roster) ||
		Object.keys(baseline.observed).length !== roster.length ||
		roster.some(
			(id) =>
				!own(baseline.observed, id) || !validStatus(baseline.observed[id]),
		) ||
		!lineupValid(baseline.lineup, roster, baseline.observed, profile.onCourt)
	)
		return null;
	let observed = { ...baseline.observed };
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
	} else if (baseline.kind === "legacy") {
		const cp = readBasketballCheckpoint(baseline.checkpoint);
		if (
			!cp ||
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
	} else {
		return null;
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
	for (const [revision, event] of events.entries()) {
		if (event.revision !== revision || state.phase === "complete") return null;
		switch (event.type) {
			case "clock": {
				const action = event.action;
				if (
					action.type !== "start-period" &&
					action.type !== "advance-clock" &&
					action.type !== "stop-clock" &&
					action.type !== "resume-clock" &&
					action.type !== "end-period"
				)
					return null;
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
					const value = seconds[player.id];
					if (!value) return null;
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
					!validStatus(event.status) ||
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
				state = { ...state, lineup: [...event.lineup] };
				break;
			}
			case "assignment":
				if (
					event.at !== state.elapsedSeconds ||
					event.period !== state.period ||
					!lineupValid(event.lineup, roster, observed, profile.onCourt) ||
					same(state.lineup, event.lineup)
				)
					return null;
				state = { ...state, lineup: [...event.lineup] };
				break;
			default:
				return null;
		}
	}
	const ids = roster.filter((id) => observed[id] === "available");
	return {
		profileId: profile.id,
		clock: {
			phase: state.phase,
			period: state.period,
			clockRunning: state.clockRunning,
			elapsedSeconds: state.elapsedSeconds,
		},
		revision: events.length,
		lineup: [...state.lineup],
		observed,
		seconds,
		eligibility: {
			kind: ids.length >= profile.onCourt ? "eligible" : "insufficient",
			ids,
			required: profile.onCourt,
			revision: events.length,
		},
	};
}
