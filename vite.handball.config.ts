import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
	root: resolve("src/sports/handball"),
	base: "./",
	publicDir: false,
	build: {
		target: "es2020",
		outDir: resolve("dist-handball"),
		emptyOutDir: true,
	},
});
