import { defineConfig, devices } from "@playwright/test";

const port = 4174;
const url = `http://localhost:${port}/`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
	testDir: "./e2e/basketball",
	fullyParallel: true,
	forbidOnly: isCI,
	retries: isCI ? 1 : 0,
	failOnFlakyTests: isCI,
	reporter: isCI ? [["github"], ["list"]] : "list",
	use: { baseURL: url, locale: "sv-SE", trace: "retain-on-failure" },
	projects: [
		{ name: "phone", use: { ...devices["Pixel 7"] } },
		{
			name: "tablet",
			use: {
				...devices["Desktop Chrome"],
				viewport: { width: 1100, height: 900 },
				hasTouch: true,
			},
		},
	],
	webServer: {
		command: `npm run build:basketball && npm run preview:basketball -- --port ${port} --strictPort`,
		url,
		reuseExistingServer: false,
		timeout: 120000,
	},
});
