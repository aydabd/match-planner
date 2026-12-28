// Standard format, FIBA 2026 v1.1 art. 4, 8, 9, 19, 50 (effective 1 Oct 2026).
// Competition applicability is not established by this internal domain.
const standard = {
	onCourt: 5,
	maxRoster: 12,
	regulationPeriods: 4,
	quarterTicks: 6000,
	overtimeTicks: 3000,
} as const;

type Clock = "running" | "stopped" | "unknown";
type Coverage = "confirmed-lineup" | "unknown";
type Opportunity = "confirmed" | "denied" | "unknown";
type Phase = "ready" | "active" | "interval" | "awaiting-end" | "complete";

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
	readonly phase: Phase;
	readonly period: number;
	readonly clock: Clock;
	readonly periodElapsedTicks: number;
	readonly clockObserved: boolean;
	readonly measuredTicks: number;
	readonly unmeasuredTicks: number;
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
	| { readonly type: "confirm-end" };

function validReferences(ids: readonly number[]) {
	return (
		new Set(ids).size === ids.length &&
		[...ids].every((id) => Number.isSafeInteger(id) && id > 0)
	);
}

function quarterTicks(period: number) {
	return period <= standard.regulationPeriods
		? standard.quarterTicks
		: standard.overtimeTicks;
}

function validateLineup(roster: readonly number[], lineup: readonly number[]) {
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
): StandardBasketballSession {
	if (
		!validReferences(roster) ||
		roster.length < standard.onCourt ||
		roster.length > standard.maxRoster ||
		lineup.length !== standard.onCourt
	) {
		throw new Error("Invalid standard basketball starting group");
	}
	validateLineup(roster, lineup);
	return Object.freeze({
		phase: "ready",
		period: 0,
		clock: "unknown",
		periodElapsedTicks: 0,
		clockObserved: false,
		measuredTicks: 0,
		unmeasuredTicks: 0,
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
	switch (action.type) {
		case "start-period":
			if (state.phase !== "ready" && state.phase !== "interval")
				throw new Error("Cannot start standard basketball period");
			return Object.freeze({
				...state,
				phase: "active",
				period: state.period + 1,
				periodElapsedTicks: 0,
				clockObserved: false,
				clock: "unknown",
			});
		case "observe-clock": {
			const { elapsedTicks, clock, coverage } = action;
			const delta = elapsedTicks - state.periodElapsedTicks;
			if (
				state.phase !== "active" ||
				!Number.isSafeInteger(elapsedTicks) ||
				delta < 0 ||
				elapsedTicks > quarterTicks(state.period) ||
				(clock !== "running" && clock !== "stopped" && clock !== "unknown") ||
				(coverage !== "confirmed-lineup" && coverage !== "unknown") ||
				(clock === "running" && elapsedTicks === quarterTicks(state.period)) ||
				(delta > 0 &&
					coverage === "confirmed-lineup" &&
					state.clock !== "running")
			)
				throw new Error("Invalid standard basketball clock observation");
			const measured = coverage === "confirmed-lineup" ? delta : 0;
			return Object.freeze({
				...state,
				clock,
				periodElapsedTicks: elapsedTicks,
				clockObserved: true,
				measuredTicks: state.measuredTicks + measured,
				unmeasuredTicks: state.unmeasuredTicks + delta - measured,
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
			});
		}
		case "record-lineup": {
			if (
				(state.phase !== "active" && state.phase !== "interval") ||
				(action.at !== null &&
					(!state.clockObserved || action.at !== state.periodElapsedTicks)) ||
				(action.opportunity !== "confirmed" &&
					action.opportunity !== "denied" &&
					action.opportunity !== "unknown")
			)
				throw new Error("Invalid standard basketball lineup observation");
			validateLineup(
				state.players.map(({ id }) => id),
				action.lineup,
			);
			const outgoing = state.lineup.filter((id) => !action.lineup.includes(id));
			const incoming = action.lineup.filter((id) => !state.lineup.includes(id));
			if (outgoing.length === 0 && incoming.length === 0) return state;
			return Object.freeze({
				...state,
				clock: action.at === null ? "unknown" : state.clock,
				clockObserved: action.at !== null,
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
			});
		}
		case "end-period":
			if (
				state.phase !== "active" ||
				state.clock !== "stopped" ||
				state.periodElapsedTicks !== quarterTicks(state.period)
			)
				throw new Error("Standard basketball period end not observed");
			return Object.freeze({
				...state,
				phase:
					state.period < standard.regulationPeriods
						? "interval"
						: "awaiting-end",
			});
		case "confirm-overtime":
		case "confirm-end":
			if (state.phase !== "awaiting-end")
				throw new Error("Standard basketball end decision not available");
			return Object.freeze({
				...state,
				phase: action.type === "confirm-overtime" ? "interval" : "complete",
			});
	}
	throw new Error("Unknown standard basketball action");
}
