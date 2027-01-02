import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const requirement = {
	type: "requirement",
	description:
		"https://github.com/aydabd/match-planner/issues/426 court-first match day",
};
const meta = { tag: ["@business", "@critical"], annotation: requirement };

const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) =>
	page.getByRole("tab", { name, exact: true });
const enter = (page: Page) => button(page, "Visa allt på planen").click();

/** Create a U11 team of ten and open the match view before kickoff. */
async function prepare(page: Page, names: readonly string[] = []) {
	await page.goto("./");
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
	if (names.length) {
		await page.getByLabel("Spelarnamn", { exact: true }).selectOption("named");
		for (const name of names) {
			await page.getByLabel("Spelarens namn", { exact: true }).fill(name);
			await button(page, "Lägg till").click();
		}
	} else await page.getByLabel("Antal spelare").fill("10");
	await button(page, "Skapa lag").click();
	await tab(page, "Match").click();
}

/** Confirm seven players as available, on court, with player 1 in goal. */
async function chooseLineup(page: Page) {
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await page.locator("#bench button").first().click();
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
}

test(
	"a coach can choose the goalkeeper and kick off from the one-court view",
	meta,
	async ({ page }) => {
		await prepare(page);
		await enter(page);
		await expect(page.locator("#official-controls")).toBeHidden();
		await chooseLineup(page);
		await page.locator("#start").click();
		await expect(page.locator("#official-time")).toBeVisible();
	},
);

test(
	"a coach substitutes, changes goalkeeper and returns to the full view",
	meta,
	async ({ page }) => {
		await prepare(page);
		await chooseLineup(page);
		await page.locator("#start").click();
		await enter(page);
		const guidance = page.locator("#lineup-title");
		await expect(guidance).toBeHidden();
		await expect(page.locator("#unassigned-players button")).toHaveCount(6);
		await expect(page.locator("#bench button")).toHaveCount(3);

		await test.step("tap the player out, then the player in", async () => {
			await page.locator("#official-time").fill("01:00");
			await page.locator("#unassigned-players button").first().click();
			await page.locator("#bench button").first().click();
			await expect(page.locator("#last-event-pair")).toBeVisible();
			await expect(page.locator("#last-event-assessment")).toBeVisible();
			await expect(page.locator("#elapsed")).toHaveText("01:00");
		});

		await test.step("keep goalkeeper, removal and errors in reach", async () => {
			await page.getByLabel("Målvakt", { exact: true }).selectOption("unknown");
			await expect(page.locator("#keeper-status")).toBeVisible();
			await expect(button(page, "Ta bort vald spelare")).toBeVisible();
			await page.locator("#official-time").fill("x");
			await button(page, "Registrera tid").click();
			await expect(page.locator("#error")).toBeVisible();
		});

		await test.step("stay within the screen width and accessible", async () => {
			const fits = await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			);
			expect(fits).toBe(true);
			const results = await new AxeBuilder({ page })
				.include("#match-panel")
				.analyze();
			expect(results.violations).toEqual([]);
		});

		await button(page, "Visa hela matchvyn").click();
		await expect(guidance).toBeVisible();
		await expect(page.locator("header")).toBeVisible();
	},
);

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 390, height: 844 },
]) {
	test(
		`every player on court can be tapped at ${viewport.width}px`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			await prepare(page);
			await chooseLineup(page);
			await page.locator("#start").click();
			await enter(page);
			await button(page, "Aktivera anfallsplan").click();
			const players = page.locator("#court-players button");
			await expect(players).toHaveCount(7);
			for (const player of await players.all())
				await player.click({ trial: true });
		},
	);
}

test(
	"names stay visible and the tabs stay usable by keyboard",
	meta,
	async ({ page }) => {
		const names = ["Ada", "Bo", "Cy", "Di", "Eli", "Fia", "Gus", "Hal"];
		await prepare(page, names);
		await chooseLineup(page);
		await page.locator("#start").click();
		await enter(page);
		await expect(
			page.locator('#unassigned-players button[data-name="Bo"]'),
		).toBeVisible();
		await tab(page, "Planera").click();
		await tab(page, "Planera").press("ArrowRight");
		await expect(tab(page, "Match")).toBeFocused();
		await expect(tab(page, "Match")).toBeVisible();
	},
);

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 1100, height: 900 },
]) {
	test(
		`the goalkeeper stays tappable with unassigned players at ${viewport.width}px`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			const names = [
				"Alexandra-Marie",
				"Bartholomeus",
				"Christoffer",
				"Dominique",
				"Evangelina",
				"Frederick",
				"Guinevere",
				"Henrietta",
			];
			await prepare(page, names);
			await chooseLineup(page);
			await page.locator("#start").click();
			await enter(page);
			await expect(page.locator("#unassigned-players button")).toHaveCount(6);
			await page
				.locator("#court-players button[data-position=keeper]")
				.click({ trial: true });
		},
	);
}
