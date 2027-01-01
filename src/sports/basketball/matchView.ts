import type { AvailabilityProjection } from "./easyAvailability.js";
import {
	basketballMatchReport,
	easyBasketballMatchReport,
} from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";
import {
	currentEasyRotationProposal,
	type EasyRotationProposal,
	projectEasyRotation,
	type projectRotation,
	type RotationProposal,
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
function clockAndEventsView(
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
	return {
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
		events: state.substitutions.map(
			(event) =>
				`${duration(event.elapsedSeconds)} · Period ${event.period} · ${event.outgoing.map(formatEventPlayer).join(", ")} ut, ${event.incoming.map(formatEventPlayer).join(", ")} in · ${assessments[event.assessment]}`,
		),
	};
}

const availabilityReportText = Object.freeze({
	spreadUnavailable: "Ej jämförbart",
} as const);

function displayReport(
	report: Pick<
		ReturnType<typeof easyBasketballMatchReport>,
		"status" | "participation" | "substitutions"
	>,
) {
	return {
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
						spread:
							report.participation.spreadSeconds === null
								? availabilityReportText.spreadUnavailable
								: duration(report.participation.spreadSeconds),
					},
		substitutions: report.substitutions,
	};
}

export function basketballView(
	state: BasketballSession,
	proposal: { rosterSize: number; profileId: string } | null,
	formatEventPlayer: (id: number) => string = String,
) {
	return {
		...clockAndEventsView(state, proposal, formatEventPlayer),
		report: displayReport(basketballMatchReport(state)),
		players: state.players.map((player) => ({
			id: player.id,
			played: duration(player.playedSeconds),
			rest: duration(state.elapsedSeconds - player.playedSeconds),
		})),
	};
}

export function easyBasketballView(
	current: AvailabilityProjection,
	proposal: { rosterSize: number; profileId: string } | null,
	formatEventPlayer: (id: number) => string = String,
) {
	const view = clockAndEventsView(current.session, proposal, formatEventPlayer);
	const report = easyBasketballMatchReport(current);
	return {
		...view,
		canStart:
			view.canStart &&
			current.session.lineup.length === current.eligibility.required,
		report: displayReport(report),
		players: report.players.map((player) => ({
			id: player.id,
			played: duration(player.played),
			rest: duration(player.rest),
			notArrived: duration(player.notArrived),
			unavailable: duration(player.unavailable),
			unknown: duration(player.unknown),
		})),
	};
}

function displayRotationList(
	kind: "preliminary" | "confirmable",
	rotation: { outgoing: readonly number[]; incoming: readonly number[] },
	label: (id: number) => string,
) {
	return {
		kind,
		outgoing: rotation.outgoing.map(label),
		incoming: rotation.incoming.map(label),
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
		return displayRotationList("preliminary", preview, label);
	if (state.phase === "period-pause" && proposal?.base === state)
		return displayRotationList("confirmable", proposal, label);
	return null;
}

export function easyRotationListView(
	current: AvailabilityProjection,
	enabled: boolean,
	proposal: EasyRotationProposal | undefined,
	label: (id: number) => string,
) {
	if (!enabled) return null;
	if (current.session.phase === "active-period") {
		const preview = projectEasyRotation(current);
		return preview.kind === "projection"
			? displayRotationList("preliminary", preview, label)
			: null;
	}
	const accepted = currentEasyRotationProposal(current, proposal);
	if (accepted) return displayRotationList("confirmable", accepted, label);
	return null;
}

export function rotationAnnouncementView(
	reminder: string,
	list: ReturnType<typeof rotationListView>,
	proposal: RotationProposal | EasyRotationProposal | undefined,
	previousKey: string | undefined,
	stageAdvanced: boolean,
) {
	if (list?.kind === "confirmable" && proposal) {
		const proposalKey = JSON.stringify([
			"base" in proposal
				? proposal.base.substitutions.length
				: proposal.expectedEligibilityRevision,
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
