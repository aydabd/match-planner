const nationalRules = {
	url: "https://www.basket.se/wp-content/uploads/2025/04/Easy-Basket-regler-2025-04-11.pdf#page=1",
	publishedAt: "2025-04-11",
} as const;
const skaneEasyBasketUrl = "https://www.basket.se/skanes/vad-ar-easy-basket/";
const competitionRules = Object.freeze({
	url: "https://www.basket.se/wp-content/uploads/2026/09/SBBF-Tavlingsbestammelser-2026-2027_260923.pdf#page=7",
	applicability: "2026–27, §5 Speltid: locally specified match durations",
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

function nationalSources(applicability: string, quotation: string) {
	return Object.freeze({
		easyBasketRules: Object.freeze({
			...nationalRules,
			checkedAt: "2026-12-26",
			applicability,
			quotation,
		}),
		competitionRules,
		easyBasketProvisions,
	});
}

export const BLUE_U8_U9_SOURCES = nationalSources(
	"Blue U8–U9 column",
	"3 mot 3 (U8-U9)",
);

export const BLUE_U10_SOURCES = Object.freeze({
	...nationalSources(
		"Blue U10 column; local applicability differs",
		"4 mot 4 (U10)",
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
);
