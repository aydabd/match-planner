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
		test(`/${url} shows the sport banner before navigation`, async ({
			page,
		}) => {
			await page.goto(url);
			const banner = page.locator(".football-intro-banner");
			const nav = page.locator("#pageNav");
			await expect(banner.locator(".brand svg.brand-mark")).toHaveCount(1);
			await expect(banner.locator(".football-intro-title")).toHaveText(
				"Fotboll",
			);
			await expect(banner.locator("img")).toHaveAttribute("alt", "");
			expect(await banner.evaluate((el) => el.nextElementSibling?.id)).toBe(
				"pageNav",
			);
			const [bannerBox, navBox] = await Promise.all([
				banner.boundingBox(),
				nav.boundingBox(),
			]);
			if (!bannerBox || !navBox)
				throw new Error("Missing header or navigation");
			expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(
				navBox.y + 0.5,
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

test.describe("Football editorial banner", () => {
	test("keeps the photo beside the title at phone, tablet and desktop widths", async ({
		setup,
		page,
	}) => {
		await setup.open();
		const banner = page.locator(".football-intro-banner");
		const heading = banner.locator(".football-intro-title");
		const picture = banner.locator(".football-intro-picture");
		const image = picture.locator("img");
		await expect(image).toHaveAttribute("alt", "");
		await expect
			.poll(() =>
				image.evaluate(
					(img: HTMLImageElement) =>
						img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
				),
			)
			.toBe(true);
		for (const viewport of [
			{ width: 320, height: 800 },
			{ width: 393, height: 852 },
			{ width: 768, height: 1024 },
			{ width: 1440, height: 900 },
		]) {
			await page.setViewportSize(viewport);
			const [titleBox, pictureBox, bannerBox, navBox, contentBox] =
				await Promise.all([
					heading.boundingBox(),
					picture.boundingBox(),
					banner.boundingBox(),
					page.locator("#pageNav").boundingBox(),
					setup.root.locator(".intro").boundingBox(),
				]);
			if (!titleBox || !pictureBox || !bannerBox || !navBox || !contentBox)
				throw new Error("Editorial banner is not visible");
			expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(
				pictureBox.x + 0.5,
			);
			expect(pictureBox.x + pictureBox.width).toBeLessThanOrEqual(
				bannerBox.x + bannerBox.width + 0.5,
			);
			expect(Math.abs(pictureBox.width - pictureBox.height)).toBeLessThan(1);
			expect(bannerBox.x).toBeGreaterThanOrEqual(0);
			expect(bannerBox.x + bannerBox.width).toBeLessThanOrEqual(
				viewport.width + 0.5,
			);
			expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(
				navBox.y + 0.5,
			);
			expect(navBox.y + navBox.height).toBeLessThanOrEqual(contentBox.y + 0.5);
			await expect(
				setup.root.getByRole("heading", { name: "Ny match" }),
			).toBeVisible();
			await expect(page.locator("#pageNav")).toBeVisible();
			await expect(page.locator("#teamSwitcher")).toBeVisible();
			await expect(setup.root.locator(".intro .lede")).toBeVisible();
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
		}
	});

	test("plays one short zoom and keeps the chosen control focused", async ({
		setup,
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await setup.open();
		const image = page.locator(".football-intro-picture img");
		await expect(image).toBeVisible();
		await expect(image).toHaveCSS("animation-name", "football-intro-zoom");
		await expect(image).toHaveCSS("animation-duration", "3.2s");
		await expect(image).toHaveCSS("animation-iteration-count", "1");
		const animations = await image.evaluate((img) =>
			img.getAnimations().map((animation) => {
				const effect = animation.effect;
				if (!(effect instanceof KeyframeEffect))
					throw new Error("Expected a keyframe animation");
				const timing = effect.getTiming();
				const frames = effect.getKeyframes();
				return {
					duration: timing.duration,
					iterations: timing.iterations,
					changesTransform: frames[0]?.transform !== frames.at(-1)?.transform,
				};
			}),
		);
		expect(animations.length).toBeLessThanOrEqual(1);
		for (const animation of animations)
			expect(animation).toEqual({
				duration: 3200,
				iterations: 1,
				changesTransform: true,
			});
		await setup.newPlayerName.focus();
		await expect
			.poll(
				() =>
					image.evaluate((img) =>
						img
							.getAnimations()
							.every((animation) => animation.playState === "finished"),
					),
				{ timeout: 5000 },
			)
			.toBe(true);
		await expect(image).toHaveCSS(
			"transform",
			"matrix(1.025, 0, 0, 1.025, 0, 0)",
		);
		await expect(setup.newPlayerName).toBeFocused();
		await expect(
			page.getByRole("checkbox", { name: "Pausa animation" }),
		).toHaveCount(0);
	});

	test("does not animate when reduced motion is requested", async ({
		setup,
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup.open();
		const image = page.locator(".football-intro-picture img");
		await expect(image).toBeVisible();
		expect(await image.evaluate((img) => img.getAnimations().length)).toBe(0);
	});
});
