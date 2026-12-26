const nationalRules = {
	url: "https://www.basket.se/wp-content/uploads/2025/04/Easy-Basket-regler-2025-04-11.pdf#page=1",
	publishedAt: "2025-04-11",
	defenceQuotation: "Zonpress eller zonförsvar är INTE tillåtet",
} as const;
const skaneEasyBasketUrl = "https://www.basket.se/skanes/vad-ar-easy-basket/";
export const COMPETITION_RULES_SECTION = "§5 Speltid";
const competitionRules = Object.freeze({
	url: "https://www.basket.se/wp-content/uploads/2026/09/SBBF-Tavlingsbestammelser-2026-2027_260923.pdf#page=7",
	applicability: `2026–27, ${COMPETITION_RULES_SECTION}: locally specified match durations`,
} as const);
const easyBasketProvisions = Object.freeze({
	url: "https://www.basket.se/wp-content/uploads/2025/04/Bestammelser-for-tavlingsverksamhet-Easy-Basket-2025-04-11.pdf#page=6",
	publishedAt: "2025-04-11",
	applicability: "Easy Basket participation and development",
} as const);

export const ORANGE_U11_SOURCES = Object.freeze({
	easyBasketRules: Object.freeze({
		...nationalRules,
		applicability: "Orange U11 column",
		checkedAt: "2026-12-26",
		quotation:
			"Spelas INTE på fullstor plan utan på tvären alt. i en mindre hall",
		courtFormat: "reduced",
	} as const),
	skaneEasyBasket: Object.freeze({
		url: skaneEasyBasketUrl,
		checkedAt: "2026-12-25",
		applicability: "Orange U11 in Skåne",
		limitation: "Linked 2024 rules PDF omits Orange; verify local event rules.",
	} as const),
	competitionRules,
	easyBasketProvisions,
});

const blueCourt = {
	courtFormat: "transverse",
	courtQuotation: "På tvären, dvs. sidlinje till sidlinje",
} as const;

function nationalSources<T extends { courtFormat: "transverse" | "full" }>(
	applicability: string,
	quotation: string,
	court: T,
) {
	return Object.freeze({
		easyBasketRules: Object.freeze({
			...nationalRules,
			checkedAt: "2026-12-26",
			applicability,
			quotation,
			...court,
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
		checkedAt: "2026-12-26",
		applicability: "Skåne Blue U10 Cup local player count differs",
		quotation: "3 mot 3",
	}),
});

export const PURPLE_U12_SOURCES = nationalSources(
	"Purple U12 column",
	"Spelas på fullstor plan",
	{ courtFormat: "full" } as const,
);

/** Tooling-only source facts; lazily construct so the browser build omits unused metadata. */
export function basketballSourceDocuments() {
	// Publisher index relationship was checked 2026-12-26; it is not proof of local match applicability.
	const nationalIndex = {
		id: "basketball.sbbf.rules-index",
		lineageId: "basketball.sbbf.rules-index",
		kind: "index",
		publisher: "Svenska Basketbollförbundet",
		url: "https://www.basket.se/aktiva/tavlingsinformation/regler-och-bestammelser/",
		edition: { kind: "undated", label: null },
		publicationDate: null,
		effectiveSeason: null,
		checkedAt: "2026-12-26",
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
			checkedAt: "2026-12-26",
			authorityIndexId: null,
		},
	} as const;
}
