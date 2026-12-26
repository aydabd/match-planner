import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	assessBasketballSubstitution,
	EASY_BASKET_ORANGE_U11,
} from "../src/sports/basketball/policy.js";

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
			"https://www.basket.se/wp-content/uploads/2025/04/Bestammelser-for-tavlingsverksamhet-Easy-Basket-2025-04-11.pdf#page=6",
		]);
		expect(sources.easyBasketRules.publishedAt).toBe("2025-04-11");
		expect(sources.skaneEasyBasket.checkedAt).toBe("2026-12-25");
		expect(sources.skaneEasyBasket.limitation).toBe(
			"Linked 2024 rules PDF omits Orange; verify local event rules.",
		);
		expect(sources.competitionRules.applicability).toBe(
			"2026–27, §5 Speltid: locally specified match durations",
		);
	});

	it("has no imports, and assesses no player data or other sport's rules", () => {
		const source = readFileSync(
			new URL("../src/sports/basketball/policy.ts", import.meta.url),
			"utf8",
		);
		expect(source).not.toMatch(/\bimport\b/);
		expect(assessBasketballSubstitution.length).toBe(2);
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
