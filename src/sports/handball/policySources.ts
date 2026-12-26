/** Document metadata owned by the handball policy catalogue. */
export const HANDBALL_POLICY_SOURCES = Object.freeze({
	hfSyd: Object.freeze({
		id: "hf-syd-series-2026-27",
		checked: "2026-12-26",
		url: "https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027/information-seriespel",
	} as const),
	tbbu: Object.freeze({
		id: "shf-tbbu-2026-27",
		checked: "2026-12-26",
		url: "https://svenskhandboll.se/download/18.6db80a0119f17bc9b1e33482/1782936005569/2026-07-01%20TBBU%202026-2027%2C%20inklusive%20bilagor.pdf",
	} as const),
	attackingBackground: Object.freeze({
		id: "ihf-handball-at-school",
		checked: "2026-12-26",
		url: "https://www.ihf.info/sites/default/files/2021-06/H%40SBooklet_1.pdf#page=14",
		section: "4.1, pp. 13–14",
	} as const),
	playingRules: Object.freeze({
		id: "shf-playing-rules-2025-dec",
		checked: "2026-12-26",
		url: "https://svenskhandboll.se/download/18.6a7c26cc19b2be02af720577/1766047323416/Handbollens_Spelregler_2025%20ny%20dec.pdf",
	} as const),
} as const);

/** Tooling-only evidence; lazily construct so browser builds omit unused metadata. */
export function handballSourceDocuments() {
	const indexEvidence = {
		kind: "index",
		edition: { kind: "undated", label: null },
		publicationDate: null,
		effectiveSeason: null,
		checkedAt: "2026-12-26",
		authorityIndexId: null,
	} as const;
	const hfSydIndex = {
		...indexEvidence,
		id: "handball.hf-syd.series-index.2026-27",
		lineageId: "handball.hf-syd.series-index",
		publisher: "Handbollförbundet Syd",
		url: "https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027",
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
	const { hfSyd, tbbu, playingRules, attackingBackground } =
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
			edition: { kind: "identified", label: "December 2025" },
			effectiveSeason: null,
			checkedAt: playingRules.checked,
			authorityIndexId: playingRulesIndex.id,
		},
	] as const;
}
