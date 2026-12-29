import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { selectOrangeU11 } from "./profileFixture.js";

const profile = "basketball.standard-senior-smaland-blekinge-2026-27.v1";
const requirement = {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#404" }],
};
const btn = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
async function observe(
	page: Page,
	remaining: string,
	clock: string,
	coverage: string,
) {
	await page
		.getByLabel("Kvar på officiell klocka (sekunder)", { exact: true })
		.fill(remaining);
	await page
		.getByLabel("Officiell klocka", { exact: true })
		.selectOption(clock);
	await page
		.getByLabel("Mätning sedan föregående observation", { exact: true })
		.selectOption(coverage);
	await btn(page, "Registrera klockobservation").click();
}
async function proposeChange(
	page: Page,
	out: number,
	incoming: number,
	opportunity: string,
) {
	await btn(page, `Spelare ${out} på plan`).click();
	await btn(page, `Spelare ${incoming} på bänk`).click();
	await page
		.getByLabel("Bytesmöjlighet", { exact: true })
		.selectOption(opportunity);
	await page
		.getByLabel("Bekräfta registrerad klocktid för bytet", { exact: true })
		.check();
	await btn(page, "Registrera ändring").click();
}
test(
	"senior clock and opportunity observations preserve actual participation through repeated overtime",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		const count = page.getByRole("spinbutton", {
			name: "Antal spelare",
			exact: true,
		});
		const startTab = page.getByRole("tab", { name: "Start", exact: true });
		const court = page.locator("#on-court").getByRole("button");
		const bench = page.locator("#bench").getByRole("button");
		await expect(count).toHaveAttribute("min", "5");
		await expect(count).toHaveAttribute("max", "12");
		await count.fill("5");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await expect(court).toHaveCount(5);
		await expect(bench).toHaveCount(0);
		await startTab.click();
		await count.fill("12");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await expect(court).toHaveCount(5);
		await expect(bench).toHaveCount(7);
		await startTab.click();
		await count.fill("13");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await expect(startTab).toHaveAttribute("aria-selected", "true");
		expect(
			await count.evaluate(
				(input: HTMLInputElement) => input.validity.rangeOverflow,
			),
		).toBe(true);
		await count.fill("8");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await expect(court).toHaveCount(5);
		await expect(bench).toHaveCount(3);
		const startButton = btn(page, "Starta matchen");
		await startButton.focus();
		await startButton.press("Enter");
		await expect(page.locator("#status")).toBeFocused();
		await expect(page.locator("#status")).toContainText("Ej observerad");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await observe(page, "600", "running", "unknown");
		await observe(page, "480", "running", "confirmed-lineup");
		await proposeChange(page, 1, 6, "confirmed");
		await expect(page.locator("#status")).toContainText("kan inte registreras");
		await expect(btn(page, "Spelare 1 på plan")).toBeVisible();
		await expect(btn(page, "Spelare 6 på bänk")).toBeVisible();
		await observe(page, "480", "stopped", "unknown");
		await proposeChange(page, 1, 6, "unknown");
		await expect(page.locator("#last-event")).toContainText("Ej bedömd");
		await proposeChange(page, 2, 7, "confirmed");
		await expect(page.locator("#last-event")).toContainText(
			"Bekräftad bytesmöjlighet",
		);
		await proposeChange(page, 3, 8, "denied");
		await expect(page.locator("#last-event")).toContainText(
			"Nekad bytesmöjlighet",
		);
		const remaining = page.getByLabel("Kvar på officiell klocka (sekunder)", {
			exact: true,
		});
		for (const corrected of ["470", "480"]) {
			await remaining.fill(corrected);
			await btn(page, "Registrera klockkorrigering").click();
			await expect(page.getByTestId("elapsed")).toHaveText("02:00");
		}

		await observe(page, "480", "running", "unknown");
		await observe(page, "0", "stopped", "confirmed-lineup");
		await btn(page, "Avsluta period").click();
		for (let period = 2; period <= 4; period++) {
			await btn(page, `Starta period ${period}`).click();
			await observe(page, "600", "running", "unknown");
			await observe(page, "0", "stopped", "confirmed-lineup");
			await btn(page, "Avsluta period").click();
		}
		for (let period = 5; period <= 6; period++) {
			await btn(page, "Bekräfta förlängning").click();
			await btn(page, `Starta period ${period}`).click();
			await observe(page, "300", "running", "unknown");
			await observe(page, "0", "stopped", "confirmed-lineup");
			await btn(page, "Avsluta period").click();
		}
		await btn(page, "Bekräfta matchslut").click();
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#standard-measured")).toHaveText("50:00");
		for (const [id, played, rest] of [
			[1, "02:00", "48:00"],
			[2, "02:00", "48:00"],
			[3, "02:00", "48:00"],
			[4, "50:00", "00:00"],
			[5, "50:00", "00:00"],
			[6, "48:00", "02:00"],
			[7, "48:00", "02:00"],
			[8, "48:00", "02:00"],
		] as const) {
			const row = page
				.locator("#participation")
				.getByRole("row")
				.filter({
					has: page.getByRole("rowheader", {
						name: `Spelare ${id}`,
						exact: true,
					}),
				});
			await expect(row.getByRole("cell")).toHaveText([played, rest]);
		}
		await expect(page.locator("#standard-unassessed")).toHaveText("1");
		await expect(page.locator("#standard-matched")).toHaveText("1");
		await expect(page.locator("#standard-denied")).toHaveText("1");
		await expect(page.locator("#standard-corrections")).toHaveText("2");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(page.locator("#standard-statistics-note")).toBeVisible();
	},
);

test(
	"standard active recovery never credits the closed page gap or overwrites Easy Basket record",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await selectOrangeU11(page);
		await btn(page, "Spara match lokalt").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		const original = await page.evaluate(
			() => Object.values(sessionStorage)[0],
		);
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await expect(page.locator("#roster-notice")).toContainText(
			"Avsluta lokal sparning",
		);
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			original,
		);
		await btn(page, "Radera sparad match").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await btn(page, "Spara match lokalt").click();
		await page.getByRole("tab", { name: "Match", exact: true }).click();
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "540", "running", "confirmed-lineup");
		await page.reload();
		await expect(page.getByLabel("Matchprofil", { exact: true })).toHaveValue(
			"",
		);
		await btn(page, "Återuppta sparad match").click();
		await expect(page.getByLabel("Matchprofil", { exact: true })).toHaveValue(
			profile,
		);
		await expect(page.getByTestId("elapsed")).toHaveText("01:00");
		await page
			.getByRole("tab", { name: "Regler och råd", exact: true })
			.click();
		await expect(page.locator("#rules-profile-content")).toContainText(
			"Bekräftad matchprofil: Senior · Småland–Blekinge BDF",
		);
		await page.getByRole("tab", { name: "Match", exact: true }).click();
		await expect(page.locator("#status")).toContainText(
			"Historisk registrering",
		);
		await expect(btn(page, "Registrera klockobservation")).toBeHidden();
		await page
			.getByLabel("Kvar på officiell klocka (sekunder)", { exact: true })
			.fill("480");
		await page
			.getByLabel("Officiell klocka", { exact: true })
			.selectOption("stopped");
		const actualPeriod = page.getByLabel("Aktuell officiell period", {
			exact: true,
		});
		await actualPeriod.fill("2");
		await btn(page, "Bekräfta aktuellt läge").click();
		await expect(page.locator("#status")).toContainText("måste motsvara");
		await expect(btn(page, "Registrera klockobservation")).toBeHidden();
		await actualPeriod.fill("1");
		await btn(page, "Bekräfta aktuellt läge").click();
		await expect(page.getByTestId("elapsed")).toHaveText("01:00");
		await observe(page, "480", "running", "unknown");
		await observe(page, "0", "stopped", "confirmed-lineup");
		await btn(page, "Avsluta period").click();
		await page.reload();
		await btn(page, "Återuppta sparad match").click();
		await actualPeriod.fill("1");
		await btn(page, "Bekräfta aktuellt läge").click();
		await expect(page.locator("#status")).toContainText("oförändrade");
		await expect(btn(page, "Starta period 2")).toBeHidden();
		await page
			.getByLabel(
				"Bekräfta oförändrad uppställning och att periodpausen eller matchslutet fortfarande pågår.",
				{ exact: true },
			)
			.check();
		await btn(page, "Bekräfta aktuellt läge").click();
		await btn(page, "Starta period 2").click();
		await observe(page, "600", "running", "unknown");
		await page.reload();
		await btn(page, "Återuppta sparad match").click();
		await actualPeriod.fill("3");
		await btn(page, "Bekräfta aktuellt läge").click();
		await expect(page.locator("#status")).toContainText("måste motsvara");
		await btn(page, "Avsluta ofullständigt").click();
		await expect(page.getByTestId("elapsed")).toHaveText("09:00");
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#standard-gaps")).toHaveText("2");
		await expect(page.locator("#report-status")).toContainText(
			"Ofullständig mätning",
		);
	},
);

test(
	"preview senior practice advances the same native observed clock without persistent data",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname === "/",
			"Requires configured preview mount",
		);
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		const baseline = await page.evaluate(() => ({
			local: Object.entries(localStorage),
			session: Object.entries(sessionStorage),
		}));
		await btn(page, "Starta fiktiv övning").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await btn(page, "Spola fram 30 s").click();
		await expect(page.getByTestId("elapsed")).toHaveText("00:30");
		await btn(page, "Till periodslut").click();
		await expect(page.getByTestId("elapsed")).toHaveText("10:00");
		await btn(page, "Avsluta period").click();
		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(btn(page, "Ladda fiktiva exempelmatcher")).toBeHidden();
		expect(
			await page.evaluate(() => ({
				local: Object.entries(localStorage),
				session: Object.entries(sessionStorage),
			})),
		).toEqual(baseline);
	},
);

test("selected competition guidance is shown before confirmation and remains accurate in a live match", {
	tag: ["@business", "@critical"],
	annotation: [
		{ type: "requirement", description: "#305 Start / Regler och råd / Om" },
	],
}, async ({ page }) => {
	await page.goto("./");
	const choice = page.getByLabel("Matchprofil", { exact: true });
	const rulesTab = page.getByRole("tab", {
		name: "Regler och råd",
		exact: true,
	});
	const setup = page.getByRole("tab", { name: "Start", exact: true });
	await choice.selectOption(profile);
	await expect(page.locator("#format")).toContainText(
		"5 mot 5 · 4 × 10 minuter",
	);
	await page.locator("#setup-guidance summary").click();
	await expect(setup).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("#setup-guidance-content")).toBeVisible();
	await rulesTab.click();
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Vald matchprofil",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Senior · Småland–Blekinge BDF",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Stoppad matchklocka",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"12 spelare",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"5 minuter",
	);
	await expect(page.locator("#rules-sweden")).toBeVisible();
	await expect(page.locator("#rules-sweden")).toContainText(
		"Barn och ungdomar",
	);
	await setup.click();
	await choice.selectOption("basketball.easy-basket-purple-u12.v1");
	await rulesTab.click();
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Lila U12",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Byten i periodpaus",
	);
	await expect(page.locator("#rules-sweden")).toBeVisible();
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Fullstor plan.",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Bollstorlek 5",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Inledande uppkast",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Zonpress eller zonförsvar är INTE tillåtet",
	);
	await expect(page.locator("#rules-sweden")).toContainText(
		"Ge alla mycket speltid",
	);
	await setup.click();
	await choice.selectOption(profile);
	await btn(page, "Bekräfta trupp och fortsätt").click();
	await setup.click();
	await choice.selectOption("basketball.easy-basket-purple-u12.v1");
	await rulesTab.click();
	const sections = page.locator("#rules-profile-content > section");
	await expect(sections.nth(0)).toContainText("Bekräftad matchprofil: Senior");
	await expect(sections.nth(0)).toContainText("Stoppad matchklocka");
	await expect(sections.nth(1)).toContainText(
		"Föreslagen matchprofil (inte bekräftad): Easy Basket Lila U12",
	);
	await expect(sections.nth(1)).toContainText("Rullande klocka");
	const rulesText = await page.locator("#rules-profile-content").innerText();
	await setup.click();
	expect(await page.locator("#setup-guidance-content").innerText()).toBe(
		rulesText,
	);
	await choice.selectOption(profile);
	await page.getByRole("tab", { name: "Match", exact: true }).click();
	await btn(page, "Starta matchen").click();
	await setup.click();
	await expect(choice).toBeDisabled();
	await page.locator("#setup-guidance summary").click();
	await expect(page.locator("#setup-guidance-content")).toBeHidden();
	await page.locator("#setup-guidance summary").click();
	await expect(setup).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("#setup-guidance-content")).toBeVisible();
	await rulesTab.click();
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Bekräftad matchprofil",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"Senior · Småland–Blekinge BDF",
	);
	await expect(
		page.locator("#rules-profile-content").getByRole("link"),
	).toHaveCount(3);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"högst 2 i första halvlek, 3 i andra",
	);
	await expect(page.locator("#rules-profile-content")).toContainText(
		"bedömer inte lika speltid som regelkrav",
	);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a fresh match requires an explicit profile and never restores an unsaved selection", {
	tag: ["@business", "@critical"],
	annotation: [
		{ type: "requirement", description: "#305 Start / Regler och råd / Om" },
	],
}, async ({ page }) => {
	await page.goto("./");
	const choice = page.getByLabel("Matchprofil", { exact: true });
	const confirm = btn(page, "Bekräfta trupp och fortsätt");
	await expect(choice).toHaveValue("");
	await expect(choice.locator("option:checked")).toHaveText("Välj matchprofil");
	await expect(confirm).toBeDisabled();
	await expect(page.locator("#profile-title")).toBeEmpty();
	await expect(page.locator("#profile-proposal")).toContainText(
		"Välj matchprofil",
	);
	if (new URL(page.url()).pathname !== "/") {
		await expect(btn(page, "Starta fiktiv övning")).toBeDisabled();
	}
	const before = await page.evaluate(() => ({
		local: Object.entries(localStorage),
		session: Object.entries(sessionStorage),
	}));
	await expect(page.locator("#setup-guidance")).toBeHidden();
	await page.getByRole("tab", { name: "Regler och råd", exact: true }).click();
	await expect(page.locator("#rules-no-profile")).toContainText(
		"Välj matchprofil",
	);
	await expect(
		page.locator("#rules-profile-content").getByRole("link"),
	).toHaveCount(0);
	await expect(page.locator("#rules-sweden")).toBeVisible();
	await page.getByRole("tab", { name: "Om", exact: true }).click();
	const product = page.getByRole("tabpanel", { name: "Om" });
	await expect(
		product.getByRole("heading", { name: "Om MatchPlanner" }),
	).toBeVisible();
	await expect(product.getByRole("link")).toHaveCount(0);
	await expect(product).not.toContainText("Ge alla mycket speltid");
	await page.getByRole("tab", { name: "Match", exact: true }).click();
	await expect(page.locator("#match-unconfirmed")).toBeVisible();
	await expect(btn(page, "Starta matchen")).toBeHidden();
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await choice.selectOption(profile);
	await expect(confirm).toBeEnabled();
	await expect(page.locator("#profile-title")).toHaveText(
		"Senior · Småland–Blekinge BDF",
	);
	expect(
		await page.evaluate(() => ({
			local: Object.entries(localStorage),
			session: Object.entries(sessionStorage),
		})),
	).toEqual(before);
	await page.reload();
	await expect(choice).toHaveValue("");
	await expect(confirm).toBeDisabled();
});
