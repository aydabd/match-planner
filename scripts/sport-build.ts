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

// Football Vite composition only; artifact metadata is sport-neutral.
export function selectSportBuild(requested: string | undefined) {
	if (requested !== "football") {
		throw new Error("Unsupported sport build; only football is implemented");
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
