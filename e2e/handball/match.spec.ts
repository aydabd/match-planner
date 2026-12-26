import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const time = (page: Page, value: string) =>
	page.getByLabel("Aktuell officiell tid (mm:ss)").fill(value);
async function setupLineup(page: Page) {
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	for (let id = 1; id <= 7; id++) await click(page, `Spelare ${id} på bänk`);
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
}
async function kickoff(page: Page) {
	await setupLineup(page);
	await click(page, "Starta halvlek");
}
const previewMount = process.env.HANDBALL_PREVIEW_BASE_PATH ?? "/";
test.beforeEach(async ({ page }) => {
	await page.goto("./");
	expect(new URL(page.url()).pathname).toBe(previewMount);
});

test("coach chooses actual kickoff group and swaps at the official observation", async ({
	page,
}) => {
	const start = page.getByRole("button", { name: "Starta halvlek" });
	await expect(start).toBeDisabled();
	await page.getByLabel("Antal spelare").fill("17");
	await click(page, "Skapa lag");
	await expect(start).toBeDisabled();
	await setupLineup(page);
	await expect(start).toBeEnabled();
	await page.getByLabel("Antal spelare").fill("9");
	await expect(start).toBeDisabled();
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Starta halvlek");
	await time(page, "00:30");
	await expect(
		page.getByText("Tid för lagändring: 00:30", { exact: true }),
	).toBeVisible();
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.getByLabel("Bollinnehav").selectOption("own");
	await page.getByLabel("Utträdesordning").selectOption("true");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 8 på bänk");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await expect(page.getByTestId("remaining")).toHaveText("19:30");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("2 ut, 8 in");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Observerad ordning och bollinnehav stämmer");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(
		page.getByRole("row", { name: "Spelare 2 00:30 00:30 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 8 00:30 00:30 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 1 01:00 00:00 01:00" }),
	).toBeVisible();
	await time(page, "00:59");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 2 på bänk");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("01:00");
	await expect(
		page.getByRole("button", { name: "Spelare 3 på plan" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Spelare 2 på bänk" }),
	).toBeVisible();
	await time(page, "01:00");
	await click(page, "Spelare 2 på bänk");
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toBeVisible();
	await click(page, "Spelare 1 på plan");
	await click(page, "Ta bort vald spelare");
	await expect(page.getByLabel("Målvakt", { exact: true })).toHaveValue(
		"unknown",
	);
	await time(page, "01:10");
	await click(page, "Registrera tid");
	await expect(
		page.getByText("Okänd målvaktstid:", { exact: false }),
	).toHaveText("Okänd målvaktstid: 00:10");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("empty");
	await time(page, "01:20");
	await click(page, "Registrera tid");
	await expect(
		page.getByText("Okänd målvaktstid:", { exact: false }),
	).toHaveText("Okänd målvaktstid: 00:10");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Målvakt: tomt mål");
	await click(page, "Spelare 3 på bänk");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("3");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Målvakt: spelare 3");
	await click(page, "Stoppa klockan");
	await expect(
		page.getByText("Officiell klocka stoppad", { exact: true }),
	).toBeVisible();
	await click(page, "Återuppta klockan");
	await expect(
		page.getByText("Officiell klocka pågår", { exact: true }),
	).toBeVisible();
	await expect(page.getByLabel("Bollinnehav")).toHaveValue("unknown");
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	).toBe(true);
});

test("coach confirms a scoped profile before kickoff and observes its own match time", async ({
	page,
}) => {
	const profile = page.getByLabel("Matchprofil", { exact: true });
	const start = page.getByRole("button", { name: "Starta halvlek" });
	await expect(profile.locator("option")).toHaveText([
		"U11",
		"U12",
		"U13",
		"U14",
	]);
	await expect(profile).toHaveValue("handball.hf-syd-u11-2026-27.v1");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"HF Syd U11",
	);
	await expect(
		page.getByText("Seriespel · Fullstor plan · 2026-27", { exact: true }),
	).toBeVisible();
	await setupLineup(page);
	await expect(start).toBeEnabled();
	await profile.selectOption("handball.hf-syd-u12-2026-27.v1");
	await expect(start).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Spelare 1 på plan" }),
	).toBeDisabled();
	await expect(page.getByTestId("remaining")).toHaveText("20:00");
	await expect(
		page.getByText("Bekräfta matchprofil och antal spelare med Skapa lag.", {
			exact: true,
		}),
	).toBeVisible();
	await click(page, "Skapa lag");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"HF Syd U12",
	);
	await expect(page.getByTestId("remaining")).toHaveText("25:00");
	await expect(page.getByLabel("Antal spelare")).toHaveValue("8");
	await expect(
		page.getByRole("button", { name: "Spelare 1 på bänk" }),
	).toBeEnabled();
	await expect(start).toBeDisabled();
	for (let id = 1; id <= 7; id++) await click(page, `Spelare ${id} på bänk`);
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
	await click(page, "Starta halvlek");
	await expect(profile).toBeDisabled();
	await time(page, "12:29");
	await click(page, "Registrera tid");
	const educationTip = page.getByText(
		"Utbildningstimeout när domaren stoppar spelet.",
	);
	await expect(educationTip).toBeHidden();
	await time(page, "12:30");
	await click(page, "Registrera tid");
	await expect(educationTip).toBeVisible();
	await time(page, "25:00");
	await click(page, "Avsluta halvlek");
	await expect(profile).toBeDisabled();
	await click(page, "Starta halvlek");
	await time(page, "25:00");
	await click(page, "Avsluta halvlek");
	await expect(
		page.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("measured")).toHaveText("50:00");
	await expect(profile).toBeDisabled();
});

test("explicit education stoppage, correction and halves do not fabricate match time", async ({
	page,
}) => {
	await kickoff(page);
	await time(page, "10:00");
	await click(page, "Registrera tid");
	await expect(
		page.getByText("Utbildningstimeout när domaren stoppar spelet."),
	).toBeVisible();
	await click(page, "Utbildningstimeout observerad");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 8 på bänk");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Spelare lämnade planen under utbildningstimeout");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Ej bedömt");
	await time(page, "10:05");
	await click(page, "Återuppta klockan");
	await expect(page.getByRole("alert")).toBeVisible();
	await click(page, "Korrigera klockan");
	await expect(page.getByTestId("measured")).toHaveText("10:00");
	await expect(page.getByText("Delvis mätt", { exact: true })).toBeVisible();
	await click(page, "Återuppta klockan");
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	await expect(page.getByText("Halvtid", { exact: true })).toBeVisible();
	await click(page, "Starta halvlek");
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	await expect(
		page.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("measured")).toHaveText("39:55");
	await expect(page.getByText("Delvis mätt", { exact: true })).toBeVisible();
});

test("rejects unsupported elapsed time, preserves last observation and ends incomplete", async ({
	page,
}) => {
	await kickoff(page);
	await time(page, "00:42");
	await click(page, "Registrera tid");
	await time(page, "20:00.5");
	await expect(page.getByLabel("Aktuell officiell tid (mm:ss)")).toHaveValue(
		"20:00.5",
	);
	await click(page, "Avsluta halvlek");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("00:42");
	await time(page, "20:01");
	await click(page, "Avsluta halvlek");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("00:42");
	await click(page, "Avsluta ofullständig vid senast registrerad tid");
	await expect(
		page.getByText("Matchen är ofullständig", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("measured")).toHaveText("00:42");
	await expect(
		page.getByRole("button", { name: "Starta halvlek" }),
	).toBeDisabled();
});

test("local match does not store data, use external network or register workers", async ({
	page,
}) => {
	const requests: string[] = [];
	const assets: string[] = [];
	const errors: string[] = [];
	page.on("request", (request) => requests.push(request.url()));
	page.on("response", (response) => {
		if (response.ok() || response.status() === 304)
			assets.push(new URL(response.url()).pathname);
	});
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.text().includes("Content Security Policy")) errors.push(m.text());
	});
	await page.evaluate(() =>
		localStorage.setItem("unrelated-setting", "unchanged"),
	);
	await page.reload();
	expect(new URL(page.url()).pathname).toBe(previewMount);
	for (const extension of [".js", ".css"]) {
		expect(
			assets.some(
				(path) =>
					path.startsWith(`${previewMount}assets/`) && path.endsWith(extension),
			),
		).toBe(true);
	}
	await kickoff(page);
	await time(page, "01:00");
	await click(page, "Stoppa klockan");
	expect(
		await page.evaluate(async () => ({
			local: Object.keys(localStorage),
			session: Object.keys(sessionStorage),
			workers: (await navigator.serviceWorker.getRegistrations()).length,
			caches: await caches.keys(),
			databases: await indexedDB.databases(),
			sentinel: localStorage.getItem("unrelated-setting"),
		})),
	).toEqual({
		local: ["unrelated-setting"],
		session: [],
		workers: 0,
		caches: [],
		databases: [],
		sentinel: "unchanged",
	});

	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	expect(errors).toEqual([]);
	// Attempt a same-origin connection that the policy must prevent before any request.
	const blocked = await page.evaluate(async () => {
		try {
			await fetch(new URL("csp-probe", location.href));
			return false;
		} catch {
			return true;
		}
	});
	expect(blocked).toBe(true);
	expect(requests.some((url) => url.endsWith("/csp-probe"))).toBe(false);
	await page.reload();
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await expect(
		page.getByText(
			"Matchen sparas inte. Om du laddar om sidan försvinner den.",
			{ exact: true },
		),
	).toBeVisible();
	expect(
		requests.every((url) => {
			const target = new URL(url);
			return (
				target.origin === new URL(page.url()).origin &&
				target.pathname.startsWith(previewMount)
			);
		}),
	).toBe(true);
});

test("court and controls reflow and remain accessible by keyboard at narrow and wide sizes", async ({
	browser,
	page,
}, testInfo) => {
	test.skip(
		testInfo.project.name !== "tablet",
		"One non-touch layout and keyboard probe per revision",
	);
	const context = await browser.newContext({
		viewport: { width: 1280, height: 900 },
	});
	try {
		const desktop = await context.newPage();
		await desktop.goto(page.url());
		const court = desktop.getByTestId("court-schematic");
		await expect(court).toBeVisible();
		const throwOff = court.locator("circle");
		await expect(throwOff).toHaveAttribute("cx", "20");
		await expect(throwOff).toHaveAttribute("cy", "10");
		await expect(throwOff).toHaveAttribute("r", "2");
		await expect(
			desktop.getByText("Taktiska positioner registreras inte.", {
				exact: false,
			}),
		).toBeVisible();
		await setupLineup(desktop);
		await expect(desktop.locator("#keeper-status")).toHaveText(
			"Målvakt: spelare 1",
		);
		const start = desktop.getByRole("button", { name: "Starta halvlek" });
		await start.focus();
		await desktop.keyboard.press("Enter");
		const official = desktop.getByLabel("Aktuell officiell tid (mm:ss)");
		await expect(official).toBeFocused();
		await official.fill("invalid");
		await click(desktop, "Stoppa klockan");
		await expect(official).toHaveAttribute("aria-invalid", "true");
		await expect(desktop.getByRole("alert")).toBeFocused();
		await official.fill("00:30");
		await expect(official).not.toHaveAttribute("aria-invalid", "true");
		const player = desktop.getByRole("button", {
			name: "Spelare 1 på plan",
			exact: true,
		});
		await player.focus();
		await desktop.keyboard.press("Space");
		await expect(player).toBeFocused();
		await expect(player).toHaveAttribute("aria-pressed", "true");
		await click(desktop, "Spelare 8 på bänk");
		await expect(
			desktop.getByRole("button", { name: "Spelare 8 på plan", exact: true }),
		).toBeFocused();
		await expect(desktop.locator("#keeper-status")).toHaveText(
			"Målvakt: okänd",
		);
		for (const viewport of [
			{ width: 320, height: 760 },
			{ width: 844, height: 390 },
			{ width: 768, height: 1024 },
			{ width: 1280, height: 900 },
		]) {
			await desktop.setViewportSize(viewport);
			expect(
				await desktop.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
			const bounds = await court.boundingBox();
			expect(bounds).not.toBeNull();
			if (bounds) expect(bounds.width / bounds.height).toBeCloseTo(2, 1);
			const control = await official.boundingBox();
			expect(control?.height).toBeGreaterThanOrEqual(44);
		}
		await desktop.setViewportSize({ width: 320, height: 760 });
		const violations = await new AxeBuilder({ page: desktop })
			.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
			.analyze();
		expect(violations.violations).toEqual([]);
	} finally {
		await context.close();
	}
});
