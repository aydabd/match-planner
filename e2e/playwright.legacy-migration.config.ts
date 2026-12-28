import { defineConfig } from "@playwright/test";

// Explicit release preflight only. No fixture means failure, never a skipped test.
export default defineConfig({
	testDir: "./release-gates",
	workers: 1,
	timeout: 90_000,
	forbidOnly: true,
	retries: 0,
	reporter: "list",
});
