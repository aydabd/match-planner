const rulesCheckedAt = "2026-12-30";
const nationalRules = {
	kind: "rule",
	checkedAt: rulesCheckedAt,
	url: "https://www.basket.se/wp-content/uploads/2025/04/Easy-Basket-regler-2025-04-11.pdf#page=1",
	publishedAt: "2025-04-11",
	defenceQuotation: "Zonpress eller zonförsvar är INTE tillåtet",
	equipment: "Bollstorlek 5",
	opening: "Inledande uppkast",
} as const;
const internalScorekeeping =
	"Resultat får protokollföras internt endast för nivåindelning, inte visas på resultattavla. Inga tabeller.";
const skaneEasyBasketUrl = "https://www.basket.se/skanes/vad-ar-easy-basket/";
export const COMPETITION_RULES_SECTION = "§5 Speltid";
const competitionRules = Object.freeze({
	kind: "rule",
	checkedAt: rulesCheckedAt,
	url: "https://www.basket.se/wp-content/uploads/2026/09/SBBF-Tavlingsbestammelser-2026-2027_260923.pdf#page=7",
	applicability: `2026–27, ${COMPETITION_RULES_SECTION}: locally specified match durations`,
} as const);
const easyBasketProvisions = Object.freeze({
	url: "https://www.basket.se/wp-content/uploads/2025/04/Bestammelser-for-tavlingsverksamhet-Easy-Basket-2025-04-11.pdf",
	publishedAt: "2025-04-11",
	checkedAt: rulesCheckedAt,
	claims: Object.freeze([
		Object.freeze({
			kind: "rule",
			title: "SBBF – Tävlingsbestämmelser för Easy Basket",
			scope: "Easy Basket-turneringar och tävlingsarrangemang som innebär resa",
			section: "Sida 4 – Arrangerande av tävlingsverksamhet",
			summary:
				"Inga slutspel eller utsedda vinnare. Alla lag får ett förutbestämt antal matcher.",
		} as const),
		Object.freeze({
			kind: "recommendation",
			title: "SBBF – RF:s utvecklingsanvisningar för barn",
			scope: "Tränarstöd utifrån RF:s anvisningar för arrangörer",
			section: "Sida 5 – RF:s anvisningar",
			summary:
				"Ge alla möjlighet att delta så mycket som möjligt utifrån utvecklingsnivå. RF:s anvisningar styr sanktionering av tävlingar, inte ett numeriskt speltidskrav för tränaren.",
		} as const),
	]),
} as const);

export const ORANGE_U11_SOURCES = Object.freeze({
	easyBasketRules: Object.freeze({
		...nationalRules,
		applicability: "Orange U11 column",
		quotation:
			"Spelas INTE på fullstor plan utan på tvären alt. i en mindre hall",
		courtFormat: "reduced",
		scorekeeping: internalScorekeeping,
	} as const),
	skaneEasyBasket: Object.freeze({
		url: skaneEasyBasketUrl,
		kind: "description",
		checkedAt: rulesCheckedAt,
		applicability: "Orange U11 in Skåne",
		limitation:
			"Odaterad lokal översikt. Den länkade regelbilagan från 2024 saknar Orange. Kontrollera arrangörens aktuella regler.",
	} as const),
	competitionRules,
	easyBasketProvisions,
});

const blueCourt = {
	courtFormat: "transverse",
	courtQuotation: "På tvären, dvs. sidlinje till sidlinje",
	equipment: "Bollstorlek 4 eller 5",
	opening: "Lottning före matchstart, inget uppkast",
	scorekeeping:
		"Inga poäng räknas eller visas på resultattavla. Inga tabeller.",
} as const;

function nationalSources<
	T extends {
		courtFormat: "transverse" | "full";
		equipment?: string;
		opening?: string;
		scorekeeping: string;
	},
>(applicability: string, quotation: string, court: T) {
	return Object.freeze({
		easyBasketRules: Object.freeze({
			...nationalRules,
			applicability,
			quotation,
			...court,
			equipment: court.equipment ?? nationalRules.equipment,
			opening: court.opening ?? nationalRules.opening,
		}),
		competitionRules,
		easyBasketProvisions,
	});
}

export const BLUE_U8_U9_SOURCES = nationalSources(
	"Blue U8–U9 column",
	"3 mot 3 (U8-U9)",
	blueCourt,
);

export const BLUE_U10_SOURCES = Object.freeze({
	...nationalSources(
		"Blue U10 column; local applicability differs",
		"4 mot 4 (U10)",
		blueCourt,
	),
	skaneEasyBasket: Object.freeze({
		url: skaneEasyBasketUrl,
		kind: "description",
		checkedAt: rulesCheckedAt,
		applicability: "Skåne Blue U10 Cup local player count differs",
		quotation: "3 mot 3",
		limitation:
			"Odaterad lokal översikt. Kontrollera arrangörens aktuella regler.",
	} as const),
});

export const PURPLE_U12_SOURCES = nationalSources(
	"Purple U12 column",
	"Spelas på fullstor plan",
	{ courtFormat: "full", scorekeeping: internalScorekeeping } as const,
);

export function basketballSourceDocuments() {
	// Publisher index relationship is not proof of local match applicability.
	const nationalIndex = {
		id: "basketball.sbbf.rules-index",
		lineageId: "basketball.sbbf.rules-index",
		kind: "index",
		publisher: "Svenska Basketbollförbundet",
		url: "https://www.basket.se/aktiva/tavlingsinformation/regler-och-bestammelser/",
		edition: { kind: "undated", label: null },
		publicationDate: null,
		effectiveSeason: null,
		checkedAt: rulesCheckedAt,
		authorityIndexId: null,
	} as const;
	const nationalDocument = {
		kind: "document",
		publisher: nationalIndex.publisher,
		publicationDate: null,
		checkedAt: nationalIndex.checkedAt,
		authorityIndexId: nationalIndex.id,
	} as const;

	// These are document facts; legacy citation fields above remain untouched.
	// A filename date is an opaque reference identifier unless independently established.
	return {
		nationalIndex,
		nationalRules: {
			...nationalDocument,
			id: "basketball.sbbf.easy-basket-rules.2025-04-11",
			lineageId: "basketball.sbbf.easy-basket-rules",
			url: nationalRules.url,
			edition: { kind: "identified", label: nationalRules.publishedAt },
			effectiveSeason: null,
		},
		competitionRules: {
			...nationalDocument,
			id: "basketball.sbbf.competition-rules.2026-27.260923",
			lineageId: "basketball.sbbf.competition-rules",
			url: competitionRules.url,
			edition: { kind: "identified", label: "2026–27" },
			effectiveSeason: "2026–27",
		},
		easyBasketProvisions: {
			...nationalDocument,
			id: "basketball.sbbf.easy-basket-provisions.2025-04-11",
			lineageId: "basketball.sbbf.easy-basket-provisions",
			url: easyBasketProvisions.url,
			edition: { kind: "unverified", label: null },
			effectiveSeason: null,
		},
		skaneOverview: {
			id: "basketball.skane.easy-basket-overview.undated",
			lineageId: "basketball.skane.easy-basket-overview",
			kind: "document",
			publisher: "Skånes Basketbollförbund",
			url: skaneEasyBasketUrl,
			edition: { kind: "undated", label: null },
			publicationDate: null,
			effectiveSeason: null,
			checkedAt: rulesCheckedAt,
			authorityIndexId: null,
		},
	} as const;
}

const checkedAt = "2026-12-27";
function coachEvidenceDocument(
	id: string,
	publisher: string,
	url: string,
	publicationDate: string | null,
) {
	return {
		id,
		lineageId: id,
		kind: "document",
		publisher,
		url,
		edition: { kind: "undated", label: null },
		publicationDate,
		effectiveSeason: null,
		checkedAt,
		authorityIndexId: null,
	} as const;
}

export const BASKETBALL_COACH_EVIDENCE = [
	{
		document: {
			...coachEvidenceDocument(
				"basketball.sbbf.match-development",
				"Svenska Basketbollförbundet",
				"https://www.basket.se/aktiva/tranare/matchen-som-utvecklingsmiljo/",
				null,
			),
			checkedAt: rulesCheckedAt,
		},
		kind: "recommendation",
		group: "sweden",
		section: "Få avbytare och mycket speltid per individ; U7–U12",
		title: "Matchen som utvecklingsmiljö",
		scope: "Barn och ungdomar",
		summary:
			"Ge alla mycket speltid, prioritera utveckling och reflektion. För U7–U12: inga fasta positioner eller roller. Uppmuntra flera idrotter upp till 15–16 års ålder.",
	},
	{
		document: coachEvidenceDocument(
			"basketball.sbbf.u8-u14-evaluation.2026",
			"Svenska Basketbollförbundet",
			"https://www.basket.se/nyheter/utvardering-regler-och-spelformer-for-u8-u14/",
			"2026-10-14",
		),
		kind: "background",
		group: "sweden",
		section: null,
		title: "Utvärdering av U8–U14",
		scope: "Barn och ungdomar U8–U14",
		summary:
			"228 enkätsvar och dialog med 34 föreningar. Många upplevde ökad delaktighet; speltid och stora spelargrupper i U13 var fortsatt utmaningar. Ingen kontrollstudie.",
	},
	{
		document: coachEvidenceDocument(
			"basketball.usab.youth-guidelines",
			"USA Basketball och NBA",
			"https://youthguidelines.nba.com/",
			null,
		),
		kind: "recommendation",
		group: "international",
		section: "Sports Specialization; Rules and Standards Charts",
		title: "USA – Youth Basketball Guidelines",
		scope: "Barn och ungdomar i USA",
		summary:
			"Uppmuntrar rättvis speltid och varierad idrott; vänta med specialisering till minst 14 års ålder.",
	},
	{
		document: coachEvidenceDocument(
			"basketball.australia.coach-education.2026",
			"Basketball Australia",
			"https://www.play.aus.basketball/news/4514405/your-next-learning-step-recommended-learning-pathways-for-every-coach",
			"2026-06-09",
		),
		kind: "recommendation",
		group: "international",
		section: "Participation Coach",
		title: "Australien – tränarutbildning",
		scope: "Barn och ungdomar · internationellt tränarstöd",
		summary:
			"Fokusera på spelglädje, trygghet och deltagande i tränarens utveckling.",
	},
	{
		document: coachEvidenceDocument(
			"basketball.kinesiology.small-sided-games.2021",
			"Kinesiology",
			"https://hrcak.srce.hr/file/371682",
			"2021-03-30",
		),
		kind: "background",
		group: "international",
		section: null,
		title: "Studie om smålagsspel (2021)",
		scope: "U16-flickor",
		research: true,
		summary:
			"I en studie av tio U16-flickor från samma lag gav mindre lag fler tekniska och taktiska aktioner per minut. Långsiktig effekt är inte fastställd.",
	},
] as const;

const district2026 = {
	publisher: "Småland–Blekinge BDF",
	edition: { kind: "identified", label: "2026–27" },
	effectiveSeason: "2026–27",
	publicationDate: null,
	checkedAt: "2026-12-29",
	authorityIndexId: null,
	kind: "document",
} as const;
export const STANDARD_SENIOR_SOURCES = Object.freeze({
	districtTimings: {
		document: {
			...district2026,
			id: "basketball.smaland-blekinge.senior-timings.2026-27",
			lineageId: "basketball.smaland-blekinge.senior-timings",
			url: "https://www.basket.se/smaland-blekinge/tavling/tavlingsadministration-2/matchtider/",
		},
		title: "Småland–Blekinge BDF – Antal spelare och matchtider",
		applicability: "District-arranged senior series 2026–27",
		section: "ANTAL SPELARE; MATCHTIDER; OAVGJORT RESULTAT",
		quotations: [
			"5 mot 5",
			"maximalt 12 spelare",
			"4 perioder om 10 minuter",
			"halvtidsvila mellan perioderna 2 och 3 på 15 minuter",
			"förlängningsperioder om 5 minuter",
		],
	},
	districtProvisions: {
		document: {
			...district2026,
			id: "basketball.smaland-blekinge.competition-rules.2026-27",
			lineageId: "basketball.smaland-blekinge.competition-rules",
			url: "https://www.basket.se/smaland-blekinge/wp-content/uploads/sites/8/2026/04/Tavlingsbestammelser-sasongen-2026-27.pdf",
		},
		title: "Småland–Blekinge BDF – Tävlingsbestämmelser 2026/27",
		applicability: "District senior women/men series, Divisions 2/3",
		section: "Page 1, SENIORSERIERNA SÄSONGEN 2026/27",
		quotations: [
			"ingen åtskillnad görs av eventuell Division 2 respektive Division 3",
		],
	},
	fibaRules: {
		document: {
			id: "basketball.fiba.official-rules.2026-v1-1",
			lineageId: "basketball.fiba.official-rules",
			kind: "document",
			publisher: "FIBA",
			url: "https://assets.fiba.basketball/image/upload/documents-corporate-fiba-official-rules-2026-v1-1.pdf",
			edition: { kind: "identified", label: "2026 v1.1" },
			publicationDate: null,
			effectiveSeason: null,
			checkedAt: rulesCheckedAt,
			authorityIndexId: null,
		},
		title: "FIBA – Official Basketball Rules 2026 v1.1",
		applicability:
			"Standard match format, clock and substitution observation; time-out rules reference only",
		coachReference:
			"Lagtimeouter enligt FIBA artikel 18: per lag 1 minut, högst 2 i första halvlek, 3 i andra (högst 2 under sista två minuterna av fjärde perioden) och 1 per förlängning. Oanvända timeouter flyttas inte vidare. Kontrollera lokala bestämmelser; appen mäter inte timeouter. En stoppad klocka räcker inte för ett tillåtet byte; bekräfta den faktiska bytesmöjligheten enligt artikel 19.",
		section: "Articles 4, 8, 9, 18, 19, 45, 50. Effective 1 October 2026.",
		quotations: [
			"the game clock is stopped",
			"A substitution opportunity ends when the ball is at the disposal of a player",
		],
	},
} as const);

export const STANDARD_FIBA_SOURCES = Object.freeze({
	fibaRules: STANDARD_SENIOR_SOURCES.fibaRules,
	competitionRules: {
		document: basketballSourceDocuments().competitionRules,
		title: "SBBF – Tävlingsbestämmelser 2026/27",
		applicability:
			"Kontrollera tävlingens aktuella bestämmelser; lokala matchtider kan avvika.",
		section: COMPETITION_RULES_SECTION,
		quotations: [],
		coachReference:
			"Kontrollera lokala matchtider och tävlingsvillkor innan du bekräftar profilen.",
	},
} as const);
