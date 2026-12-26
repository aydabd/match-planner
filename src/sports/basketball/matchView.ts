import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";

function duration(seconds: number) {
	return `${Math.floor(seconds / 60)
		.toString()
		.padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

const assessments = {
	"rule-matched": "Periodpaus",
	deviation: "Avvikelse: byte under period",
	unassessed: "Ej bedömt",
} as const;

/** Swedish display projection. Never computes match facts or policy itself. */
export function basketballView(
	state: BasketballSession,
	proposedRosterSize = state.players.length,
) {
	const profile = basketballProfile(state.profileId);
	const active = state.phase === "active-period";
	const ready = state.phase === "ready";
	const complete = state.phase === "complete";
	const rosterPending = ready && proposedRosterSize !== state.players.length;
	const remainingSeconds =
		(ready ? 1 : state.period) * profile.periodSeconds - state.elapsedSeconds;
	const atEnd = active && remainingSeconds === 0;
	let status: string;
	if (ready) status = "Redo";
	else if (complete) status = "Matchen är avslutad";
	else if (!active) status = "Periodpaus";
	else if (atEnd) status = "Periodtiden är slut";
	else status = state.clockRunning ? "Period pågår" : "Klockan är stoppad";
	return {
		period: `${state.period} / ${profile.periods}`,
		elapsed: duration(state.elapsedSeconds),
		remaining: duration(remainingSeconds),
		status,
		canSetup: ready,
		canEdit: !complete,
		rosterPending,
		canStart: (ready && !rosterPending) || state.phase === "period-pause",
		canStop: active && !atEnd && state.clockRunning,
		canResume: active && !atEnd && !state.clockRunning,
		canEnd: atEnd,
		players: state.players.map((player) => ({
			id: player.id,
			played: duration(player.playedSeconds),
			rest: duration(state.elapsedSeconds - player.playedSeconds),
		})),
		events: state.substitutions.map(
			(event) =>
				`${duration(event.elapsedSeconds)} · Period ${event.period} · ${event.outgoing.join(", ")} ut, ${event.incoming.join(", ")} in · ${assessments[event.assessment]}`,
		),
	};
}
