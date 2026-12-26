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

// National match mechanics common to the Easy Basket columns, not a local event guarantee.
const easyBasketDefaults = {
	season: "2026–27",
	periodSeconds: 240,
	clock: "running",
	substitutions: "period-pause",
	teamTimeouts: 0,
	publicResults: false,
} as const;

/**
 * National Easy Basket default for Orange U11, corroborated for Skåne.
 * A local competition may set another duration; selecting this profile
 * does not verify the rules of an individual match.
 */
export const EASY_BASKET_ORANGE_U11 = Object.freeze({
	...easyBasketDefaults,
	id: "basketball.easy-basket-orange-u11.v1",
	scope: "Orange U11, national default corroborated for Skåne",
	onCourt: 4,
	periods: 8,
	sources: Object.freeze({
		easyBasketRules: Object.freeze({
			...nationalRules,
			applicability: "Orange U11 column",
		} as const),
		skaneEasyBasket: Object.freeze({
			url: skaneEasyBasketUrl,
			checkedAt: "2026-12-25",
			applicability: "Orange U11 in Skåne",
			limitation:
				"Linked 2024 rules PDF omits Orange; verify local event rules.",
		} as const),
		competitionRules,
		easyBasketProvisions,
	}),
} as const);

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

const blueDefaults = { ...easyBasketDefaults, periods: 6 } as const;

/** The current engine supports only these reviewed running-clock national defaults. */
export const BASKETBALL_PROFILES = Object.freeze([
	Object.freeze({
		...blueDefaults,
		id: "basketball.easy-basket-blue-u8-u9.v1",
		scope: "Blue U8–U9, national default; verify local event rules",
		onCourt: 3,
		sources: nationalSources("Blue U8–U9 column", "3 mot 3 (U8-U9)"),
	} as const),
	Object.freeze({
		...blueDefaults,
		id: "basketball.easy-basket-blue-u10.v1",
		scope: "Blue U10, national default; Skåne Cup states 3 against 3 instead",
		onCourt: 4,
		sources: Object.freeze({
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
		}),
	} as const),
	EASY_BASKET_ORANGE_U11,
	Object.freeze({
		...easyBasketDefaults,
		id: "basketball.easy-basket-purple-u12.v1",
		scope: "Purple U12, national default; verify local event rules",
		onCourt: 4,
		periods: 8,
		sources: nationalSources("Purple U12 column", "Spelas på fullstor plan"),
	} as const),
] as const);

export type BasketballProfile = (typeof BASKETBALL_PROFILES)[number];
export type BasketballProfileId = BasketballProfile["id"];

/** Never silently substitute the default for an unsupported explicit selection. */
export function basketballProfile(id: unknown): BasketballProfile {
	const profile = BASKETBALL_PROFILES.find((candidate) => candidate.id === id);
	if (!profile) throw new Error("Unsupported basketball profile");
	return profile;
}

/** Assess only the observed phase, not whether an event may be recorded. */
export function assessBasketballSubstitution(
	phase: "period-pause" | "active-period" | "unknown",
	profileId: BasketballProfileId,
): "rule-matched" | "deviation" | "unassessed" {
	const profile = basketballProfile(profileId);
	if (phase === profile.substitutions) return "rule-matched";
	if (phase === "active-period") return "deviation";
	return "unassessed";
}
