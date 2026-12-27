import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "node",
		include: ["tests/**/*.test.ts"],
		coverage: {
			provider: "v8",
			// Unit tests own the logic and storage modules. The DOM wiring in
			// src/ui/{match,roster}.ts and the football page entrypoints is covered
			// by the e2e suite. These exact eight files were outside unit coverage
			// before #260 moved them. Only explicit browser-tested entrypoints are excluded; no sport logic.
			include: [
				"src/core/**/*.ts",
				"src/sports/**/*.ts",
				"src/application/identity/**/*.ts",
				"src/application/facts/**/*.ts",
				"src/adapters/device/matchRecords.ts",
				"src/shared/recoveryScope.ts",
				"src/shared/recoveryStorage.ts",
				"src/shared/browserRecovery.ts",
				"src/ui/draftStorage.ts",
				"src/ui/sessionStorage.ts",
			],
			exclude: [
				"src/sports/football/entrypoints/setup.ts",
				"src/sports/football/entrypoints/match.ts",
				"src/sports/football/entrypoints/report.ts",
				"src/sports/football/entrypoints/statistics.ts",
				"src/sports/football/entrypoints/seasonReport.ts",
				"src/sports/football/entrypoints/playerNotes.ts",
				"src/sports/football/entrypoints/about.ts",
				"src/sports/football/entrypoints/data.ts",
				// Basketball DOM wiring is verified by its independent phone/tablet browser suite.
				"src/sports/basketball/entrypoint.ts",
				// Handball DOM wiring is verified by its independent phone/tablet browser suite.
				"src/sports/handball/entrypoint.ts",
			],
			reporter: ["text", "html"],
			thresholds: {
				statements: 90,
				branches: 85,
				functions: 100,
				lines: 95,
			},
		},
	},
});
