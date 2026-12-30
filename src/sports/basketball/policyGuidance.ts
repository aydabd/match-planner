import {
	type BasketballProfile,
	type BasketballProfileId,
	basketballProfile,
	STANDARD_BASKETBALL_PROFILES,
	type StandardBasketballProfile,
} from "./policy.js";
import {
	BASKETBALL_COACH_EVIDENCE,
	basketballSourceDocuments,
	COMPETITION_RULES_SECTION,
} from "./policySources.js";

type Source = Readonly<{
	id: string;
	url: string;
	edition: Readonly<{ kind: string; label: string | null }>;
	checkedAt: string;
}>;
type GuidanceEntry = Readonly<{
	kind: "rule" | "recommendation" | "research" | "background" | "description";
	title: string;
	scope: string;
	section: string | null;
	summary: string;
	source: Source;
	group?: "sweden" | "international";
}>;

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

type CompetitionProfile = BasketballProfile | StandardBasketballProfile;

function competitionView(profile: CompetitionProfile) {
	if ("regulationPeriods" in profile) {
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
	const { equipment, opening, scorekeeping } = profile.sources.easyBasketRules;
	return {
		kind: "easy" as const,
		...view,
		equipment,
		opening,
		mechanics: `Rullande klocka · Byten i periodpaus · Lagtimeouter: ${profile.teamTimeouts} · ${profile.publicResults ? "Offentliga resultat" : "Inga offentliga resultat"}. ${scorekeeping} ${view.courtLabel} ${equipment} · ${opening}.`,
	};
}

function generalGuidance(): readonly GuidanceEntry[] {
	return BASKETBALL_COACH_EVIDENCE.map(
		(entry): GuidanceEntry => ({
			kind:
				entry.kind === "recommendation"
					? "recommendation"
					: "research" in entry
						? "research"
						: "background",
			title: entry.title,
			scope: entry.scope,
			section: entry.section,
			summary: entry.summary,
			source: entry.document,
			group: entry.group,
		}),
	);
}

function ruleEntries(profile: CompetitionProfile): readonly GuidanceEntry[] {
	if ("regulationPeriods" in profile) {
		return Object.values(profile.sources).map((source) => ({
			kind: "rule",
			title: source.title,
			scope: source.applicability,
			section: source.section,
			source: source.document,
			summary:
				"coachReference" in source
					? source.coachReference
					: source.quotations.join(" · "),
		}));
	}
	const sources = profile.sources;
	const documents = basketballSourceDocuments();
	const entries: GuidanceEntry[] = [
		{
			kind: sources.easyBasketRules.kind,
			title: "SBBF – Easy Basket-regler",
			scope: sources.easyBasketRules.applicability,
			section: sources.easyBasketRules.applicability,
			source: documents.nationalRules,
			summary: sources.easyBasketRules.defenceQuotation,
		},
		{
			kind: sources.competitionRules.kind,
			title: "SBBF – Tävlingsbestämmelser",
			scope: sources.competitionRules.applicability,
			section: COMPETITION_RULES_SECTION,
			source: documents.competitionRules,
			summary: "Kontrollera lokala matchtider.",
		},
		...sources.easyBasketProvisions.claims.map((claim) => ({
			...claim,
			source: documents.easyBasketProvisions,
		})),
	];
	if ("skaneEasyBasket" in sources) {
		const local = sources.skaneEasyBasket;
		entries.push({
			kind: local.kind,
			title: "Skåne – lokal information",
			scope: local.applicability,
			section: null,
			source: documents.skaneOverview,
			summary:
				"quotation" in local
					? `${local.quotation}. ${local.limitation}`
					: local.limitation,
		});
	}
	return entries;
}

function resolveCompetition(id: unknown): CompetitionProfile | undefined {
	if (id === undefined) return undefined;
	return (
		STANDARD_BASKETBALL_PROFILES.find((profile) => profile.id === id) ??
		basketballProfile(id)
	);
}

function profileGuidance(profile: CompetitionProfile, label: string) {
	return {
		...competitionView(profile),
		label,
		profileId: profile.id,
		season: profile.season,
		entries: ruleEntries(profile),
		limitation:
			"regulationPeriods" in profile
				? "Följ tävlingens regler och registrera tidtagarens klocka och observerade bytesmöjligheter. Appen registrerar inte officiella resultat och bedömer inte lika speltid som regelkrav. Inga särskilda seniorrekommendationer om speltid visas här."
				: "Kontrollera arrangörens aktuella regler. Tränarstöd för barn och ungdomar är rekommendationer, inte ytterligare tävlingskrav.",
	};
}

export function basketballPolicyGuidance(
	context: Readonly<{ selectedId?: unknown; confirmedId?: unknown }>,
) {
	const confirmed = resolveCompetition(context.confirmedId);
	const selected = resolveCompetition(context.selectedId);
	return {
		generalPurpose:
			"För alla åldrar: planera matchen, skapa möjligheter för deltagande och reflektera över vad som faktiskt observerades. Följ arrangörens aktuella regler.",
		observationLimitation:
			"Matchrapporten visar registrerad speltid, vila och byten, inte spelarens skicklighet, motivation, välmående eller efterlevnad av alla regler.",
		general: generalGuidance(),
		confirmed: confirmed && profileGuidance(confirmed, "Bekräftad matchprofil"),
		selected:
			selected && selected.id !== confirmed?.id
				? profileGuidance(
						selected,
						confirmed
							? "Föreslagen matchprofil (inte bekräftad)"
							: "Vald matchprofil (inte bekräftad)",
					)
				: undefined,
	} as const;
}

export type BasketballGuidanceEntry = GuidanceEntry;
export type BasketballProfileGuidance = ReturnType<typeof profileGuidance>;
