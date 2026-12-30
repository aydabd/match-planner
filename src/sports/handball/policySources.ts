const releaseReview = "2026-12-30";

export const emptyGoalKickoffLimitation =
	"Ungdomsseriens tillämpning vid matchstart utan målvakt är ej bedömd; stäm av med domaren och tävlingens bestämmelser.";

/** Document metadata owned by the handball policy catalogue. */
export const HANDBALL_POLICY_SOURCES = Object.freeze({
	hfSyd: Object.freeze({
		id: "hf-syd-series-2026-27",
		checked: releaseReview,
		url: "https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027/information-seriespel",
	} as const),
	tbbu: Object.freeze({
		id: "shf-tbbu-2026-27",
		checked: releaseReview,
		url: "https://svenskhandboll.se/download/18.6db80a0119f17bc9b1e33482/1782936005569/2026-07-01%20TBBU%202026-2027%2C%20inklusive%20bilagor.pdf",
	} as const),
	hfSydResults: Object.freeze({
		id: "hf-syd-results",
		checked: releaseReview,
		url: "https://svenskhandboll.se/hf-syd/tavling/bestammelser/matchprotokoll-och-resultatrapportering-spelad-match",
		section: "Barn U10-U11",
	} as const),
	attackingBackground: Object.freeze({
		id: "ihf-handball-at-school",
		checked: "2026-12-26",
		url: "https://www.ihf.info/sites/default/files/2021-06/H%40SBooklet_1.pdf#page=14",
		section: "4.1, pp. 13–14",
	} as const),
	playingRules: Object.freeze({
		id: "shf-playing-rules-2025-dec",
		edition: "December 2025",
		checked: releaseReview,
		url: "https://svenskhandboll.se/download/18.6a7c26cc19b2be02af720577/1766047323416/Handbollens_Spelregler_2025%20ny%20dec.pdf",
	} as const),
} as const);

const coachEvidenceChecked = "2026-12-28";
function coachDocument(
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
		checkedAt: coachEvidenceChecked,
		authorityIndexId: null,
	} as const;
}

export const HANDBALL_COACH_EVIDENCE = [
	{
		document: coachDocument(
			"handball.shf.youth-policy",
			"Svenska Handbollförbundet",
			"https://svenskhandboll.se/Svenska_Handbollforbundet/policys--riktlinjer/barn--och-ungdomshandboll",
			"2022-11-23",
		),
		scope: "Svensk barn- och ungdomshandboll",
		kind: "recommendation",
		title: "Barn- och ungdomshandboll",
		section: "Barnhandboll och ungdomshandboll",
		summary:
			"Skapa trygghet, glädje och möjligheter att utvecklas. Prioritera individens utveckling och långsiktigt deltagande.",
		limitation: "Rekommendationer, inte en bedömning av enskilda spelare.",
	},
	{
		document: coachDocument(
			"handball.shf.mini-background",
			"Svenska Handbollförbundet",
			"https://svenskhandboll.se/handboll-i-sverige/domare--funktionar/spelregler/spelregler-for-minihandboll",
			"2022-11-24",
		),
		scope: "Minihandboll för barn",
		kind: "background",
		title: "Lärdomar från nordisk minihandboll",
		section: "Bakgrund till förändrade regler",
		summary:
			"SHF beskriver erfarenheter från Danmark och Norge för att öka barns aktivitet och bollkontakt.",
		limitation:
			"Bakgrund från annan spelform, inte regler för den här matchen.",
	},
	{
		document: coachDocument(
			"handball.dk.coach-guidance",
			"DanskHåndbold",
			"https://www.danskhaandbold.dk/traening-forskning/rigtig-sjov-handbold",
			null,
		),
		scope: "Dansk vägledning för barn och unga",
		kind: "recommendation",
		title: "Danmark – Rigtig, sjov håndbold",
		section: "Rigtig, sjov håndbold",
		summary:
			"Ge alla likvärdiga möjligheter; se matchen som lärande och ge utrymme för andra idrotter.",
		limitation: "Dansk vägledning, inte svenska tävlingsregler.",
	},
	{
		document: coachDocument(
			"handball.no.child-guidance",
			"Norges Håndballforbund",
			"https://www.handball.no/regioner/region-ost/utvikling/handballtrening/barnehandball/barnehandballens-retningslinjer/",
			null,
		),
		scope: "Norsk barnhandboll, 6–12 år",
		kind: "recommendation",
		title: "Norge – Barnehåndball",
		section: "På kamp!",
		summary:
			"Låt alla delta, ge ungefär lika mycket speltid och uppmuntra försök och lagkamrater.",
		limitation: "Norsk vägledning för 6–12 år, inte svenska tävlingsregler.",
	},
	{
		document: coachDocument(
			"handball.bentzen.retention.2021",
			"Norwegian School of Sport Sciences",
			"https://nva.sikt.no/registration/0198cc499a45-76e8521f-86e3-489e-9228-867c4321663d",
			null,
		),
		scope: "Norska handbollsspelare i övergången till gymnasiet (15–16 år)",
		studyDesign: "qualitative",
		kind: "background",
		title: "Studie om att sluta med handboll (2021)",
		section: null,
		summary:
			"Intervjuer med tio unga norska spelare som slutade visade att även andra delar av livet hade betydelse.",
		limitation:
			"Kvalitativ studie över två säsonger; visar inte vilka åtgärder som orsakar längre deltagande.",
	},
] as const;

/** Tooling-only evidence; lazily construct so browser builds omit unused metadata. */
export function handballSourceDocuments() {
	const indexEvidence = {
		kind: "index",
		edition: { kind: "undated", label: null },
		publicationDate: null,
		effectiveSeason: null,
		checkedAt: releaseReview,
		authorityIndexId: null,
	} as const;
	const hfSydIndex = {
		...indexEvidence,
		id: "handball.hf-syd.series-index.2026-27",
		lineageId: "handball.hf-syd.series-index",
		publisher: "Handbollförbundet Syd",
		url: "https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027",
	} as const;
	const hfSydRulesIndex = {
		...indexEvidence,
		id: "handball.hf-syd.rules-index",
		lineageId: "handball.hf-syd.rules-index",
		publisher: hfSydIndex.publisher,
		url: "https://svenskhandboll.se/hf-syd/tavling/bestammelser",
	} as const;
	const tbbuIndex = {
		...indexEvidence,
		id: "handball.shf.tbbu-index",
		lineageId: "handball.shf.tbbu-index",
		publisher: "Svenska Handbollförbundet",
		url: "https://svenskhandboll.se/handboll-i-sverige/tavling/tavlingsbestammelser/tavlingsbestammelser-for-barn--ungdom",
	} as const;
	const playingRulesIndex = {
		...indexEvidence,
		id: "handball.shf.playing-rules-index",
		lineageId: "handball.shf.playing-rules-index",
		publisher: tbbuIndex.publisher,
		url: "https://svenskhandboll.se/handboll-i-sverige/domare--funktionar/spelregler",
	} as const;
	const documentEvidence = { kind: "document", publicationDate: null } as const;
	const seasonEdition = {
		edition: { kind: "identified", label: "2026–27" },
		effectiveSeason: "2026–27",
	} as const;
	const { hfSyd, tbbu, playingRules, attackingBackground, hfSydResults } =
		HANDBALL_POLICY_SOURCES;
	return [
		{
			...documentEvidence,
			id: attackingBackground.id,
			lineageId: "handball.ihf.handball-at-school",
			publisher: "International Handball Federation",
			url: attackingBackground.url,
			edition: { kind: "undated", label: null },
			effectiveSeason: null,
			checkedAt: attackingBackground.checked,
			authorityIndexId: null,
		},
		hfSydIndex,
		hfSydRulesIndex,
		tbbuIndex,
		playingRulesIndex,
		{
			...documentEvidence,
			...seasonEdition,
			id: hfSyd.id,
			lineageId: "handball.hf-syd.series-information",
			publisher: hfSydIndex.publisher,
			url: hfSyd.url,
			checkedAt: hfSyd.checked,
			authorityIndexId: hfSydIndex.id,
		},
		{
			...documentEvidence,
			id: hfSydResults.id,
			lineageId: "handball.hf-syd.results",
			publisher: hfSydRulesIndex.publisher,
			url: hfSydResults.url,
			edition: { kind: "undated", label: null },
			publicationDate: "2022-10-04",
			effectiveSeason: null,
			checkedAt: hfSydResults.checked,
			authorityIndexId: hfSydRulesIndex.id,
		},
		{
			...documentEvidence,
			...seasonEdition,
			id: tbbu.id,
			lineageId: "handball.shf.tbbu",
			publisher: tbbuIndex.publisher,
			url: tbbu.url,
			checkedAt: tbbu.checked,
			authorityIndexId: tbbuIndex.id,
		},
		{
			...documentEvidence,
			id: playingRules.id,
			lineageId: "handball.shf.playing-rules",
			publisher: playingRulesIndex.publisher,
			url: playingRules.url,
			edition: { kind: "identified", label: playingRules.edition },
			effectiveSeason: null,
			checkedAt: playingRules.checked,
			authorityIndexId: playingRulesIndex.id,
		},
	] as const;
}
