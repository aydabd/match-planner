import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { canonicalHandballFixture } from "./canonicalFixture.js";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const tab = (page: Page, name: string) =>
	page.getByRole("tab", { name, exact: true }).click();
const stored = (page: Page) =>
	page.evaluate(() => ({
		local: Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)),
		session: Object.entries(sessionStorage).sort(([a], [b]) =>
			a.localeCompare(b),
		),
	}));
const mount = process.env.HANDBALL_PREVIEW_BASE_PATH;

async function seed(page: Page) {
	await tab(page, "Data");
	await click(page, "Öppna lokal historik");
	await expect(page.locator("#history-status")).toHaveText(
		"Lokal historik är öppen.",
	);
	await click(page, "Skapa arkivlag");
	await click(page, "Stäng lokal historik");
	await tab(page, "Start");
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await tab(page, "Start");
	await click(page, "Hantera sparad match");
	await click(page, "Aktivera lokal sparning");
	await click(page, "Pausa sparning (behåll sparad match)");
}

test("fictional practice records official time and history without changing ordinary records", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#305 #417 preview simulation and local history",
	},
}, async ({ page, context }) => {
	test.skip(!mount, "Practice is compiled only into exact preview builds.");
	const { origin, production, previewA } = await canonicalHandballFixture(
		context,
		mount,
	);
	await page.goto(origin + production);
	await seed(page);
	await page.goto(origin + previewA);
	await seed(page);
	await expect(
		page.getByRole("button", { name: "Starta fiktiv övning" }),
	).toBeDisabled();
	await page.reload();
	const baseline = await stored(page);
	expect(baseline.local).toHaveLength(2);
	expect(baseline.session).toHaveLength(2);
	await click(page, "Starta fiktiv övning");
	await expect(page.getByLabel("Spelarnamn")).toBeDisabled();
	await expect(
		page.getByText("Fiktiv övning · inga data sparas på enheten"),
	).toBeVisible();
	await click(page, "Skapa lag");
	for (let id = 1; id <= 7; id++) await click(page, `Spelare ${id} på bänk`);
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
	await expect(
		page.getByRole("button", { name: "Spola fram 30 s" }),
	).toBeDisabled();
	await page.locator("#start").click();
	await click(page, "Spola fram 30 s");
	await expect(page.locator("#official-time")).toHaveValue("00:30");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.getByLabel("Bollinnehav").selectOption("opponent");
	await page.getByLabel("Utträdesordning").selectOption("true");
	await page.getByLabel("Observerat undantag av domare").selectOption("false");
	await click(page, "Spelare 7 på plan");
	await click(page, "Spelare 8 på bänk");
	await click(page, "Stoppa klockan");
	await expect(
		page.getByRole("button", { name: "Spola fram 30 s" }),
	).toBeDisabled();
	await click(page, "Återuppta klockan");
	await click(page, "Till halvleksslut");
	await expect(page.locator("#official-time")).toHaveValue("20:00");
	await click(page, "Avsluta halvlek");
	await expect(
		page.getByRole("button", { name: "Spola fram 30 s" }),
	).toBeDisabled();
	await page.locator("#start").click();
	await click(page, "Till halvleksslut");
	await click(page, "Avsluta halvlek");
	await tab(page, "Matchrapport");
	await expect(page.locator("#report-phase")).toContainText("Avslutad");
	await expect(page.locator("#deviation-count")).toHaveText("1");
	await tab(page, "Data");
	await click(page, "Ladda fiktiva exempelmatcher");
	await expect(page.locator("#history-status")).toBeFocused();
	await tab(page, "Statistik");
	await expect(page.getByText("2 matcher helt observerade")).toBeVisible();
	await expect(
		page.getByText("1 matcher med delvis observerad speltid"),
	).toBeVisible();
	await tab(page, "Data");
	await page.getByLabel("Matchdatum").fill("2026-09-04");
	await page.getByLabel("Mätdata").selectOption("observed");
	await click(page, "Spara avslutad match");
	await expect(
		page.getByText("Match 4 · 2026-09-04 · Med mätdata"),
	).toBeVisible();
	await tab(page, "Statistik");
	await expect(page.getByText("3 matcher helt observerade")).toBeVisible();
	await expect(
		page.getByText("1 matcher med delvis observerad speltid"),
	).toBeVisible();
	await expect(
		page.getByText("Avvikelser: 2 · Ej bedömda byten: 0", { exact: true }),
	).toBeVisible();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	expect(await stored(page)).toEqual(baseline);
	await click(page, "Avsluta övning");
	await expect(
		page.getByRole("button", { name: "Starta fiktiv övning" }),
	).toBeVisible();
	expect(await stored(page)).toEqual(baseline);
});

test("practice invitation never appears at production or another preview mount", {
	tag: "@critical",
	annotation: {
		type: "requirement",
		description: "#305 exact preview-only practice",
	},
}, async ({ page, context }) => {
	const { origin, production, previewB } = await canonicalHandballFixture(
		context,
		mount,
	);
	for (const path of [production, previewB]) {
		await page.goto(origin + path);
		await expect(
			page.getByRole("button", { name: "Starta fiktiv övning" }),
		).toHaveCount(0);
	}
});
