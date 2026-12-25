import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOOTBALL_BUILD_INPUTS } from "../src/sports/football/pages.js";

afterEach(() => vi.unstubAllEnvs());

describe("actual Vite sport selection", () => {
	it("default and explicit football preserve the same build configuration", async () => {
		vi.stubEnv("MATCHPLANNER_SPORT", undefined);
		vi.stubEnv("BASE_PATH", "/match-planner/");
		const defaultConfig = await resolveConfig({}, "build");
		vi.stubEnv("MATCHPLANNER_SPORT", "football");
		const explicit = await resolveConfig({}, "build");
		const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
			version: string;
		};
		const selected = (config: typeof defaultConfig) => ({
			base: config.base,
			publicDir: config.publicDir,
			outDir: config.build.outDir,
			inputs: config.build.rollupOptions.input,
			version: config.define?.__APP_VERSION__,
		});
		const expected = {
			base: "/match-planner/",
			publicDir: resolve("public"),
			outDir: "dist",
			inputs: FOOTBALL_BUILD_INPUTS,
			version: JSON.stringify(version),
		};
		expect(selected(defaultConfig)).toEqual(expected);
		expect(selected(explicit)).toEqual(expected);
		expect(defaultConfig.plugins.map((p) => p.name)).toEqual(
			explicit.plugins.map((p) => p.name),
		);
	});

	it.each(["basketball", "handball", "", "Football"])(
		"rejects explicit unsupported Vite sport %j",
		async (sport) => {
			vi.stubEnv("MATCHPLANNER_SPORT", sport);
			// Do not dump the full resolved configuration (including environment) on failure.
			const outcome = await resolveConfig({}, "build").then(
				() => "unexpected successful resolution",
				(error: unknown) =>
					error instanceof Error ? error.message : "unexpected error",
			);
			expect(outcome).toMatch(/sport build/i);
		},
	);
});
