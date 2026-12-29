import { basketballMatchReport } from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import {
	type BasketballProfile,
	type BasketballProfileId,
	basketballProfile,
	STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27 as senior,
} from "./policy.js";
import type {
	projectRotation,
	RotationProposal,
} from "./rotationSuggestion.js";

const profileLabels: Record<BasketballProfileId, string> = {
	"basketball.easy-basket-blue-u8-u9.v1": "Easy Basket Blå U8–U9",
	"basketball.easy-basket-blue-u10.v1": "Easy Basket Blå U10",
	"basketball.easy-basket-orange-u11.v1": "Easy Basket Orange U11",
	"basketball.easy-basket-purple-u12.v1": "Easy Basket Lila U12",
};

const courtLabels = {
	transverse: "Plan på tvären.",
	reduced: "Mindre plan (på tvären eller i en mindre hall).",
	full: "Fullstor plan.",
} as const;

export function basketballProfileView(profile: BasketballProfile) {
	let scope = `Nationell standard, säsong ${profile.season}.`;
	if (profile.id === "basketball.easy-basket-blue-u10.v1")
		scope += ` Skånes U10 Cup anger ${profile.sources.skaneEasyBasket.quotation} och stöds inte här.`;
	if (profile.id === "basketball.easy-basket-orange-u11.v1")
		scope += " Skånes översikt anger samma matchformat.";
	const courtFormat = profile.sources.easyBasketRules.courtFormat;
	return {
		title: profileLabels[profile.id],
		format: `${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter`,
		scope,
		courtFormat,
		courtLabel: courtLabels[courtFormat],
	};
}

type CompetitionProfile = BasketballProfile | typeof senior;

function competitionView(profile: CompetitionProfile) {
	if (profile.id === senior.id) {
		const format = `${profile.onCourt} mot ${profile.onCourt} · ${profile.regulationPeriods} × ${profile.quarterTicks / 600} minuter`;
		return {
			kind: "senior" as const,
			title: profile.title,
			format,
			scope: profile.scope,
			mechanics: `Stoppad matchklocka · Byten vid bekräftad bytesmöjlighet · Högst ${profile.maxRoster} spelare · Förlängning ${profile.overtimeTicks / 600} minuter · Periodpauser ${profile.intervalMinutes.join("/")} minuter; förlängningspaus ${profile.overtimeIntervalMinutes} minuter.`,
		};
	}
	const view = basketballProfileView(profile);
	const { equipment, opening } = profile.sources.easyBasketRules;
	return {
		kind: "easy" as const,
		...view,
		equipment,
		opening,
		mechanics: `Rullande klocka · Byten i periodpaus · Lagtimeouter: ${profile.teamTimeouts} · ${profile.publicResults ? "Offentliga resultat" : "Inga offentliga resultat"}. ${view.courtLabel} ${equipment} · ${opening}.`,
	};
}

export function basketballProfileGuidance(
	active: CompetitionProfile,
	selected: CompetitionProfile | undefined,
	confirmed: boolean,
) {
	const pending = selected !== undefined && selected.id !== active.id;
	const profile = selected ?? active;
	return {
		...competitionView(profile),
		profile,
		label: !confirmed
			? selected
				? "Vald matchprofil"
				: "Ingen giltig vald matchprofil; förvald profil"
			: pending
				? "Föreslagen matchprofil"
				: "Bekräftad matchprofil",
		activeTitle:
			confirmed && pending ? competitionView(active).title : undefined,
	};
}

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
