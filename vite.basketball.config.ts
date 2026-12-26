import { resolve } from "node:path";
import { defineConfig } from "vite";
import { BASKETBALL_BUILD_METADATA } from "./scripts/sport-build-metadata.js";

export default defineConfig({
	root: resolve(BASKETBALL_BUILD_METADATA.sourceDir),
	base: "./",
	publicDir: false,
	build: {
		target: "es2020",
		outDir: resolve(BASKETBALL_BUILD_METADATA.outputDir),
		emptyOutDir: true,
	},
});
