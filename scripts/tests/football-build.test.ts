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
import { footballBuild } from "../football-build.ts";

test("the football build has explicit route and artifact ownership", () => {
	const football = footballBuild();
	assert.deepEqual(footballBuild("football"), football);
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

test("conflicting or malformed build identity is rejected", () => {
	for (const sport of [
		"unknown",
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
			() => footballBuild(sport),
			/sport build/i,
			JSON.stringify(sport),
		);
	}
});
