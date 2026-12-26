import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { selectSportBuild } from "./scripts/sport-build.js";
import { CONTENT_SECURITY_POLICY } from "./src/core/csp.js";

// This named Vite entrypoint is football; the generic artifact verifier requires explicit identity.
const sport = selectSportBuild(process.env.MATCHPLANNER_SPORT ?? "football");

const { version } = JSON.parse(readFileSync(sport.versionFile, "utf8")) as {
	version: string;
};

// "Copyright (c) 2026 Holder" from LICENSE, shown in the footer as "© 2026 Holder".
// The build fails if LICENSE does not start that way, so the footer can never
// ship without its copyright line.
const licenseLine = /^Copyright \(c\) (.+)$/m.exec(
	readFileSync("LICENSE", "utf8"),
)?.[1];
if (!licenseLine?.trim()) {
	throw new Error(
		'LICENSE must contain a line like "Copyright (c) 2026 Holder"; the footer shows it.',
	);
}
const copyright = licenseLine.trim();
const previewBuild = process.env.VITE_MATCHPLANNER_PREVIEW === "1";

// GitHub Pages project sites are served from https://<user>.github.io/<repo>/,
// so the base path must match the repo name. Set BASE_PATH as a build-time
// env var in CI (see .github/workflows/release.yml). Defaults to "/" for local
// dev and for user/organization pages (https://<user>.github.io/).
/** Emit sw.js with its cache named after this version (see src/sports/football/serviceWorker.js). */
function serviceWorker(appVersion: string): Plugin {
	return {
		name: "matchplanner-service-worker",
		generateBundle() {
			const template = readFileSync(sport.workerSource, "utf8");
			this.emitFile({
				type: "asset",
				fileName: "sw.js",
				source: template
					.replace("__CACHE_NAME__", sport.cacheName(appVersion))
					.replace("__CACHE_PREFIX__", sport.cachePrefix)
					.replace("__LEGACY_CACHES__", JSON.stringify(sport.legacyCacheNames))
					.replace("__PRECACHE_PATHS__", JSON.stringify(sport.precachePaths)),
			});
		},
	};
}

/**
 * Puts the Content-Security-Policy (src/core/csp.ts, #147) in every built
 * page. Build only: the dev server needs inline scripts and a websocket for
 * hot reload, which the policy rightly forbids.
 */
function contentSecurityPolicy(): Plugin {
	return {
		name: "matchplanner-content-security-policy",
		apply: "build",
		transformIndexHtml() {
			return [
				{
					tag: "meta",
					attrs: {
						"http-equiv": "Content-Security-Policy",
						content: CONTENT_SECURITY_POLICY,
					},
					injectTo: "head-prepend",
				},
			];
		},
	};
}

export default defineConfig(({ mode }) => ({
	plugins: [
		...(previewBuild ? [] : [serviceWorker(version)]),
		contentSecurityPolicy(),
	],
	base: process.env.BASE_PATH ?? sport.defaultBasePath,
	publicDir: sport.publicDir,
	// Shown in the UI footer; comes from package.json, which release-please bumps.
	define: {
		__APP_VERSION__: JSON.stringify(version),
		__COPYRIGHT__: JSON.stringify(`© ${copyright}`),
	},
	build: {
		target: "es2020",
		sourcemap: mode !== "production",
		outDir: sport.outputDir,
		rollupOptions: {
			input: sport.inputs,
		},
	},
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
}));
