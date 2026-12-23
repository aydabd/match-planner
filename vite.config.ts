import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { CONTENT_SECURITY_POLICY } from "./src/core/csp.js";
import {
	CACHE_PREFIX,
	cacheName,
	LEGACY_CACHE_NAMES,
} from "./src/ui/appStorage.js";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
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

// The app's real URLs (issue #93; #119 added two under statistics/). Each has
// its own index.html and Vite entry; "" is the root page. Kept in one place so the build input and the
// service worker's precache list can never drift apart.
const PAGE_DIRS = [
	"",
	"match/",
	"report/",
	"statistics/",
	"statistics/sasongsrapport/",
	"statistics/anteckningar/",
	"about/",
	"data/",
];

/** Precached so every page works fully offline after its first visit. */
const precachePaths = [
	...PAGE_DIRS.flatMap((dir) => [dir === "" ? "." : dir, `${dir}index.html`]),
	"manifest.webmanifest",
];

// GitHub Pages project sites are served from https://<user>.github.io/<repo>/,
// so the base path must match the repo name. Set BASE_PATH as a build-time
// env var in CI (see .github/workflows/release.yml). Defaults to "/" for local
// dev and for user/organization pages (https://<user>.github.io/).
/** Emit sw.js with its cache named after this version (see src/sw/serviceWorker.js). */
function serviceWorker(appVersion: string): Plugin {
	return {
		name: "matchplanner-service-worker",
		generateBundle() {
			const template = readFileSync("src/sw/serviceWorker.js", "utf8");
			this.emitFile({
				type: "asset",
				fileName: "sw.js",
				source: template
					.replace("__CACHE_NAME__", cacheName(appVersion))
					.replace("__CACHE_PREFIX__", CACHE_PREFIX)
					.replace("__LEGACY_CACHES__", JSON.stringify(LEGACY_CACHE_NAMES))
					.replace("__PRECACHE_PATHS__", JSON.stringify(precachePaths)),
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
	base: process.env.BASE_PATH ?? "/",
	// Shown in the UI footer; comes from package.json, which release-please bumps.
	define: {
		__APP_VERSION__: JSON.stringify(version),
		__COPYRIGHT__: JSON.stringify(`© ${copyright}`),
	},
	build: {
		target: "es2020",
		sourcemap: mode !== "production",
		outDir: "dist",
		rollupOptions: {
			input: Object.fromEntries(
				PAGE_DIRS.map((dir) => [
					dir === "" ? "main" : dir.replace(/\/$/, ""),
					`${dir}index.html`,
				]),
			),
		},
	},
	test: {
		environment: "node",
		include: ["tests/**/*.test.ts"],
		coverage: {
			provider: "v8",
			// Unit tests own the logic and storage modules. The DOM wiring in
			// src/ui/{match,roster}.ts and main.ts is covered by the e2e suite.
			include: [
				"src/core/**/*.ts",
				"src/sports/**/*.ts",
				"src/application/identity/**/*.ts",
				"src/application/facts/**/*.ts",
				"src/adapters/device/matchRecords.ts",
				"src/ui/draftStorage.ts",
				"src/ui/sessionStorage.ts",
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
