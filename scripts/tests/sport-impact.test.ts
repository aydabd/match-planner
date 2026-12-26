import assert from "node:assert/strict";
import { test } from "node:test";
import { FOOTBALL_BUILD_INPUTS } from "../../src/sports/football/pages.ts";
import { sportImpact } from "../sport-impact.ts";

const owned = { affected: true, reason: "owned-path" };
const unaffected = { affected: false, reason: "unaffected" };
const shared = { affected: true, reason: "shared-or-unknown-path" };

test("only the sport owning a source, documentation or tool path is selected", () => {
	const football = {
		football: owned,
		basketball: unaffected,
		handball: unaffected,
	};
	const basketball = {
		football: unaffected,
		basketball: owned,
		handball: unaffected,
	};
	const handball = {
		football: unaffected,
		basketball: unaffected,
		handball: owned,
	};
	for (const path of [
		"src/sports/football/README.md",
		"src/core/limits.ts",
		"src/ui/match.ts",
		"src/application/facts/footballFacts.ts",
		"src/adapters/device/matchRecords.ts",
		"src/composition/deviceMatchRecords.ts",
		"index.html",
		"statistics/sasongsrapport/index.html",
		"public/manifest.webmanifest",
		"e2e/specs/policy.spec.ts",
		"e2e/pages/MatchPage.ts",
		"e2e/support/squads.ts",
		"e2e/fixtures.ts",
		"e2e/README.md",
		"vite.football.config.ts",
		"playwright.football.config.ts",
		"tsconfig.football.json",
		"scripts/check-policy.ts",
		"scripts/football-build.ts",
		"scripts/football-policy-inventory.ts",
		"scripts/tests/football-build.test.ts",
		"tests/football/footballPolicySources.test.ts",
		"tests/football/matchClock.test.ts",
		"tests/football/support/fakeDrive.ts",
		".github/workflows/football-e2e-device.yml",
		".github/workflows/football-ci.yml",
	]) {
		assert.deepEqual(sportImpact(new Set([path])), football, path);
	}
	for (const path of [
		"src/sports/basketball/README.md",
		"src/sports/basketball/policySources.ts",
		"e2e/basketball/match.spec.ts",
		"vite.basketball.config.ts",
		"playwright.basketball.config.ts",
		"tsconfig.basketball.json",
		"scripts/basketball-policy-inventory.ts",
		"scripts/tests/basketball-policy-inventory.test.ts",
		"tests/basketball/basketballPolicy.test.ts",
		".github/workflows/basketball-ci.yml",
	]) {
		assert.deepEqual(sportImpact(new Set([path])), basketball, path);
	}
	for (const path of [
		"src/sports/handball/ARCHITECTURE.md",
		"src/sports/handball/policySources.ts",
		"e2e/handball/match.spec.ts",
		"vite.handball.config.ts",
		"playwright.handball.config.ts",
		"tsconfig.handball.json",
		"scripts/handball-policy-inventory.ts",
		"scripts/tests/handball-policy-inventory.test.ts",
		"tests/handball/handballPolicy.test.ts",
		".github/workflows/handball-ci.yml",
	]) {
		assert.deepEqual(sportImpact(new Set([path])), handball, path);
	}
});

test("each pair and the complete explicit set are additive", () => {
	const football = "src/sports/football/policy.ts";
	const basketball = "src/sports/basketball/policy.ts";
	const handball = "src/sports/handball/policy.ts";

	assert.deepEqual(sportImpact(new Set([football, basketball])), {
		football: owned,
		basketball: owned,
		handball: unaffected,
	});
	assert.deepEqual(sportImpact(new Set([football, handball])), {
		football: owned,
		basketball: unaffected,
		handball: owned,
	});
	assert.deepEqual(sportImpact(new Set([basketball, handball])), {
		football: unaffected,
		basketball: owned,
		handball: owned,
	});
	assert.deepEqual(sportImpact(new Set([football, basketball, handball])), {
		football: owned,
		basketball: owned,
		handball: owned,
	});
});

test("shared or unknown paths require every registered sport", () => {
	for (const path of [
		"src/shared/clock.ts",
		"src/vite-env.d.ts",
		"package.json",
		"scripts/sport-build-metadata.ts",
		"README.md",
		".github/workflows/link-control-run.yml",
		".github/workflows/ci.yml",
		"tests/policy.test.ts",
		"tests/football-unregistered/matchClock.test.ts",
		"tests/basketball-unregistered/policy.test.ts",
		"tests/handball-unregistered/policy.test.ts",
		"tests/architecture.test.ts",
		"tests/matchFacts.test.ts",
		"tests/support/matchFiles.ts",
		"vite.volleyball.config.ts",
		"src/sports/volleyball/policy.ts",
		"src/sports/handball-archive/policy.ts",
		"unrecognized.txt",
	]) {
		assert.deepEqual(
			sportImpact(new Set(["src/sports/handball/policy.ts", path])),
			{ football: shared, basketball: shared, handball: shared },
			path,
		);
	}
});

test("a genuine empty diff selects no sport, while malformed paths fail closed", () => {
	assert.deepEqual(sportImpact(new Set()), {
		football: unaffected,
		basketball: unaffected,
		handball: unaffected,
	});
	for (const path of [
		"",
		"/src/sports/football/policy.ts",
		"src/sports/football/../basketball/policy.ts",
		"src/sports/handball//policy.ts",
		"src/sports/handball/",
		"src/sports/handball/policy.ts\0",
	]) {
		assert.throws(
			() => sportImpact(new Set(["README.md", path])),
			/Invalid changed path/,
			path,
		);
	}
});

test("contradictory ownership in a registered route fails closed", async () => {
	const path = "src/sports/basketball/index.html";
	// Load the classifier against a hypothetical conflicting registered route.
	// Re-import only the classifier, not the underlying authoritative manifest.
	FOOTBALL_BUILD_INPUTS.conflictingRoute = path;
	try {
		const url = new URL("../sport-impact.ts?conflict", import.meta.url);
		const { sportImpact: conflict } = (await import(
			url.href
		)) as typeof import("../sport-impact.ts");
		assert.throws(
			() => conflict(new Set([path])),
			/Conflicting changed path ownership/,
		);
	} finally {
		delete FOOTBALL_BUILD_INPUTS.conflictingRoute;
	}
});
