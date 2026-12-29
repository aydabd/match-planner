import { handballReport } from "./handballReport.js";
import type { HandballSession } from "./matchSession.js";
import {
	getHandballProfile,
	type HandballProfile,
	type HandballProfileId,
	hasObservedStartingKeeper,
} from "./policy.js";

export function duration(seconds: number) {
	return `${Math.floor(seconds / 60)
		.toString()
		.padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export const olderSubstitutionScope =
	"Bedömningen avser observerad utträdesordning under pågående klocka före slutsignal, inte hela regelverket. Vid stopp och slutsignal bedöms inte bytet.";

export function teamTimeoutNote(profile: HandballProfile) {
	if (profile.teamTimeout === null) return "";
	const { perMatch, perHalf, seconds } = profile.teamTimeout;
	return `Lagtimeout: högst ${perMatch} per lag och match, ${perHalf} per halvlek, ${seconds / 60} minut vid eget bollinnehav. Frivillig. Lagtimeout mäts inte i appen.`;
}

export function profileRuleSummary(profile: HandballProfile) {
	return profile.substitutions === "exit-order"
		? "Byten enligt seniorregler · Lagtimeout"
		: "Byten vid eget bollinnehav · Utbildningstimeout";
}

export function handballAboutProfile(
	state: HandballSession,
	confirmed: boolean,
	selectedId: string,
) {
	const proposed =
		state.phase === "ready" && (!confirmed || selectedId !== state.profileId);
	if (proposed && selectedId === "") return undefined;
	const profile = getHandballProfile(proposed ? selectedId : state.profileId);
	const { district, ageClass, season } = profile.applicability;
	const active = getHandballProfile(state.profileId).applicability;
	const status = `${proposed ? "Vald matchprofil (ej bekräftad)" : "Bekräftad matchprofil"}: ${district} ${ageClass} · Seriespel · Fullstor plan · ${season}${proposed && confirmed ? `. Bekräftad matchprofil: ${active.district} ${active.ageClass}.` : ""}`;
	const due = profile.educationTimeoutDueSeconds[0];
	return {
		profile,
		status,
		rules: [
			`${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter · högst ${profile.maxRoster} spelare.`,
			profile.substitutions === "exit-order"
				? `Spelarbyten enligt seniorregler: utträde före inträde. Byte kräver inte eget bollinnehav. ${olderSubstitutionScope}`
				: "Byt vid eget bollinnehav, med undantag vid skada. Utträde före inträde; domaren avgör undantag.",
			due === undefined
				? `Ingen utbildningstimeout. ${teamTimeoutNote(profile)}`
				: `Utbildningstimeout omkring ${duration(due)} per halvlek, vid nästa naturliga avbrott. Domaren ansvarar och spelarna stannar på planen. Ingen lagtimeout.`,
			profile.kickoffGoalkeeper === "explicit-empty-allowed"
				? "Spel med tomt mål är tillåtet; bekräfta målvakt eller tomt mål."
				: "Välj målvakt före matchstart.",
			profile.publicResults
				? "Resultat får visas enligt förbundets bestämmelser; appen publicerar inga resultat."
				: "Resultat och tabeller visas inte offentligt.",
		],
		recommendation:
			profile.participationRecommendation ===
			"equal-opportunities-and-playing-time"
				? "Ge alla lika mycket speltid och goda upplevelser."
				: profile.participationRecommendation === "position-development"
					? "Låt spelarna utvecklas i flera olika positioner, minst två i både anfall och försvar."
					: "Ge spelarna möjlighet till individuella utvecklingsmål och brett deltagande. Stöd egna beslut i spel och träning.",
	};
}

export function coachClock(
	state: HandballSession,
	syncedAt: number | undefined,
	now: number,
): { elapsed: string; status: "waiting" | "running" | "sync" | "boundary" } {
	if (state.phase !== "active-half" || state.clock !== "running")
		return { elapsed: duration(state.elapsedSeconds), status: "waiting" };
	if (state.recoveryPending || syncedAt === undefined)
		return { elapsed: "—", status: "sync" };
	const limit = getHandballProfile(state.profileId).periodSeconds;
	const elapsed = Math.min(
		limit,
		state.elapsedSeconds + Math.max(0, Math.floor((now - syncedAt) / 1000)),
	);
	return {
		elapsed: duration(elapsed),
		status: elapsed === limit ? "boundary" : "running",
	};
}

export function parseOfficialTime(
	text: string,
	profileId: HandballProfileId,
): number | undefined {
	const profile = getHandballProfile(profileId);
	if (!/^\d{1,2}:[0-5]\d$/.test(text)) return undefined;
	const [minutes, seconds] = text.split(":").map(Number);
	const elapsed = Number(minutes) * 60 + Number(seconds);
	return elapsed <= profile.periodSeconds ? elapsed : undefined;
}

const assessments = {
	"rule-matched": "Observerad ordning och bollinnehav stämmer",
	"official-exception": "Observerat undantag",
	deviation: "Avvikelse: observerat bollinnehav eller utträdesordning",
	unassessed: "Ej bedömt",
} as const;

function assessmentLabel(
	assessment: keyof typeof assessments,
	senior: boolean,
) {
	if (senior) {
		if (assessment === "rule-matched")
			return "Observerad utträdesordning stämmer";
		if (assessment === "deviation")
			return "Avvikelse: observerad utträdesordning";
	}
	return assessments[assessment];
}

const clockEvents = {
	"start-half": "Halvlek startad",
	"stop-clock": "Klockan stoppad",
	"resume-clock": "Klockan återupptagen",
	"education-timeout": "Utbildningstimeout",
	abandon: "Avslutad med ofullständig tid",
} as const;

function goalkeeperLabel(keeper: HandballSession["goalkeeper"]): string {
	if (keeper === "empty") return "tomt mål";
	if (keeper === "unknown") return "okänd";
	return `spelare ${keeper}`;
}

function eventLabel(
	event: HandballSession["events"][number],
	senior: boolean,
): string {
	const time = `Halvlek ${event.half} · ${duration(event.elapsedSeconds)}`;
	switch (event.type) {
		case "recovery-gap":
			return `${time} · Synkad efter avbrott från halvlek ${event.previousHalf} · ${duration(event.previousElapsedSeconds)} (ingen ny mätt tid)`;
		case "clock-correction":
			return `${time} · Korrigerad från ${duration(event.previousElapsedSeconds)} (delvis mätt)`;
		case "end-half":
			return `${time} · Halvlek avslutad${event.early ? " (tidigare slutsignal)" : ""}`;
		case "lineup":
		case "substitution": {
			const change =
				event.type === "substitution"
					? `${event.outgoing} ut, ${event.incoming} in · ${assessmentLabel(event.substitutionAssessment, senior)}`
					: `Laguppställning: ${event.outgoing.join(", ") || "—"} ut, ${event.incoming.join(", ") || "—"} in`;
			const keeper =
				event.previousGoalkeeper !== event.goalkeeper
					? ` · Målvakt: ${goalkeeperLabel(event.goalkeeper)}`
					: "";
			const education = event.educationTimeoutDepartureObserved
				? " · Spelare lämnade planen under utbildningstimeout"
				: "";
			return `${time} · ${change}${keeper}${education}`;
		}
		default:
			return `${time} · ${clockEvents[event.type]}`;
	}
}

export function handballView(
	state: HandballSession,
	proposedRosterSize: number,
	proposedProfileId: unknown,
) {
	const profile = getHandballProfile(state.profileId);
	const ready = state.phase === "ready";
	const active = state.phase === "active-half";
	const finished = state.phase === "complete" || state.phase === "incomplete";
	const rosterPending =
		ready &&
		(proposedRosterSize !== state.players.length ||
			proposedProfileId !== state.profileId);
	const running = state.clock === "running";
	const due = profile.educationTimeoutDueSeconds[state.half - 1];
	const report = handballReport(state);
	let latestSubstitution:
		| Extract<HandballSession["events"][number], { type: "substitution" }>
		| undefined;
	for (let index = state.events.length - 1; index >= 0; index--) {
		const event = state.events[index];
		if (event?.type === "substitution") {
			latestSubstitution = event;
			break;
		}
	}
	const status = state.recoveryPending
		? "Synka med tidtagaren efter avbrott"
		: ready
			? "Redo"
			: state.phase === "complete"
				? "Matchen är avslutad"
				: state.phase === "incomplete"
					? "Matchen är ofullständig"
					: state.phase === "half-pause"
						? "Halvtid"
						: state.clock === "education-timeout"
							? "Utbildningstimeout"
							: running
								? "Officiell klocka pågår"
								: "Officiell klocka stoppad";
	return {
		primaryClockAction: state.recoveryPending
			? "sync"
			: finished
				? "report"
				: active
					? running
						? "observe"
						: "resume"
					: "start",
		recoveryPending: state.recoveryPending,
		startLabel: ready ? "Starta matchen" : "Starta nästa halvlek",
		clockProgress: { value: state.elapsedSeconds, max: profile.periodSeconds },
		half: `${state.half} / ${profile.periods}`,
		elapsed: duration(state.elapsedSeconds),
		remaining: duration(profile.periodSeconds - state.elapsedSeconds),
		status,
		goalkeeperLabel: goalkeeperLabel(state.goalkeeper),
		rosterPending,
		canSetup: ready,
		canEdit: !state.recoveryPending && !finished && !rosterPending,
		canStart:
			!state.recoveryPending &&
			((ready &&
				!rosterPending &&
				state.lineup.length >= profile.minStartingPlayers &&
				hasObservedStartingKeeper(profile, state.goalkeeper)) ||
				state.phase === "half-pause"),
		canObserve: active && !state.recoveryPending,
		canStop: active && running && !state.recoveryPending,
		canResume: active && !running && !state.recoveryPending,
		canEducation:
			profile.educationTimeout !== "none" &&
			active &&
			!state.recoveryPending &&
			state.clock !== "education-timeout",
		canAbandon: active || state.phase === "half-pause",
		educationDue:
			active &&
			!state.recoveryPending &&
			due !== undefined &&
			(state.half - 1) * profile.periodSeconds + state.elapsedSeconds >= due &&
			!state.events.some(
				(event) =>
					event.half === state.half && event.type === "education-timeout",
			),
		reportPhase: rosterPending
			? "Bekräfta matchprofil och trupp"
			: {
					ready: "Ej startad",
					"active-half": "Pågående match",
					"half-pause": "Halvtid",
					complete: "Avslutad match",
					incomplete: "Ofullständig match",
				}[report.phase],
		reportQuality: report.recoveryPending
			? "Väntar på synk efter avbrott"
			: report.measuredSeconds === 0
				? report.participationQuality === "partial"
					? "Ingen mätt tid (ofullständig mätning)"
					: "Ingen mätt tid"
				: report.participationQuality === "partial"
					? "Delvis mätt"
					: "Mätta intervall",
		nominalTime: rosterPending ? "—" : duration(report.nominalSeconds),
		playersWithTime: rosterPending
			? "—"
			: `${report.playersWithTime}/${report.players.length}`,
		spread:
			report.spreadSeconds === undefined ? "—" : duration(report.spreadSeconds),
		substitutionCount: report.substitutionCount,
		substitutionAssessments: report.substitutionAssessments,
		otherLineupChanges: report.otherLineupChanges,
		educationTimeouts: report.educationTimeouts,
		educationDepartureEvents: report.educationDepartureEvents,
		measured: duration(report.measuredSeconds),
		partial: report.participationQuality === "partial",
		unknownGoalkeeper: duration(report.unknownGoalkeeperSeconds),
		players: rosterPending
			? []
			: report.players.map((player) => ({
					id: player.id,
					played: duration(player.playedSeconds),
					rest: duration(player.restSeconds),
					goalkeeper: duration(player.goalkeeperSeconds),
				})),
		latestSubstitution:
			latestSubstitution === undefined
				? undefined
				: {
						half: latestSubstitution.half,
						elapsed: duration(latestSubstitution.elapsedSeconds),
						outgoing: latestSubstitution.outgoing,
						incoming: latestSubstitution.incoming,
						assessment: assessmentLabel(
							latestSubstitution.substitutionAssessment,
							profile.substitutions === "exit-order",
						),
						deviation:
							latestSubstitution.substitutionAssessment === "deviation",
					},
		events: state.events.map((event) =>
			eventLabel(event, profile.substitutions === "exit-order"),
		),
	};
}
