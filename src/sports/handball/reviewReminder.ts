import { assessAvailability, type HandballSession } from "./matchSession.js";
import { getHandballProfile, hasObservedStartingKeeper } from "./policy.js";

export const REVIEW_LEAD_SECONDS = 60;

function reviewLeadSeconds(intervalSeconds: number) {
	return Math.min(REVIEW_LEAD_SECONDS, intervalSeconds / 2);
}

export interface ReviewSchedule {
	readonly profileId: HandballSession["profileId"];
	readonly intervalSeconds: number;
	readonly half: number;
	readonly anchorSeconds: number;
}

export type ReviewReminder =
	| {
			readonly status:
				| "off"
				| "inactive"
				| "partial"
				| "paused"
				| "no-keeper"
				| "no-bench"
				| "no-eligible-bench"
				| "lineup-conflict"
				| "lineup-unknown"
				| "lineup-reduced"
				| "no-outfield"
				| "no-time";
	  }
	| { readonly status: "waiting"; readonly remainingSeconds: number }
	| {
			readonly status: "soon" | "due";
			readonly remainingSeconds: number;
			readonly outgoing: number;
			readonly incoming: number;
	  };

type Player = HandballSession["players"][number];

/**
 * Part of a player's measured presence that was spent playing.
 *
 * Presence is playing time plus confirmed bench time, so arriving late or being
 * unavailable is never treated as playing time owed.
 *
 * @param player - Measured participation of one player.
 * @returns A value from 0 to 1, or 0 before any presence is measured.
 */
function playedShare(player: Player): number {
	const present = player.playedSeconds + player.eligibleBenchSeconds;
	return present === 0 ? 0 : player.playedSeconds / present;
}

/** Whether enough presence is measured for a player's share to mean anything. */
function isSettled(player: Player): boolean {
	return (
		player.playedSeconds + player.eligibleBenchSeconds >= REVIEW_LEAD_SECONDS
	);
}

/**
 * Pick the best candidate, leaving out the player who just changed places.
 *
 * A player who has only just arrived is considered after everyone with at least
 * {@link REVIEW_LEAD_SECONDS} of measured presence.
 *
 * @param candidates - Players in roster order, which breaks ties.
 * @param justSwapped - Player to skip while anyone else is available.
 * @param isBetter - Whether the first player should replace the current best.
 * @returns The chosen player, or undefined without candidates.
 */
function pick(
	candidates: readonly Player[],
	justSwapped: number | undefined,
	isBetter: (player: Player, best: Player) => boolean,
): Player | undefined {
	const others = candidates.filter((player) => player.id !== justSwapped);
	const pool = others.length ? others : candidates;
	const settled = pool.filter(isSettled);
	return (settled.length ? settled : pool).reduce<Player | undefined>(
		(best, player) =>
			best === undefined || isBetter(player, best) ? player : best,
		undefined,
	);
}

/** The most recent observed substitution, in either half. */
function latestSwap(state: HandballSession) {
	for (let index = state.events.length - 1; index >= 0; index--) {
		const event = state.events[index];
		if (event?.type === "substitution") return event;
	}
	return undefined;
}

export function createReviewSchedule(
	state: HandballSession,
	minutes: number,
): ReviewSchedule {
	const intervalSeconds = minutes * 60;
	if (
		!Number.isSafeInteger(minutes) ||
		minutes < 1 ||
		intervalSeconds > getHandballProfile(state.profileId).periodSeconds
	)
		throw new Error("Invalid coach-chosen review interval");
	return {
		profileId: state.profileId,
		intervalSeconds,
		half: state.half,
		anchorSeconds: state.elapsedSeconds,
	};
}

export function reviewReminder(
	state: HandballSession,
	schedule: ReviewSchedule | undefined,
): ReviewReminder {
	if (schedule === undefined || schedule.profileId !== state.profileId)
		return { status: "off" };
	const profile = getHandballProfile(state.profileId);
	const { periodSeconds } = profile;
	if (state.phase !== "active-half" || state.elapsedSeconds >= periodSeconds)
		return { status: "inactive" };
	if (state.recoveryPending || state.participationQuality !== "measured")
		return { status: "partial" };
	if (state.clock !== "running") return { status: "paused" };
	const availability = assessAvailability(state, state.lineup);
	if (availability === "conflict") return { status: "lineup-conflict" };
	if (availability === "unknown" && state.lineup.length > 0)
		return { status: "lineup-unknown" };
	if (state.lineup.length < profile.onCourt)
		return { status: "lineup-reduced" };
	if (!hasObservedStartingKeeper(profile, state.goalkeeper))
		return { status: "no-keeper" };
	const bench = state.players.filter(
		(player) => !state.lineup.includes(player.id),
	);
	const outfield = state.players.filter(
		(player) =>
			state.lineup.includes(player.id) && player.id !== state.goalkeeper,
	);
	const justSwapped = latestSwap(state);
	const incoming = pick(
		bench.filter((player) => player.availability === "available"),
		justSwapped?.outgoing,
		(player, best) =>
			playedShare(player) < playedShare(best) ||
			(playedShare(player) === playedShare(best) &&
				player.eligibleBenchSeconds > best.eligibleBenchSeconds),
	);
	const outgoing = pick(
		outfield,
		justSwapped?.incoming,
		(player, best) =>
			playedShare(player) > playedShare(best) ||
			(playedShare(player) === playedShare(best) &&
				player.playedSeconds > best.playedSeconds),
	);
	if (incoming === undefined)
		return { status: bench.length ? "no-eligible-bench" : "no-bench" };
	if (outgoing === undefined) return { status: "no-outfield" };

	const latestChange = state.events.reduce(
		(latest, event) =>
			event.half === state.half &&
			(event.type === "substitution" ||
				(event.type === "lineup" &&
					(event.incoming.length > 0 || event.outgoing.length > 0)))
				? event.elapsedSeconds
				: latest,
		0,
	);
	const anchor = Math.max(
		schedule.half === state.half ? schedule.anchorSeconds : 0,
		latestChange,
	);
	const due = anchor + schedule.intervalSeconds;
	if (due >= periodSeconds) return { status: "no-time" };
	const remainingSeconds = Math.max(0, due - state.elapsedSeconds);
	if (remainingSeconds > reviewLeadSeconds(schedule.intervalSeconds))
		return { status: "waiting", remainingSeconds };
	return {
		status: remainingSeconds === 0 ? "due" : "soon",
		remainingSeconds,
		incoming: incoming.id,
		outgoing: outgoing.id,
	};
}

export function ignoreReview(
	state: HandballSession,
	schedule: ReviewSchedule,
): ReviewSchedule {
	const { status } = reviewReminder(state, schedule);
	if (status !== "soon" && status !== "due")
		throw new Error("No current reminder");
	return { ...schedule, half: state.half, anchorSeconds: state.elapsedSeconds };
}

export function estimateReviewCountdown(
	reminder: ReviewReminder,
	schedule: ReviewSchedule | undefined,
	syncedAt: number | undefined,
	now: number,
) {
	if (schedule === undefined || reminder.status !== "waiting")
		return { status: "inactive" } as const;
	if (
		syncedAt === undefined ||
		!Number.isFinite(syncedAt) ||
		!Number.isFinite(now) ||
		now < syncedAt
	)
		return { status: "resync" } as const;
	const remainingSeconds =
		reminder.remainingSeconds - Math.floor((now - syncedAt) / 1000);
	if (remainingSeconds <= reviewLeadSeconds(schedule.intervalSeconds))
		return { status: "check-official" } as const;
	return { status: "countdown", remainingSeconds } as const;
}
