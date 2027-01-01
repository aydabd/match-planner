import {
	assessBasketballSubstitution,
	type BasketballProfileId,
	basketballProfile,
} from "./policy.js";

export const MAX_EASY_ROSTER_SIZE = 20;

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
	readonly profileId: BasketballProfileId;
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

function validateLineup(
	roster: readonly number[],
	lineup: readonly number[],
	onCourt: number,
) {
	if (
		lineup.length !== onCourt ||
		new Set(lineup).size !== onCourt ||
		[...lineup].some((id) => !roster.includes(id))
	) {
		throw new Error("Invalid basketball lineup");
	}
}

/** Local, opaque references only; no player identity or persistence.
 * Freeze the top-level snapshot so the selected profile cannot be rewritten.
 */
export function createBasketballSession(
	roster: readonly number[],
	lineup: readonly number[],
	profileId: BasketballProfileId,
): BasketballSession {
	const profile = basketballProfile(profileId);
	if (
		new Set(roster).size !== roster.length ||
		[...roster].some((id) => !Number.isSafeInteger(id) || id <= 0)
	) {
		throw new Error("Invalid basketball roster");
	}
	validateLineup(roster, lineup, profile.onCourt);
	return Object.freeze({
		profileId: profile.id,
		phase: "ready",
		period: 0,
		clockRunning: false,
		elapsedSeconds: 0,
		players: roster.map((id) => ({ id, playedSeconds: 0 })),
		lineup: [...lineup],
		substitutions: [],
	});
}

/** The caller supplies observed cumulative playing time, not wall-clock time. */
export function applyBasketballAction(
	state: BasketballSession,
	action: BasketballAction,
): BasketballSession {
	if (state.phase === "complete") {
		throw new Error("Basketball match is complete");
	}
	const profile = basketballProfile(state.profileId);
	const active = state.phase === "active-period";
	const periodEnd = state.period * profile.periodSeconds;

	switch (action.type) {
		case "start-period":
			if (active) throw new Error("Basketball period already active");
			return Object.freeze({
				...state,
				phase: "active-period",
				period: state.period + 1,
				clockRunning: true,
			});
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
			return Object.freeze({
				...state,
				elapsedSeconds: next,
				players: state.players.map((player) =>
					state.lineup.includes(player.id)
						? { ...player, playedSeconds: player.playedSeconds + delta }
						: player,
				),
			});
		}
		case "stop-clock":
			if (!active || !state.clockRunning) {
				throw new Error("Basketball clock is not running");
			}
			return Object.freeze({ ...state, clockRunning: false });
		case "resume-clock":
			if (!active || state.clockRunning) {
				throw new Error("Basketball clock cannot resume");
			}
			return Object.freeze({ ...state, clockRunning: true });
		case "end-period":
			if (!active || state.elapsedSeconds !== periodEnd) {
				throw new Error("Basketball period has not ended");
			}
			return Object.freeze({
				...state,
				phase: state.period === profile.periods ? "complete" : "period-pause",
				clockRunning: false,
			});
		case "set-lineup": {
			validateLineup(
				state.players.map(({ id }) => id),
				action.lineup,
				profile.onCourt,
			);
			const outgoing = state.lineup.filter((id) => !action.lineup.includes(id));
			if (outgoing.length === 0) return state;
			const lineup = [...action.lineup];
			if (state.phase === "ready") return Object.freeze({ ...state, lineup });
			return Object.freeze({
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
							profile.id,
						),
					},
				],
			});
		}
	}
	throw new Error("Unknown basketball action");
}
