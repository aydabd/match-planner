import { resolveConfig } from "vite";
import { expect, it } from "vitest";

it("keeps exactly the explicitly browser-tested DOM entrypoints in the browser-test coverage scope", async () => {
	const config = await resolveConfig(
		{ configFile: "vitest.config.ts", mode: "test" },
		"serve",
	);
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
					"src/sports/basketball/entrypoint.ts",
					"src/sports/handball/entrypoint.ts",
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
