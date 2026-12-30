import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { footballBuild } from "./scripts/football-build.js";
import { CONTENT_SECURITY_POLICY } from "./src/core/csp.js";
import {
	PRACTICE_PAGE_DIRS,
	PRACTICE_PAGES,
	practiceMount,
} from "./src/sports/football/practiceScope.js";

const sport = footballBuild(process.env.MATCHPLANNER_SPORT);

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

function footballPracticePages(): Plugin {
	return {
		name: "football-practice-pages",
		enforce: "post",
		generateBundle(_options, bundle) {
			for (const page of PRACTICE_PAGES) {
				const sourceDirectory = PRACTICE_PAGE_DIRS[page];
				const entry = bundle[`${sourceDirectory}index.html`];
				if (
					entry?.type !== "asset" ||
					typeof entry.source !== "string" ||
					!entry.source.includes("<html ") ||
					entry.source.includes("data-practice-page")
				)
					throw new Error("Missing built football practice page");
				this.emitFile({
					type: "asset",
					fileName: `practice/${page}/index.html`,
					source: entry.source
						.replace("<html ", `<html data-practice-page="${page}" `)
						.replace(
							/href="(?:\.\.\/)*manifest\.webmanifest"/,
							`href="${process.env.BASE_PATH}manifest.webmanifest"`,
						)
						.replace(
							/href="(?:\.\.\/)*icon-192\.svg"/,
							`href="${process.env.BASE_PATH}icon-192.svg"`,
						)
						.replace(
							/href="(?:\.\.\/)+"/g,
							`href="${process.env.BASE_PATH}practice/start/"`,
						)
						.replace(
							'href="../about/"',
							`href="${process.env.BASE_PATH}practice/about/"`,
						)
						.replace(
							/href="(?:\.\.\/)?data\/"/,
							'role="link" aria-disabled="true"',
						)
						.replace(
							'href="statistics/"',
							`href="${process.env.BASE_PATH}practice/statistics/"`,
						),
				});
			}
		},
	};
}

export default defineConfig(({ mode }) => ({
	plugins: [
		...(previewBuild ? [] : [serviceWorker(version)]),
		contentSecurityPolicy(),
		...(previewBuild && practiceMount(process.env.BASE_PATH ?? "")
			? [footballPracticePages()]
			: []),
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
}));
