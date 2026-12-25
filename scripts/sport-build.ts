import {
	CACHE_PREFIX,
	cacheName,
	LEGACY_CACHE_NAMES,
} from "../src/sports/football/appStorage.ts";
import {
	FOOTBALL_BUILD_INPUTS,
	FOOTBALL_PRECACHE_PATHS,
} from "../src/sports/football/pages.ts";

// Build-time composition only. Register another profile when that sport has
// real entrypoints, its own assets, version source and offline policy.
export function selectSportBuild(requested: string | undefined) {
	if (requested !== undefined && requested !== "football") {
		throw new Error("Unsupported sport build; only football is implemented");
	}
	return {
		sport: "football",
		versionFile: "package.json",
		outputDir: "dist",
		publicDir: "public",
		defaultBasePath: "/",
		inputs: FOOTBALL_BUILD_INPUTS,
		workerSource: "src/sports/football/serviceWorker.js",
		precachePaths: FOOTBALL_PRECACHE_PATHS,
		cacheName,
		cachePrefix: CACHE_PREFIX,
		legacyCacheNames: LEGACY_CACHE_NAMES,
	} as const;
}
