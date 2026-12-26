import { defineConfig, devices } from "@playwright/test";
import { basketballBrowserTarget } from "./e2e/basketball/previewProfile.js";

const { url, command } = basketballBrowserTarget(
	process.env.BASKETBALL_PREVIEW_BASE_PATH,
);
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
		command,
		url,
		reuseExistingServer: false,
		timeout: 120000,
	},
});
