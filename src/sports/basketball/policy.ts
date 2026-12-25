/**
 * National Easy Basket default for Orange U11, corroborated for Skåne.
 * A local competition may set another duration; selecting this profile
 * does not verify the rules of an individual match.
 */
export const EASY_BASKET_ORANGE_U11 = {
	id: "basketball.easy-basket-orange-u11.v1",
	season: "2026–27",
	scope: "Orange U11, national default corroborated for Skåne",
	onCourt: 4,
	periods: 8,
	periodSeconds: 240,
	clock: "running",
	substitutions: "period-pause",
	teamTimeouts: 0,
	publicResults: false,
	sources: {
		easyBasketRules: {
			url: "https://www.basket.se/wp-content/uploads/2025/04/Easy-Basket-regler-2025-04-11.pdf#page=1",
			publishedAt: "2025-04-11",
			applicability: "Orange U11 column",
		},
		skaneEasyBasket: {
			url: "https://www.basket.se/skanes/vad-ar-easy-basket/",
			checkedAt: "2026-12-25",
			applicability: "Orange U11 in Skåne",
			limitation:
				"Linked 2024 rules PDF omits Orange; verify local event rules.",
		},
		competitionRules: {
			url: "https://www.basket.se/wp-content/uploads/2026/09/SBBF-Tavlingsbestammelser-2026-2027_260923.pdf#page=7",
			applicability: "2026–27, §5 Speltid: locally specified match durations",
		},
		easyBasketProvisions: {
			url: "https://www.basket.se/wp-content/uploads/2025/04/Bestammelser-for-tavlingsverksamhet-Easy-Basket-2025-04-11.pdf#page=6",
			publishedAt: "2025-04-11",
			applicability: "Easy Basket participation and development",
		},
	},
} as const;

/** Assess only the observed phase, not whether an event may be recorded. */
export function assessBasketballSubstitution(
	phase: "period-pause" | "active-period" | "unknown",
): "rule-matched" | "deviation" | "unassessed" {
	if (phase === EASY_BASKET_ORANGE_U11.substitutions) return "rule-matched";
	if (phase === "active-period") return "deviation";
	return "unassessed";
}
