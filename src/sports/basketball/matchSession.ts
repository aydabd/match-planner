import {
	assessBasketballSubstitution,
	EASY_BASKET_ORANGE_U11 as profile,
} from "./policy.js";

type Phase = "ready" | "active-period" | "period-pause" | "complete";

interface Participation {
	readonly id: number;
	readonly playedSeconds: number;
}

interface Substitution {
	readonly period: number;
	readonly elapsedSeconds: number;
	readonly outgoing: readonly number[];
	readonly incoming: readonly number[];
	readonly assessment: ReturnType<typeof assessBasketballSubstitution>;
}

export interface BasketballSession {
	readonly phase: Phase;
	readonly period: number;
	readonly clockRunning: boolean;
	readonly elapsedSeconds: number;
	readonly players: readonly Participation[];
	readonly lineup: readonly number[];
	readonly substitutions: readonly Substitution[];
}

export type BasketballAction =
	| { readonly type: "start-period" }
	| { readonly type: "advance-clock"; readonly elapsedSeconds: number }
	| { readonly type: "stop-clock" }
	| { readonly type: "resume-clock" }
	| { readonly type: "end-period" }
	| { readonly type: "set-lineup"; readonly lineup: readonly number[] };

function validateLineup(roster: readonly number[], lineup: readonly number[]) {
	if (
		lineup.length !== profile.onCourt ||
		new Set(lineup).size !== profile.onCourt ||
		[...lineup].some((id) => !roster.includes(id))
	) {
		throw new Error("Invalid basketball lineup");
	}
}

/** Local, opaque references only; no player identity or persistence. */
export function createBasketballSession(
	roster: readonly number[],
	lineup: readonly number[],
): BasketballSession {
	if (
		new Set(roster).size !== roster.length ||
		[...roster].some((id) => !Number.isSafeInteger(id) || id <= 0)
	) {
		throw new Error("Invalid basketball roster");
	}
	validateLineup(roster, lineup);
	return {
		phase: "ready",
		period: 0,
		clockRunning: false,
		elapsedSeconds: 0,
		players: roster.map((id) => ({ id, playedSeconds: 0 })),
		lineup: [...lineup],
		substitutions: [],
	};
}

/** The caller supplies observed cumulative playing time, not wall-clock time. */
export function applyBasketballAction(
	state: BasketballSession,
	action: BasketballAction,
): BasketballSession {
	if (state.phase === "complete") {
		throw new Error("Basketball match is complete");
	}
	const active = state.phase === "active-period";
	const periodEnd = state.period * profile.periodSeconds;

	switch (action.type) {
		case "start-period":
			if (active) throw new Error("Basketball period already active");
			return {
				...state,
				phase: "active-period",
				period: state.period + 1,
				clockRunning: true,
			};
		case "advance-clock": {
			const next = action.elapsedSeconds;
			if (
				!active ||
				!state.clockRunning ||
				!Number.isSafeInteger(next) ||
				next < state.elapsedSeconds ||
				next > periodEnd
			) {
				throw new Error("Invalid basketball clock advance");
			}
			const delta = next - state.elapsedSeconds;
			if (delta === 0) return state;
			return {
				...state,
				elapsedSeconds: next,
				players: state.players.map((player) =>
					state.lineup.includes(player.id)
						? { ...player, playedSeconds: player.playedSeconds + delta }
						: player,
				),
			};
		}
		case "stop-clock":
			if (!active || !state.clockRunning) {
				throw new Error("Basketball clock is not running");
			}
			return { ...state, clockRunning: false };
		case "resume-clock":
			if (!active || state.clockRunning) {
				throw new Error("Basketball clock cannot resume");
			}
			return { ...state, clockRunning: true };
		case "end-period":
			if (!active || state.elapsedSeconds !== periodEnd) {
				throw new Error("Basketball period has not ended");
			}
			return {
				...state,
				phase: state.period === profile.periods ? "complete" : "period-pause",
				clockRunning: false,
			};
		case "set-lineup": {
			validateLineup(
				state.players.map(({ id }) => id),
				action.lineup,
			);
			const outgoing = state.lineup.filter((id) => !action.lineup.includes(id));
			if (outgoing.length === 0) return state;
			const lineup = [...action.lineup];
			if (state.phase === "ready") return { ...state, lineup };
			return {
				...state,
				lineup,
				substitutions: [
					...state.substitutions,
					{
						period: state.period,
						elapsedSeconds: state.elapsedSeconds,
						outgoing,
						incoming: lineup.filter((id) => !state.lineup.includes(id)),
						assessment: assessBasketballSubstitution(
							active ? "active-period" : "period-pause",
						),
					},
				],
			};
		}
	}
	throw new Error("Unknown basketball action");
}
