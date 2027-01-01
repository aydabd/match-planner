import type { AvailabilityProjection } from "./easyAvailability.js";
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

function rankedRotation(
	state: BasketballSession,
	projectedSeconds: number,
	players: BasketballSession["players"],
) {
	const profile = basketballProfile(state.profileId);
	const onCourt = new Set(state.lineup);
	const playedAtBoundary = (player: BasketballSession["players"][number]) =>
		player.playedSeconds + (onCourt.has(player.id) ? projectedSeconds : 0);
	const lineup = [...players]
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
	const rotation = rankedRotation(state, 0, state.players);
	if (rotation.outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({ kind: "proposal", base: state, ...rotation });
}

function previewSeconds(state: BasketballSession): number | undefined {
	if (state.phase !== "active-period" || !state.clockRunning) return undefined;
	const profile = basketballProfile(state.profileId);
	const remaining = state.period * profile.periodSeconds - state.elapsedSeconds;
	return state.period === profile.periods ||
		remaining <= 0 ||
		remaining > previewLeadSeconds
		? undefined
		: remaining;
}

type RotationPreview =
	| Readonly<{
			kind: "projection";
			outgoing: readonly number[];
			incoming: readonly number[];
	  }>
	| Readonly<{ kind: "unavailable" | "no-change" }>;

export function projectRotation(state: BasketballSession): RotationPreview {
	const remaining = previewSeconds(state);
	if (remaining === undefined) return { kind: "unavailable" };
	const { outgoing, incoming } = rankedRotation(
		state,
		remaining,
		state.players,
	);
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

type RotationBlocked = Readonly<{ kind: "insufficient" | "vacancy" }>;

export type EasyRotationProposal = Readonly<{
	kind: "proposal";
	expectedEligibilityRevision: number;
	lineup: readonly number[];
	outgoing: readonly number[];
	incoming: readonly number[];
}>;

function eligibleRotation(
	current: AvailabilityProjection,
	projectedSeconds: number,
): ReturnType<typeof rankedRotation> | RotationBlocked {
	const { session, eligibility } = current;
	if (eligibility.kind === "insufficient") return { kind: "insufficient" };
	if (session.lineup.length !== eligibility.required)
		return { kind: "vacancy" };
	return rankedRotation(
		session,
		projectedSeconds,
		session.players.filter((player) => eligibility.ids.includes(player.id)),
	);
}

export function suggestEasyRotation(
	current: AvailabilityProjection,
):
	| EasyRotationProposal
	| RotationBlocked
	| Readonly<{ kind: "unavailable" | "no-change" }> {
	if (current.session.phase !== "period-pause") return { kind: "unavailable" };
	const rotation = eligibleRotation(current, 0);
	if ("kind" in rotation) return rotation;
	if (rotation.outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({
		kind: "proposal",
		expectedEligibilityRevision: current.eligibility.revision,
		...rotation,
	});
}

export function projectEasyRotation(
	current: AvailabilityProjection,
): RotationPreview | RotationBlocked {
	const remaining = previewSeconds(current.session);
	if (remaining === undefined) return { kind: "unavailable" };
	const rotation = eligibleRotation(current, remaining);
	if ("kind" in rotation) return rotation;
	const { outgoing, incoming } = rotation;
	if (outgoing.length === 0) return { kind: "no-change" };
	return Object.freeze({ kind: "projection", outgoing, incoming });
}

export function currentEasyRotationProposal(
	current: AvailabilityProjection,
	proposal: EasyRotationProposal | undefined,
): EasyRotationProposal | undefined {
	if (!proposal) return undefined;
	const next = suggestEasyRotation(current);
	return next.kind === "proposal" &&
		next.expectedEligibilityRevision === proposal.expectedEligibilityRevision &&
		JSON.stringify([next.lineup, next.outgoing, next.incoming]) ===
			JSON.stringify([proposal.lineup, proposal.outgoing, proposal.incoming])
		? next
		: undefined;
}

export function confirmEasyRotation(
	current: AvailabilityProjection,
	proposal: EasyRotationProposal,
) {
	const next = currentEasyRotationProposal(current, proposal);
	if (!next) throw new Error("Stale Easy Basket rotation proposal");
	return {
		type: "set-lineup" as const,
		lineup: next.lineup,
		expectedEligibilityRevision: next.expectedEligibilityRevision,
	};
}
