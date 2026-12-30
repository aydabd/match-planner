import { describe, expect, it } from "vitest";
import {
	assessBasketballSubstitution,
	BASKETBALL_PROFILES,
	EASY_BASKET_ORANGE_U11,
} from "../../src/sports/basketball/policy.js";
import {
	BLUE_U8_U9_SOURCES,
	BLUE_U10_SOURCES,
	basketballSourceDocuments,
	ORANGE_U11_SOURCES,
	PURPLE_U12_SOURCES,
} from "../../src/sports/basketball/policySources.js";

describe("Swedish Easy Basket Orange U11 policy", () => {
	it("has the exact national defaults, without a playtime threshold", () => {
		const { sources, ...profile } = EASY_BASKET_ORANGE_U11;
		expect(profile).toEqual({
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
		});
		expect(profile.periods * profile.periodSeconds).toBe(32 * 60);
		expect(Object.values(sources).map((source) => source.url)).toEqual([
			"https://www.basket.se/wp-content/uploads/2025/04/Easy-Basket-regler-2025-04-11.pdf#page=1",
			"https://www.basket.se/skanes/vad-ar-easy-basket/",
			"https://www.basket.se/wp-content/uploads/2026/09/SBBF-Tavlingsbestammelser-2026-2027_260923.pdf#page=7",
			"https://www.basket.se/wp-content/uploads/2025/04/Bestammelser-for-tavlingsverksamhet-Easy-Basket-2025-04-11.pdf",
		]);
		expect(sources.easyBasketRules.publishedAt).toBe("2025-04-11");
		expect(sources.skaneEasyBasket.checkedAt).toBe("2026-12-30");
		expect(sources.skaneEasyBasket.limitation).toBe(
			"Odaterad lokal översikt. Den länkade regelbilagan från 2024 saknar Orange. Kontrollera arrangörens aktuella regler.",
		);
		expect(sources.competitionRules.applicability).toBe(
			"2026–27, §5 Speltid: locally specified match durations",
		);
	});

	it("keeps independent evidence catalogue reads separate from the immutable profile", () => {
		const first = basketballSourceDocuments();
		const second = basketballSourceDocuments();
		expect(first).toEqual(second);
		expect(first).not.toBe(second);
		expect(first.nationalRules).not.toBe(second.nationalRules);
		expect(first.nationalRules.authorityIndexId).toBe(first.nationalIndex.id);
		expect(first.nationalRules.url).toBe(
			ORANGE_U11_SOURCES.easyBasketRules.url,
		);
		expect(Object.isFrozen(ORANGE_U11_SOURCES.easyBasketRules)).toBe(true);
	});

	it("assesses substitutions from phase and profile only", () => {
		expect(assessBasketballSubstitution.length).toBe(2);
	});

	it("uses each age's canonical source catalogue without duplicating shared documents", () => {
		const catalogues = [
			BLUE_U8_U9_SOURCES,
			BLUE_U10_SOURCES,
			ORANGE_U11_SOURCES,
			PURPLE_U12_SOURCES,
		] as const;
		for (const [index, profile] of BASKETBALL_PROFILES.entries()) {
			expect(profile.sources).toBe(catalogues[index]);
			expect(profile.sources.competitionRules).toBe(
				ORANGE_U11_SOURCES.competitionRules,
			);
			expect(profile.sources.easyBasketProvisions).toBe(
				ORANGE_U11_SOURCES.easyBasketProvisions,
			);
		}
		expect(BLUE_U10_SOURCES.skaneEasyBasket).not.toBe(
			ORANGE_U11_SOURCES.skaneEasyBasket,
		);
	});

	it.each([
		["period-pause", "rule-matched"],
		["active-period", "deviation"],
		["unknown", "unassessed"],
	] as const)("assesses %s as %s", (phase, expected) => {
		expect(
			assessBasketballSubstitution(
				phase,
				"basketball.easy-basket-orange-u11.v1",
			),
		).toBe(expected);
	});

	it("does not apply an unexpected runtime state as a basketball rule", () => {
		expect(
			assessBasketballSubstitution(
				// @ts-expect-error An external observation can violate the static contract.
				"possession",
				"basketball.easy-basket-orange-u11.v1",
			),
		).toBe("unassessed");
	});
});
