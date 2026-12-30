import { getHandballProfile, type HandballProfile } from "./policy.js";
import {
	emptyGoalKickoffLimitation,
	HANDBALL_COACH_EVIDENCE,
	HANDBALL_POLICY_SOURCES,
} from "./policySources.js";

export function duration(seconds: number) {
	return `${Math.floor(seconds / 60)
		.toString()
		.padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export const olderSubstitutionScope =
	"Bedömningen avser observerad utträdesordning under pågående klocka före slutsignal, inte hela regelverket. Vid stopp och slutsignal bedöms inte bytet.";

export function teamTimeoutNote(profile: HandballProfile) {
	if (profile.teamTimeout === null) return "";
	const timeout = profile.teamTimeout;
	const { perMatch, perHalf, seconds } = timeout;
	const limits =
		"finalMinutes" in timeout
			? ` högst ${timeout.perFinalMinutes} under de sista ${timeout.finalMinutes} minuterna av ordinarie speltid; motståndarlaget måste ha haft bollen mellan två lagtimeouter för samma lag. Ingen lagtimeout i förlängning.`
			: "";
	return `Lagtimeout: högst ${perMatch} per lag och match, ${perHalf} per halvlek, ${seconds / 60} minut vid eget bollinnehav${limits ? ";" : "."}${limits} Frivillig. Lagtimeout mäts inte i appen.`;
}

export function profileAgeLabel(profile: HandballProfile) {
	const { applicability } = profile;
	return "classSpanYears" in applicability && applicability.classSpanYears === 2
		? `${applicability.ageClass} (tvåårig klass)`
		: applicability.ageClass;
}

export function profileRuleSummary(profile: HandballProfile) {
	return profile.substitutions === "exit-order"
		? "Byten enligt seniorregler · Lagtimeout"
		: "Byten vid eget bollinnehav · Utbildningstimeout";
}

type ProfileSourceId =
	| HandballProfile["sources"][keyof HandballProfile["sources"]]["id"]
	| typeof HANDBALL_POLICY_SOURCES.hfSydResults.id;

type ProfileStatus =
	"Vald matchprofil (ej bekräftad)" | "Bekräftad matchprofil";

function profileSources(profile: HandballProfile) {
	const { hfSyd, tbbu, playingRules } = profile.sources;
	const { hfSydResults } = HANDBALL_POLICY_SOURCES;
	const { season, ageClass } = profile.applicability;
	return [
		{
			id: hfSyd.id,
			url: hfSyd.url,
			checkedAt: hfSyd.checked,
			section: hfSyd.section,
			edition: season,
			publisher: "HF Syd",
			title: `Seriespel ${season} · ${ageClass}`,
			category: "rule",
		},
		{
			id: tbbu.id,
			url: tbbu.url,
			checkedAt: tbbu.checked,
			section: Object.values(tbbu.sections).join(", "),
			edition: season,
			publisher: "SHF",
			title: `TBBU ${season}`,
			category: "rule-and-recommendation",
		},
		{
			id: playingRules.id,
			url: playingRules.url,
			checkedAt: playingRules.checked,
			section: playingRules.section,
			edition: playingRules.edition,
			publisher: "SHF",
			title: `Spelregler ${playingRules.edition}`,
			category: "rule",
		},
		...(profile.publicResults
			? []
			: ([
					{
						id: hfSydResults.id,
						url: hfSydResults.url,
						checkedAt: hfSydResults.checked,
						section: hfSydResults.section,
						edition: "Utgåva ej angiven",
						publisher: "HF Syd",
						title: "Resultatrapportering",
						category: "rule",
					},
				] as const)),
	] as const;
}

function profileGuidance(profile: HandballProfile, status: ProfileStatus) {
	const { district, season } = profile.applicability;
	const due = profile.educationTimeoutDueSeconds[0];
	const { hfSyd, tbbu, playingRules } = profile.sources;
	const rule = (text: string, ...sourceIds: ProfileSourceId[]) =>
		({ text, sourceIds, category: "rule" }) as const;
	return {
		profile,
		status,
		title: `${status}: ${district} ${profileAgeLabel(profile)} · Seriespel · Fullstor plan · ${season}`,
		sources: profileSources(profile),
		rules: [
			rule(
				`${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter · högst ${profile.maxRoster} spelare.`,
				hfSyd.id,
				tbbu.id,
			),
			rule(
				profile.substitutions === "exit-order"
					? `Spelarbyten enligt seniorregler: utträde före inträde. Byte kräver inte eget bollinnehav. ${olderSubstitutionScope}`
					: "Byt vid eget bollinnehav, med undantag vid skada. Utträde före inträde; domaren avgör undantag.",
				tbbu.id,
				playingRules.id,
			),
			rule(
				due === undefined
					? `Ingen utbildningstimeout. ${teamTimeoutNote(profile)}`
					: `Utbildningstimeout omkring ${duration(due)} per halvlek, vid nästa naturliga avbrott. Domaren ansvarar; spelarna stannar på planen i 1–2 minuter. Ingen lagtimeout.`,
				hfSyd.id,
				tbbu.id,
				...(due === undefined ? [playingRules.id] : []),
			),
			rule(
				profile.kickoffGoalkeeper === "explicit-empty-allowed"
					? `Reglerna tillåter tomt mål under spel. ${emptyGoalKickoffLimitation}`
					: "Välj målvakt före matchstart.",
				playingRules.id,
				...(profile.kickoffGoalkeeper === "explicit-empty-allowed"
					? [tbbu.id]
					: []),
			),
			rule(
				profile.publicResults
					? "Resultat får visas enligt förbundets bestämmelser; appen publicerar inga resultat."
					: "HF Syd: Resultat registreras inte och visas inte i hallen. Nationellt visas inte resultat eller tabeller på webbplatser eller i skrivna dokument.",
				tbbu.id,
				...(profile.publicResults
					? []
					: [HANDBALL_POLICY_SOURCES.hfSydResults.id]),
			),
		],
		recommendation: {
			category: "recommendation",
			sourceIds: [tbbu.id],
			text:
				profile.participationRecommendation ===
				"equal-opportunities-and-playing-time"
					? "Ge alla lika mycket speltid och goda upplevelser."
					: profile.participationRecommendation === "position-development"
						? "Låt spelarna utvecklas i flera olika positioner, minst två i både anfall och försvar."
						: "Ge spelarna möjlighet till individuella utvecklingsmål och brett deltagande. Stöd egna beslut i spel och träning.",
		},
	} as const;
}

export function handballPolicyGuidance(
	selectedId: unknown,
	confirmedId: unknown,
) {
	const selected =
		selectedId === undefined ? undefined : getHandballProfile(selectedId);
	const confirmed =
		confirmedId === undefined ? undefined : getHandballProfile(confirmedId);
	const profiles = [];
	if (selected && selected.id !== confirmed?.id)
		profiles.push(profileGuidance(selected, "Vald matchprofil (ej bekräftad)"));
	if (confirmed)
		profiles.push(profileGuidance(confirmed, "Bekräftad matchprofil"));
	const general = HANDBALL_COACH_EVIDENCE.map((entry) => {
		const { document, kind, title, section, summary, limitation, scope } =
			entry;
		const edition = document.edition.label ?? "Utgåva ej angiven";
		return {
			source: document,
			kind: "studyDesign" in entry ? "research" : kind,
			title,
			section,
			summary,
			limitations: limitation,
			scope,
			editionLabel: document.publicationDate
				? `${edition} · Publicerad ${document.publicationDate}`
				: edition,
		} as const;
	});
	return {
		general,
		profiles,
		purpose:
			"Planera matchen, följ spelarnas deltagande och låt tränaren fatta beslut. Använd observerade händelser för att reflektera över möjligheter, speltid och nästa steg. Anpassa till lagets ålder, nivå och mål; kontrollera alltid tävlingens aktuella regler.",
		measurement: [
			"Registrerad officiell tid och observerade händelser räknas i rapporten. Uppskattad klocka och frivilliga bytespåminnelser är stöd, inte domarbeslut.",
			"Ofullständig tid redovisas separat. Rapporten mäter inte alla regler, positioner, utveckling eller långsiktigt deltagande.",
		],
	} as const;
}
