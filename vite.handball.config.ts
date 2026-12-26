import { resolve } from "node:path";
import { defineConfig } from "vite";
import { HANDBALL_BUILD_METADATA } from "./scripts/sport-build-metadata.js";

export default defineConfig({
	root: resolve(HANDBALL_BUILD_METADATA.sourceDir),
	base: "./",
	publicDir: false,
	build: {
		target: "es2020",
		outDir: resolve(HANDBALL_BUILD_METADATA.outputDir),
		emptyOutDir: true,
	},
});
