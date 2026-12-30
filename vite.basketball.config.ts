import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { BASKETBALL_BUILD_METADATA } from "./scripts/sport-build-metadata.js";
import { resolveRecoveryScope } from "./src/shared/recoveryScope.js";

// BASE_PATH is supplied by the existing exact preview build workflow.
export function previewPracticeMount(value: string | undefined) {
	if (!value?.endsWith("/")) return "";
	const origin = "https://aydabd.github.io";
	return resolveRecoveryScope({
		origin,
		productionOrigin: origin,
		mount: "/match-planner",
		sport: "basketball",
		pathname: value,
	}).kind === "preview"
		? value
		: "";
}

export default defineConfig({
	root: resolve(BASKETBALL_BUILD_METADATA.sourceDir),
	base: "./",
	publicDir: false,
	define: {
		__BASKETBALL_VERSION__: JSON.stringify(
			readFileSync(BASKETBALL_BUILD_METADATA.versionFile, "utf8").trim(),
		),
		__BASKETBALL_PREVIEW_MOUNT__: JSON.stringify(
			previewPracticeMount(process.env.BASE_PATH),
		),
	},
	build: {
		target: "es2020",
		outDir: resolve(BASKETBALL_BUILD_METADATA.outputDir),
		emptyOutDir: true,
	},
});
