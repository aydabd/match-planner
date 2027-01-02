import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { openView } from "./navigation.js";

const meta = {
	tag: ["@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/426 light, dark and device colours",
	},
};
const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const surface = (page: Page) =>
	page.evaluate(
		() => getComputedStyle(document.documentElement).backgroundColor,
	);
const LIGHT = "rgb(243, 246, 250)";
const DARK = "rgb(14, 20, 28)";

async function choose(page: Page, label: string) {
	await button(page, "Mer").click();
	await page.getByLabel("Utseende", { exact: true }).selectOption({ label });
}

test(
	"colours follow the device until the coach chooses",
	meta,
	async ({ page }) => {
		await page.emulateMedia({ colorScheme: "dark" });
		await page.goto("./");
		expect(await surface(page)).toBe(DARK);
		await page.emulateMedia({ colorScheme: "light" });
		expect(await surface(page)).toBe(LIGHT);

		await choose(page, "Mörkt");
		expect(await surface(page)).toBe(DARK);
		await expect(button(page, "Mer")).toHaveAttribute("aria-expanded", "true");
		await page.emulateMedia({ colorScheme: "dark" });
		await page
			.getByLabel("Utseende", { exact: true })
			.selectOption({ label: "Ljust" });
		expect(await surface(page)).toBe(LIGHT);
	},
);

test(
	"a choice survives a reload, except in a preview",
	meta,
	async ({ page }) => {
		await page.emulateMedia({ colorScheme: "light" });
		await page.goto("./");
		await choose(page, "Mörkt");
		await page.reload();
		const preview = process.env.HANDBALL_PREVIEW_BASE_PATH !== undefined;
		expect(await surface(page)).toBe(preview ? LIGHT : DARK);
		expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(
			preview ? [] : ["matchplanner:handball:appearance"],
		);
	},
);

for (const colorScheme of ["light", "dark"] as const)
	test(
		`every page is readable in ${colorScheme} colours`,
		meta,
		async ({ page }) => {
			const readable = async () =>
				expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
					[],
				);
			await page.emulateMedia({ colorScheme });
			await page.goto("./");
			await page
				.getByLabel("Matchprofil", { exact: true })
				.selectOption({ label: "U13" });
			await readable();
			await button(page, "Skapa lag").click();
			await page.locator("#availability-bulk").click();
			await readable();
			await page.locator("#proposal-keeper").selectOption({ index: 1 });
			await button(page, "Föreslå startuppställning").click();
			await readable();
			await button(page, "Använd förslag").click();
			await page.locator("#start").click();
			await button(page, "Aktivera bytespåminnelser").click();
			await page.locator("#court-players button").first().click();
			await readable();
			await button(page, "Mer").click();
			await readable();
			await button(page, "Mer").click();
			for (const view of [
				"Matchanalys",
				"Statistik",
				"Matcharkiv",
				"Regler och riktlinjer",
				"Om appen",
			]) {
				await openView(page, view);
				await readable();
			}
		},
	);

for (const width of [320, 360, 390])
	test(
		`page names stay whole in the bar at ${width}px`,
		meta,
		async ({ page }) => {
			await page.setViewportSize({ width, height: 780 });
			await page.goto("./");
			for (const name of ["Matchplan", "Match", "Matchanalys"]) {
				const lines = await page
					.getByRole("tab", { name, exact: true })
					.evaluate((node) => {
						const range = document.createRange();
						range.selectNodeContents(node);
						return new Set([...range.getClientRects()].map(({ top }) => top))
							.size;
					});
				expect(lines, name).toBe(1);
			}
		},
	);
