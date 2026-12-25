import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import {
	CACHE_PREFIX,
	cacheName,
	LEGACY_CACHE_NAMES,
} from "../../src/sports/football/appStorage.ts";
import {
	FOOTBALL_BUILD_INPUTS,
	FOOTBALL_PRECACHE_PATHS,
} from "../../src/sports/football/pages.ts";
import { selectSportBuild } from "../sport-build.ts";

test("default and explicit football select only the existing football build profile", () => {
	const football = selectSportBuild("football");
	assert.deepEqual(selectSportBuild(undefined), football);
	assert.equal(football.sport, "football");
	assert.equal(football.versionFile, "package.json");
	assert.equal(football.outputDir, "dist");
	assert.equal(football.publicDir, "public");
	assert.equal(football.defaultBasePath, "/");
	assert.equal(football.workerSource, "src/sports/football/serviceWorker.js");
	assert.equal(football.inputs, FOOTBALL_BUILD_INPUTS);
	assert.equal(football.precachePaths, FOOTBALL_PRECACHE_PATHS);
	assert.equal(football.cachePrefix, CACHE_PREFIX);
	assert.equal(football.legacyCacheNames, LEGACY_CACHE_NAMES);
	assert.equal(football.cacheName, cacheName);
	for (const path of [
		football.versionFile,
		football.publicDir,
		football.workerSource,
		...Object.values(football.inputs),
	])
		assert.ok(existsSync(path), path);
});

test("explicit unreleased, unknown or ambiguous sport selection never falls back to football", () => {
	for (const sport of [
		"basketball",
		"handball",
		"volleyball",
		"Football",
		" football",
		"football ",
		"",
		"football\n",
		"../football",
		"__proto__",
		"constructor",
	]) {
		assert.throws(
			() => selectSportBuild(sport),
			/sport build/i,
			JSON.stringify(sport),
		);
	}
});
