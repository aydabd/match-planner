import {
	type StandardBasketballProfileId,
	standardBasketballProfile,
} from "./policy.js";

type Clock = "running" | "stopped" | "unknown";
type Coverage = "confirmed-lineup" | "unknown";
type Opportunity = "confirmed" | "denied" | "unknown";
type Phase =
	"ready" | "active" | "interval" | "awaiting-end" | "complete" | "incomplete";

// Application retention limit, not a competition rule. A final transition is
// reserved for confirming the end or recording an incomplete match.
export const MAX_STANDARD_BASKETBALL_TRANSITIONS = 4096;

interface ClockCorrection {
	readonly period: number;
	readonly previousElapsedTicks: number;
	readonly previousClock: Clock;
	readonly previousClockObserved: boolean;
	readonly elapsedTicks: number;
	readonly clock: Clock;
}

interface RecoveryGap {
	readonly period: number;
	readonly previousElapsedTicks: number;
	readonly previousClock: Clock;
	readonly previousClockObserved: boolean;
	readonly previousLineup: readonly number[];
	readonly elapsedTicks: number;
	readonly clock: Exclude<Clock, "unknown">;
	readonly lineup: readonly number[];
	/** Difference between observed clock values, not measured duration. */
	readonly offsetTicks: number;
}

interface Participation {
	readonly id: number;
	readonly playedTicks: number;
}

interface Substitution {
	readonly period: number;
	readonly at: number | null;
	readonly outgoing: readonly number[];
	readonly incoming: readonly number[];
	readonly opportunity: Opportunity;
}

/** Integer deciseconds, based only on explicit coach observations. */
export interface StandardBasketballSession {
	readonly profileId: StandardBasketballProfileId;
	readonly phase: Phase;
	readonly period: number;
	readonly clock: Clock;
	readonly periodElapsedTicks: number;
	readonly clockObserved: boolean;
	/** Recorded observations, not corrected official total playing time. */
	readonly measuredTicks: number;
	/** Forward official clock advances without confirmed lineup coverage, not correction offsets. */
	readonly unmeasuredTicks: number;
	readonly participationQuality: "measured" | "partial";
	readonly clockCorrections: readonly ClockCorrection[];
	readonly recoveryGaps: readonly RecoveryGap[];
	readonly transitionCount: number;
	readonly players: readonly Participation[];
	readonly lineup: readonly number[];
	readonly substitutions: readonly Substitution[];
}

export type StandardBasketballAction =
	| { readonly type: "start-period" }
	| {
			readonly type: "observe-clock";
			readonly elapsedTicks: number;
			readonly clock: Clock;
			readonly coverage: Coverage;
	  }
	| {
			readonly type: "record-lineup";
			readonly lineup: readonly number[];
			/** Current change at the latest observed clock, or null when its time is unknown. Historical corrections are not supported. */
			readonly at: number | null;
			/** Coach observation of the opportunity, not a legality decision. */
			readonly opportunity: Opportunity;
	  }
	| { readonly type: "end-period" }
	| { readonly type: "confirm-overtime" }
	| {
			readonly type: "correct-clock";
			readonly elapsedTicks: number;
			readonly clock: Clock;
	  }
	| {
			readonly type: "resynchronize";
			readonly period: number;
			readonly elapsedTicks: number;
			readonly clock: Exclude<Clock, "unknown">;
			readonly lineup: readonly number[];
	  }
	| { readonly type: "finish-incomplete" }
	| { readonly type: "confirm-end" };

function validReferences(ids: readonly number[]) {
	return (
		new Set(ids).size === ids.length &&
		[...ids].every((id) => Number.isSafeInteger(id) && id > 0)
	);
}

export function standardQuarterTicks(
	period: number,
	profileId: StandardBasketballProfileId,
) {
	const standard = standardBasketballProfile(profileId);
	return period <= standard.regulationPeriods
		? standard.quarterTicks
		: standard.overtimeTicks;
}

function validateLineup(
	roster: readonly number[],
	lineup: readonly number[],
	profileId: StandardBasketballProfileId,
) {
	const standard = standardBasketballProfile(profileId);
	if (
		!validReferences(lineup) ||
		lineup.length > standard.onCourt ||
		lineup.some((id) => !roster.includes(id))
	) {
		throw new Error("Invalid standard basketball lineup");
	}
}

export function createStandardBasketballSession(
	roster: readonly number[],
	lineup: readonly number[],
	profileId: StandardBasketballProfileId,
): StandardBasketballSession {
	const standard = standardBasketballProfile(profileId);
	if (
		!validReferences(roster) ||
		roster.length < standard.onCourt ||
		roster.length > standard.maxRoster ||
		lineup.length !== standard.onCourt
	) {
		throw new Error("Invalid standard basketball starting group");
	}
	validateLineup(roster, lineup, profileId);
	return Object.freeze({
		profileId: standard.id,
		phase: "ready",
		period: 0,
		clock: "unknown",
		periodElapsedTicks: 0,
		clockObserved: false,
		measuredTicks: 0,
		unmeasuredTicks: 0,
		participationQuality: "measured",
		clockCorrections: Object.freeze([]),
		recoveryGaps: Object.freeze([]),
		transitionCount: 0,
		players: Object.freeze(
			roster.map((id) => Object.freeze({ id, playedTicks: 0 })),
		),
		lineup: Object.freeze([...lineup]),
		substitutions: Object.freeze([]),
	});
}

/** No automatic timer, referee decisions, score, or inferred persistence. */
export function applyStandardBasketballAction(
	state: StandardBasketballSession,
	action: StandardBasketballAction,
): StandardBasketballSession {
	const next = reduceStandardBasketballAction(state, action);
	if (next === state) return state;
	const terminal = next.phase === "complete" || next.phase === "incomplete";
	if (
		state.transitionCount >=
		MAX_STANDARD_BASKETBALL_TRANSITIONS - (terminal ? 0 : 1)
	)
		throw new Error("Standard basketball observation limit reached");
	// Every accepted transition consumes one slot. Each clock advance is at
	// most one quarter, so cumulative ticks and retained events stay bounded.
	return Object.freeze({ ...next, transitionCount: state.transitionCount + 1 });
}

function validClockObservation(
	period: number,
	elapsedTicks: number,
	clock: Clock,
	profileId: StandardBasketballProfileId,
) {
	return (
		Number.isSafeInteger(elapsedTicks) &&
		elapsedTicks >= 0 &&
		elapsedTicks <= standardQuarterTicks(period, profileId) &&
		(clock === "running" || clock === "stopped" || clock === "unknown") &&
		!(
			clock === "running" &&
			elapsedTicks === standardQuarterTicks(period, profileId)
		)
	);
}

function reduceStandardBasketballAction(
	state: StandardBasketballSession,
	action: StandardBasketballAction,
): StandardBasketballSession {
	const standard = standardBasketballProfile(state.profileId);
	switch (action.type) {
		case "start-period":
			if (state.phase !== "ready" && state.phase !== "interval")
				throw new Error("Cannot start standard basketball period");
			return {
				...state,
				phase: "active",
				period: state.period + 1,
				periodElapsedTicks: 0,
				clockObserved: false,
				clock: "unknown",
			};
		case "observe-clock": {
			const { elapsedTicks, clock, coverage } = action;
			const delta = elapsedTicks - state.periodElapsedTicks;
			if (
				state.phase !== "active" ||
				!validClockObservation(
					state.period,
					elapsedTicks,
					clock,
					state.profileId,
				) ||
				delta < 0 ||
				(coverage !== "confirmed-lineup" && coverage !== "unknown") ||
				(delta > 0 &&
					coverage === "confirmed-lineup" &&
					state.clock !== "running")
			)
				throw new Error("Invalid standard basketball clock observation");
			if (delta === 0 && state.clockObserved && state.clock === clock)
				return state;
			const measured = coverage === "confirmed-lineup" ? delta : 0;
			return {
				...state,
				clock,
				periodElapsedTicks: elapsedTicks,
				clockObserved: true,
				measuredTicks: state.measuredTicks + measured,
				unmeasuredTicks: state.unmeasuredTicks + delta - measured,
				participationQuality:
					delta > measured ? "partial" : state.participationQuality,
				players:
					measured === 0
						? state.players
						: Object.freeze(
								state.players.map((player) =>
									state.lineup.includes(player.id)
										? Object.freeze({
												...player,
												playedTicks: player.playedTicks + measured,
											})
										: player,
								),
							),
			};
		}
		case "record-lineup": {
			if (
				(state.phase !== "active" && state.phase !== "interval") ||
				(action.at !== null &&
					(!state.clockObserved ||
						action.at !== state.periodElapsedTicks ||
						(state.clock === "running" &&
							action.opportunity === "confirmed"))) ||
				(action.opportunity !== "confirmed" &&
					action.opportunity !== "denied" &&
					action.opportunity !== "unknown")
			)
				throw new Error("Invalid standard basketball lineup observation");
			validateLineup(
				state.players.map(({ id }) => id),
				action.lineup,
				state.profileId,
			);
			const outgoing = state.lineup.filter((id) => !action.lineup.includes(id));
			const incoming = action.lineup.filter((id) => !state.lineup.includes(id));
			if (outgoing.length === 0 && incoming.length === 0) return state;
			return {
				...state,
				clock: action.at === null ? "unknown" : state.clock,
				clockObserved: action.at !== null,
				participationQuality:
					action.at === null ? "partial" : state.participationQuality,
				lineup: Object.freeze([...action.lineup]),
				substitutions: Object.freeze([
					...state.substitutions,
					Object.freeze({
						period: state.period,
						at: action.at,
						outgoing: Object.freeze(outgoing),
						incoming: Object.freeze(incoming),
						opportunity: action.opportunity,
					}),
				]),
			};
		}
		case "end-period":
			if (
				state.phase !== "active" ||
				state.clock !== "stopped" ||
				state.periodElapsedTicks !==
					standardQuarterTicks(state.period, state.profileId)
			)
				throw new Error("Standard basketball period end not observed");
			return {
				...state,
				phase:
					state.period < standard.regulationPeriods
						? "interval"
						: "awaiting-end",
			};
		case "correct-clock": {
			const { elapsedTicks, clock } = action;
			const ended =
				state.phase === "interval" || state.phase === "awaiting-end";
			if (
				(!ended && state.phase !== "active") ||
				(!state.clockObserved && state.periodElapsedTicks === 0) ||
				!validClockObservation(
					state.period,
					elapsedTicks,
					clock,
					state.profileId,
				) ||
				(ended &&
					elapsedTicks ===
						standardQuarterTicks(state.period, state.profileId) &&
					clock !== "stopped")
			)
				throw new Error("Invalid standard basketball clock correction");
			if (
				state.clockObserved &&
				elapsedTicks === state.periodElapsedTicks &&
				clock === state.clock
			)
				return state;
			return {
				...state,
				// An authoritative correction to the most recently ended period
				// reopens it before any later period starts.
				phase:
					ended &&
					elapsedTicks < standardQuarterTicks(state.period, state.profileId)
						? "active"
						: state.phase,
				periodElapsedTicks: elapsedTicks,
				clockObserved: true,
				clock,
				participationQuality: "partial",
				clockCorrections: Object.freeze([
					...state.clockCorrections,
					Object.freeze({
						period: state.period,
						previousElapsedTicks: state.periodElapsedTicks,
						previousClock: state.clock,
						previousClockObserved: state.clockObserved,
						elapsedTicks,
						clock,
					}),
				]),
			};
		}
		case "resynchronize": {
			const { period, elapsedTicks, clock, lineup } = action;
			const boundary =
				(state.phase === "interval" || state.phase === "awaiting-end") &&
				elapsedTicks === state.periodElapsedTicks &&
				clock === "stopped";
			if (
				(state.phase !== "active" && !boundary) ||
				period !== state.period ||
				(clock !== "running" && clock !== "stopped") ||
				!validClockObservation(period, elapsedTicks, clock, state.profileId)
			)
				throw new Error("Invalid standard basketball resynchronization");
			validateLineup(
				state.players.map(({ id }) => id),
				lineup,
				state.profileId,
			);
			const observedLineup = Object.freeze([...lineup]);
			return {
				...state,
				clock,
				periodElapsedTicks: elapsedTicks,
				clockObserved: true,
				lineup: observedLineup,
				participationQuality: "partial",
				recoveryGaps: Object.freeze([
					...state.recoveryGaps,
					Object.freeze({
						period,
						previousElapsedTicks: state.periodElapsedTicks,
						previousClock: state.clock,
						previousClockObserved: state.clockObserved,
						previousLineup: state.lineup,
						elapsedTicks,
						clock,
						lineup: observedLineup,
						offsetTicks: elapsedTicks - state.periodElapsedTicks,
					}),
				]),
			};
		}
		case "finish-incomplete":
			if (
				state.phase !== "active" &&
				state.phase !== "interval" &&
				state.phase !== "awaiting-end"
			)
				throw new Error("Standard basketball match cannot finish incomplete");
			return { ...state, phase: "incomplete", participationQuality: "partial" };
		case "confirm-overtime":
		case "confirm-end":
			if (state.phase !== "awaiting-end")
				throw new Error("Standard basketball end decision not available");
			return {
				...state,
				phase: action.type === "confirm-overtime" ? "interval" : "complete",
			};
	}
	throw new Error("Unknown standard basketball action");
}
