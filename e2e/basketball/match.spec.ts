import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Browser time is controlled independently of the real test runner time.
const START = new Date("2026-09-05T09:00:00");
test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: new Date(START.getTime() - 60000) });
	await page.clock.pauseAt(START);
	await page.goto("./");
});

test("coach chooses roster and records an early substitution without restarting the clock", async ({
	page,
}) => {
	await page.getByLabel("Antal spelare").fill("6");
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page.getByRole("button", { name: "Spelare 5 på bänk" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på plan" }),
	).toBeVisible();
	await page.getByRole("button", { name: "Starta period" }).click();
	await page.clock.fastForward(10000);
	await page.getByRole("button", { name: "Spelare 5 på plan" }).click();
	await page.getByRole("button", { name: "Spelare 1 på bänk" }).click();
	await expect(
		page.getByRole("list", { name: "Registrerade byten" }),
	).toContainText("00:10");
	await expect(
		page.getByRole("list", { name: "Registrerade byten" }),
	).toContainText("Avvikelse");
	await expect(page.locator("#last-event")).toContainText("Avvikelse");
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await expect(page.getByTestId("remaining")).toHaveText("03:40");
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:10 00:10" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 6 00:00 00:20" }),
	).toBeVisible();
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.fastForward(60000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	await page.clock.fastForward(3000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:23");
});

test("rejects out-of-range roster sizes and cancels a lineup selection", async ({
	page,
}) => {
	const count = page.getByLabel("Antal spelare");
	const kickoff = page.getByRole("button", { name: "Starta period" });
	await count.fill("6");
	await expect(kickoff).toBeDisabled();
	await expect(page.locator("#roster-notice")).toContainText(
		"Bekräfta antalet spelare",
	);
	for (const value of ["3", "21"]) {
		await count.fill(value);
		await expect(kickoff).toBeDisabled();
		await page.getByRole("button", { name: "Skapa lag" }).click();
		await expect(
			page.getByRole("button", { name: "Spelare 8 på bänk" }),
		).toBeVisible();
	}
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på bänk" }),
	).toBeEnabled();
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på bänk" }),
	).toBeDisabled();
	await count.fill("4");
	await expect(kickoff).toBeDisabled();
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på bänk" }),
	).toHaveCount(0);
	await expect(kickoff).toBeEnabled();
	await expect(page.locator("#roster-notice")).toHaveText("");
	await kickoff.click();
	await expect(count).toBeDisabled();
	await expect(page.getByRole("button", { name: "Skapa lag" })).toBeDisabled();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);
});

test("all eight periods need an explicit end and a new start", async ({
	page,
}) => {
	for (let period = 1; period <= 8; period++) {
		await page.getByRole("button", { name: "Starta period" }).click();
		await page.clock.fastForward(240000);
		await expect(page.getByTestId("remaining")).toHaveText("00:00");
		await expect(page.getByTestId("period")).toHaveText(`${period} / 8`);
		await expect(
			page.getByRole("button", { name: "Starta period" }),
		).toBeDisabled();
		await page.getByRole("button", { name: "Avsluta period" }).click();
		if (period === 1) {
			await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
			await page.getByRole("button", { name: "Spelare 5 på bänk" }).click();
			await expect(
				page.getByRole("list", { name: "Registrerade byten" }),
			).toContainText("Periodpaus");
		}
	}
	await expect(
		page.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("32:00");
	await expect(
		page.getByRole("row", { name: "Spelare 1 04:00 28:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 5 28:00 04:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 2 32:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Starta period" }),
	).toBeDisabled();
});

test("match remains local, preserves existing storage and is accessible", async ({
	page,
}) => {
	const requests: string[] = [];
	const browserErrors: string[] = [];
	const assets: string[] = [];
	const mount = process.env.BASKETBALL_PREVIEW_BASE_PATH ?? "/";
	page.on("pageerror", (error) => browserErrors.push(error.message));
	page.on("console", (message) => {
		if (message.text().includes("Content Security Policy"))
			browserErrors.push(message.text());
	});
	page.on("request", (r) => requests.push(r.url()));
	page.on("response", (response) => {
		if (response.ok() || response.status() === 304)
			assets.push(new URL(response.url()).pathname);
	});
	await page.evaluate(() =>
		localStorage.setItem("unrelated-setting", "unchanged"),
	);
	await page.reload();
	expect(new URL(page.url()).pathname).toBe(mount);
	for (const extension of [".js", ".css"]) {
		expect(
			assets.some(
				(path) =>
					path.startsWith(`${mount}assets/`) && path.endsWith(extension),
			),
		).toBe(true);
	}
	await page.getByRole("button", { name: "Starta period" }).click();
	await page.clock.fastForward(2000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:02");
	const state = await page.evaluate(async () => ({
		local: Object.keys(localStorage),
		session: Object.keys(sessionStorage),
		workers: (await navigator.serviceWorker.getRegistrations()).length,
		caches: await caches.keys(),
		databases: await indexedDB.databases(),
		sentinel: localStorage.getItem("unrelated-setting"),
	}));
	expect(state).toEqual({
		local: ["unrelated-setting"],
		session: [],
		workers: 0,
		caches: [],
		databases: [],
		sentinel: "unchanged",
	});
	expect(
		requests.every((url) => {
			const target = new URL(url);
			return (
				target.origin === new URL(page.url()).origin &&
				target.pathname.startsWith(mount)
			);
		}),
	).toBe(true);
	// Axe needs real browser timers; stop match time so the screen remains stable.
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	expect(browserErrors).toEqual([]);
	await page.reload();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await expect(
		page.getByText(
			"Matchen sparas inte. Om du laddar om sidan försvinner den.",
			{ exact: true },
		),
	).toBeVisible();
});
