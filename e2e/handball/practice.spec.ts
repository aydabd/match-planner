import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { canonicalHandballFixture } from "./canonicalFixture.js";
import { planCurrentRoster } from "./prepareMatch.js";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const tab = (page: Page, name: string) =>
	(name === "Planera" || name === "Match"
		? page.locator("#start-tab")
		: page.getByRole("tab", { name, exact: true })
	).click();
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
	await tab(page, "Planera");
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await tab(page, "Planera");
	await click(page, "Hantera sparad match");
	await click(page, "Aktivera lokal sparning");
	await click(page, "Pausa sparning (behåll sparad match)");
}

test("fictional practice records official time and history without changing ordinary records", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#305 #379 #417 preview simulation and local history",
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
	const invitation = page.getByRole("button", { name: "Starta fiktiv övning" });
	const count = page.getByLabel("Antal spelare");
	await expect(invitation).toBeDisabled();
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
	await click(page, "En spelare färre");
	await expect(invitation).toBeEnabled();
	await click(page, "En spelare till");
	await expect(invitation).toBeEnabled();
	await count.fill("0");
	await expect(invitation).toBeDisabled();
	const mode = page.getByLabel("Spelarnamn");
	await mode.selectOption("named");
	await mode.selectOption("numbered");
	await expect(invitation).toBeDisabled();
	await count.fill("8");
	await expect(invitation).toBeEnabled();
	await mode.selectOption("named");
	await page.getByLabel("Spelarens namn").fill("Fiktiv spelare");
	await click(page, "Lägg till");
	await mode.selectOption("numbered");
	await expect(invitation).toBeDisabled();
	await mode.selectOption("named");
	await click(page, "Ta bort spelare 1");
	await mode.selectOption("numbered");
	await expect(invitation).toBeEnabled();
	const profile = page.getByLabel("Matchprofil", { exact: true });
	await profile.selectOption({ label: "U12" });
	await click(page, "Starta fiktiv övning");
	await expect(count).toHaveValue("8");
	await expect(profile.locator("option:checked")).toHaveText("U12");
	await expect(
		page.getByText("Övningsscenario: U12 · 8 spelare"),
	).toBeVisible();
	await expect(
		page.getByText("Du styr alla steg själv", { exact: false }),
	).toBeVisible();
	const statisticsPanel = page.locator("#statistics-panel");
	const dataPanel = page.locator("#data-panel");
	await tab(page, "Statistik");
	await expect(
		statisticsPanel.getByText(
			"HF Syd U11 · 2026-27: 3 fiktiva matcher: 2 helt observerade och 1 ofullständig.",
			{ exact: true },
		),
	).toBeVisible();
	await statisticsPanel
		.getByRole("button", { name: "Öppna Data", exact: true })
		.click();
	await expect(dataPanel.locator("#data-title")).toBeFocused();
	await click(page, "Öppna fiktiv historik");
	await click(page, "Skapa arkivlag");
	await tab(page, "Statistik");
	await statisticsPanel
		.getByRole("button", { name: "Ladda fiktiva exempelmatcher", exact: true })
		.click();
	await expect(page.getByRole("tab", { name: "Statistik" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.locator("#history-stat-context")).toBeFocused();
	await expect(page.locator("#history-stat-context")).toHaveText(
		"Lag 2 · Säsong 1 · HF Syd U11 · 2026-27",
	);
	await expect(
		statisticsPanel.getByText("2 matcher helt observerade", { exact: true }),
	).toBeVisible();
	await expect(
		statisticsPanel.getByText("1 matcher med delvis observerad speltid", {
			exact: true,
		}),
	).toBeVisible();
	await tab(page, "Planera");
	await expect(profile.locator("option:checked")).toHaveText("U12");
	await profile.selectOption({ label: "U11" });
	await expect(
		page.getByText("Övningsscenario: U11 · 8 spelare"),
	).toBeVisible();
	await expect(page.getByLabel("Spelarnamn")).toBeDisabled();
	await expect(
		page.getByText("Fiktiv övning · inga data sparas på enheten"),
	).toBeVisible();
	await click(page, "Skapa lag");
	await expect(
		page.getByText("Du styr alla steg själv", { exact: false }),
	).toBeHidden();
	await page.getByText("Om övningen", { exact: true }).click();
	await expect(
		page.getByText("Du styr alla steg själv", { exact: false }),
	).toBeVisible();
	await page.getByText("Om övningen", { exact: true }).click();
	await planCurrentRoster(page);
	await click(page, "Aktivera anfallsplan");
	await page.locator("#plan-apply").click();
	await expect(
		page.locator("#court-players button[data-player-id]"),
	).toHaveCount(7);
	const advance = page.getByRole("button", {
		name: "Spola fram 30 s",
		includeHidden: true,
	});
	const checkpoint = page.getByRole("button", {
		name: "Till nästa byteskontroll",
		includeHidden: true,
	});
	await expect(advance).toBeHidden();
	await expect(advance).toBeDisabled();
	await expect(checkpoint).toBeHidden();
	await expect(checkpoint).toBeDisabled();
	const boardParent = await page
		.locator(".lineup-panel")
		.evaluateHandle((board) => board.parentElement);
	await page.locator("#start").click();
	expect(
		await page
			.locator(".lineup-panel")
			.evaluate((board, parent) => board.parentElement === parent, boardParent),
	).toBe(true);
	await expect(page.locator("#court-surface")).toBeInViewport();
	await expect(page.locator("#elapsed")).toBeInViewport();
	await expect(advance).toBeVisible();
	await expect(advance).toBeEnabled();
	await expect(checkpoint).toBeVisible();
	await expect(checkpoint).toBeDisabled();
	await click(page, "Spola fram 30 s");
	await expect(page.locator("#official-time")).toHaveValue("00:30");
	await click(page, "Spelare 2 V6 på plan");
	await click(page, "Spelare 3 M6 på plan");
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 3");
	await expect(page.locator("#court-role-M6")).toContainText("Spelare 2");
	await expect(page.locator("#official-time")).toHaveValue("00:30");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.getByLabel("Bollinnehav").selectOption("opponent");
	await page.getByLabel("Utträdesordning").selectOption("true");
	await page.getByLabel("Observerat undantag av domare").selectOption("false");
	await click(page, "Spelare 7 H9 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(page.locator("#court-role-H9")).toContainText("Spelare 8");
	await expect(page.locator("#last-event")).toHaveAttribute(
		"data-deviation",
		"true",
	);
	await expect(page.locator("#last-event")).toContainText("Avvikelse");
	await expect(page.locator("#last-event-pair dd")).toHaveText([
		"Spelare 7",
		"Spelare 8",
	]);
	await click(page, "Aktivera bytespåminnelser");
	await expect(checkpoint).toBeDisabled();
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("2");
	await expect(page.locator("#review-status")).toContainText("02:00");
	await expect(checkpoint).toBeEnabled();
	await checkpoint.click();
	await expect(checkpoint).toBeDisabled();
	await expect(page.locator("#official-time")).toHaveValue("02:30");
	await expect(page.locator("#review-message")).toHaveText(
		"Dags att kontrollera byte",
	);
	await expect(page.locator("#review-time")).toHaveText("00:00");
	const proposal = page.getByRole("button", {
		name: "Registrera föreslaget byte",
	});
	await expect(proposal).toBeEnabled();
	await expect(proposal).toBeFocused();
	await expect(
		page.getByRole("button", {
			name: "Spelare 7 Tillgänglig utanför plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Spelare 8 H9 på plan", exact: true }),
	).toBeVisible();
	await click(page, "Hoppa över förslaget");
	await expect(checkpoint).toBeEnabled();
	await click(page, "Stoppa klockan");
	await expect(checkpoint).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Spola fram 30 s" }),
	).toBeDisabled();
	await click(page, "Återuppta klockan");
	await expect(checkpoint).toBeEnabled();
	await click(page, "Till halvleksslut");
	await expect(checkpoint).toBeDisabled();
	await expect(page.locator("#official-time")).toHaveValue("20:00");
	await expect(page.getByTestId("elapsed")).toHaveText("20:00");
	await expect(page.getByTestId("remaining")).toHaveText("00:00");
	await click(page, "Avsluta halvlek");
	await expect(advance).toBeHidden();
	await expect(advance).toBeDisabled();
	await page.locator("#start").click();
	await click(page, "Till halvleksslut");
	await click(page, "Avsluta halvlek");
	await tab(page, "Matchrapport");
	await expect(page.locator("#report-phase")).toContainText("Avslutad");
	await expect(page.locator("#nominal-time")).toHaveText("40:00");
	await expect(page.getByTestId("measured")).toHaveText("40:00");
	await expect(page.locator("#quality")).toHaveText("Mätta intervall");
	for (const [player, played, rest] of [
		[7, "00:30", "39:30"],
		[8, "39:30", "00:30"],
	] as const) {
		await expect(
			page
				.getByRole("row")
				.filter({
					has: page.getByRole("rowheader", {
						name: `Spelare ${player}`,
						exact: true,
					}),
				})
				.getByRole("cell"),
		).toHaveText([
			played,
			`Tillgänglig utanför plan: ${rest} Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00`,
			"00:00",
		]);
	}
	await expect(page.locator("#substitution-count")).toHaveText("1");
	await expect(page.locator("#deviation-count")).toHaveText("1");
	await tab(page, "Statistik");
	await expect(
		statisticsPanel.getByText("2 matcher helt observerade", { exact: true }),
	).toBeVisible();
	await statisticsPanel
		.getByRole("button", { name: "Öppna Data", exact: true })
		.click();
	await expect(dataPanel.locator("#data-title")).toBeFocused();
	await expect(page.getByRole("tab", { name: "Data" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(
		dataPanel.getByRole("button", {
			name: "Ladda fiktiva exempelmatcher",
			exact: true,
		}),
	).toBeDisabled();
	await expect(
		dataPanel.getByLabel("Lag", { exact: true }).locator("option"),
	).toHaveText(["Välj", "Lag 1", "Lag 2"]);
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
	await page.getByLabel("Från (valfritt)").fill("2026-09-04");
	await page.getByLabel("Till (valfritt)").fill("2026-09-04");
	for (const fact of [
		"1 matcher helt observerade",
		"0 matcher med delvis observerad speltid",
		"Registrerad matchtid: 40:00",
		"Speltillfällen: 8 av 8 uttagningar (inte unika spelare)",
		"Speltid: 280:00 · Mätt tid utanför plan: 40:00 (tillgänglighet ej bedömd)",
		"Avvikelser: 1 · Ej bedömda byten: 0",
	])
		await expect(page.getByText(fact, { exact: true })).toBeVisible();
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
		await tab(page, "Statistik");
		await expect(
			page.getByRole("button", {
				name: "Ladda fiktiva exempelmatcher",
				exact: true,
				includeHidden: true,
			}),
		).toHaveCount(0);
		await expect(
			page.getByRole("button", {
				name: "Öppna Data",
				exact: true,
				includeHidden: true,
			}),
		).toHaveCount(0);
	}
});
