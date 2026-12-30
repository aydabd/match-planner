import type { BasketballAction, BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";

export type RotationProposal = Readonly<{
	kind: "proposal";
	base: BasketballSession;
	lineup: readonly number[];
	outgoing: readonly number[];
	incoming: readonly number[];
}>;

type RotationSuggestion =
	RotationProposal | Readonly<{ kind: "unavailable" | "no-change" }>;

export const previewLeadSeconds = 60;

function rankedRotation(state: BasketballSession, projectedSeconds: number) {
	const profile = basketballProfile(state.profileId);
	const onCourt = new Set(state.lineup);
	const playedAtBoundary = (player: BasketballSession["players"][number]) =>
		player.playedSeconds + (onCourt.has(player.id) ? projectedSeconds : 0);
	const lineup = [...state.players]
		.sort(
			(a, b) =>
				playedAtBoundary(a) - playedAtBoundary(b) ||
				Number(onCourt.has(b.id)) - Number(onCourt.has(a.id)) ||
				a.id - b.id,
		)
		.slice(0, profile.onCourt)
		.map(({ id }) => id);
	return {
		lineup: Object.freeze(lineup),
		outgoing: Object.freeze(state.lineup.filter((id) => !lineup.includes(id))),
		incoming: Object.freeze(lineup.filter((id) => !onCourt.has(id))),
	};
}

export function suggestRotation(state: BasketballSession): RotationSuggestion {
	if (state.phase !== "period-pause") return { kind: "unavailable" };
	const rotation = rankedRotation(state, 0);
	if (rotation.outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({ kind: "proposal", base: state, ...rotation });
}

export function projectRotation(state: BasketballSession):
	| Readonly<{
			kind: "projection";
			outgoing: readonly number[];
			incoming: readonly number[];
	  }>
	| Readonly<{ kind: "unavailable" | "no-change" }> {
	if (state.phase !== "active-period" || !state.clockRunning)
		return { kind: "unavailable" };
	const profile = basketballProfile(state.profileId);
	const remaining = state.period * profile.periodSeconds - state.elapsedSeconds;
	if (
		state.period === profile.periods ||
		remaining <= 0 ||
		remaining > previewLeadSeconds
	)
		return { kind: "unavailable" };
	const { outgoing, incoming } = rankedRotation(state, remaining);
	if (outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({ kind: "projection", outgoing, incoming });
}

export function confirmRotation(
	state: BasketballSession,
	proposal: RotationProposal,
): Extract<BasketballAction, { type: "set-lineup" }> {
	if (state !== proposal.base || state.phase !== "period-pause")
		throw new Error("Stale rotation proposal");
	return { type: "set-lineup", lineup: proposal.lineup };
}
