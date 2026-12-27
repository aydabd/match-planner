import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const time = (page: Page, value: string) =>
	page.getByLabel("Aktuell officiell tid (mm:ss)").fill(value);
async function setupLineup(page: Page, count = 8) {
	await page.getByLabel("Antal spelare").fill(String(count));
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
			desktop.getByText("Visar inte observerade positioner.", {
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
		const stop = desktop.getByRole("button", { name: "Stoppa klockan" });
		const resume = desktop.getByRole("button", { name: "Återuppta klockan" });
		const end = desktop.getByRole("button", { name: "Avsluta halvlek" });
		async function tabTo(target: Locator, direction = "Tab") {
			// Follow the real focus order without pinning every intervening control.
			for (let i = 0; i < 50; i++) {
				await desktop.keyboard.press(direction);
				if (await target.evaluate((node) => node === document.activeElement)) {
					await expect(target).toBeFocused();
					const focus = await target.evaluate((node) => {
						const style = getComputedStyle(node);
						return {
							visible: node.matches(":focus-visible"),
							style: style.outlineStyle,
							width: Number.parseFloat(style.outlineWidth),
							color: style.outlineColor,
						};
					});
					expect(focus.visible).toBe(true);
					expect(focus.style).not.toBe("none");
					expect(focus.width).toBeGreaterThanOrEqual(2);
					expect(focus.color).toBe("rgb(22, 59, 114)");
					return;
				}
			}
			throw new Error(`Could not reach ${target} with 50 ${direction} presses`);
		}
		await expect(official).toBeFocused();
		await official.fill("invalid");
		await tabTo(stop);
		await desktop.keyboard.press("Enter");
		await expect(official).toHaveAttribute("aria-invalid", "true");
		await expect(desktop.getByRole("alert")).toBeFocused();
		await official.fill("00:30");
		await expect(official).not.toHaveAttribute("aria-invalid", "true");
		await tabTo(stop);
		await desktop.keyboard.press("Space");
		await expect(resume).toBeFocused();
		await desktop.keyboard.press("Enter");
		await expect(official).toBeFocused();
		const player = desktop.getByRole("button", {
			name: "Spelare 1 på plan",
			exact: true,
		});
		await tabTo(player);
		await desktop.keyboard.press("Space");
		await expect(player).toBeFocused();
		await expect(player).toHaveAttribute("aria-pressed", "true");
		await tabTo(desktop.getByRole("button", { name: "Spelare 8 på bänk" }));
		await desktop.keyboard.press("Space");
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
		const attack = desktop.getByRole("button", {
			name: "Aktivera anfallsplan",
		});
		await tabTo(attack);
		await desktop.keyboard.press("Enter");
		await expect(
			desktop.getByRole("button", { name: "Avaktivera och rensa anfallsplan" }),
		).toHaveAttribute("aria-expanded", "true");
		await desktop.getByLabel("Spelare för anfallsroll").selectOption("2");
		await desktop.getByLabel("Anfallsroll", { exact: true }).selectOption("V6");
		await expect(
			desktop.getByRole("button", { name: "Tilldela roll", exact: true }),
		).toBeEnabled();
		await expect(
			desktop.getByRole("button", {
				name: "Rensa spelarens roll",
				exact: true,
			}),
		).toBeEnabled();
		const targets = await desktop
			.locator(
				"button:enabled, input:enabled, select:enabled, summary, a[href]",
			)
			.filter({ visible: true })
			.evaluateAll((nodes) =>
				nodes.map((node) => {
					const bounds = node.getBoundingClientRect();
					return {
						name: node.id || node.textContent?.trim() || node.tagName,
						within: bounds.left >= 0 && bounds.right <= innerWidth,
						minimumWidth: node.matches("button, input, select") ? 44 : 24,
						width: bounds.width,
						height: bounds.height,
					};
				}),
			);
		for (const target of targets) {
			expect(target.within, target.name).toBe(true);
			expect(target.width, target.name).toBeGreaterThanOrEqual(
				target.minimumWidth,
			);
			expect(target.height, target.name).toBeGreaterThanOrEqual(44);
		}
		const violations = await new AxeBuilder({ page: desktop })
			.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
			.analyze();
		expect(violations.violations).toEqual([]);
		await tabTo(official, "Shift+Tab");
		await official.fill("20:00");
		await tabTo(end);
		await desktop.keyboard.press("Enter");
		await expect(start).toBeFocused();
		await desktop.keyboard.press("Enter");
		await expect(official).toBeFocused();
		await official.fill("20:00");
		await tabTo(end);
		await desktop.keyboard.press("Enter");
		await expect(
			desktop.getByText("Matchen är avslutad", { exact: true }),
		).toBeFocused();
	} finally {
		await context.close();
	}
});

test("optional attacking plan follows committed lineup without changing match time", async ({
	page,
}) => {
	await setupLineup(page, 12);
	const roles = page.getByRole("list", { name: "Planerade anfallsroller" });
	const player = page.getByLabel("Spelare för anfallsroll");
	const role = page.getByLabel("Anfallsroll", { exact: true });
	await expect(roles).toBeHidden();
	expect(
		await page
			.locator("#attack-toggle")
			.evaluate((toggle) =>
				["on-court", "bench", "keeper"].every((id) =>
					Boolean(
						(document.getElementById(id)?.compareDocumentPosition(toggle) ??
							0) & Node.DOCUMENT_POSITION_FOLLOWING,
					),
				),
			),
	).toBe(true);
	await page.getByRole("button", { name: "Aktivera anfallsplan" }).focus();
	await page.keyboard.press("Enter");
	await expect(player.locator('option[value="1"]')).toHaveCount(0);
	await player.selectOption("2");
	await role.selectOption("V6");
	await page.getByRole("button", { name: "Tilldela roll" }).focus();
	await page.keyboard.press("Enter");
	await expect(roles).toContainText("Vänsterkant (V6): Spelare 2");
	await expect(page.locator("#attack-markers text")).toHaveText("2");
	await player.selectOption("3");
	await click(page, "Tilldela roll");
	await expect(roles).toContainText("Vänsterkant (V6): Spelare 2");
	await role.selectOption("M9");
	await click(page, "Tilldela roll");
	await click(page, "Starta halvlek");
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await time(page, "00:30");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 12 på bänk");
	await expect(roles).toContainText("Vänsterkant (V6): Ej tilldelad");
	await expect(roles).toContainText("Mittnia (M9): Spelare 3");
	await expect(player).toHaveValue("");
	await expect(page.locator("#attack-unassigned")).toContainText("Spelare 12");
	await time(page, "00:29");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 2 på bänk");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(roles).toContainText("Mittnia (M9): Spelare 3");
	await time(page, "00:30");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("3");
	await expect(roles).toContainText("Mittnia (M9): Ej tilldelad");
	await expect(page.locator("#attack-unassigned")).toContainText("Spelare 1");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	await player.selectOption("12");
	await role.selectOption("H6");
	await click(page, "Tilldela roll");
	await expect(page.locator("#attack-markers text")).toHaveText("12");
	const viewport = page.viewportSize();
	if (!viewport) throw new Error("Missing browser viewport");
	await page.setViewportSize({ width: 320, height: 760 });
	const marker = await page.locator("#attack-markers g").evaluate((group) => {
		const text = group.querySelector("text")?.getBoundingClientRect();
		const disc = group.querySelector("circle")?.getBoundingClientRect();
		return {
			fits: Boolean(
				text &&
					disc &&
					text.left >= disc.left &&
					text.right <= disc.right &&
					text.top >= disc.top &&
					text.bottom <= disc.bottom,
			),
			height: text?.height,
			diameter: disc?.width,
			reflows: document.documentElement.scrollWidth <= innerWidth,
		};
	});
	expect(marker.fits).toBe(true);
	expect(marker.height).toBeGreaterThanOrEqual(12);
	expect(marker.diameter).toBeGreaterThanOrEqual(20);
	expect(marker.reflows).toBe(true);
	await page.setViewportSize(viewport);
	await click(page, "Rensa spelarens roll");
	await expect(roles).toContainText("Högerkant (H6): Ej tilldelad");
	await click(page, "Tilldela roll");
	await click(page, "Avaktivera och rensa anfallsplan");
	await expect(roles).toBeHidden();
	await expect(page.locator("#attack-markers text")).toHaveCount(0);
	await click(page, "Aktivera anfallsplan");
	await expect(roles).toContainText("Högerkant (H6): Ej tilldelad");
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	const audit = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
		.analyze();
	expect(audit.violations).toEqual([]);
	await click(page, "Avsluta ofullständig vid senast registrerad tid");
	await expect(player).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Avaktivera och rensa anfallsplan" }),
	).toBeDisabled();
});

test("named roster uses explicit local labels and numeric identity", async ({
	page,
}) => {
	const mode = page.getByLabel("Spelarnamn");
	const start = page.getByRole("button", { name: "Starta halvlek" });
	await page.getByLabel("Antal spelare").fill("8");
	await mode.selectOption("named");
	await expect(start).toBeDisabled();
	await click(page, "Skapa lag");
	await expect(page.getByLabel("Namn för spelare 1")).toBeFocused();
	for (let id = 1; id <= 8; id++) {
		const field = page.getByLabel(`Namn för spelare ${id}`);
		await expect(field).toHaveAttribute("autocomplete", "off");
		await expect(field).toHaveAttribute("spellcheck", "false");
		await expect(field).toHaveAttribute("autocorrect", "off");
		await expect(field).toHaveAttribute("autocapitalize", "none");
		expect(await field.getAttribute("name")).toBeNull();
		await field.fill(
			id === 1 || id === 8
				? " Alex "
				: id === 2
					? "A".repeat(40)
					: `Test ${id}`,
		);
	}
	await page.getByLabel("Namn för spelare 1").fill("   ");
	await click(page, "Skapa lag");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(start).toBeDisabled();
	await page.getByLabel("Namn för spelare 1").fill(" Alex ");
	await click(page, "Skapa lag");
	await expect(page.getByRole("alert")).toBeHidden();
	for (let id = 1; id <= 7; id++) {
		await click(
			page,
			`Spelare ${id} · ${id === 1 ? "Alex" : id === 2 ? "A".repeat(40) : `Test ${id}`} på bänk`,
		);
	}
	const keeper = page.getByLabel("Målvakt", { exact: true });
	await keeper.selectOption("1");
	await mode.selectOption("numbered");
	await expect(start).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Spelare 1 · Alex på plan" }),
	).toBeDisabled();
	await mode.selectOption("named");
	await expect(start).toBeEnabled();
	await click(page, "Starta halvlek");
	await expect(mode).toBeDisabled();
	await time(page, "00:30");
	await page.getByRole("button", { name: "Spelare 1 · Alex på plan" }).focus();
	await page.keyboard.press("Space");
	await click(page, "Spelare 8 · Alex på bänk");
	await expect(
		page.getByRole("button", { name: "Spelare 8 · Alex på plan" }),
	).toBeFocused();
	await keeper.selectOption("8");
	await expect(page.locator("#keeper-status")).toHaveText(
		"Målvakt: spelare 8 · Alex",
	);
	await click(page, "Aktivera anfallsplan");
	await page.getByLabel("Spelare för anfallsroll").selectOption("2");
	await page.getByLabel("Anfallsroll", { exact: true }).selectOption("V6");
	await click(page, "Tilldela roll");
	await expect(
		page.getByRole("list", { name: "Planerade anfallsroller" }),
	).toContainText(`Spelare 2 · ${"A".repeat(40)}`);
	await expect(page.locator("#attack-markers text")).toHaveText("2");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(
		page.getByRole("row", { name: "Spelare 8 · Alex 00:30 00:30 00:30" }),
	).toBeVisible();
	await page.setViewportSize({ width: 320, height: 760 });
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	).toBe(true);
	expect(
		(
			await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
				.analyze()
		).violations,
	).toEqual([]);
	expect(
		await page.evaluate(() => [localStorage.length, sessionStorage.length]),
	).toEqual([0, 0]);
	await page.reload();
	await expect(mode).toHaveValue("numbered");
	await expect(page.getByText("Alex", { exact: false })).toHaveCount(0);
});
