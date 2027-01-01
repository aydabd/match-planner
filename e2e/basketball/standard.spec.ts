import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { confirmEasyRoster, selectOrangeU11 } from "./profileFixture.js";

const profile = "basketball.standard-senior-smaland-blekinge-2026-27.v1";
const fibaProfile = "basketball.standard-senior-fiba-2026-v1-1.v1";
const requirement = {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#404" }],
};
const btn = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
async function savedRecoveryRaw(page: Page) {
	await expect(page.locator("#recovery-status")).toContainText(
		"Matchen sparad lokalt",
	);
	return page.evaluate(() => {
		const key = Object.keys(sessionStorage)[0];
		const raw = key && sessionStorage.getItem(key);
		if (!raw) throw new Error("Missing acknowledged recovery record");
		return raw;
	});
}
async function failNextRecoveryWrite(page: Page) {
	await page.evaluate(() => {
		const native = Storage.prototype.setItem;
		const key = Object.keys(sessionStorage)[0];
		if (!key || !sessionStorage.getItem(key))
			throw new Error("Missing recovery record for quota fixture");
		Storage.prototype.setItem = function (name, value) {
			if (this === sessionStorage && name === key) {
				Storage.prototype.setItem = native;
				const failure = new Error("Synthetic storage quota failure");
				failure.name = "QuotaExceededError";
				throw failure;
			}
			native.call(this, name, value);
		};
	});
}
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
for (const selectedProfile of [profile, fibaProfile])
	test(
		`senior clock and opportunity observations preserve actual participation through repeated overtime: ${selectedProfile}`,
		requirement,
		async ({ page }) => {
			await page.goto("./");
			await page
				.getByLabel("Matchprofil", { exact: true })
				.selectOption(selectedProfile);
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
			await expect(page.locator("#status")).toContainText(
				"kan inte registreras",
			);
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
			await page
				.getByRole("tab", { name: "Matchrapport", exact: true })
				.click();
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
		await confirmEasyRoster(page);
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
		const savedBeforePlan = await page.evaluate(() =>
			JSON.parse(Object.values(sessionStorage)[0] ?? "null"),
		);
		await btn(page, "Planera placeringar").click();
		await btn(page, "Föreslå placeringar").click();
		await btn(page, "Bekräfta placeringar").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		await expect
			.poll(() =>
				page.evaluate(() =>
					JSON.parse(Object.values(sessionStorage)[0] ?? "null"),
				),
			)
			.toMatchObject({
				schemaVersion: 5,
				actual: { journal: savedBeforePlan.actual.journal },
				tactical: {
					history: {
						revisions: [expect.objectContaining({ provenance: "planned" })],
					},
				},
			});
		await page.reload();
		const pendingRaw = await page.evaluate(
			() => Object.values(sessionStorage)[0],
		);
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
		await expect(page.locator("#rotation-reminder")).toBeHidden();
		await expect(btn(page, "Planera placeringar")).toBeDisabled();
		await expect(btn(page, "Planera placeringar")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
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
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			pendingRaw,
		);
		await page.reload();
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			pendingRaw,
		);
		await btn(page, "Återuppta sparad match").click();
		await page
			.getByLabel("Kvar på officiell klocka (sekunder)", { exact: true })
			.fill("480");
		await page
			.getByLabel("Officiell klocka", { exact: true })
			.selectOption("stopped");
		await actualPeriod.fill("1");
		await btn(page, "Bekräfta aktuellt läge").click();
		await expect(page.getByTestId("elapsed")).toHaveText("01:00");
		await expect(btn(page, "Planera placeringar")).toBeEnabled();
		const pendingJournal = JSON.parse(JSON.parse(pendingRaw).actual.journal);
		const synchronizedJournal = JSON.parse(
			JSON.parse(await savedRecoveryRaw(page)).actual.journal,
		);
		expect(synchronizedJournal).toEqual({
			...pendingJournal,
			actions: [
				...pendingJournal.actions,
				{
					type: "resynchronize",
					period: 1,
					elapsedTicks: 1200,
					clock: "stopped",
					lineup: [1, 2, 3, 4, 5],
				},
			],
		});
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
		{
			type: "requirement",
			description: "#314 actual senior substitution opportunity",
		},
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
		"En stoppad klocka räcker inte för ett tillåtet byte",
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
	await expect(product).toContainText(
		"Se Matchprofil på Start för aktuellt stöd",
	);
	await expect(product).not.toContainText("Småland–Blekinge");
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

test(
	"senior tactical planning is optional and only accepted actual changes alter the lineup",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		await page
			.getByRole("spinbutton", { name: "Antal spelare", exact: true })
			.fill("8");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		const toggle = btn(page, "Planera placeringar");
		const suggest = btn(page, "Föreslå placeringar");
		const apply = btn(page, "Bekräfta placeringar");
		const marker = (id: number) =>
			page
				.locator("#plan-markers")
				.getByRole("button", { name: new RegExp(`^Spelare ${id} `) });
		const markers = page.locator("#plan-markers").getByRole("button");
		await expect(toggle).toBeVisible();
		await expect(toggle).toHaveAttribute("aria-pressed", "false");
		await expect(suggest).toBeHidden();
		await toggle.click();
		await expect(page.locator("#plan-rule-source")).toBeHidden();
		await expect(page.locator("#plan-rule-source a")).toHaveCount(0);
		await expect(page.locator("#standard-plan-note")).toBeVisible();
		await expect(page.locator("#standard-plan-note")).toContainText(
			"inte observationer",
		);
		await expect(page.locator("#tactical-reverse")).toBeDisabled();
		await suggest.click();
		await expect(markers).toHaveCount(0);
		await apply.click();
		await expect(markers).toHaveCount(5);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await expect(marker(1)).toHaveAttribute("data-spot", "middle-left");
		await marker(1).click();
		await marker(2).click();
		await expect(marker(1)).toHaveAttribute("data-spot", "middle-right");
		await expect(marker(2)).toHaveAttribute("data-spot", "middle-left");
		await expect(marker(2)).toBeFocused();
		await marker(1).click();
		await btn(page, "Spelare 6 på bänk").click();
		await expect(marker(6)).toHaveAttribute("data-spot", "middle-right");
		await expect(markers).toHaveCount(5);
		await expect(page.locator("#last-event")).toHaveText("");
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "540", "running", "confirmed-lineup");
		await marker(6).click();
		await marker(2).click();
		await expect(marker(6)).toHaveAttribute("data-spot", "middle-left");
		await expect(page.getByTestId("elapsed")).toHaveText("01:00");
		await expect(page.locator("#last-event")).toHaveText("");
		await marker(6).click();
		await btn(page, "Spelare 1 på bänk").click();
		await expect(marker(6)).toBeVisible();
		await btn(page, "Avbryt val").click();
		await expect(marker(6)).toBeVisible();
		await expect(btn(page, "Registrera ändring")).toBeDisabled();
		await marker(6).click();
		await btn(page, "Spelare 1 på bänk").click();
		await page
			.getByLabel("Bytesmöjlighet", { exact: true })
			.selectOption("confirmed");
		await page
			.getByLabel("Bekräfta registrerad klocktid för bytet", { exact: true })
			.check();
		await btn(page, "Registrera ändring").click();
		await expect(page.locator("#status")).toContainText("kan inte registreras");
		await expect(marker(6)).toHaveAttribute("data-spot", "middle-left");
		await expect(marker(1)).toHaveCount(0);
		await btn(page, "Avbryt val").click();
		await observe(page, "540", "stopped", "unknown");
		for (const [out, incoming, opportunity] of [
			[6, 1, "unknown"],
			[2, 7, "confirmed"],
			[3, 8, "denied"],
		] as const) {
			const spot = await marker(out).getAttribute("data-spot");
			await marker(out).click();
			await btn(page, `Spelare ${incoming} på bänk`).click();
			await expect(marker(out)).toHaveAttribute("data-spot", spot ?? "");
			await page
				.getByLabel("Bytesmöjlighet", { exact: true })
				.selectOption(opportunity);
			await page
				.getByLabel("Bekräfta registrerad klocktid för bytet", { exact: true })
				.check();
			await btn(page, "Registrera ändring").click();
			if (opportunity === "confirmed")
				await expect(marker(incoming)).toHaveAttribute("data-spot", spot ?? "");
			else {
				await expect(marker(incoming)).toHaveCount(0);
				await expect(btn(page, `Spelare ${incoming} på plan`)).toBeVisible();
			}
		}
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#standard-measured")).toHaveText("01:00");
		await expect(page.locator("#standard-unassessed")).toHaveText("1");
		await expect(page.locator("#standard-matched")).toHaveText("1");
		await expect(page.locator("#standard-denied")).toHaveText("1");
		await expect(
			page.getByRole("row", { name: "Spelare 6 01:00 00:00" }),
		).toBeVisible();
	},
);

test(
	"senior placements preserve vacant spots and lock terminal plans",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		await page
			.getByRole("spinbutton", { name: "Antal spelare", exact: true })
			.fill("6");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		const toggle = btn(page, "Planera placeringar");
		const suggest = btn(page, "Föreslå placeringar");
		const apply = btn(page, "Bekräfta placeringar");
		const marker = (id: number) =>
			page
				.locator("#plan-markers")
				.getByRole("button", { name: new RegExp(`^Spelare ${id} `) });
		const markers = page.locator("#plan-markers").getByRole("button");
		const position = (id: number) =>
			page.getByLabel(`Placering för spelare ${id}`, { exact: true });
		await toggle.click();
		await suggest.click();
		await apply.click();
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "stopped", "unknown");
		const retainedSpot = await marker(1).getAttribute("data-spot");
		await marker(2).click();
		await btn(page, "Ta vald spelare ur spel").click();
		await btn(page, "Registrera ändring").click();
		await expect(markers).toHaveCount(4);
		await expect(suggest).toBeDisabled();
		await expect(marker(1)).toHaveAttribute("data-spot", retainedSpot ?? "");
		await btn(page, "Spelare 6 på bänk").click();
		await btn(page, "Registrera ändring").click();
		await expect(position(6)).toHaveValue("");
		await expect(marker(1)).toHaveAttribute("data-spot", retainedSpot ?? "");
		await expect(suggest).toBeEnabled();
		await position(6).selectOption("upper-left");
		await apply.click();
		await expect(marker(6)).toHaveAttribute("data-spot", "upper-left");
		await marker(6).click();
		await toggle.click();
		await expect(markers).toHaveCount(0);
		await expect(btn(page, "Avbryt val")).toBeHidden();
		await toggle.click();
		await expect(position(1)).toHaveValue("");
		await suggest.click();
		await apply.click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "0", "stopped", "confirmed-lineup");
		await btn(page, "Avsluta period").click();
		await expect(toggle).toBeEnabled();
		await btn(page, "Avsluta ofullständigt").click();
		await expect(toggle).toBeDisabled();
		await expect(apply).toBeDisabled();
		await expect(suggest).toBeDisabled();
		await expect(marker(6)).toBeDisabled();
	},
);

test(
	"switching between Easy and senior clears tactical plans and their source context",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		await selectOrangeU11(page);
		await confirmEasyRoster(page);
		const recoveryStatus = page.locator("#recovery-status");
		expect(
			await recoveryStatus.evaluate(
				(element) => element.previousElementSibling?.id,
			),
		).toBe("panel-match");
		const toggle = btn(page, "Planera placeringar");
		const suggest = btn(page, "Föreslå placeringar");
		const apply = btn(page, "Bekräfta placeringar");
		await toggle.click();
		await suggest.click();
		await apply.click();
		await expect(page.locator("#plan-rule-source a")).toBeVisible();
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
		await page
			.getByRole("spinbutton", { name: "Antal spelare", exact: true })
			.fill("6");
		page.once("dialog", (dialog) => dialog.dismiss());
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		page.once("dialog", (dialog) => dialog.accept());
		await btn(page, "Bekräfta trupp och fortsätt").click();
		expect(
			await recoveryStatus.evaluate(
				(element) => element.nextElementSibling?.id,
			),
		).toBe("panel-start");
		await expect(toggle).toHaveAttribute("aria-pressed", "false");
		await expect(page.locator("#plan-markers button")).toHaveCount(0);
		await toggle.click();
		await expect(page.locator("#plan-rule-source a")).toHaveCount(0);
		await suggest.click();
		await apply.click();
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await selectOrangeU11(page);
		page.once("dialog", (dialog) => dialog.accept());
		await confirmEasyRoster(page);
		await expect(toggle).toHaveAttribute("aria-pressed", "false");
		await expect(page.locator("#plan-markers button")).toHaveCount(0);
		await toggle.click();
		await expect(page.locator("#standard-plan-note")).toBeHidden();
		await expect(page.locator("#plan-rule-source a")).toBeVisible();
	},
);

test(
	"explicit senior formats preserve confirmed identity until a new setup is confirmed",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		const choice = page.getByLabel("Matchprofil", { exact: true });
		const startTab = page.getByRole("tab", { name: "Start", exact: true });
		const matchTab = page.getByRole("tab", { name: "Match", exact: true });
		const confirmed = btn(page, "Bekräfta trupp och fortsätt");
		await expect(choice).toHaveValue("");
		await choice.selectOption(profile);
		await confirmed.click();
		await startTab.click();
		await choice.selectOption(fibaProfile);
		await expect(page.locator("#profile-title")).toHaveText(
			"Senior · Småland–Blekinge BDF",
		);
		await expect(page.locator("#profile-proposal")).toContainText(
			"FIBA standard 2026",
		);
		await expect(page.locator("#profile-proposal")).toContainText(
			"Lokala tävlingsbestämmelser kan avvika",
		);
		await matchTab.click();
		await expect(btn(page, "Starta matchen")).toBeDisabled();
		await startTab.click();
		await confirmed.click();
		await startTab.click();
		await expect(page.locator("#profile-title")).toHaveText(
			"Senior · FIBA standard 2026",
		);
		await expect(page.locator("#profile-proposal")).toBeEmpty();
		if (new URL(page.url()).pathname === "/") {
			await btn(page, "Spara match lokalt").click();
			await choice.selectOption(profile);
			await confirmed.click();
			await expect(page.locator("#roster-notice")).toContainText(
				"Avsluta lokal sparning",
			);
			await page.reload();
			await btn(page, "Återuppta sparad match").click();
			await startTab.click();
			await expect(choice).toHaveValue(fibaProfile);
			await expect(page.locator("#profile-title")).toHaveText(
				"Senior · FIBA standard 2026",
			);
		}
		await matchTab.click();
		await expect(btn(page, "Starta matchen")).toBeEnabled();
	},
);

test("senior reminder is informational about official clock and opportunity observations", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#305 visual-first substitution reminder",
		},
	],
}, async ({ page }) => {
	await page.goto("./");
	await page.getByLabel("Matchprofil", { exact: true }).selectOption(profile);
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await btn(page, "Bekräfta trupp och fortsätt").click();
	const reminder = page.locator("#rotation-reminder");
	const cue = page.locator("#rotation-reminder-message");
	await expect(reminder).toBeHidden();
	await page.clock.install();
	await btn(page, "Starta matchen").click();
	await expect(cue).toHaveText("Registrera officiell klocka");
	await expect(page.locator("#rotation-reminder-time")).toBeHidden();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await observe(page, "600", "running", "unknown");
	await page.clock.fastForward(60000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await expect(cue).toHaveText("Registrera officiell klocka");
	await observe(page, "480", "stopped", "confirmed-lineup");
	await expect(cue).toHaveText("Kontrollera bytesmöjlighet");
	await expect(page.locator("#clock-card")).toHaveAttribute(
		"data-cue",
		"neutral",
	);
	await expect(page.locator("#rotation-apply")).toBeHidden();
	await expect(page.locator("#rotation-lists")).toBeHidden();
	await observe(page, "480", "running", "unknown");
	await observe(page, "0", "stopped", "confirmed-lineup");
	await btn(page, "Avsluta period").click();
	await expect(cue).toHaveText("Kontrollera bytesmöjlighet");
});

for (const selectedProfile of [profile, fibaProfile])
	test(
		`coach estimate is optional and cannot become official time: ${selectedProfile}`,
		requirement,
		async ({ page }) => {
			await page.clock.install({ time: new Date("2026-09-05T08:59:00") });
			await page.clock.pauseAt(new Date("2026-09-05T09:00:00"));
			await page.goto("./");
			await page
				.getByLabel("Matchprofil", { exact: true })
				.selectOption(selectedProfile);
			await page.getByLabel("Antal spelare", { exact: true }).fill("6");
			await btn(page, "Bekräfta trupp och fortsätt").click();
			const toggle = page.getByLabel("Visa uppskattad tid (tränarstöd)", {
				exact: true,
			});
			const estimate = page.locator("#standard-estimate");
			await expect(toggle).not.toBeChecked();
			await expect(estimate).toBeHidden();
			await btn(page, "Starta matchen").click();
			await observe(page, "600", "running", "unknown");
			await toggle.check();
			await expect(estimate).toHaveText("—");
			await observe(page, "600", "running", "unknown");
			await expect(estimate).toHaveText("10:00");
			await page.clock.fastForward(60000);
			await expect(estimate).toHaveText("09:00");
			await expect(page.getByTestId("remaining")).toHaveText("10:00");
			await expect(page.getByTestId("elapsed")).toHaveText("00:00");
			await expect(page.locator("#standard-clock-remaining")).toHaveValue(
				"600",
			);
			await observe(page, "550", "stopped", "confirmed-lineup");
			await expect(page.getByTestId("elapsed")).toHaveText("00:50");
			await page.clock.fastForward(60000);
			await expect(estimate).toHaveText("09:10");
			await observe(page, "550", "running", "unknown");
			await page.clock.fastForward(600000);
			await expect(estimate).toHaveText("00:00");
			await expect(btn(page, "Avsluta period")).toBeHidden();
			await expect(page.getByTestId("remaining")).toHaveText("09:10");
			await expect(page.getByTestId("elapsed")).toHaveText("00:50");
			await observe(page, "560", "running", "unknown");
			await expect(estimate).toHaveText("—");
			await page.locator("#standard-clock-remaining").fill("560");
			await btn(page, "Registrera klockkorrigering").click();
			await expect(estimate).toHaveText("09:20");
			await page.evaluate(() => {
				Object.defineProperty(document, "hidden", {
					configurable: true,
					value: true,
				});
				document.dispatchEvent(new Event("visibilitychange"));
				Object.defineProperty(document, "hidden", {
					configurable: true,
					value: false,
				});
				document.dispatchEvent(new Event("visibilitychange"));
			});
			await expect(estimate).toHaveText("—");
			await page.clock.fastForward(60000);
			await expect(estimate).toHaveText("—");
			await observe(page, "560", "running", "unknown");
			await expect(estimate).toHaveText("09:20");
			await toggle.uncheck();
			await expect(estimate).toBeHidden();
			await toggle.check();
			await expect(estimate).toHaveText("—");
		},
	);

test(
	"senior confirmed placements and their planned history remain separate from actual play",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption(fibaProfile);
		await page
			.getByRole("spinbutton", { name: "Antal spelare", exact: true })
			.fill("8");
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await btn(page, "Planera placeringar").click();
		await btn(page, "Föreslå placeringar").click();
		await btn(page, "Bekräfta placeringar").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
		await expect(page.locator("#tactical-revisions li")).toContainText(
			"Ej observerad",
		);
		await page.getByRole("tab", { name: "Match", exact: true }).click();
		await expect(page.locator("#last-event")).toHaveText("");
		await expect(page.getByTestId("elapsed")).toHaveText("00:00");
		await btn(page, "Ångra senaste planändring").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(0);
		await expect(page.locator("#tactical-revisions li")).toHaveCount(2);
		await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	},
);

test(
	"senior optional quota failure retains actual and plan until coach explicitly turns recovery off",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption(fibaProfile);
		await page
			.getByRole("spinbutton", { name: "Antal spelare", exact: true })
			.fill("8");
		await btn(page, "Spara match lokalt").click();
		await expect(page.locator("#recovery-status")).toContainText(
			"bekräftat lag",
		);
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await btn(page, "Planera placeringar").click();
		await btn(page, "Föreslå placeringar").click();
		const raw = await savedRecoveryRaw(page);
		await failNextRecoveryWrite(page);
		await btn(page, "Bekräfta placeringar").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(0);
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			raw,
		);
		await expect(page.getByTestId("elapsed")).toHaveText("00:00");
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "590", "stopped", "confirmed-lineup");
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			raw,
		);
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await expect(page.locator("#recovery-status")).toContainText(
			"sparutrymme är fullt",
		);
		await btn(page, "Avsluta lokal sparning (behåll sparad match)").click();
		await expect(btn(page, "Spara match lokalt")).toBeVisible();
		await page.getByRole("tab", { name: "Match", exact: true }).click();
		await btn(page, "Föreslå placeringar").click();
		await btn(page, "Bekräfta placeringar").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			raw,
		);
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	},
);

test(
	"senior explicit matching deletion retains actual play and permits memory-only planning",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption(fibaProfile);
		await btn(page, "Spara match lokalt").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await savedRecoveryRaw(page);
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "590", "stopped", "confirmed-lineup");
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await btn(page, "Planera placeringar").click();
		await btn(page, "Föreslå placeringar").click();
		await btn(page, "Bekräfta placeringar").click();
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		const marker = (id: number) =>
			page
				.locator("#plan-markers")
				.getByRole("button", { name: new RegExp(`^Spelare ${id} `) });
		const firstSpot = await marker(1).getAttribute("data-spot");
		const secondSpot = await marker(2).getAttribute("data-spot");
		const original = JSON.parse(await savedRecoveryRaw(page));
		expect(original.tactical.history.revisions).toHaveLength(1);
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await btn(page, "Radera sparad match").click();
		await expect(page.locator("#recovery-status")).toContainText("raderats");
		await expect(btn(page, "Spara match lokalt")).toBeVisible();
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#tactical-coverage")).toContainText(
			"Tidigare planbeslut är okända",
		);
		await expect(page.locator("#tactical-revisions li")).toHaveCount(0);
		await page.getByRole("tab", { name: "Match", exact: true }).click();
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		await expect(marker(1)).toHaveAttribute("data-spot", firstSpot ?? "");
		await expect(marker(2)).toHaveAttribute("data-spot", secondSpot ?? "");
		await marker(1).click();
		await marker(2).click();
		await expect(marker(1)).toHaveAttribute("data-spot", secondSpot ?? "");
		await expect(marker(2)).toHaveAttribute("data-spot", firstSpot ?? "");
		await expect(page.locator("#plan-markers button")).toHaveCount(5);
		await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
		expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await btn(page, "Spara match lokalt").click();
		expect(JSON.parse(await savedRecoveryRaw(page))).toMatchObject({
			actual: { journal: original.actual.journal },
			tactical: {
				history: {
					coverage: "unknown-prefix",
					revisions: [expect.objectContaining({ provenance: "planned" })],
				},
			},
		});
	},
);

test(
	"senior damaged audit preserves the exact prior bytes until synchronization and explicit restart",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption(fibaProfile);
		await btn(page, "Spara match lokalt").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		await savedRecoveryRaw(page);
		await btn(page, "Starta matchen").click();
		await observe(page, "600", "running", "unknown");
		await observe(page, "590", "stopped", "confirmed-lineup");
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await savedRecoveryRaw(page);
		await page.reload();
		const damaged = await page.evaluate(() => {
			const key = Object.keys(sessionStorage)[0];
			if (!key) throw new Error("Missing saved match key");
			const raw = sessionStorage.getItem(key);
			if (!raw) throw new Error("Missing saved match");
			const prefix = raw.slice(
				0,
				raw.indexOf(',"tactical":') + ',"tactical":'.length,
			);
			const next = `${prefix}{ "damaged": true }}`;
			sessionStorage.setItem(key, next);
			return next;
		});
		await btn(page, "Återuppta sparad match").click();
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await expect(btn(page, "Påbörja ny planhistorik")).toBeHidden();
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			damaged,
		);
		await page
			.getByLabel("Aktuell officiell period", { exact: true })
			.fill("1");
		await page
			.getByLabel("Kvar på officiell klocka (sekunder)", { exact: true })
			.fill("590");
		await page
			.getByLabel("Officiell klocka", { exact: true })
			.selectOption("stopped");
		await btn(page, "Bekräfta aktuellt läge").click();
		const beforeRestart = await page.evaluate(
			() => Object.values(sessionStorage)[0],
		);
		expect(beforeRestart.endsWith(',"tactical":{ "damaged": true }}')).toBe(
			true,
		);
		await expect(btn(page, "Påbörja ny planhistorik")).toBeVisible();
		await btn(page, "Påbörja ny planhistorik").click();
		const restarted = await page.evaluate(() =>
			JSON.parse(Object.values(sessionStorage)[0]),
		);
		expect(restarted.actual.journal).toEqual(
			JSON.parse(beforeRestart).actual.journal,
		);
		expect(restarted.tactical.history).toMatchObject({
			coverage: "unknown-prefix",
			revisions: [],
		});
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	},
);

test(
	"confirmed Easy setup after a Senior capture failure restores existing Easy recovery controls",
	requirement,
	async ({ page }) => {
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption(fibaProfile);
		await btn(page, "Spara match lokalt").click();
		await btn(page, "Bekräfta trupp och fortsätt").click();
		const raw = await savedRecoveryRaw(page);
		await failNextRecoveryWrite(page);
		await btn(page, "Spelare 1 på plan").click();
		await btn(page, "Spelare 6 på bänk").click();
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		const off = btn(page, "Avsluta lokal sparning (behåll sparad match)");
		await expect(off).toBeEnabled();
		await expect(page.locator("#recovery-status")).toContainText(
			"sparutrymme är fullt",
		);
		await selectOrangeU11(page);
		await expect(off).toBeVisible();
		await confirmEasyRoster(page);
		await page.getByRole("tab", { name: "Start", exact: true }).click();
		await expect(off).toBeHidden();
		await expect(btn(page, "Spara match lokalt")).toBeVisible();
		await expect(btn(page, "Återuppta sparad match")).toBeVisible();
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			raw,
		);
	},
);
