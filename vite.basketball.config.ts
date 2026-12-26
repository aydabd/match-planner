import { resolve } from "node:path";
import { defineConfig } from "vite";

// Standalone, relocatable prototype. It never uses the football build profile.
export default defineConfig({
	root: resolve("src/sports/basketball"),
	base: "./",
	publicDir: false,
	build: {
		target: "es2020",
		outDir: resolve("dist-basketball"),
		emptyOutDir: true,
	},
});
