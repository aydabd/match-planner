import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(path);
		return path.endsWith(".ts") ? [path] : [];
	});
}

describe("architecture", () => {
	it("keeps completion and history use cases behind explicit ports", () => {
		expect(existsSync("src/application/ports/matchRecords.ts")).toBe(true);
		expect(existsSync("src/adapters/device/matchRecords.ts")).toBe(true);
		expect(readFileSync("src/ui/match.ts", "utf8")).not.toMatch(
			/from ["'][^"']*(matchFileStorage|reportStorage)\.js["']/,
		);
		expect(readFileSync("src/ui/historyData.ts", "utf8")).not.toMatch(
			/from ["'][^"']*matchFileStorage\.js["']/,
		);
		expect(readFileSync("src/ui/playerNotesView.ts", "utf8")).not.toMatch(
			/from ["'][^"']*matchFileStorage\.js["']/,
		);
	});

	it("keeps football formations and profile in the football sport module", () => {
		expect(existsSync("src/sports/football/formations.ts")).toBe(true);
		expect(existsSync("src/sports/football/profile.ts")).toBe(true);
		expect(existsSync("src/core/formations.ts")).toBe(false);
	});

	it("keeps the football rule catalogue in the football sport module", () => {
		expect(existsSync("src/sports/football/policy.ts")).toBe(true);
		expect(existsSync("src/core/policy.ts")).toBe(false);
	});

	it("keeps the team records port separate from the device adapter", () => {
		const port = "src/application/ports/teamRecords.ts";
		const adapter = "src/adapters/device/teamRecords.ts";
		const composition = "src/composition/deviceTeamRecords.ts";
		expect(
			[port, adapter, composition].filter((file) => !existsSync(file)),
		).toEqual([]);
		expect(existsSync("src/ui/teamRecords.ts")).toBe(false);
		expect(readFileSync(port, "utf8")).not.toMatch(
			/localStorage|sessionStorage|document|deviceTeamRecords|matchFileStorage/,
		);
		expect(readFileSync(adapter, "utf8")).not.toMatch(/from ["'][^"']*\/ui\//);
	});

	it("only composition entry points choose the device team records implementation", () => {
		const entryPoints = new Set([
			"src/sports/football/entrypoints/setup.ts",
			"src/sports/football/entrypoints/match.ts",
			"src/sports/football/entrypoints/report.ts",
			"src/sports/football/entrypoints/statistics.ts",
			"src/composition/deviceTeamRecords.ts",
		]);
		const offenders = sourceFiles("src").filter(
			(file) =>
				!entryPoints.has(file) &&
				/\bdeviceTeamRecords\b|from ["'][^"']*adapters\/device\/teamRecords\.js["']/.test(
					readFileSync(file, "utf8"),
				),
		);
		expect(offenders).toEqual([]);
	});

	it("has no mutable state at module level in src/", () => {
		// Module-level `let`/`var` means state shared by everything that imports
		// the module. Views keep their state inside their factory instead.
		const offenders = sourceFiles("src").flatMap((file) =>
			readFileSync(file, "utf8")
				.split("\n")
				.map((line, i) => [line, i + 1] as const)
				.filter(([line]) => /^(export\s+)?(let|var)\s/.test(line))
				.map(([line, n]) => `${file}:${n}: ${line.trim()}`),
		);
		expect(offenders).toEqual([]);
	});
});
