import type { BasketballSession } from "./matchSession.js";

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
