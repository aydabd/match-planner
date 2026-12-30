import { basketballMatchReport } from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";
import type {
	projectRotation,
	RotationProposal,
} from "./rotationSuggestion.js";

export function duration(seconds: number) {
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
	proposal: { rosterSize: number; profileId: string } | null,
	formatEventPlayer: (id: number) => string = String,
) {
	const profile = basketballProfile(state.profileId);
	const active = state.phase === "active-period";
	const ready = state.phase === "ready";
	const complete = state.phase === "complete";
	const rosterPending =
		ready && proposal !== null && proposal.rosterSize !== state.players.length;
	const profilePending =
		ready && proposal !== null && proposal.profileId !== state.profileId;
	const remainingSeconds =
		(ready ? 1 : state.period) * profile.periodSeconds - state.elapsedSeconds;
	const atEnd = active && remainingSeconds === 0;
	let status: string;
	if (ready) status = "Redo";
	else if (complete) status = "Matchen är avslutad";
	else if (!active) status = "Periodpaus";
	else if (atEnd) status = "Periodtiden är slut";
	else status = state.clockRunning ? "Period pågår" : "Klockan är stoppad";
	const report = basketballMatchReport(state);
	return {
		report: {
			status:
				report.status === "not-started"
					? "Matchen har inte startat."
					: report.status === "complete"
						? "Avslutad match – registrerade uppgifter."
						: "Pågående match – uppgifter hittills.",
			participation:
				report.participation === null
					? null
					: {
							played: `${report.participation.played} av ${report.participation.roster}`,
							spread: duration(report.participation.spreadSeconds),
						},
			substitutions: report.substitutions,
		},
		clock: {
			value: profile.periodSeconds - remainingSeconds,
			max: profile.periodSeconds,
			startLabel: ready
				? "Starta matchen"
				: `Starta period ${state.period + 1}`,
		},
		period: `${state.period} / ${profile.periods}`,
		elapsed: duration(state.elapsedSeconds),
		remaining: duration(remainingSeconds),
		status,
		canSetup: ready,
		canEdit: !complete,
		rosterPending,
		profilePending,
		canStart:
			(ready && !rosterPending && !profilePending) ||
			state.phase === "period-pause",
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
				`${duration(event.elapsedSeconds)} · Period ${event.period} · ${event.outgoing.map(formatEventPlayer).join(", ")} ut, ${event.incoming.map(formatEventPlayer).join(", ")} in · ${assessments[event.assessment]}`,
		),
	};
}

export function rotationListView(
	state: BasketballSession,
	enabled: boolean,
	preview: ReturnType<typeof projectRotation>,
	proposal: RotationProposal | undefined,
	label: (id: number) => string,
) {
	if (!enabled) return null;
	if (state.phase === "active-period" && preview.kind === "projection")
		return {
			kind: "preliminary",
			outgoing: preview.outgoing.map(label),
			incoming: preview.incoming.map(label),
		} as const;
	if (state.phase === "period-pause" && proposal?.base === state)
		return {
			kind: "confirmable",
			outgoing: proposal.outgoing.map(label),
			incoming: proposal.incoming.map(label),
		} as const;
	return null;
}

export function rotationAnnouncementView(
	reminder: string,
	list: ReturnType<typeof rotationListView>,
	proposal: RotationProposal | undefined,
	previousKey: string | undefined,
	stageAdvanced: boolean,
) {
	if (list?.kind === "confirmable" && proposal) {
		const proposalKey = JSON.stringify([
			proposal.base.substitutions.length,
			proposal.outgoing,
			proposal.incoming,
		]);
		if (proposalKey !== previousKey)
			return {
				proposalKey,
				message: `${reminder}. Ut: ${list.outgoing.join(", ")}. In: ${list.incoming.join(", ")}.`,
			};
	}
	return {
		proposalKey: previousKey,
		message: stageAdvanced ? reminder : undefined,
	};
}
