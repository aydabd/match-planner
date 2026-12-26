import {
	CACHE_PREFIX,
	cacheName,
	LEGACY_CACHE_NAMES,
} from "../src/sports/football/appStorage.ts";
import {
	FOOTBALL_BUILD_INPUTS,
	FOOTBALL_PRECACHE_PATHS,
} from "../src/sports/football/pages.ts";
import { FOOTBALL_BUILD_METADATA } from "./sport-build-metadata.ts";

export function footballBuild(requested?: string) {
	if (requested !== undefined && requested !== "football") {
		throw new Error("Conflicting football sport build configuration");
	}
	return {
		...FOOTBALL_BUILD_METADATA,
		publicDir: "public",
		inputs: FOOTBALL_BUILD_INPUTS,
		workerSource: "src/sports/football/serviceWorker.js",
		precachePaths: FOOTBALL_PRECACHE_PATHS,
		cacheName,
		cachePrefix: CACHE_PREFIX,
		legacyCacheNames: LEGACY_CACHE_NAMES,
	} as const;
}
