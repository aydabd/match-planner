import type { AvailabilityProjection } from "./easyAvailability.js";
import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";

/** Descriptive facts from the observed session, not a policy compliance score. */
export function basketballMatchReport(state: BasketballSession) {
	const played = state.players.map((player) => player.playedSeconds);
	return {
		status:
			state.phase === "ready"
				? "not-started"
				: state.phase === "complete"
					? "complete"
					: "partial",
		participation:
			state.elapsedSeconds === 0
				? null
				: {
						played: played.filter((seconds) => seconds > 0).length,
						roster: played.length,
						spreadSeconds: Math.max(...played) - Math.min(...played),
					},
		substitutions:
			state.phase === "ready"
				? null
				: {
						matched: state.substitutions.filter(
							(event) => event.assessment === "rule-matched",
						).length,
						deviation: state.substitutions.filter(
							(event) => event.assessment === "deviation",
						).length,
						unassessed: state.substitutions.filter(
							(event) => event.assessment === "unassessed",
						).length,
					},
	};
}

export function easyBasketballMatchReport(current: AvailabilityProjection) {
	const { session, seconds } = current;
	const report = basketballMatchReport(session);
	const players = session.players.map(({ id }) => {
		const facts = seconds[id];
		if (!facts) throw new Error("Missing Easy Basket participation facts");
		return { id, ...facts };
	});
	const measuredPlayerSeconds = players.reduce(
		(sum, player) => sum + player.played,
		0,
	);
	const comparable =
		report.participation !== null &&
		measuredPlayerSeconds ===
			session.elapsedSeconds * basketballProfile(session.profileId).onCourt &&
		players.every(
			(player) =>
				player.notArrived === 0 &&
				player.unavailable === 0 &&
				player.unknown === 0,
		);
	return {
		...report,
		participation:
			report.participation === null
				? null
				: {
						...report.participation,
						spreadSeconds: comparable
							? report.participation.spreadSeconds
							: null,
					},
		players,
		measuredPlayerSeconds,
		comparable,
	};
}
