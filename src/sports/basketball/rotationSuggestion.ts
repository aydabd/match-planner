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

export function suggestRotation(state: BasketballSession): RotationSuggestion {
	if (state.phase !== "period-pause") return { kind: "unavailable" };
	const profile = basketballProfile(state.profileId);
	const onCourt = new Set(state.lineup);
	const lineup = [...state.players]
		.sort(
			(a, b) =>
				a.playedSeconds - b.playedSeconds ||
				Number(onCourt.has(b.id)) - Number(onCourt.has(a.id)) ||
				a.id - b.id,
		)
		.slice(0, profile.onCourt)
		.map(({ id }) => id);
	const outgoing = state.lineup.filter((id) => !lineup.includes(id));
	if (outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({
		kind: "proposal",
		base: state,
		lineup: Object.freeze(lineup),
		outgoing: Object.freeze(outgoing),
		incoming: Object.freeze(lineup.filter((id) => !onCourt.has(id))),
	});
}

export function confirmRotation(
	state: BasketballSession,
	proposal: RotationProposal,
): Extract<BasketballAction, { type: "set-lineup" }> {
	if (state !== proposal.base || state.phase !== "period-pause")
		throw new Error("Stale rotation proposal");
	return { type: "set-lineup", lineup: proposal.lineup };
}
