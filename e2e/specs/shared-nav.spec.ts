import { expect, test } from "../fixtures.js";

const MENU = ["Start", "Match", "Matchrapport", "Statistik", "Data", "Om"];

/** The shared cross-page nav (src/ui/page.ts), present on every real page
 * (issue #93). */
test.describe("Shared nav", () => {
	test("start shows it, with itself marked current", async ({
		setup,
		page,
	}) => {
		await setup.open();
		const nav = page.locator("#pageNav");
		for (const label of MENU)
			await expect(
				nav.getByRole("link", { name: label, exact: true }),
			).toBeVisible();
		await expect(
			nav.getByRole("link", { name: "Start", exact: true }),
		).toHaveAttribute("aria-current", "page");
	});

	test("the Data page shows the same six entries, with Data current", async ({
		data,
		page,
	}) => {
		await data.goto();
		const nav = page.locator("#pageNav");
		await expect(nav.locator("a")).toHaveText(MENU);
		await expect(
			nav.getByRole("link", { name: "Data", exact: true }),
		).toHaveAttribute("aria-current", "page");
	});

	test("the start header has no policy link; Om reaches that page", async ({
		setup,
		page,
	}) => {
		await setup.open();
		await expect(
			setup.root
				.locator("header")
				.getByRole("link", { name: "Varför fungerar det så här?" }),
		).toHaveCount(0);
		await page
			.locator("#pageNav")
			.getByRole("link", { name: "Om", exact: true })
			.click();
		await expect(
			page.getByRole("heading", { name: "Varför fungerar det så här?" }),
		).toBeVisible();
	});

	test("the brand is a drawn mark beside the name, not an emoji", async ({
		setup,
	}) => {
		await setup.open();
		const brand = setup.root.locator(".topbar .brand").first();
		await expect(brand).toHaveText("MatchPlanner");
		await expect(brand.locator("svg.brand-mark")).toBeVisible();
		await expect(brand).not.toContainText("⚽");
	});

	test("the football header loops on request and offers pause and reduced motion", async ({
		setup,
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 800 });
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await setup.open();
		const shot = setup.root.locator("header .football-header-shot");
		const pause = page.getByRole("checkbox", { name: "Pausa animation" });
		await expect(shot).toBeVisible();
		await expect(shot).toHaveAttribute("aria-hidden", "true");
		await expect(shot).toHaveCSS("animation-name", "football-header-shot-loop");
		await expect(shot).toHaveCSS("animation-iteration-count", "infinite");
		const positions = await shot.evaluate((node) => {
			const animation = node.getAnimations()[0];
			if (!animation) throw new Error("Missing header motion");
			animation.currentTime = 0;
			const first = getComputedStyle(node).backgroundPosition;
			animation.currentTime = 1000;
			const second = getComputedStyle(node).backgroundPosition;
			return [first, second];
		});
		expect(positions[0]).not.toBe(positions[1]);
		await expect(pause).toBeVisible();
		await pause.check();
		await expect(shot).toHaveCSS("animation-play-state", "paused");
		const pauseTarget = page.locator("label[for='football-motion-pause']");
		const pauseBounds = await pauseTarget.boundingBox();
		expect(pauseBounds?.height).toBeGreaterThanOrEqual(48);
		expect(pauseBounds?.width).toBeGreaterThanOrEqual(48);
		const toggleBounds = await pause.boundingBox();
		expect(toggleBounds?.height).toBeGreaterThanOrEqual(48);
		expect(toggleBounds?.width).toBeGreaterThanOrEqual(48);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);
		await pause.uncheck();
		await expect(shot).toHaveCSS("animation-play-state", "running");
		expect(
			await shot.evaluate((node) => {
				const bounds = node.getBoundingClientRect();
				const header = node.closest("header");
				return (
					bounds.left >= 0 &&
					bounds.right <= innerWidth &&
					header !== null &&
					header.scrollWidth <= header.clientWidth
				);
			}),
		).toBe(true);
		await page.emulateMedia({ reducedMotion: "reduce" });
		await expect(shot).toHaveCSS("animation-name", "none");
		await expect(shot).toBeVisible();
		await expect(pause).toBeHidden();
	});

	for (const url of [
		"",
		"match/",
		"report/",
		"statistics/",
		"statistics/sasongsrapport/",
		"statistics/anteckningar/",
		"about/",
		"data/",
	])
		test(`/${url} shows the drawn brand mark`, async ({ page }) => {
			await page.goto(url);
			await expect(page.locator(".topbar .brand svg.brand-mark")).toHaveCount(
				1,
			);
		});

	for (const icon of ["icon-192.svg", "icon-512.svg"])
		test(`${icon} is a drawn mark, not an emoji`, async ({ page }) => {
			const response = await page.request.get(icon);
			expect(response.status()).toBe(200);
			const body = await response.text();
			expect(body).not.toContain("⚽");
			expect(body).toContain("<rect");
		});

	test("the favicon is not the emoji", async ({ setup, page }) => {
		await setup.open();
		const href = await page.locator("link[rel=icon]").getAttribute("href");
		expect(href).not.toContain("%E2%9A%BD");
	});
});
