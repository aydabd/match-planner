import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { canonicalBasketballFixture } from "./canonicalFixture.js";
import { confirmEasyRoster, selectOrangeU11 } from "./profileFixture.js";

test("local archive requires an explicit open and never guesses a context", async ({
	page,
}) => {
	await page.goto("./");
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Öppna lokal historik" }),
	).toBeVisible();
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(page.getByLabel("Lag", { exact: true })).toBeVisible();
	await expect(page.getByLabel("Lag", { exact: true })).toHaveValue("");
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await expect(page.getByLabel("Lag", { exact: true })).toHaveValue("");
	await page
		.getByLabel("Lag", { exact: true })
		.selectOption({ label: "Lag 1" });
	await page.getByRole("button", { name: "Skapa säsong" }).click();
	await page
		.getByLabel("Säsong", { exact: true })
		.selectOption({ label: "Säsong 1" });
	await page.getByLabel("Ny matchprofil").selectOption({ index: 1 });
	await page.getByRole("button", { name: "Lägg till profil" }).click();
	await page.getByLabel("Arkivprofil").selectOption({ index: 1 });
	await expect(page.getByLabel("Matchdatum")).toHaveValue("");
	await expect(
		page.getByRole("button", { name: "Spara avslutad match" }),
	).toBeDisabled();
	await page.setViewportSize({ width: 320, height: 640 });
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.getByRole("tab", { name: "Statistik", exact: true }).click();
	await expect(page.getByText("0 av 0 matcher med mätdata")).toBeVisible();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await expect(page.getByText("Inga uppmätta värden.")).toBeVisible();
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await page.getByRole("button", { name: "Stäng lokal historik" }).click();
	await expect(page.getByLabel("Lag", { exact: true })).toBeHidden();
	await page.reload();
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(page.getByLabel("Lag", { exact: true })).toHaveValue("");
	await expect(page.getByRole("option", { name: "Lag 1" })).toBeAttached();
});

for (const incomplete of [false, true]) {
	test(`archives terminal ${incomplete ? "incomplete" : "observed"} match once, filters it and confirms deletion`, async ({
		page,
	}) => {
		await page.clock.install({ time: new Date("2026-09-05T08:59:00") });
		await page.clock.pauseAt(new Date("2026-09-05T09:00:00"));
		await page.goto("./");
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		await selectOrangeU11(page);
		await page.getByLabel("Spelarnamn").selectOption("named");
		for (let player = 1; player <= 8; player++) {
			await page.getByLabel("Nytt namn").fill(`Fiktiv ${player}`);
			await page
				.getByRole("button", { name: "Lägg till", exact: true })
				.click();
		}
		await confirmEasyRoster(page);
		for (let period = 1; period <= 8; period++) {
			await page.locator("#start").click();
			if (period === 1 && incomplete) {
				await page.clock.fastForward(10000);
				await page
					.getByRole("button", { name: "Spelare 1: Fiktiv 1 på plan" })
					.click();
				await page
					.getByRole("button", { name: "Ta ur spel: Fiktiv 1 (1)" })
					.click();
				await page.clock.fastForward(10000);
				await page
					.getByRole("button", { name: "Spelare 1 Fiktiv 1 Ej tillgänglig" })
					.click();
				await page
					.getByRole("button", { name: "Bekräfta på plats: Fiktiv 1 (1)" })
					.click();
				await page
					.getByRole("button", {
						name: "Spelare 1 Fiktiv 1 Fyll plats på bänk",
					})
					.click();
				await page.clock.fastForward(220000);
			} else await page.clock.fastForward(240000);
			await page.getByRole("button", { name: "Avsluta period" }).click();
		}
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		await page.getByRole("button", { name: "Öppna lokal historik" }).click();
		await page.getByRole("button", { name: "Skapa lag" }).click();
		await page
			.getByLabel("Lag", { exact: true })
			.selectOption({ label: "Lag 1" });
		await page.getByRole("button", { name: "Skapa säsong" }).click();
		await page
			.getByLabel("Säsong", { exact: true })
			.selectOption({ label: "Säsong 1" });
		await page.getByLabel("Ny matchprofil").selectOption({ index: 3 });
		await page.getByRole("button", { name: "Lägg till profil" }).click();
		await page.getByLabel("Arkivprofil").selectOption({ index: 1 });
		await page.getByLabel("Matchdatum").fill("2026-09-05");
		await page.getByLabel("Mätdata").selectOption("observed");
		await page.getByRole("button", { name: "Spara avslutad match" }).click();
		await expect(page.locator("#history-status")).toHaveText(
			"Historiken sparades.",
		);
		await page.getByRole("button", { name: "Spara avslutad match" }).click();
		await expect(page.locator("#history-status")).toContainText("finns redan");
		await expect(page.locator("#history-records li")).toHaveCount(1);
		const saved = await page.evaluate(() =>
			Object.entries(sessionStorage).filter(([key]) =>
				key.startsWith("matchplanner:history:"),
			),
		);
		expect(saved).toHaveLength(1);
		expect(saved[0]?.[1]).not.toContain("Fiktiv");
		expect(await page.evaluate(() => localStorage.length)).toBe(0);
		await page.getByLabel("Matchdatum").fill("2026-09-06");
		await page.getByRole("button", { name: "Spara avslutad match" }).click();
		await expect(page.locator("#history-status")).toContainText(
			"andra uppgifter",
		);
		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(
			page.getByText(
				incomplete
					? "0 av 1 matcher med mätdata"
					: "1 av 1 matcher med mätdata",
			),
		).toBeVisible();
		if (incomplete) {
			await expect(
				page.getByText("1 matcher med ofullständig observation"),
			).toBeVisible();
			await expect(page.getByText("Inga uppmätta värden.")).toBeVisible();
		} else {
			await expect(
				page.getByText(
					"Speltillfällen: 4 av 8 uttagningar (inte unika spelare)",
				),
			).toBeVisible();
		}
		await page.getByLabel("Från (valfritt)").fill("2026-09-06");
		await expect(page.getByText("0 av 0 matcher med mätdata")).toBeVisible();
		await page.getByLabel("Från (valfritt)").fill("2026-09-05");
		await page.getByLabel("Till (valfritt)").fill("2026-09-05");
		await expect(
			page.getByText(
				incomplete
					? "0 av 1 matcher med mätdata"
					: "1 av 1 matcher med mätdata",
			),
		).toBeVisible();
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		page.once("dialog", (dialog) => dialog.dismiss());
		await page
			.getByRole("button", { name: "Radera match 1", exact: true })
			.click();
		await expect(page.locator("#history-records li")).toHaveCount(1);
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Radera match 1", exact: true })
			.click();
		await expect(page.locator("#history-records li")).toHaveCount(0);
	});
}

test("local nested preview denies archive access instead of falling back", async ({
	page,
}) => {
	await page.goto("./");
	test.skip(
		new URL(page.url()).pathname === "/",
		"Only the nested local preview exercises denied scope",
	);
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(page.locator("#history-status")).toContainText("inte tillåten");
	await expect(page.getByLabel("Lag", { exact: true })).toBeHidden();
	expect(
		await page.evaluate(() => [localStorage.length, sessionStorage.length]),
	).toEqual([0, 0]);
});

test("canonical history leases preserve production and recover a completed match without duplication", async ({
	page,
	context,
}) => {
	const { origin, production, preview, otherPreview } =
		await canonicalBasketballFixture(context);
	const productionKey = `matchplanner:history:v1:${origin}:/match-planner:basketball:production`;
	const recoveryKey = `matchplanner:recovery:v1:${origin}:/match-planner:basketball:production`;
	const start = new Date("2026-09-05T09:00:00");
	await page.clock.install({ time: new Date(start.getTime() - 60000) });
	await page.clock.pauseAt(start);
	await page.goto(origin + production);
	await selectOrangeU11(page);
	await confirmEasyRoster(page);
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
	await page.getByRole("tab", { name: "Match", exact: true }).click();
	for (let period = 1; period <= 8; period++) {
		await page.locator("#start").click();
		await page.clock.fastForward(240000);
		await page.getByRole("button", { name: "Avsluta period" }).click();
	}
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Öppna lokal historik" }),
	).toBeVisible();
	expect(
		await page.evaluate((key) => localStorage.getItem(key), productionKey),
	).toBeNull();
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await page
		.getByLabel("Lag", { exact: true })
		.selectOption({ label: "Lag 1" });
	await page.getByRole("button", { name: "Skapa säsong" }).click();
	await page
		.getByLabel("Säsong", { exact: true })
		.selectOption({ label: "Säsong 1" });
	await page.getByLabel("Ny matchprofil").selectOption({ index: 3 });
	await page.getByRole("button", { name: "Lägg till profil" }).click();
	await page.getByLabel("Arkivprofil").selectOption({ index: 1 });
	await page.getByLabel("Matchdatum").fill("2026-09-05");
	await page.getByLabel("Mätdata").selectOption("observed");
	await page.getByRole("button", { name: "Spara avslutad match" }).click();
	await expect(page.locator("#history-status")).toHaveText(
		"Historiken sparades.",
	);
	const readProduction = (target: Page) =>
		target.evaluate(
			({ productionKey, recoveryKey }) => ({
				history: localStorage.getItem(productionKey),
				recovery: localStorage.getItem(recoveryKey),
			}),
			{ productionKey, recoveryKey },
		);
	const saved = await readProduction(page);
	expect(saved.history).not.toBeNull();
	expect(saved.recovery).not.toBeNull();
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	const second = await context.newPage();
	await second.clock.install({ time: new Date(start.getTime() + 1920000) });
	await second.goto(origin + production);
	await second.getByRole("tab", { name: "Data", exact: true }).click();
	await second.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(second.locator("#history-status")).toContainText(
		"En annan flik",
	);
	expect(await readProduction(second)).toEqual(saved);

	// Explicit persisted lifecycle events exercise the handlers, not a claim that
	// Playwright was able to put this page into Chromium's native BFCache.
	await page.evaluate(() =>
		window.dispatchEvent(
			new PageTransitionEvent("pagehide", { persisted: true }),
		),
	);
	await expect(page.getByLabel("Lag", { exact: true })).toBeHidden();
	await page.evaluate(() =>
		window.dispatchEvent(
			new PageTransitionEvent("pageshow", { persisted: true }),
		),
	);
	await expect(
		page.getByRole("button", { name: "Öppna lokal historik" }),
	).toBeVisible();
	await expect
		.poll(() =>
			second.evaluate(
				async (keys) =>
					(await navigator.locks.query()).held?.some((lock) =>
						keys.includes(lock.name ?? ""),
					) ?? false,
				[productionKey, recoveryKey],
			),
		)
		.toBe(false);
	await second.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(second.locator("#history-status")).toContainText("öppen");
	await second
		.getByLabel("Lag", { exact: true })
		.selectOption({ label: "Lag 1" });
	await second
		.getByLabel("Säsong", { exact: true })
		.selectOption({ label: "Säsong 1" });
	await second.getByLabel("Arkivprofil").selectOption({ index: 1 });
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.getByTestId("elapsed")).toHaveText("32:00");
	await second.getByRole("tab", { name: "Data", exact: true }).click();
	await second.getByLabel("Matchdatum").fill("2026-09-05");
	await second.getByLabel("Mätdata").selectOption("observed");
	await second.getByRole("button", { name: "Spara avslutad match" }).click();
	await expect(second.locator("#history-status")).toContainText("finns redan");
	await expect(second.locator("#history-records li")).toHaveCount(1);
	expect((await readProduction(second)).history).toBe(saved.history);

	// Real navigation releases the production lease and the canonical preview
	// writes a separate session key, not the production history key.
	await second.goto(origin + preview);
	const productionAfterRecovery = await readProduction(second);
	expect(productionAfterRecovery.history).toBe(saved.history);
	await second.getByRole("tab", { name: "Data", exact: true }).click();
	await second.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(second.getByLabel("Lag", { exact: true })).toBeVisible();
	await expect(second.getByRole("option", { name: "Lag 1" })).toHaveCount(0);
	await second.getByRole("button", { name: "Skapa lag" }).click();
	const previewKey = `matchplanner:history:v1:${origin}:/match-planner:basketball:preview:42:${"a".repeat(40)}`;
	const previewRaw = await second.evaluate(
		(key) => sessionStorage.getItem(key),
		previewKey,
	);
	expect(previewRaw).not.toBeNull();
	expect(await readProduction(second)).toEqual(productionAfterRecovery);
	await second.goto(origin + otherPreview);
	await second.getByRole("tab", { name: "Data", exact: true }).click();
	await second.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(second.getByLabel("Lag", { exact: true })).toBeVisible();
	await expect(second.getByRole("option", { name: "Lag 1" })).toHaveCount(0);
	expect(
		await second.evaluate((key) => sessionStorage.getItem(key), previewKey),
	).toBe(previewRaw);
	expect(await readProduction(second)).toEqual(productionAfterRecovery);
	await second.goBack();
	await second.getByRole("tab", { name: "Data", exact: true }).click();
	await expect(
		second.getByRole("button", { name: "Öppna lokal historik" }),
	).toBeVisible();
	await expect(second.getByLabel("Lag", { exact: true })).toBeHidden();
	await second.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(second.getByLabel("Lag", { exact: true })).toBeVisible();
	await expect(second.getByRole("option", { name: "Lag 1" })).toBeAttached();
	// The production tab can acquire the lease after the second tab's navigation.
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await expect(page.locator("#history-status")).toContainText("öppen");
	expect((await readProduction(page)).history).toBe(saved.history);
});

test("corrupt and oversized canonical history remain untouched until confirmed deletion", async ({
	page,
	context,
}) => {
	const { origin, production } = await canonicalBasketballFixture(context);
	const key = `matchplanner:history:v1:${origin}:/match-planner:basketball:production`;
	await page.goto(origin + production);
	await page.evaluate(() =>
		localStorage.setItem("unrelated-setting", "untouched"),
	);
	for (const fixture of [
		{ raw: "{", message: "ogiltig" },
		{ raw: "x".repeat(1024 * 1024 + 1), message: "för stor" },
	]) {
		await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), {
			key,
			raw: fixture.raw,
		});
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		await page.getByRole("button", { name: "Öppna lokal historik" }).click();
		await expect(page.locator("#history-status")).toContainText(
			fixture.message,
		);
		await expect(page.getByLabel("Lag", { exact: true })).toBeHidden();
		const readRaw = () =>
			page.evaluate((key) => localStorage.getItem(key), key);
		expect(await readRaw()).toBe(fixture.raw);
		page.once("dialog", (dialog) => dialog.dismiss());
		await page.getByRole("button", { name: "Radera all historik" }).click();
		expect(await readRaw()).toBe(fixture.raw);
		page.once("dialog", (dialog) => dialog.accept());
		await page.getByRole("button", { name: "Radera all historik" }).click();
		await expect(page.locator("#history-status")).toContainText("raderades");
		expect(await readRaw()).toBeNull();
		expect(
			await page.evaluate(() => localStorage.getItem("unrelated-setting")),
		).toBe("untouched");
		await page.getByRole("button", { name: "Stäng lokal historik" }).click();
	}
});
