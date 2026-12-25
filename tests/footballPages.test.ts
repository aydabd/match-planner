import { existsSync, readFileSync } from "node:fs";
import { resolveConfig } from "vite";
import { describe, expect, it } from "vitest";

describe("football build routes", () => {
	it.each([
		["index.html", "setup", "src/main.ts"],
		["match/index.html", "match", "src/ui/pages/match.ts"],
		["report/index.html", "report", "src/ui/pages/report.ts"],
		["statistics/index.html", "statistics", "src/ui/pages/statistics.ts"],
		[
			"statistics/sasongsrapport/index.html",
			"seasonReport",
			"src/ui/pages/seasonReport.ts",
		],
		[
			"statistics/anteckningar/index.html",
			"playerNotes",
			"src/ui/pages/playerNotes.ts",
		],
		["about/index.html", "about", "src/ui/pages/about.ts"],
		["data/index.html", "data", "src/ui/pages/data.ts"],
	])("%s loads only its football-owned module", (htmlPath, entry, legacy) => {
		const modulePath = `src/sports/football/entrypoints/${entry}.ts`;
		const html = readFileSync(htmlPath, "utf8");
		const moduleTags = [
			...html.matchAll(/<script\b[^>]*\btype="module"[^>]*>/g),
		];
		expect(moduleTags.map(([tag]) => /\bsrc="([^"]+)"/.exec(tag)?.[1])).toEqual(
			[`/${modulePath}`],
		);
		expect(existsSync(modulePath)).toBe(true);
		expect(existsSync(legacy)).toBe(false);
	});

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

	it("keeps exactly the relocated DOM entrypoints in the browser-test coverage scope", async () => {
		const config = await resolveConfig({ mode: "test" }, "serve");
		expect(config).toMatchObject({
			test: {
				coverage: {
					exclude: [
						"src/sports/football/entrypoints/setup.ts",
						"src/sports/football/entrypoints/match.ts",
						"src/sports/football/entrypoints/report.ts",
						"src/sports/football/entrypoints/statistics.ts",
						"src/sports/football/entrypoints/seasonReport.ts",
						"src/sports/football/entrypoints/playerNotes.ts",
						"src/sports/football/entrypoints/about.ts",
						"src/sports/football/entrypoints/data.ts",
					],
					thresholds: {
						statements: 90,
						branches: 85,
						functions: 100,
						lines: 95,
					},
				},
			},
		});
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
