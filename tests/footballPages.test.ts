import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("football build routes", () => {
	it("owns all legacy entry files without adding an unreleased sport", async () => {
		expect(existsSync("src/sports/football/pages.ts")).toBe(true);
		const { FOOTBALL_BUILD_INPUTS } = await import(
			"../src/sports/football/pages.js"
		);
		expect(FOOTBALL_BUILD_INPUTS).toEqual({
			main: "index.html",
			match: "match/index.html",
			report: "report/index.html",
			statistics: "statistics/index.html",
			"statistics/sasongsrapport": "statistics/sasongsrapport/index.html",
			"statistics/anteckningar": "statistics/anteckningar/index.html",
			about: "about/index.html",
			data: "data/index.html",
		});
		expect(Object.values(FOOTBALL_BUILD_INPUTS).every(existsSync)).toBe(true);
	});

	it("preserves the ordered legacy service-worker precache routes", async () => {
		expect(existsSync("src/sports/football/pages.ts")).toBe(true);
		const { FOOTBALL_PRECACHE_PATHS } = await import(
			"../src/sports/football/pages.js"
		);
		expect(FOOTBALL_PRECACHE_PATHS).toEqual([
			".",
			"index.html",
			"match/",
			"match/index.html",
			"report/",
			"report/index.html",
			"statistics/",
			"statistics/index.html",
			"statistics/sasongsrapport/",
			"statistics/sasongsrapport/index.html",
			"statistics/anteckningar/",
			"statistics/anteckningar/index.html",
			"about/",
			"about/index.html",
			"data/",
			"data/index.html",
			"manifest.webmanifest",
		]);
	});
});
