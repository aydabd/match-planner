import { readdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { hasPreviewPracticeMarker } from "../../scripts/production-practice-markers.ts";
import { parseBasketballSnapshot } from "../../src/sports/basketball/recoverySnapshot.js";
import { canonicalBasketballFixture } from "./canonicalFixture.js";
import { selectOrangeU11 } from "./profileFixture.js";

const requirements = {
	tag: ["@business", "@critical"],
	annotation: [
		{ type: "requirement", description: "#305" },
		{ type: "requirement", description: "#416" },
	],
};
async function show(page: Page, name: string) {
	await page.getByRole("tab", { name, exact: true }).click();
}
async function seedRecovery(page: Page) {
	await selectOrangeU11(page);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await show(page, "Start");
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
}
async function seedHistory(page: Page) {
	await show(page, "Data");
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await expect(page.getByRole("option", { name: "Lag 1" })).toBeAttached();
}
const stored = (page: Page) =>
	page.evaluate(() => ({
		local: Object.entries(localStorage).sort(),
		session: Object.entries(sessionStorage).sort(),
	}));

test(
	"exact preview offers isolated fictional practice and real period transitions",
	requirements,
	async ({ page, context }) => {
		await page.clock.install({ time: new Date("2026-09-05T08:59:00") });
		await page.clock.pauseAt(new Date("2026-09-05T09:00:00"));
		await page.goto("./");
		const practice = page.getByRole("button", { name: "Starta fiktiv övning" });
		if (new URL(page.url()).pathname === "/") {
			await expect(practice).toHaveCount(0);
			for (const name of readdirSync("dist-basketball/assets").filter(
				(name) => name.endsWith(".js") || name.endsWith(".css"),
			)) {
				expect(
					hasPreviewPracticeMarker(
						readFileSync(`dist-basketball/assets/${name}`, "utf8"),
					),
				).toBe(false);
			}
			expect(
				hasPreviewPracticeMarker(
					readFileSync("dist-basketball/index.html", "utf8"),
				),
			).toBe(false);
			return;
		}
		const actualMount = new URL(page.url()).pathname;
		const { origin, production, preview } = await canonicalBasketballFixture(
			context,
			actualMount,
		);
		await page.goto(origin + production);
		await seedRecovery(page);
		await seedHistory(page);
		await page.goto(origin + preview);
		await expect(practice).toBeVisible();
		await seedHistory(page);
		await show(page, "Start");
		await expect(practice).toBeDisabled();
		await page.reload();
		await seedRecovery(page);
		await expect(practice).toBeDisabled();
		const productionBeforePractice = (await stored(page)).local;
		await page.reload();
		await page.getByRole("button", { name: "Spara match lokalt" }).click();
		await expect(page.locator("#recovery-status")).toContainText(
			"En sparad match finns",
		);
		// Returning to Start after ordinary recovery has opened must not allow switching modes.
		await show(page, "Start");
		await expect(practice).toBeDisabled();
		await page.reload();
		const baseline = await stored(page);
		expect(baseline.local).toEqual(productionBeforePractice);
		const [, pr, commit] =
			preview.match(/pulls\/(\d+)\/commits\/sha-([a-f0-9]{40})/) ?? [];
		for (const purpose of ["history", "recovery"]) {
			const key = `matchplanner:${purpose}:v1:${origin}:/match-planner:basketball`;
			expect(
				baseline.local.find(([name]) => name === `${key}:production`)?.[1],
			).toBeTruthy();
			expect(
				baseline.session.find(
					([name]) => name === `${key}:preview:${pr}:${commit}`,
				)?.[1],
			).toBeTruthy();
		}
		const recovery = baseline.session.find(
			([key]) =>
				key ===
				`matchplanner:recovery:v1:${origin}:/match-planner:basketball:preview:${pr}:${commit}`,
		);
		const parsed = parseBasketballSnapshot(recovery?.[1]);
		if (parsed.kind !== "valid")
			throw new Error("Invalid seeded preview recovery");
		const savedWallMs = parsed.snapshot.checkpoint.savedWallMs;
		await selectOrangeU11(page);
		await page.clock.setSystemTime(new Date(savedWallMs + 1000));
		await practice.focus();
		await page.keyboard.press("Enter");
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeVisible();
		const statisticsPanel = page.getByRole("tabpanel", {
			name: "Statistik",
			exact: true,
		});
		const dataPanel = page.getByRole("tabpanel", { name: "Data", exact: true });
		const loadExamples = page.getByRole("button", {
			name: "Ladda fiktiva exempelmatcher",
			exact: true,
		});
		await show(page, "Statistik");
		await expect(statisticsPanel.locator("#history-summary")).toBeEmpty();
		await expect(loadExamples).toBeEnabled();
		await expect(
			statisticsPanel.getByText(
				"Fiktiva exempel i separat arkivprofil (Easy Basket Orange U11): periodpausbyten, avvikelse och ofullständig mätdata.",
				{ exact: true },
			),
		).toBeVisible();
		await show(page, "Data");
		await page
			.getByRole("button", { name: "Öppna fiktiv historik", exact: true })
			.click();
		await page.getByRole("button", { name: "Skapa lag", exact: true }).click();
		await expect(
			dataPanel.getByRole("option", { name: "Lag 1", exact: true }),
		).toBeAttached();
		await show(page, "Statistik");
		await loadExamples.focus();
		await page.keyboard.press("Enter");
		await expect(statisticsPanel.locator("#history-status")).toBeFocused();
		await expect(statisticsPanel.locator("#history-stat-context")).toHaveText(
			"Lag 2 · Säsong 1 · Easy Basket Orange U11",
		);
		await expect(
			statisticsPanel.getByText("2 av 3 matcher med mätdata", { exact: true }),
		).toBeVisible();
		await expect(
			statisticsPanel.getByText("1 matcher med ofullständig observation", {
				exact: true,
			}),
		).toBeVisible();
		await expect(loadExamples).toBeDisabled();
		await show(page, "Data");
		await expect(loadExamples).toBeDisabled();
		await expect(
			dataPanel.getByRole("option", { name: "Lag 1", exact: true }),
		).toBeAttached();
		await show(page, "Start");
		await page
			.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
			.click();
		const advance = page.getByRole("button", { name: "Spola fram 30 s" });
		const boundary = page.getByRole("button", { name: "Till periodslut" });
		const checkpoint = page.getByRole("button", {
			name: "Till nästa byteskontroll",
		});
		await expect(advance).toBeDisabled();
		await expect(checkpoint).toBeDisabled();
		const advice = page.locator("#rotation-status");
		const apply = page.getByRole("button", {
			name: "Bekräfta föreslagna byten",
		});
		await page.locator("#start").click();
		await expect(checkpoint).toBeDisabled();
		await page.getByRole("button", { name: "Visa bytesförslag" }).click();
		await expect(checkpoint).toBeEnabled();
		await expect(apply).toBeHidden();
		await expect(page.getByTestId("elapsed")).toHaveText("00:00");
		await page.clock.runFor(10000);
		await expect(page.getByTestId("elapsed")).toHaveText("00:10");
		await advance.click();
		await expect(page.getByTestId("elapsed")).toHaveText("00:40");
		await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
		await page.getByRole("button", { name: "Spelare 5 på bänk" }).click();
		await expect(page.locator("#last-event")).toContainText("00:40");
		await expect(page.locator("#last-event")).toContainText("Avvikelse");
		await page.locator("#stop").click();
		await expect(boundary).toBeDisabled();
		await expect(checkpoint).toBeDisabled();
		await page.clock.runFor(20000);
		await expect(page.getByTestId("elapsed")).toHaveText("00:40");
		await page.locator("#resume").click();
		await checkpoint.click();
		await expect(checkpoint).toBeDisabled();
		await expect(page.getByTestId("elapsed")).toHaveText("03:00");
		await expect(page.getByTestId("remaining")).toHaveText("01:00");
		await expect(advice).toContainText("Preliminärt förslag inför periodpaus");
		await expect(page.locator("#rotation-reminder-message")).toHaveText(
			"Förbered byte",
		);
		await expect(page.locator("#rotation-reminder-time")).toHaveText("01:00");
		await expect(
			page.getByRole("list", { name: "In", exact: true }),
		).toBeVisible();
		await expect(apply).toBeHidden();
		await expect(
			page.getByRole("button", { name: "Spelare 5 på plan" }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Spelare 1 på bänk" }),
		).toBeVisible();
		await boundary.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("elapsed")).toHaveText("04:00");
		await expect(page.locator("#end")).toBeFocused();
		await expect(boundary).toBeDisabled();
		await expect(advice).toContainText("Bekräfta periodpaus för bytesförslag");
		await expect(apply).toBeHidden();
		await page.clock.resume();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await page.clock.pauseAt(
			new Date((await page.evaluate(() => Date.now())) + 1000),
		);
		await page.locator("#end").click();
		await expect(checkpoint).toBeDisabled();
		await expect(apply).toBeVisible();
		await page.getByRole("button", { name: "Spelare 2 på plan" }).click();
		await page.getByRole("button", { name: "Spelare 6 på bänk" }).click();
		await expect(page.locator("#last-event")).toContainText("04:00");
		await expect(page.locator("#last-event")).toHaveAttribute(
			"data-assessment",
			"rule-matched",
		);
		await page.locator("#start").click();
		await advance.click();
		await expect(page.getByTestId("elapsed")).toHaveText("04:30");
		await page.clock.fastForward(150000);
		await expect(page.getByTestId("elapsed")).toHaveText("07:00");
		await expect(checkpoint).toBeDisabled();
		await page.clock.fastForward(120000);
		await expect(page.getByTestId("elapsed")).toHaveText("08:00");
		await expect(boundary).toBeDisabled();
		await expect(advance).toBeDisabled();
		await page.locator("#end").click();
		for (let period = 3; period <= 8; period++) {
			await page.locator("#start").click();
			if (period === 8) await expect(checkpoint).toBeDisabled();
			await boundary.click();
			await page.locator("#end").click();
		}
		await expect(page.getByTestId("elapsed")).toHaveText("32:00");
		await show(page, "Matchrapport");
		await expect(page.locator("#report-matched")).toHaveText("1");
		await expect(page.locator("#report-deviation")).toHaveText("1");
		await expect(
			page.getByRole("row", { name: "Spelare 1 00:40 31:20" }),
		).toBeVisible();
		await expect(
			page.getByRole("row", { name: "Spelare 5 31:20 00:40" }),
		).toBeVisible();
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeVisible();
		await show(page, "Data");
		await page.clock.resume();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await show(page, "Statistik");
		await page.getByLabel("Från (valfritt)").fill("2026-09-03");
		await expect(page.getByText("Inga uppmätta värden.")).toBeVisible();
		await page.getByLabel("Från (valfritt)").fill("");
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		await page.getByLabel("Matchdatum").fill("2026-09-04");
		await page.getByLabel("Mätdata").selectOption("observed");
		await page.getByRole("button", { name: "Spara avslutad match" }).click();
		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(page.getByText("3 av 4 matcher med mätdata")).toBeVisible();
		await expect(
			page.getByText("Byten i periodpaus: 8", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("Avvikelser: 2", { exact: true }),
		).toBeVisible();
		await page.getByLabel("Från (valfritt)").fill("2026-09-04");
		await page.getByLabel("Till (valfritt)").fill("2026-09-04");
		await expect(page.getByText("1 av 1 matcher med mätdata")).toBeVisible();
		await expect(
			page.getByText("Speltillfällen: 6 av 8 uttagningar (inte unika spelare)"),
		).toBeVisible();
		await expect(
			page.getByText("Största skillnad i speltid inom en match: 1920 sekunder"),
		).toBeVisible();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		expect(await stored(page)).toEqual(baseline);
		await page.clock.setSystemTime(new Date(savedWallMs + 2000));
		await page.getByRole("button", { name: "Avsluta övning" }).click();
		await expect(practice).toBeVisible();
		expect(await stored(page)).toEqual(baseline);
		await selectOrangeU11(page);
		await practice.click();
		await page.clock.setSystemTime(new Date(savedWallMs + 3000));
		await page.reload();
		await expect(practice).toBeVisible();
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeHidden();
		expect(await stored(page)).toEqual(baseline);
	},
);

test(
	"practice preserves the chosen numerical roster and profile without refreshing",
	requirements,
	async ({ page }) => {
		test.skip(!process.env.BASKETBALL_PREVIEW_BASE_PATH, "Exact preview only");
		await page.goto("./");
		const practice = page.getByRole("button", {
			name: "Starta fiktiv övning",
			exact: true,
		});
		const count = page.getByLabel("Antal spelare", { exact: true });
		const profile = page.getByLabel("Matchprofil", { exact: true });
		const mode = page.getByLabel("Spelarnamn", { exact: true });
		await selectOrangeU11(page);
		await page
			.getByRole("button", { name: "Öka antal spelare", exact: true })
			.click();
		await expect(count).toHaveValue("9");
		await expect(practice).toBeEnabled();
		await page
			.getByRole("button", { name: "Minska antal spelare", exact: true })
			.click();
		await expect(count).toHaveValue("8");
		await expect(practice).toBeEnabled();
		await count.fill("2");
		await expect(practice).toBeDisabled();
		await mode.selectOption("named");
		await mode.selectOption("numbered");
		await expect(count).toHaveValue("2");
		await expect(practice).toBeDisabled();
		await count.fill("11");
		await profile.selectOption("basketball.easy-basket-blue-u8-u9.v1");
		await expect(practice).toBeEnabled();

		await mode.selectOption("named");
		await expect(practice).toBeDisabled();
		await page.getByLabel("Nytt namn", { exact: true }).fill("Fiktiv");
		await page.getByRole("button", { name: "Lägg till", exact: true }).click();
		await mode.selectOption("numbered");
		await expect(practice).toBeDisabled();
		await mode.selectOption("named");
		await expect(
			page.getByLabel("Namn för spelare 1", { exact: true }),
		).toHaveValue("Fiktiv");
		await page
			.getByRole("button", { name: "Ta bort spelare 1", exact: true })
			.click();
		await mode.selectOption("numbered");
		await expect(practice).toBeEnabled();

		await practice.click();
		await expect(count).toHaveValue("11");
		await expect(profile).toHaveValue("basketball.easy-basket-blue-u8-u9.v1");
		await expect(mode).toBeDisabled();
		await expect(
			page.getByText("Övningsscenario: Easy Basket Blå U8–U9 · 11 spelare", {
				exact: true,
			}),
		).toBeVisible();
		await expect(
			page.getByText(
				"Bekräfta truppen och starta. Visa bytesförslag för nästa byteskontroll. Prova byten under en period och i periodpaus. Matchrapport visar speltid och avvikelser.",
				{ exact: true },
			),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Bekräfta trupp och fortsätt", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Spelare 3 på plan", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Spelare 4 på bänk", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Spelare 11 på bänk", exact: true }),
		).toBeVisible();
	},
);

test(
	"preview bundle cannot activate from another mount or a query flag",
	requirements,
	async ({ page, context }) => {
		await page.goto("./");
		const { origin, production, otherPreview } =
			await canonicalBasketballFixture(context);
		for (const mount of [production, otherPreview]) {
			await page.goto(`${origin}${mount}?practice=1`);
			await expect(
				page.getByRole("tab", { name: "Start", exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Starta fiktiv övning" }),
			).toHaveCount(0);
		}
	},
);

test(
	"practice checkpoint focus moves to period-end after a delayed clock tick",
	requirements,
	async ({ page }) => {
		test.skip(!process.env.BASKETBALL_PREVIEW_BASE_PATH, "Exact preview only");
		await page.clock.install({ time: new Date("2026-09-05T08:59:00") });
		await page.clock.pauseAt(new Date("2026-09-05T09:00:00"));
		await page.goto("./");
		await selectOrangeU11(page);
		await page.getByRole("button", { name: "Starta fiktiv övning" }).click();
		await page
			.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
			.click();
		await page.locator("#start").click();
		await page.getByRole("button", { name: "Visa bytesförslag" }).click();
		const checkpoint = page.getByRole("button", {
			name: "Till nästa byteskontroll",
		});
		await expect(checkpoint).toBeEnabled();
		await checkpoint.focus();
		await expect(checkpoint).toBeFocused();
		await page.clock.fastForward(250000);
		await expect(page.getByTestId("elapsed")).toHaveText("04:00");
		await expect(checkpoint).toBeDisabled();
		await expect(page.locator("#end")).toBeFocused();
	},
);

test("practice uses the explicitly selected subset and the real selected match clock", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	test.skip(!process.env.BASKETBALL_PREVIEW_BASE_PATH, "Exact preview only");
	await page.clock.install({ time: new Date("2026-09-05T08:59:00") });
	await page.clock.pauseAt(new Date("2026-09-05T09:00:00"));
	await page.goto("./");
	const baseline = await stored(page);
	await selectOrangeU11(page);
	const choice = (id: number) =>
		page.getByRole("checkbox", { name: `Välj spelare ${id}`, exact: true });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await choice(2).uncheck();
	await choice(6).uncheck();
	const exercise = page.getByRole("button", {
		name: "Starta fiktiv övning",
		exact: true,
	});
	await choice(4).uncheck();
	await expect(exercise).toBeDisabled();
	await choice(4).check();
	await expect(exercise).toBeEnabled();
	await exercise.click();
	await expect(
		page.getByText("Övningsscenario: Easy Basket Orange U11 · 4 spelare", {
			exact: true,
		}),
	).toBeVisible();
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt", exact: true })
		.click();
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(page.locator("#bench button")).toHaveCount(0);
	await page.locator("#start").click();
	await page
		.getByRole("button", { name: "Spola fram 30 s", exact: true })
		.click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await show(page, "Matchrapport");
	await expect(page.locator("#participation tr")).toHaveCount(4);
	expect(await stored(page)).toEqual(baseline);
});
