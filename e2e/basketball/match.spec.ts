import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { confirmEasyRoster, selectOrangeU11 } from "./profileFixture.js";

// Browser time is controlled independently of the real test runner time.
const START = new Date("2026-09-05T09:00:00");
async function show(
	page: Page,
	name:
		| "Start"
		| "Match"
		| "Matchrapport"
		| "Statistik"
		| "Data"
		| "Regler och råd"
		| "Om",
) {
	await page.getByRole("tab", { name, exact: true }).click();
}
test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: new Date(START.getTime() - 60000) });
	await page.clock.pauseAt(START);
	await page.goto("./");
	await selectOrangeU11(page);
});

test("editorial header uses a local still and a single finite intro without stealing focus", async ({
	page,
}, testInfo) => {
	// This visual check needs the browser's real animation timeline.
	await page.clock.resume();
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.reload();
	const header = page.locator(".basketball-header-heading");
	const title = header.getByRole("heading", { level: 1 });
	const visual = header.locator(".basketball-header-visual");
	const photo = visual.locator("img");
	const startTab = page.getByRole("tab", { name: "Start", exact: true });
	await startTab.focus();
	const timing = await photo.evaluate((image: HTMLImageElement) => {
		const style = getComputedStyle(image);
		return {
			name: style.animationName,
			duration: style.animationDuration,
			iterations: style.animationIterationCount,
			activeTimings: image.getAnimations().map((animation) => ({
				duration: animation.effect?.getTiming().duration,
				iterations: animation.effect?.getTiming().iterations,
			})),
		};
	});
	expect(timing.name).toBe("basketball-header-intro");
	expect(timing.duration).toBe("3.2s");
	expect(timing.iterations).toBe("1");
	expect(timing.activeTimings.length).toBeLessThanOrEqual(1);
	for (const animation of timing.activeTimings) {
		expect(animation).toEqual({ duration: 3200, iterations: 1 });
	}
	const final = await photo.evaluate(async (image) => {
		await Promise.all(
			image.getAnimations().map((animation) => animation.finished),
		);
		return {
			still: image
				.getAnimations()
				.every((item) => item.playState === "finished"),
			transform: getComputedStyle(image).transform,
		};
	});
	expect(final.still).toBe(true);
	await expect(startTab).toBeFocused();
	await expect(photo).toHaveAttribute("alt", "");
	await expect(visual).toHaveAttribute("aria-hidden", "true");
	await expect(
		page.locator("header button, header input, header [role=button]"),
	).toHaveCount(0);
	await expect
		.poll(() =>
			photo.evaluate(
				(image: HTMLImageElement) =>
					image.complete &&
					image.naturalWidth > 0 &&
					image.naturalWidth === image.naturalHeight &&
					new URL(image.currentSrc).origin === location.origin,
			),
		)
		.toBe(true);
	await expect(title).toHaveText("Basket");
	await expect(
		page.locator(
			"header #profile-title, header #format, header #profile-scope",
		),
	).toHaveCount(0);
	await expect(page.getByLabel("Matchprofil", { exact: true })).toHaveValue("");
	await expect(page.locator("#panel-start #profile-title")).toBeEmpty();
	await expect(page.locator("#panel-start #format")).toBeHidden();
	await expect(page.locator("#panel-start #profile-scope")).toBeHidden();
	await selectOrangeU11(page);
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Orange U11",
	);
	await expect(page.locator("#panel-start #format")).toBeVisible();
	await expect(page.locator("#panel-start #profile-scope")).toBeVisible();

	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.reload();
	await selectOrangeU11(page);
	expect(await photo.evaluate((image) => image.getAnimations().length)).toBe(0);
	expect(
		await photo.evaluate((image) => getComputedStyle(image).transform),
	).toBe(final.transform);

	const initial = page.viewportSize();
	if (!initial) throw new Error("Expected a browser viewport");
	const widths =
		testInfo.project.name === "phone"
			? [initial, { width: 320, height: 640 }]
			: [initial, { width: 820, height: 1180 }, { width: 1440, height: 900 }];
	for (const viewport of widths) {
		await page.setViewportSize(viewport);
		await page.evaluate(() => window.scrollTo(0, 0));
		const layout = await page.evaluate(() => {
			const banner = document.querySelector("main > header");
			const tabs = document.querySelector("main > [role=tablist]");
			const panel = document.getElementById("panel-start");
			if (!banner || !tabs || !panel)
				throw new Error("Missing banner, tabs or Start panel");
			return {
				adjacent:
					banner.nextElementSibling === tabs &&
					tabs.nextElementSibling === panel,
				ordered:
					banner.getBoundingClientRect().bottom <=
						tabs.getBoundingClientRect().top &&
					tabs.getBoundingClientRect().bottom <=
						panel.getBoundingClientRect().top,
			};
		});
		expect(layout).toEqual({ adjacent: true, ordered: true });
		const bounds = await header.evaluate((element) => {
			const heading = element.querySelector("h1");
			const image = element.querySelector(".basketball-header-visual");
			if (!heading || !image)
				throw new Error("Missing editorial heading or picture");
			const band = element.getBoundingClientRect();
			const text = heading.getBoundingClientRect();
			const picture = image.getBoundingClientRect();
			return {
				viewport: window.innerWidth,
				document: document.documentElement.scrollWidth,
				bandLeft: band.left,
				bandRight: band.right,
				textRight: text.right,
				pictureLeft: picture.left,
				pictureRight: picture.right,
				pictureWidth: picture.width,
				pictureHeight: picture.height,
			};
		});
		expect(bounds.viewport).toBe(viewport.width);
		expect(bounds.document).toBeLessThanOrEqual(viewport.width);
		expect(bounds.bandLeft).toBeGreaterThanOrEqual(0);
		expect(bounds.bandRight).toBeLessThanOrEqual(viewport.width);
		expect(bounds.textRight).toBeLessThanOrEqual(bounds.pictureLeft);
		expect(bounds.pictureRight).toBeLessThanOrEqual(bounds.bandRight);
		expect(bounds.pictureHeight).toBeCloseTo(bounds.pictureWidth, 0);
		expect(bounds.pictureWidth).toBeGreaterThanOrEqual(80);
		await expect(startTab).toBeVisible();
		await expect(title).toHaveText("Basket");
		await expect(page.locator("#panel-start #profile-title")).toBeVisible();
	}
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("coach chooses roster and records an early substitution without restarting the clock", async ({
	page,
}) => {
	await expect(page.getByRole("tab")).toHaveText([
		"Start",
		"Match",
		"Matchrapport",
		"Statistik",
		"Data",
		"Regler och råd",
		"Om",
	]);
	await expect(
		page.getByRole("heading", { name: "Matchinställningar" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Dagens trupp" }),
	).toBeVisible();
	const setupOrder = await page.evaluate(() => {
		const selectors = [
			"header",
			"[role=tablist]",
			"#panel-start",
			"#settings-title",
			"#roster-title",
			"#roster button[type=submit]",
		];
		const nodes = selectors.map((selector) => document.querySelector(selector));
		return nodes.slice(0, -1).every((node, index) => {
			const next = nodes[index + 1];
			return Boolean(
				node &&
					next &&
					node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
			);
		});
	});
	expect(setupOrder).toBe(true);
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på plan" }),
	).toBeVisible();
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await page.getByRole("button", { name: "Spelare 5 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 1(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("list", { name: "Registrerade byten" }),
	).toContainText("00:10");
	await expect(
		page.getByRole("list", { name: "Registrerade byten" }),
	).toContainText("Avvikelse");
	await show(page, "Match");
	await expect(page.locator("#last-event")).toContainText("Avvikelse");
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await expect(page.getByTestId("remaining")).toHaveText("03:40");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:10 00:10 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 6 00:00 00:20 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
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
	const count = page.getByLabel("Antal spelare", { exact: true });
	const kickoff = page.locator("#start");
	const profile = page.getByLabel("Matchprofil", { exact: true });
	const create = page.getByRole("button", {
		name: "Bekräfta trupp och fortsätt",
	});
	await expect(profile).toHaveValue("basketball.easy-basket-orange-u11.v1");
	await expect(page.locator("#standard-clock-controls")).toBeHidden();
	await expect(page.locator("#standard-report-facts")).toBeHidden();
	await expect(profile.locator("option")).toHaveText([
		"Välj matchprofil",
		"Easy Basket Blå U8–U9",
		"Easy Basket Blå U10",
		"Easy Basket Orange U11",
		"Easy Basket Lila U12",
		"Senior · Småland–Blekinge BDF",
		"Senior · FIBA standard 2026",
	]);
	await profile.selectOption({ label: "Easy Basket Lila U12" });
	await expect(kickoff).toBeDisabled();
	await expect(page.locator("#roster-notice")).toHaveText(
		"Bekräfta truppen på Start före matchstart.",
	);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Basket");
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Lila U12",
	);
	await confirmEasyRoster(page);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Basket");
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Lila U12",
	);
	await expect(page.getByTestId("period")).toHaveText("0 / 8");
	await expect(kickoff).toBeEnabled();
	// Preserve a manually chosen lineup while testing invalid setup proposals.
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	const chosenPlayer = page.getByRole("button", { name: "Spelare 5 på plan" });
	await expect(chosenPlayer).toBeVisible();
	await show(page, "Start");
	await expect(page.locator("#panel-start #profile-title")).toBeVisible();
	await profile.evaluate((element: HTMLSelectElement) => {
		element.value = "";
		element.dispatchEvent(new Event("change"));
	});
	await expect(profile).toHaveValue("");
	expect(
		await profile.evaluate(
			(element: HTMLSelectElement) => element.validity.valueMissing,
		),
	).toBe(true);
	await expect(kickoff).toBeDisabled();
	await expect(page.locator("#roster-notice")).toContainText(
		"Välj en stödd matchprofil",
	);
	await expect(create).toBeDisabled();
	await page
		.locator("#roster")
		.evaluate((form) =>
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			),
		);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Basket");
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Lila U12",
	);
	await show(page, "Match");
	await expect(chosenPlayer).toBeVisible();
	await show(page, "Start");

	// A nonempty injected option passes native required validation, not the catalogue check.
	await profile.evaluate((element: HTMLSelectElement) => {
		element.add(new Option("Unsupported test profile", "basketball.u13.v1"));
		element.value = "basketball.u13.v1";
		element.dispatchEvent(new Event("change"));
	});
	await expect(profile).toHaveValue("basketball.u13.v1");
	expect(
		await profile.evaluate((element: HTMLSelectElement) =>
			element.form?.checkValidity(),
		),
	).toBe(true);
	await expect(kickoff).toBeDisabled();
	await expect(page.locator("#roster-notice")).toContainText(
		"Välj en stödd matchprofil",
	);
	await expect(create).toBeDisabled();
	await page
		.locator("#roster")
		.evaluate((form) =>
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			),
		);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Basket");
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Lila U12",
	);
	await expect(page.getByTestId("period")).toHaveText("0 / 8");
	await show(page, "Match");
	await expect(chosenPlayer).toBeVisible();
	await expect(kickoff).toBeDisabled();
	await show(page, "Start");
	await profile.evaluate((element: HTMLSelectElement) => {
		element.querySelector('option[value="basketball.u13.v1"]')?.remove();
	});
	await profile.selectOption({ label: "Easy Basket Orange U11" });
	await confirmEasyRoster(page);
	await expect(kickoff).toBeEnabled();
	await show(page, "Start");
	await count.fill("6");
	await expect(kickoff).toBeDisabled();
	await expect(page.locator("#roster-notice")).toContainText(
		"Bekräfta antalet spelare på Start före matchstart.",
	);
	for (const value of ["3", "21"]) {
		await count.fill(value);
		await expect(kickoff).toBeDisabled();
		await expect(page.locator("#roster-notice")).toHaveText(
			"Välj ett giltigt antal spelare på Start.",
		);
		await page
			.locator("#roster")
			.evaluate((form) =>
				form.dispatchEvent(
					new Event("submit", { bubbles: true, cancelable: true }),
				),
			);
		await show(page, "Match");
		await expect(
			page.getByRole("button", {
				name: /^Spelare 8(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
			}),
		).toBeVisible();
		await show(page, "Start");
	}
	await show(page, "Match");
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await expect(
		page.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toBeEnabled();
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await expect(
		page.getByRole("button", {
			name: "Spelare 5 Ändra status på bänk",
			exact: true,
		}),
	).toBeEnabled();
	await expect(
		page.getByRole("button", {
			name: "Spelare 5 Byt in på bänk",
			exact: true,
		}),
	).toHaveCount(0);
	await show(page, "Start");
	await count.fill("4");
	await expect(kickoff).toBeDisabled();
	await confirmEasyRoster(page);
	await expect(
		page.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toHaveCount(0);
	await expect(kickoff).toBeEnabled();
	await expect(page.locator("#roster-notice")).toHaveText("");
	await show(page, "Start");
	for (const id of ["profile-proposal", "roster-notice"]) {
		const live = page.locator(`#${id}`);
		await expect(live).toHaveText("");
		await expect(page.getByRole("status").and(live)).toHaveCount(1);
		expect(
			await live.evaluate((node) => getComputedStyle(node).display),
		).not.toBe("none");
	}
	await show(page, "Match");
	await kickoff.click();
	await expect(count).toBeDisabled();
	await show(page, "Start");
	await expect(create).toBeDisabled();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);
});

test("all eight periods need an explicit end and a new start", async ({
	page,
}) => {
	await confirmEasyRoster(page);
	for (let period = 1; period <= 8; period++) {
		await page.locator("#start").click();
		await page.clock.fastForward(240000);
		await expect(page.getByTestId("remaining")).toHaveText("00:00");
		await expect(page.getByTestId("period")).toHaveText(`${period} / 8`);
		await expect(page.locator("#start")).toBeDisabled();
		await page.getByRole("button", { name: "Avsluta period" }).click();
		if (period === 1) {
			await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
			await page
				.getByRole("button", {
					name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
				})
				.click();
			await show(page, "Matchrapport");
			await expect(
				page.getByRole("list", { name: "Registrerade byten" }),
			).toContainText("Periodpaus");
			await show(page, "Match");
		}
	}
	await expect(
		page.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("32:00");
	await page.getByRole("button", { name: "Visa matchrapport" }).click();
	await expect(
		page.getByRole("tab", { name: "Matchrapport", exact: true }),
	).toBeFocused();
	await expect(
		page.getByRole("tabpanel", { name: "Matchrapport" }),
	).toBeVisible();
	await expect(page.locator("#report-status")).toHaveText(
		"Avslutad match – registrerade uppgifter.",
	);
	await expect(page.locator("#report-matched")).toHaveText("1");
	await expect(
		page.getByRole("row", { name: "Spelare 1 04:00 28:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 5 28:00 04:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 2 32:00 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await expect(page.locator("#start")).toBeDisabled();
});

test("coach explicitly selects the national Blue profile and completes six periods", async ({
	page,
}) => {
	const profile = page.getByLabel("Matchprofil", { exact: true });
	const count = page.getByLabel("Antal spelare", { exact: true });
	const kickoff = page.locator("#start");
	await profile.selectOption({ label: "Easy Basket Blå U10" });
	await expect(page.locator("#profile-scope")).toContainText("Skånes U10 Cup");
	await expect(page.locator("#profile-scope")).toContainText("stöds inte");
	await expect(page.locator("#format")).toContainText(
		"4 mot 4 · 6 × 4 minuter",
	);
	await profile.selectOption({ label: "Easy Basket Blå U8–U9" });
	await expect(count).toHaveAttribute("min", "3");
	await expect(count).toHaveValue("8");
	await expect(page.getByTestId("period")).toHaveText("—");
	await expect(kickoff).toBeDisabled();
	await count.fill("6");
	await confirmEasyRoster(page);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Basket");
	await expect(page.locator("#panel-start #profile-title")).toHaveText(
		"Easy Basket Blå U8–U9",
	);
	await expect(page.locator("#panel-start #format")).toHaveText(
		"3 mot 3 · 6 × 4 minuter",
	);
	await expect(page.getByTestId("period")).toHaveText("0 / 6");
	await expect(page.locator("#on-court").getByRole("button")).toHaveCount(3);
	await expect(page.locator("#bench").getByRole("button")).toHaveCount(3);
	for (let period = 1; period <= 6; period++) {
		await kickoff.click();
		await expect(profile).toBeDisabled();
		await page.clock.fastForward(240000);
		await expect(page.getByTestId("period")).toHaveText(`${period} / 6`);
		await page.getByRole("button", { name: "Avsluta period" }).click();
		await expect(profile).toBeDisabled();
		if (period === 1) {
			await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
			await page
				.getByRole("button", {
					name: /^Spelare 4(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
				})
				.click();
			await show(page, "Matchrapport");
			await expect(
				page.getByRole("list", { name: "Registrerade byten" }),
			).toContainText("Periodpaus");
			await show(page, "Match");
		}
	}
	await expect(
		page.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("24:00");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", { name: "Spelare 1 04:00 20:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 4 20:00 04:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await expect(kickoff).toBeDisabled();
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
	await selectOrangeU11(page);
	expect(new URL(page.url()).pathname).toBe(mount);
	for (const extension of [".js", ".css"]) {
		expect(
			assets.some(
				(path) =>
					path.startsWith(`${mount}assets/`) && path.endsWith(extension),
			),
		).toBe(true);
	}
	await confirmEasyRoster(page);
	await page.locator("#start").click();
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
	await expect(page.getByTestId("elapsed")).toHaveText("—");
	await expect(page.getByLabel("Matchprofil", { exact: true })).toHaveValue("");
	await expect(page.getByRole("tabpanel", { name: "Start" })).toBeVisible();
	await expect(
		page.getByText(
			"Lokal sparning är avstängd. Osparade ändringar försvinner vid omladdning. En tidigare sparad match kan finnas kvar.",
			{ exact: true },
		),
	).toBeVisible();
});

test("confirmed court schematic and native lineup controls reflow and retain focus", async ({
	page,
}, testInfo) => {
	const court = page.getByRole("region", { name: "På plan", exact: true });
	const bench = page.getByRole("region", { name: "På bänk" });
	const markings = page.locator("#court-markings");
	const profile = page.getByLabel("Matchprofil", { exact: true });
	const expectCourtRatio = async (ratio: number) => {
		const box = await markings.boundingBox();
		expect(box).not.toBeNull();
		expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(ratio, 1);
	};
	const expectIntegratedUnassigned = async (count: number) => {
		expect(
			await page.locator("#court-enclosure").evaluate((enclosure, count) => {
				const surface = enclosure
					.querySelector("#court-markings")
					?.getBoundingClientRect();
				const panel = enclosure
					.querySelector("#unassigned-panel")
					?.getBoundingClientRect();
				const buttons = [
					...enclosure.querySelectorAll("#unassigned-players button"),
				];
				if (!surface || !panel || buttons.length !== count) return false;
				return (
					panel.left >= surface.left &&
					panel.right <= surface.right &&
					panel.top >= surface.top &&
					panel.bottom <= surface.bottom &&
					buttons.every((button, index) => {
						const box = button.getBoundingClientRect();
						return (
							!button.hasAttribute("data-spot") &&
							box.width >= 48 &&
							box.height >= 48 &&
							box.left >= panel.left &&
							box.right <= panel.right &&
							box.top >= panel.top &&
							box.bottom <= panel.bottom &&
							buttons.slice(index + 1).every((other) => {
								const next = other.getBoundingClientRect();
								return (
									box.right <= next.left ||
									box.left >= next.right ||
									box.bottom <= next.top ||
									box.top >= next.bottom
								);
							})
						);
					})
				);
			}, count),
		).toBe(true);
	};
	await confirmEasyRoster(page);
	await expect(court).toHaveAccessibleDescription(/inte deras positioner/);
	await expect(markings).toHaveAttribute("data-format", "reduced");
	// Verify the diagram proportions, not the dimensions of a real court.
	await expectCourtRatio(3 / 2);
	if (testInfo.project.name === "phone") {
		await page.setViewportSize({ width: 320, height: 640 });
		await show(page, "Start");
		await page.getByLabel("Antal spelare", { exact: true }).fill("20");
		await confirmEasyRoster(page);
		await expect(court.getByRole("button")).toHaveCount(4);
		await expect(bench.getByRole("button")).toHaveCount(16);
		await expectIntegratedUnassigned(4);
		await expect(
			bench.getByRole("button", {
				name: /^Spelare 20(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
			}),
		).toBeVisible();
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
	}
	await show(page, "Start");
	await profile.selectOption({ label: "Easy Basket Lila U12" });
	await expect(markings).toHaveAttribute("data-format", "reduced");
	await confirmEasyRoster(page);
	await expect(markings).toHaveAttribute("data-format", "full");
	await expect(court).toHaveAccessibleDescription(/Fullstor plan/);
	if (testInfo.project.name === "phone") {
		// At 320 CSS px the full-court schematic may grow vertically for touch targets.
		expect((await markings.boundingBox())?.height).toBeGreaterThanOrEqual(164);
	} else {
		await expectCourtRatio(28 / 15);
	}
	await show(page, "Start");
	await profile.selectOption({ label: "Easy Basket Blå U8–U9" });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	await expect(markings).toHaveAttribute("data-format", "transverse");
	await expect(court).toHaveAccessibleDescription(/Plan på tvären/);
	await expect(court.getByRole("button")).toHaveCount(3);
	await expect(bench.getByRole("button")).toHaveCount(3);
	const keyboardFocus = async (control: Locator) => {
		await expect(control).toBeFocused();
		expect(
			await control.evaluate((element) => {
				const style = getComputedStyle(element);
				const surface =
					element.closest(".court-panel") ??
					element.closest("#match-content > section");
				if (!surface) return false;
				const luminance = (color: string) => {
					// Fail closed if a computed color is not opaque sRGB.
					const rgb = color.match(
						/^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/,
					);
					if (!rgb) return undefined;
					const channels = rgb.slice(1).map(Number);
					if (channels.some((channel) => channel > 255)) return undefined;
					return channels.reduce((sum, value, index) => {
						const channel = value / 255;
						const linear =
							channel <= 0.04045
								? channel / 12.92
								: ((channel + 0.055) / 1.055) ** 2.4;
						return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
					}, 0);
				};
				const outline = luminance(style.outlineColor);
				const background = luminance(getComputedStyle(surface).backgroundColor);
				if (outline === undefined || background === undefined) return false;
				return (
					element.matches(":focus-visible") &&
					style.outlineStyle === "solid" &&
					Number.parseFloat(style.outlineWidth) >= 2 &&
					(Math.max(outline, background) + 0.05) /
						(Math.min(outline, background) + 0.05) >=
						3
				);
			}),
		).toBe(true);
	};
	const tabTo = async (control: Locator, key: "Tab" | "Shift+Tab") => {
		// Traverse actual reachable controls, not synthetic focus calls.
		for (let step = 0; step < 8; step++) {
			await page.keyboard.press(key);
			if (await control.evaluate((node) => node === document.activeElement))
				break;
		}
		await keyboardFocus(control);
	};
	const outgoing = court.getByRole("button", { name: "Spelare 1 på plan" });
	const incoming = bench.getByRole("button", {
		name: /^Spelare 4(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
	});
	if (testInfo.project.name === "tablet") {
		await page.setViewportSize({ width: 1280, height: 900 });
		await expect(
			page.getByRole("tab", { name: "Match", exact: true }),
		).toBeFocused();
		await tabTo(outgoing, "Tab");
	} else {
		await outgoing.focus();
	}
	await page.keyboard.press("Space");
	await expect(outgoing).toBeFocused();
	await expect(outgoing).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#selection")).toContainText("Spelare 1 vald");
	if (testInfo.project.name === "tablet") {
		await page.clock.resume();
		expect(
			(
				await new AxeBuilder({ page })
					.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
					.analyze()
			).violations,
		).toEqual([]);
		await page.clock.pauseAt(new Date(START.getTime() + 60000));
	}
	if (testInfo.project.name === "tablet") {
		await tabTo(incoming, "Tab");
		await page.keyboard.press("Shift+Tab");
		await keyboardFocus(
			court.getByRole("button", { name: "Spelare 3 på plan" }),
		);
		await page.keyboard.press("Tab");
		await keyboardFocus(incoming);
	} else {
		await incoming.focus();
	}
	await page.keyboard.press("Enter");
	const replacement = court.getByRole("button", { name: "Spelare 4 på plan" });
	await expect(replacement).toBeFocused();
	if (testInfo.project.name === "tablet") await keyboardFocus(replacement);
	await expect(
		bench.getByRole("button", {
			name: /^Spelare 1(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toHaveCount(1);
	await expect(court.getByRole("button")).toHaveCount(3);
	await expect(bench.getByRole("button")).toHaveCount(3);
	const dimensions =
		testInfo.project.name === "phone"
			? [
					{ width: 320, height: 640 },
					{ width: 844, height: 390 },
				]
			: [
					{ width: 820, height: 1180 },
					{ width: 1280, height: 900 },
					{ width: 640, height: 450 },
				];
	for (const viewport of dimensions) {
		await page.setViewportSize(viewport);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
		for (const button of await page.getByRole("button").all()) {
			const box = await button.boundingBox();
			expect(box).not.toBeNull();
			expect(box?.width).toBeGreaterThanOrEqual(48);
			expect(box?.height).toBeGreaterThanOrEqual(48);
		}
		await expectCourtRatio(5 / 4);
		await expectIntegratedUnassigned(3);
	}
	const start = page.locator("#start");
	const stop = page.getByRole("button", { name: "Stoppa klockan" });
	if (testInfo.project.name === "tablet") {
		await tabTo(start, "Shift+Tab");
	} else {
		await start.focus();
	}
	await page.keyboard.press("Enter");
	await expect(stop).toBeFocused();
	if (testInfo.project.name === "tablet") await keyboardFocus(stop);
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Återuppta klockan" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(stop).toBeFocused();
	await page.clock.fastForward(240000);
	await expect(
		page.getByRole("button", { name: "Avsluta period" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(start).toBeFocused();
});

test("optional coach placement plan is independent of lineup and match time", async ({
	page,
}, testInfo) => {
	const toggle = page.getByRole("button", { name: "Planera placeringar" });
	const apply = page.getByRole("button", { name: "Bekräfta placeringar" });
	const position = (player: number) =>
		page.getByLabel(`Placering för spelare ${player}`, { exact: true });
	const confirmed = page.getByRole("list", { name: "Bekräftade placeringar" });
	const assigned = page.locator("#plan-markers");
	const unassigned = page.getByRole("region", {
		name: "På plan utan placering",
	});
	const onCourt = (player: number, spot: string) =>
		page.getByRole("button", {
			name: `Spelare ${player} ${spot} på plan`,
			exact: true,
		});
	await confirmEasyRoster(page);
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(
		page.getByText("Anfallsriktning", { exact: false }),
	).toBeHidden();
	await expect(position(1)).toBeHidden();
	await expect(assigned.getByRole("button")).toHaveCount(0);
	await expect(unassigned.getByRole("button")).toHaveCount(4);
	expect(
		await toggle.evaluate((button) => {
			const court = document.querySelector("#court-enclosure");
			const bench = document.querySelector("#bench");
			return (
				court !== null &&
				bench !== null &&
				Boolean(
					bench.compareDocumentPosition(button) &
						Node.DOCUMENT_POSITION_FOLLOWING,
				) &&
				Boolean(
					court.compareDocumentPosition(bench) &
						Node.DOCUMENT_POSITION_FOLLOWING,
				)
			);
		}),
	).toBe(true);
	await toggle.focus();
	await page.keyboard.press("Space");
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await expect(position(1)).toHaveValue("");
	await expect(
		page.getByText("Anfallsriktning", { exact: false }),
	).toBeVisible();
	await expect(page.locator("#court-markings")).toHaveAttribute(
		"data-format",
		"reduced",
	);
	await show(page, "Start");
	if (testInfo.project.name === "phone") {
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption({ label: "Easy Basket Lila U12" });
		await page.getByLabel("Antal spelare", { exact: true }).fill("20");
	} else {
		await page.getByLabel("Antal spelare", { exact: true }).fill("9");
	}
	await confirmEasyRoster(page);
	if (testInfo.project.name === "phone") {
		await page.getByRole("button", { name: "Spelare 4 på plan" }).click();
		await page
			.getByRole("button", {
				name: /^Spelare 20(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
			})
			.click();
	}
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await position(1).focus();
	await page.keyboard.press("ArrowDown");
	await expect(position(1)).toHaveValue("upper-left");
	await position(2).selectOption("upper-left");
	await apply.click();
	await expect(page.locator("#plan-status")).toContainText(
		"högst en spelare per plats",
	);
	await expect(confirmed).toContainText("Spelare 1: Ej placerad");
	await position(2).selectOption("lower-right");
	await apply.focus();
	await page.keyboard.press("Enter");
	await expect(confirmed).toContainText("Spelare 1: Vänster hörn");
	await expect(
		assigned.getByRole("button", { name: "Spelare 1 Vänster hörn på plan" }),
	).toHaveAttribute("data-spot", "upper-left");
	await expect(onCourt(1, "Vänster hörn")).toHaveCount(1);
	expect(await onCourt(1, "Vänster hörn").textContent()).toBe("1 Vänster hörn");
	await expect(
		unassigned.getByRole("button", { name: "Spelare 1 på plan" }),
	).toHaveCount(0);
	await expect(onCourt(1, "Vänster hörn")).toHaveAccessibleDescription(
		/Vänster hörn/,
	);
	await expect(page.locator("#court-enclosure + #plan-list")).toBeVisible();
	await expect(page.locator("#on-court").getByRole("button")).toHaveCount(4);
	await position(1).selectOption("lower-right");
	await position(2).selectOption("upper-left");
	await apply.click();
	await expect(confirmed).toContainText("Spelare 2: Vänster hörn");
	await expect(confirmed).toContainText("Spelare 1: Höger yta");
	if (testInfo.project.name === "phone") {
		await page.setViewportSize({ width: 320, height: 640 });
		// Check both panels with their controls exposed at the requested CSS width.
		for (const tab of ["Start", "Match"] as const) {
			await show(page, tab);
			const controlToCheck =
				tab === "Start"
					? page.getByLabel("Matchprofil", { exact: true })
					: position(1);
			await expect(controlToCheck).toBeVisible();
			await expect(controlToCheck).toBeEnabled();
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth),
			).toBeLessThanOrEqual(320);
			for (const control of await page
				.locator(
					"button:enabled:visible, input:enabled:visible, select:enabled:visible",
				)
				.all()) {
				const box = await control.boundingBox();
				const identifier = await control.evaluate(
					(element) =>
						element.id ||
						element.getAttribute("aria-label") ||
						element.textContent,
				);
				expect(box, identifier ?? "control").not.toBeNull();
				expect(box?.width, identifier ?? "control").toBeGreaterThanOrEqual(48);
				expect(box?.height, identifier ?? "control").toBeGreaterThanOrEqual(48);
				expect(box?.x, identifier ?? "control").toBeGreaterThanOrEqual(0);
				expect(
					(box?.x ?? 0) + (box?.width ?? 0),
					identifier ?? "control",
				).toBeLessThanOrEqual(320);
			}
		}
		await position(20).selectOption("middle-left");
		await apply.click();
		await expect(confirmed).toContainText("Spelare 20: Vänster vinge");
		await expect(
			assigned.getByRole("button", {
				name: "Spelare 20 Vänster vinge på plan",
			}),
		).toBeVisible();
	} else {
		await page.clock.resume();
		expect(
			(
				await new AxeBuilder({ page })
					.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
					.analyze()
			).violations,
		).toEqual([]);
		await page.clock.pauseAt(new Date(START.getTime() + 60000));
	}
	const expectedCount = testInfo.project.name === "phone" ? 3 : 2;
	const viewports =
		testInfo.project.name === "phone"
			? [
					{ width: 320, height: 640 },
					{ width: 844, height: 390 },
				]
			: [
					{ width: 820, height: 1180 },
					{ width: 1180, height: 820 },
					{ width: 1280, height: 900 },
				];
	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		expect(
			await page.locator("#court-enclosure").evaluate((enclosure) => {
				const bounds = enclosure.getBoundingClientRect();
				const marked = enclosure
					.querySelector("#court-markings")
					?.getBoundingClientRect();
				const neutral = enclosure
					.querySelector("#unassigned-panel")
					?.getBoundingClientRect();
				if (!marked || !neutral) return false;
				return (
					neutral.top >= marked.bottom &&
					neutral.bottom <= bounds.bottom &&
					neutral.left >= bounds.left &&
					neutral.right <= bounds.right
				);
			}),
		).toBe(true);
		expect(
			await page.locator("#plan-markers").evaluate((grid, expectedCount) => {
				const markers = Array.from(
					grid.querySelectorAll<HTMLButtonElement>("button[data-spot]"),
				);
				const bounds = grid.getBoundingClientRect();
				return (
					markers.length === expectedCount &&
					markers.every((marker, index) => {
						const box = marker.getBoundingClientRect();
						const x = (box.left + box.width / 2 - bounds.left) / bounds.width;
						const y = (box.top + box.height / 2 - bounds.top) / bounds.height;
						const spot = marker.dataset.spot;
						const correctPosition =
							(spot === "upper-left" && x < 1 / 3 && y < 1 / 3) ||
							(spot === "lower-right" && x > 2 / 3 && y > 2 / 3) ||
							(spot === "middle-left" && x < 1 / 3 && y > 1 / 3 && y < 2 / 3);
						return (
							correctPosition &&
							Boolean(marker.textContent?.trim()) &&
							box.width >= 48 &&
							box.height >= 48 &&
							Number.parseFloat(getComputedStyle(marker).fontSize) >= 16 &&
							box.left >= bounds.left &&
							box.top >= bounds.top &&
							box.right <= bounds.right &&
							box.bottom <= bounds.bottom &&
							markers.slice(index + 1).every((other) => {
								const next = other.getBoundingClientRect();
								return (
									box.right <= next.left ||
									box.left >= next.right ||
									box.bottom <= next.top ||
									box.top >= next.bottom
								);
							})
						);
					})
				);
			}, expectedCount),
		).toBe(true);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
	}
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await onCourt(1, "Höger yta").click();
	await page.getByRole("button", { name: "Avbryt val", exact: true }).click();
	await expect(onCourt(1, "Höger yta")).toBeFocused();
	await expect(onCourt(1, "Höger yta")).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await onCourt(1, "Höger yta").click();
	await onCourt(2, "Vänster hörn").click();
	await expect(onCourt(1, "Vänster hörn")).toBeVisible();
	await expect(onCourt(2, "Höger yta")).toBeFocused();
	await expect(onCourt(2, "Höger yta")).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(onCourt(1, "Vänster hörn")).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(page.locator("#availability-context")).toBeHidden();
	await expect(page.getByRole("button", { name: "Avbryt val" })).toBeHidden();

	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await show(page, "Matchrapport");
	await expect(
		page
			.getByRole("list", { name: "Registrerade byten", exact: true })
			.getByRole("listitem"),
	).toHaveCount(0);
	await show(page, "Match");
	await position(2).selectOption("middle-middle");
	await onCourt(1, "Vänster hörn").focus();
	await page.keyboard.press("Space");
	await expect(onCourt(1, "Vänster hörn")).toBeFocused();
	await expect(onCourt(1, "Vänster hörn")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(onCourt(1, "Vänster hörn")).toHaveCSS(
		"background-color",
		"rgba(0, 0, 0, 0)",
	);
	await expect(onCourt(1, "Vänster hörn").locator(".player-badge")).toHaveCSS(
		"text-decoration-style",
		"double",
	);
	expect(
		await onCourt(1, "Vänster hörn").evaluate((element) =>
			element.matches(":focus-visible"),
		),
	).toBe(true);
	const incoming = page.getByRole("button", {
		name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
	});
	for (let step = 0; step < 8; step++) {
		await page.keyboard.press("Tab");
		if (await incoming.evaluate((node) => node === document.activeElement))
			break;
	}
	await expect(incoming).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(onCourt(5, "Vänster hörn")).toBeFocused();
	await expect(onCourt(1, "Vänster hörn")).toHaveCount(0);
	await expect(onCourt(2, "Höger yta")).toHaveAttribute(
		"data-spot",
		"lower-right",
	);
	await expect(position(1)).toHaveCount(0);
	await expect(position(5)).toHaveValue("upper-left");
	await expect(position(2)).toHaveValue("lower-right");
	await expect(confirmed).toContainText("Spelare 5: Vänster hörn");
	await expect(page.locator("#last-event")).toHaveAttribute(
		"data-assessment",
		"deviation",
	);
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", { name: "Spelare 1 00:10 00:10 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:10 00:10 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await onCourt(5, "Vänster hörn").click();
	await page
		.getByRole("button", { name: "Spelare 1 Byt in på bänk", exact: true })
		.click();
	await expect(position(1)).toHaveValue("upper-left");
	await toggle.click();
	await expect(confirmed).toBeHidden();
	await expect(assigned.getByRole("button")).toHaveCount(0);
	await expect(unassigned.getByRole("button")).toHaveCount(4);
	await toggle.click();
	await expect(position(2)).toHaveValue("");
	await position(2).selectOption("upper-left");
	await apply.click();
	await page.clock.fastForward(220000);
	await page.getByRole("button", { name: "Avsluta period" }).click();
	await onCourt(2, "Vänster hörn").click();
	await page
		.getByRole("button", { name: "Spelare 6 Byt in på bänk", exact: true })
		.click();
	await expect(onCourt(6, "Vänster hörn")).toBeFocused();
	await expect(page.locator("#last-event")).toHaveAttribute(
		"data-assessment",
		"rule-matched",
	);
	await expect(page.getByTestId("elapsed")).toHaveText("04:00");
	for (let period = 2; period <= 8; period++) {
		await page.locator("#start").click();
		await page.clock.fastForward(240000);
		await page.getByRole("button", { name: "Avsluta period" }).click();
	}
	await expect(toggle).toBeDisabled();
	await expect(position(6)).toBeDisabled();
	await expect(apply).toBeDisabled();
	await expect(confirmed).toContainText("Spelare 6: Vänster hörn");
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-revisions li")).toHaveCount(
		testInfo.project.name === "phone" ? 5 : 4,
	);
});

test("named roster confirmation preserves numeric identity and local labels", async ({
	page,
}, testInfo) => {
	const mode = page.getByLabel("Spelarnamn");
	const count = page.getByLabel("Antal spelare", { exact: true });
	const create = page.getByRole("button", {
		name: "Bekräfta trupp och fortsätt",
	});
	const start = page.locator("#start");
	const name = (id: number) =>
		page.getByLabel(`Namn för spelare ${id}`, { exact: true });
	const court = page.getByRole("region", { name: "På plan", exact: true });
	const bench = page.getByRole("region", { name: "På bänk" });
	await expect(mode).toHaveValue("numbered");
	await expect(name(1)).toBeHidden();
	await count.fill("6");
	await mode.selectOption("named");
	const add = page.getByRole("button", { name: "Lägg till" });
	const newName = page.getByLabel("Nytt namn");
	const long = "X".repeat(40);
	const values = ["  Demo A ", "Demo B", "<Test>", long, "Demo A", "Demo F"];
	const addNames = async (names: readonly string[]) => {
		for (const value of names) {
			await newName.fill(value);
			await add.click();
		}
	};
	await expect(page.locator("#roster-count")).toHaveText("0 spelare");
	await addNames(["   "]);
	await expect(page.locator("#roster-count")).toHaveText("0 spelare");
	await newName.evaluate((element: HTMLInputElement) => {
		element.value = "X".repeat(41);
	});
	await add.click();
	await expect(page.locator("#roster-count")).toHaveText("0 spelare");
	await addNames(values);
	await expect(page.locator("#roster-count")).toHaveText("6 spelare");
	await addNames(["Extra"]);
	await expect(page.locator("#roster-count")).toHaveText("7 spelare");
	await page.getByRole("button", { name: "Ta bort spelare 7" }).click();
	await expect(page.locator("#roster-count")).toHaveText("6 spelare");
	for (let id = 1; id <= 6; id++) {
		const input = name(id);
		await expect(input).toHaveAttribute("autocomplete", "off");
		await expect(input).toHaveAttribute("spellcheck", "false");
		await expect(input).toHaveAttribute("autocorrect", "off");
		await expect(input).toHaveAttribute("autocapitalize", "none");
		expect(
			await input.evaluate((element) => element.hasAttribute("name")),
		).toBe(false);
	}
	await name(1).fill("   ");
	await expect(page.locator("#roster-notice")).toContainText("1–40");
	await expect(start).toBeDisabled();
	await name(1).evaluate((element: HTMLInputElement) => {
		element.value = "X".repeat(41);
		element.dispatchEvent(new Event("input"));
	});
	await create.click();
	await expect(start).toBeDisabled();
	await name(1).fill(" Demo A ");
	await confirmEasyRoster(page);
	await expect(start).toBeEnabled();
	await show(page, "Start");
	await name(2).fill("Demo B edited");
	await expect(start).toBeDisabled();
	await expect(page.locator("#roster-notice")).toHaveText(
		"Bekräfta spelarnamnen på Start före matchstart.",
	);
	await show(page, "Match");
	await expect(
		court.getByRole("button", { name: "Spelare 2: Demo B på plan" }),
	).toBeVisible();
	await show(page, "Start");
	await name(2).fill("Demo B");
	await expect(start).toBeEnabled();
	await show(page, "Match");
	await expect(
		court.getByRole("button", { name: "Spelare 1: Demo A på plan" }),
	).toBeVisible();
	await expect(
		page.getByRole("list", { name: "Spelare på plan", exact: true }),
	).toContainText("Demo A (1)");
	await expect(
		page.getByRole("list", { name: "Spelare på plan", exact: true }),
	).toContainText(`${long} (4)`);
	await expect(
		court.getByRole("button", { name: "Spelare 3: <Test> på plan" }),
	).toBeVisible();
	await expect(
		page.getByRole("list", { name: "Spelare på plan", exact: true }),
	).toContainText("<Test> (3)");
	await expect(
		bench.getByRole("button", {
			name: "Spelare 5 Demo A Ändra status på bänk",
		}),
	).toBeVisible();
	// Visible tokens must have actual DOM whitespace, not CSS-only separation.
	const neutralNamed = court.getByRole("button", {
		name: "Spelare 2: Demo B på plan",
	});
	expect(await neutralNamed.textContent()).toBe("2 Demo B");
	await expect(neutralNamed).toHaveAccessibleName("Spelare 2: Demo B på plan");
	const benchNamed = bench.getByRole("button", {
		name: "Spelare 5 Demo A Ändra status på bänk",
	});
	expect(await benchNamed.textContent()).toBe("5 Demo A Ändra status");
	await expect(benchNamed).toHaveAccessibleName(
		"Spelare 5 Demo A Ändra status på bänk",
	);
	await show(page, "Start");
	await mode.selectOption("numbered");
	await expect(start).toBeDisabled();
	await show(page, "Match");
	await expect(
		court.getByRole("button", { name: "Spelare 1: Demo A på plan" }),
	).toBeVisible();
	await show(page, "Start");
	await confirmEasyRoster(page);
	await expect(
		court.getByRole("button", { name: "Spelare 1 på plan" }),
	).toBeVisible();
	await show(page, "Start");
	await mode.selectOption("named");
	await addNames(values);
	if (testInfo.project.name === "phone") {
		await page.setViewportSize({ width: 320, height: 640 });
		const box = await name(4).boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(48);
		expect(box?.height).toBeGreaterThanOrEqual(48);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
	}
	await confirmEasyRoster(page);
	await page.getByRole("button", { name: "Planera placeringar" }).click();
	await page.getByLabel("Placering för Demo A (1)").selectOption("upper-left");
	await page
		.getByLabel(`Placering för ${long} (4)`)
		.selectOption("lower-right");
	await page.getByRole("button", { name: "Bekräfta placeringar" }).click();
	const assigned = page.locator("#plan-markers");
	const confirmed = page.getByRole("list", { name: "Bekräftade placeringar" });
	await expect(
		assigned
			.getByRole("button", { name: "Spelare 1: Demo A Vänster hörn på plan" })
			.locator(".player-name"),
	).toHaveText("Demo A");
	await expect(
		assigned
			.getByRole("button", { name: `Spelare 4: ${long} Höger yta på plan` })
			.locator(".player-name"),
	).toHaveText(long);
	await expect(confirmed).toContainText(`${long} (4): Höger yta`);
	await start.click();
	await expect(mode).toBeDisabled();
	await expect(name(1)).toBeDisabled();
	await page.clock.fastForward(10000);
	const outgoing = court.getByRole("button", {
		name: "Spelare 1: Demo A Vänster hörn på plan",
	});
	await outgoing.focus();
	await page.keyboard.press("Space");
	await expect(page.locator("#selection")).toContainText("Demo A (1) vald");
	await bench
		.getByRole("button", { name: "Spelare 5 Demo A Byt in på bänk" })
		.click();
	await expect(
		assigned.getByRole("button", {
			name: "Spelare 5: Demo A Vänster hörn på plan",
			exact: true,
		}),
	).toBeFocused();
	await expect(
		assigned.getByRole("button", {
			name: "Spelare 1: Demo A Vänster hörn på plan",
		}),
	).toHaveCount(0);
	await expect(
		assigned.getByRole("button", {
			name: `Spelare 4: ${long} Höger yta på plan`,
		}),
	).toHaveAttribute("data-spot", "lower-right");
	await expect(
		bench.getByRole("button", {
			name: "Spelare 1 Demo A Ändra status på bänk",
		}),
	).toBeVisible();
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("list", { name: "Registrerade byten" }),
	).toContainText("Demo A (1) ut, Demo A (5) in");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", { name: "Demo A (1) 00:10 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");

	await expect(
		page.getByRole("list", { name: "Bekräftade placeringar" }),
	).toContainText("Demo A (5): Vänster hörn");
	await expect(
		assigned
			.getByRole("button", { name: "Spelare 5: Demo A Vänster hörn på plan" })
			.locator(".player-name"),
	).toHaveText("Demo A");
	if (testInfo.project.name === "phone") {
		await page.setViewportSize({ width: 320, height: 640 });
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		).toBe(true);
		const box = await court
			.getByRole("button", { name: `Spelare 4: ${long} Höger yta på plan` })
			.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(48);
		expect(box?.width).toBeGreaterThanOrEqual(48);
	}
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.reload();
	await selectOrangeU11(page);
	await expect(mode).toHaveValue("numbered");
	await expect(name(1)).toBeHidden();
	await confirmEasyRoster(page);
	await expect(
		court.getByRole("button", { name: "Spelare 1 på plan" }),
	).toBeVisible();
});

test("hoop-relative plan keeps all spots readable with duplicate names and player 20", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.getByLabel("Antal spelare", { exact: true }).fill("20");
	await page.getByLabel("Spelarnamn").selectOption("named");
	const duplicate = "X".repeat(40);
	for (let id = 1; id <= 20; id++) {
		await page.getByLabel("Nytt namn").fill(duplicate);
		await page.getByRole("button", { name: "Lägg till" }).click();
	}
	await confirmEasyRoster(page);
	await page
		.getByRole("button", { name: `Spelare 4: ${duplicate} på plan` })
		.click();
	await page
		.getByRole("button", { name: `Spelare 20 ${duplicate} Byt in på bänk` })
		.click();
	await page.getByRole("button", { name: "Planera placeringar" }).click();
	const direction = page.getByText("Anfallsriktning", { exact: false });
	await expect(direction).toBeVisible();
	const grid = page.locator("#plan-markers");
	const picker = page.getByLabel(`Placering för ${duplicate} (20)`, {
		exact: true,
	});
	const apply = page.getByRole("button", { name: "Bekräfta placeringar" });
	const marker = grid.locator("button");
	const spots = [
		["upper-left", "Vänster hörn"],
		["upper-middle", "Nära korg"],
		["upper-right", "Höger hörn"],
		["middle-left", "Vänster vinge"],
		["middle-middle", "Högt i mitten"],
		["middle-right", "Höger vinge"],
		["lower-left", "Vänster yta"],
		["lower-middle", "Toppen"],
		["lower-right", "Höger yta"],
	] as const;
	for (const [index, [spot, label]] of spots.entries()) {
		await picker.selectOption(spot);
		await apply.click();
		await expect(marker).toHaveAccessibleName(
			`Spelare 20: ${duplicate} ${label} på plan`,
		);
		expect(await marker.textContent()).toBe(`20 ${duplicate} ${label}`);
		await expect(marker).toHaveAccessibleDescription(
			`${duplicate} (20): ${label}`,
		);
		await expect(marker.locator(".player-badge")).toHaveText("20");
		await expect(marker).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expect(marker).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
		const shirt = marker.locator(".player-badge");
		await expect(shirt).toHaveCSS("background-color", "rgb(96, 59, 29)");
		await expect(shirt).toHaveCSS("color", "rgb(255, 255, 255)");
		expect((await shirt.boundingBox())?.width).toBeGreaterThanOrEqual(40);
		expect((await shirt.boundingBox())?.height).toBeGreaterThanOrEqual(34);
		await expect(marker.locator(".player-name")).toHaveText(duplicate);
		const position = marker.locator(".player-position");
		await expect(position).toHaveText(label);
		await expect(position).toBeVisible();
		for (const plate of [marker.locator(".player-name"), position]) {
			await expect(plate).toHaveCSS("background-color", "rgb(96, 59, 29)");
			await expect(plate).toHaveCSS("color", "rgb(255, 255, 255)");
			await expect(plate).toHaveCSS("padding-top", "0px");
			await expect(plate).toHaveCSS("padding-bottom", "0px");
		}
		const bounds = await grid.boundingBox();
		const box = await marker.boundingBox();
		const positionBox = await position.boundingBox();
		if (!bounds || !box || !positionBox)
			throw new Error("Missing visible court marker or position");
		expect(positionBox.x).toBeGreaterThanOrEqual(box.x);
		expect(positionBox.x + positionBox.width).toBeLessThanOrEqual(
			box.x + box.width,
		);
		expect(positionBox.y).toBeGreaterThanOrEqual(box.y);
		expect(positionBox.y + positionBox.height).toBeLessThanOrEqual(
			box.y + box.height,
		);
		expect(
			await position.evaluate(
				(node) =>
					node.scrollWidth <= node.clientWidth &&
					node.scrollHeight <= node.clientHeight,
			),
		).toBe(true);
		expect(box.width).toBeGreaterThanOrEqual(48);
		expect(box.height).toBeGreaterThanOrEqual(48);
		const hoop = await page.locator(".attack-lines circle").boundingBox();
		if (!hoop) throw new Error("Missing visible target basket");
		expect(box.y).toBeGreaterThanOrEqual(hoop.y + hoop.height);
		expect(
			Math.floor(((box.x + box.width / 2 - bounds.x) / bounds.width) * 3),
		).toBe(index % 3);
		expect(
			Math.floor(((box.y + box.height / 2 - bounds.y) / bounds.height) * 3),
		).toBe(Math.floor(index / 3));
		await expect(marker.locator(".player-name")).toBeVisible();
		const shirtBox = await shirt.boundingBox();
		const nameBox = await marker.locator(".player-name").boundingBox();
		if (!shirtBox || !nameBox) throw new Error("Missing shirt or name");
		expect(nameBox.y).toBeGreaterThanOrEqual(shirtBox.y + shirtBox.height);
		expect(positionBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
	}
	for (const [id, spot] of [
		[1, "upper-right"],
		[2, "middle-right"],
		[3, "lower-middle"],
	] as const) {
		await page
			.getByLabel(`Placering för ${duplicate} (${id})`, { exact: true })
			.selectOption(spot);
	}
	await apply.click();
	await expect(grid.getByRole("button")).toHaveCount(4);
	await expect(
		page.getByRole("region", { name: "På plan utan placering" }),
	).toBeHidden();
	expect(
		await grid.evaluate((grid) => {
			const bounds = grid.getBoundingClientRect();
			const markers = [...grid.querySelectorAll("button")];
			return markers.every((node, index) => {
				const box = node.getBoundingClientRect();
				const name = node
					.querySelector(".player-name")
					?.getBoundingClientRect();
				return (
					name &&
					name.left >= box.left &&
					name.right <= box.right &&
					box.left >= bounds.left &&
					box.right <= bounds.right &&
					box.top >= bounds.top &&
					box.bottom <= bounds.bottom &&
					markers.slice(index + 1).every((other) => {
						const next = other.getBoundingClientRect();
						return (
							box.right <= next.left ||
							box.left >= next.right ||
							box.bottom <= next.top ||
							box.top >= next.bottom
						);
					})
				);
			});
		}),
	).toBe(true);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	await grid
		.getByRole("button", {
			name: `Spelare 20: ${duplicate} Höger yta på plan`,
			exact: true,
		})
		.click();
	await expect(page.locator("#player-change-20")).toHaveText("Ut (vald)");
	await expect(page.locator("#player-change-20")).toBeVisible();
	const geometryIssues = await grid.evaluate((grid) => {
		const bounds = grid.getBoundingClientRect();
		const tiles = [...grid.querySelectorAll(".player-tile")];
		const issues: string[] = [];
		const boxText = (box: DOMRect) => JSON.stringify(box.toJSON());
		const fits = (box: DOMRect, container: DOMRect) =>
			box.left >= container.left &&
			box.right <= container.right &&
			box.top >= container.top &&
			box.bottom <= container.bottom;
		if (tiles.length !== 4) issues.push(`tile count: ${tiles.length}`);
		for (const [index, tile] of tiles.entries()) {
			const box = tile.getBoundingClientRect();
			const button = tile.querySelector("button");
			const change = tile.querySelector<HTMLElement>(".player-change");
			const id = button?.dataset.player ?? String(index);
			if (!button || !change) {
				issues.push(`tile ${id}: missing button or marker`);
				continue;
			}
			if (!fits(box, bounds))
				issues.push(
					`tile ${id}: ${boxText(box)} outside court ${boxText(bounds)}`,
				);
			const buttonBox = button.getBoundingClientRect();
			if (
				!fits(buttonBox, box) ||
				buttonBox.width < 48 ||
				buttonBox.height < 48
			)
				issues.push(
					`button ${id}: ${boxText(buttonBox)} outside tile ${boxText(box)} or smaller than 48px`,
				);
			if (!change.hidden) {
				const changeBox = change.getBoundingClientRect();
				if (!fits(changeBox, box) || changeBox.top < buttonBox.bottom)
					issues.push(
						`marker ${id}: ${boxText(changeBox)} outside tile ${boxText(box)} or overlaps button ${boxText(buttonBox)}`,
					);
				if (
					change.scrollWidth > change.clientWidth ||
					change.scrollHeight > change.clientHeight
				)
					issues.push(
						`marker ${id}: clipped ${change.scrollWidth}x${change.scrollHeight} in ${change.clientWidth}x${change.clientHeight}`,
					);
			}
			for (const other of tiles.slice(index + 1)) {
				const next = other.getBoundingClientRect();
				if (
					!(
						box.right <= next.left ||
						box.left >= next.right ||
						box.bottom <= next.top ||
						box.top >= next.bottom
					)
				)
					issues.push(`tile ${id}: ${boxText(box)} overlaps ${boxText(next)}`);
			}
		}
		return issues;
	});
	expect(geometryIssues).toEqual([]);
	await page.getByRole("button", { name: "Avbryt val" }).click();
	await page.getByRole("button", { name: "Planera placeringar" }).click();
	await expect(direction).toBeHidden();
	await expect(grid.getByRole("button")).toHaveCount(0);
	await expect(page.locator(".player-position")).toHaveCount(0);
});

test("tabs keep the match state and provide a keyboard path through the report", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const startTab = page.getByRole("tab", { name: "Start", exact: true });
	const matchTab = page.getByRole("tab", { name: "Match", exact: true });
	const reportTab = page.getByRole("tab", {
		name: "Matchrapport",
		exact: true,
	});
	await expect(startTab).toHaveAttribute("aria-selected", "true");
	await expect(page.getByRole("tabpanel", { name: "Start" })).toBeVisible();
	const aboutTab = page.getByRole("tab", { name: "Om", exact: true });
	const rulesTab = page.getByRole("tab", {
		name: "Regler och råd",
		exact: true,
	});
	const statsTab = page.getByRole("tab", { name: "Statistik", exact: true });
	const dataTab = page.getByRole("tab", { name: "Data", exact: true });
	for (const tab of [
		startTab,
		matchTab,
		reportTab,
		statsTab,
		dataTab,
		rulesTab,
		aboutTab,
	]) {
		const box = await tab.boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(44);
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true);
	await startTab.focus();
	await page.keyboard.press("ArrowLeft");
	await expect(aboutTab).toBeFocused();
	await expect(page.getByRole("tabpanel", { name: "Om" })).toBeVisible();
	await page.keyboard.press("ArrowRight");
	await expect(startTab).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(matchTab).toBeFocused();
	await expect(
		page
			.getByRole("tabpanel", { name: "Match" })
			.getByText("Bekräfta truppen på Start först."),
	).toBeVisible();
	await expect(page.locator("#start")).toBeHidden();
	await page.keyboard.press("Home");
	await expect(startTab).toBeFocused();
	const count = page.getByLabel("Antal spelare", { exact: true });
	await page.getByRole("button", { name: "Minska antal spelare" }).click();
	await expect(count).toHaveValue("7");
	await page.getByRole("button", { name: "Öka antal spelare" }).click();
	await expect(count).toHaveValue("8");
	await confirmEasyRoster(page);
	await expect(matchTab).toBeFocused();
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await show(page, "Start");
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 på plan" }),
	).toBeVisible();
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await matchTab.focus();
	await page.keyboard.press("End");
	await expect(aboutTab).toBeFocused();
	await expect(page.getByRole("tabpanel", { name: "Om" })).toBeVisible();
	await page.keyboard.press("ArrowLeft");
	await expect(rulesTab).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(dataTab).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(statsTab).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(reportTab).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(page.locator("#panel-report summary")).toBeFocused();
	await page.keyboard.press("Shift+Tab");
	await expect(reportTab).toBeFocused();
	await page.clock.fastForward(10000);
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:20 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await page.keyboard.press("ArrowLeft");
	await expect(matchTab).toBeFocused();
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await expect(
		page.getByRole("button", { name: "Spelare 5 på plan" }),
	).toBeVisible();
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	for (const name of [
		"Start",
		"Match",
		"Matchrapport",
		"Statistik",
		"Data",
		"Regler och råd",
		"Om",
	] as const) {
		await show(page, name);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	}
});

test("accepted placement revisions and explicit reversal remain separate from actual play", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#426 accepted Easy Basket tactical history",
		},
	],
}, async ({ page }) => {
	await confirmEasyRoster(page);
	const toggle = page.getByRole("button", { name: "Planera placeringar" });
	const apply = page.getByRole("button", { name: "Bekräfta placeringar" });
	const rows = page.locator("#tactical-revisions li");
	await toggle.click();
	await page.getByRole("button", { name: "Föreslå placeringar" }).click();
	await show(page, "Matchrapport");
	await expect(rows).toHaveCount(0);
	await show(page, "Match");
	await apply.click();
	await apply.click();
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await page
		.getByRole("button", {
			name: "Spelare 1 Vänster vinge på plan",
			exact: true,
		})
		.click();
	await page
		.getByRole("button", { name: "Spelare 2 Höger vinge på plan", exact: true })
		.click();
	await expect(page.locator("#availability-context")).toBeHidden();
	await expect(page.getByRole("button", { name: "Avbryt val" })).toBeHidden();
	await page
		.getByRole("button", { name: "Spelare 1 Höger vinge på plan", exact: true })
		.click();
	await expect(page.locator("#availability-context")).toBeVisible();
	const reverse = page.getByRole("button", {
		name: "Ångra senaste planändring",
	});
	await reverse.click();
	await expect(reverse).toBeFocused();
	await expect(
		page.getByRole("button", {
			name: "Spelare 1 Vänster vinge på plan",
			exact: true,
		}),
	).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#availability-context")).toBeHidden();
	await expect(page.getByRole("button", { name: "Avbryt val" })).toBeHidden();

	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await show(page, "Matchrapport");
	await expect(rows).toHaveCount(3);
	await expect(rows.nth(2)).toContainText("Återför ändring 2");
	await expect(
		page.getByRole("row", { name: "Spelare 1 00:10 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(page.locator("#substitutions li")).toHaveCount(0);
	await show(page, "Match");
	await toggle.click();
	await show(page, "Matchrapport");
	await expect(rows).toHaveCount(3);
});

test("coach reviews, edits and confirms a suggested placement without changing match facts", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const toggle = page.getByRole("button", { name: "Planera placeringar" });
	const suggest = page.getByRole("button", { name: "Föreslå placeringar" });
	const apply = page.getByRole("button", { name: "Bekräfta placeringar" });
	const position = (player: number) =>
		page.getByLabel(`Placering för spelare ${player}`, { exact: true });
	const markers = page.locator("#plan-markers").getByRole("button");
	await confirmEasyRoster(page);
	await expect(suggest).toBeHidden();
	await toggle.click();
	await suggest.click();
	await expect(position(1)).toHaveValue("middle-left");
	await expect(position(2)).toHaveValue("middle-right");
	await expect(markers).toHaveCount(0);
	await position(1).selectOption("middle-right");
	await position(2).selectOption("middle-left");
	await apply.click();
	await expect(markers).toHaveCount(4);
	await expect(
		page.getByRole("button", { name: "Spelare 1 Höger vinge på plan" }),
	).toBeVisible();
	await suggest.click();
	await expect(
		page.getByRole("button", { name: "Spelare 1 Höger vinge på plan" }),
	).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await apply.click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await show(page, "Matchrapport");
	await expect(
		page
			.getByRole("list", { name: "Registrerade byten" })
			.getByRole("listitem"),
	).toHaveCount(0);
	await expect(
		page.getByRole("row", { name: "Spelare 1 00:10 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await toggle.click();
	await expect(markers).toHaveCount(0);
	await toggle.click();
	await expect(position(1)).toHaveValue("");
});

test("opt-in rotation advice respects the period boundary and records only coach-approved actual changes", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	const toggle = page.getByRole("button", { name: "Visa bytesförslag" });
	const apply = page.getByRole("button", { name: "Bekräfta föreslagna byten" });
	const refresh = page.getByRole("button", { name: "Föreslå byten" });
	const advice = page.locator("#rotation-status");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(apply).toBeHidden();
	await toggle.click();
	await page.locator("#start").click();
	await page.clock.fastForward(230000);
	await expect(page.getByTestId("remaining")).toHaveText("00:10");
	await expect(advice).toContainText("periodpaus");
	await expect(apply).toBeHidden();
	await expect(refresh).toBeHidden();
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("remaining")).toHaveText("00:00");
	await expect(apply).toBeHidden();
	const announcement = page.locator("#rotation-announcement");
	const mutations = await announcement.evaluateHandle((node) => {
		let count = 0;
		const observer = new MutationObserver((records) => {
			count += records.length;
		});
		observer.observe(node, {
			childList: true,
			subtree: true,
			characterData: true,
		});
		return { count: () => count, stop: () => observer.disconnect() };
	});
	await page.getByRole("button", { name: "Avsluta period" }).click();
	await expect(apply).toBeVisible();
	await expect(page.locator("#rotation-out").getByRole("listitem")).toHaveText([
		"Spelare 3",
		"Spelare 4",
	]);
	const firstAnnouncement =
		"Kontrollera bytesförslag i periodpaus. Ut: Spelare 3, Spelare 4. In: Spelare 5, Spelare 6.";
	await expect(announcement).toHaveText(firstAnnouncement);
	expect(await mutations.evaluate((value) => value.count())).toBe(1);
	await refresh.click();
	await page.clock.fastForward(1000);
	await expect(announcement).toHaveText(firstAnnouncement);
	expect(await mutations.evaluate((value) => value.count())).toBe(1);
	await show(page, "Matchrapport");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(2);
	await show(page, "Match");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(2);
	await page.getByRole("button", { name: "Spelare 4 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(apply).toBeHidden();
	await page.getByRole("button", { name: "Spelare 5 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 4(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(apply).toBeHidden();
	await expect(announcement).toBeEmpty();
	await refresh.click();
	await expect(apply).toBeVisible();
	await expect(announcement).toHaveText(firstAnnouncement);
	expect(await mutations.evaluate((value) => value.count())).toBe(3);
	await refresh.click();
	expect(await mutations.evaluate((value) => value.count())).toBe(3);
	await page.getByRole("button", { name: "Spelare 4 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(apply).toBeHidden();
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(4);
	await refresh.click();
	await expect(page.locator("#rotation-out").getByRole("listitem")).toHaveText([
		"Spelare 3",
	]);
	await expect(page.locator("#rotation-in").getByRole("listitem")).toHaveText([
		"Spelare 6",
	]);
	const revisedAnnouncement =
		"Kontrollera bytesförslag i periodpaus. Ut: Spelare 3. In: Spelare 6.";
	await expect(announcement).toHaveText(revisedAnnouncement);
	expect(await mutations.evaluate((value) => value.count())).toBe(5);
	await refresh.click();
	await expect(announcement).toHaveText(revisedAnnouncement);
	expect(await mutations.evaluate((value) => value.count())).toBe(5);
	await toggle.click();
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(6);
	await toggle.click();
	await expect(apply).toBeVisible();
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(6);
	await mutations.evaluate((value) => value.stop());
	await mutations.dispose();
	await apply.click();
	await expect(apply).toBeHidden();
	await expect(page.getByTestId("elapsed")).toHaveText("04:00");
	await refresh.click();
	await expect(advice).toHaveText("Inget byte föreslås.");
	await expect(apply).toBeHidden();
	await toggle.click();
	await toggle.click();
	await expect(advice).toHaveText("Inget byte föreslås.");
	await expect(apply).toBeHidden();
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("elapsed")).toHaveText("04:10");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await page.clock.fastForward(230000);
	await page.getByRole("button", { name: "Avsluta period" }).click();
	await expect(apply).toBeHidden();
	await expect(refresh).toBeHidden();
	await show(page, "Matchrapport");
	const events = page
		.getByRole("list", { name: "Registrerade byten" })
		.getByRole("listitem");
	await expect(events).toHaveText([
		"04:00 · Period 1 · 4 ut, 5 in · Periodpaus",
		"04:00 · Period 1 · 5 ut, 4 in · Periodpaus",
		"04:00 · Period 1 · 4 ut, 5 in · Periodpaus",
		"04:00 · Period 1 · 3 ut, 6 in · Periodpaus",
	]);
	await expect(
		page.getByRole("row", { name: "Spelare 3 04:00 04:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await page.clock.resume();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("report distinguishes unconfirmed, unmeasured and partial participation", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const report = page.getByRole("tabpanel", { name: "Matchrapport" });
	const table = report.getByRole("table");
	await show(page, "Matchrapport");
	await expect(report).toContainText("Bekräfta truppen på Start först.");
	await expect(report.locator("#report-status")).toBeHidden();
	await show(page, "Start");
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	await show(page, "Matchrapport");
	await expect(report.locator("#report-status")).toHaveText(
		"Matchen har inte startat.",
	);
	await expect(report).toContainText("Ingen speltid registrerad.");
	await expect(table).toBeHidden();
	await expect(report.locator("#report-substitutions")).toBeHidden();
	await show(page, "Match");
	await page.locator("#start").click();
	await show(page, "Matchrapport");
	await expect(report.locator("#report-status")).toHaveText(
		"Pågående match – uppgifter hittills.",
	);
	await expect(table).toBeHidden();
	await expect(report.locator("#report-matched")).toHaveText("0");
	await page.clock.fastForward(10000);
	await expect(report.locator("#report-played")).toHaveText("4 av 6");
	await expect(report.locator("#report-spread")).toHaveText("00:10");
	await expect(table).toBeVisible();
	await expect(table.getByRole("columnheader")).toHaveText([
		"Spelare",
		"Speltid",
		"Vilotid",
		"Inte på plats",
		"Ej tillgänglig",
		"Okänd",
	]);
	const timeCells = table.locator("tbody tr").first().getByRole("cell");
	await expect(timeCells).toHaveCount(5);
	const bounds = await timeCells.evaluateAll((cells) =>
		cells.map((cell) => ({
			left: cell.getBoundingClientRect().left,
			right: cell.getBoundingClientRect().right,
		})),
	);
	expect(bounds.every(({ left, right }) => left >= 0 && right <= 320)).toBe(
		true,
	);
	await show(page, "Match");
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await page.clock.fastForward(10000);
	await show(page, "Matchrapport");
	await expect(report.locator("#report-played")).toHaveText("5 av 6");
	await expect(report.locator("#report-spread")).toHaveText("00:20");
	await expect(report.locator("#report-deviation")).toHaveText("1");
	await expect(report.locator("#report-unassessed")).toHaveText("0");
	await show(page, "Match");
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	await show(page, "Matchrapport");
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("preliminary rotation preview follows the running clock and observed changes without applying a swap", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	const toggle = page.getByRole("button", { name: "Visa bytesförslag" });
	const apply = page.getByRole("button", { name: "Bekräfta föreslagna byten" });
	const advice = page.locator("#rotation-status");
	const events = page
		.getByRole("list", { name: "Registrerade byten" })
		.getByRole("listitem");
	await toggle.click();
	await page.locator("#start").click();
	await page.clock.fastForward(179000);
	await expect(page.getByTestId("remaining")).toHaveText("01:01");
	await expect(advice).not.toContainText("Preliminärt");
	await page.clock.fastForward(1000);
	await expect(page.getByTestId("remaining")).toHaveText("01:00");
	await expect(advice).toContainText("Preliminärt förslag inför periodpaus");
	await expect(page.locator("#rotation-out").getByRole("listitem")).toHaveText([
		"Spelare 3",
		"Spelare 4",
	]);
	await expect(page.locator("#rotation-in").getByRole("listitem")).toHaveText([
		"Spelare 5",
		"Spelare 6",
	]);
	await expect(apply).toBeHidden();
	await show(page, "Matchrapport");
	await expect(events).toHaveCount(0);
	await expect(
		page.getByRole("row", { name: "Spelare 1 03:00 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await expect(advice).not.toContainText("Preliminärt");
	await page.clock.fastForward(10000);
	await expect(page.getByTestId("remaining")).toHaveText("01:00");
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	await expect(advice).toContainText("Preliminärt");
	await page.getByRole("button", { name: "Spelare 4 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(page.locator("#rotation-out").getByRole("listitem")).toHaveText([
		"Spelare 2",
		"Spelare 3",
	]);
	await expect(page.locator("#rotation-in").getByRole("listitem")).toHaveText([
		"Spelare 6",
		"Spelare 4",
	]);
	await expect(apply).toBeHidden();
	await toggle.click();
	await expect(advice).toBeHidden();
	await toggle.click();
	await expect(advice).toContainText("Preliminärt");
	await page.clock.fastForward(60000);
	await expect(advice).not.toContainText("Preliminärt");
	await expect(apply).toBeHidden();
	await page.getByRole("button", { name: "Avsluta period" }).click();
	await expect(page.locator("#rotation-out").getByRole("listitem")).toHaveText([
		"Spelare 2",
		"Spelare 3",
	]);
	await expect(advice).not.toContainText("Preliminärt");
	await expect(apply).toBeVisible();
	await show(page, "Matchrapport");
	await expect(events).toHaveCount(1);
	await expect(events).toHaveText(
		"03:00 · Period 1 · 4 ut, 5 in · Avvikelse: byte under period",
	);
	await expect(
		page.getByRole("row", { name: "Spelare 5 01:00 03:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await show(page, "Match");
	await page.clock.resume();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("the compact match clock exposes one relevant action, clear cues and cumulative time", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await confirmEasyRoster(page);
	const clock = page.locator("#clock-card");
	const action = clock.locator(".actions button:visible");
	const timer = page.getByRole("timer", { name: "Spelad tid" });
	const progress = page.getByRole("progressbar", {
		name: "Spelad tid i perioden",
	});
	const toggle = page.getByRole("button", { name: "Visa bytesförslag" });
	await expect(action).toHaveCount(1);
	await expect(action).toHaveText("Starta matchen");
	await expect(timer).toHaveText("00:00");
	await expect(progress).toHaveAttribute("max", "240");
	await expect(progress).toHaveAttribute("value", "0");
	await toggle.click();
	await action.focus();
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Stoppa klockan");
	await expect(action).toBeFocused();
	await page.clock.fastForward(179000);
	await expect(clock).toHaveAttribute("data-cue", "neutral");
	await page.clock.fastForward(1000);
	await expect(clock).toHaveAttribute("data-cue", "upcoming");
	await expect(page.locator("#rotation-status")).toContainText(
		"Preliminärt förslag inför periodpaus",
	);
	await expect(timer).toHaveText("03:00");
	await expect(progress).toHaveAttribute("value", "180");
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Återuppta klockan");
	await expect(action).toBeFocused();
	await expect(clock).toHaveAttribute("data-cue", "neutral");
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Stoppa klockan");
	await expect(clock).toHaveAttribute("data-cue", "upcoming");
	await toggle.click();
	await expect(clock).toHaveAttribute("data-cue", "neutral");
	await toggle.click();
	await action.focus();
	await page.clock.fastForward(60000);
	await expect(action).toHaveText("Avsluta period");
	await expect(action).toBeFocused();
	await expect(clock).toHaveAttribute("data-cue", "boundary");
	await expect(clock.locator("#status")).toHaveText("Periodtiden är slut");
	await expect(
		page.getByRole("button", { name: "Bekräfta föreslagna byten" }),
	).toBeHidden();
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Starta period 2");
	await expect(action).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(timer).toHaveText("04:00");
	await expect(progress).toHaveAttribute("value", "0");
	await expect(page.getByTestId("remaining")).toHaveText("04:00");
	await page.clock.fastForward(10000);
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page
		.getByRole("button", {
			name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(timer).toHaveText("04:10");
	await action.click();
	await page.clock.resume();
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 844, height: 390 },
		{ width: 820, height: 1180 },
	]) {
		await page.setViewportSize(viewport);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(viewport.width);
		const bounds = await action.boundingBox();
		expect(bounds?.height).toBeGreaterThanOrEqual(48);
		expect(bounds?.width).toBeGreaterThanOrEqual(48);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	}
});

test("period change remains keyboard accessible with user text spacing in a narrow layout", async ({
	page,
}) => {
	// 640 × 450 CSS px approximates a 1280 × 900 viewport at 200% zoom,
	// but does not exercise browser zoom itself.
	await page.setViewportSize({ width: 640, height: 450 });
	await page.evaluate(() => {
		// Modify the loaded same-origin stylesheet through CSSOM, rather than
		// bypassing the app's strict inline-style CSP.
		const sheet = document.querySelector<HTMLLinkElement>(
			'link[rel="stylesheet"]',
		)?.sheet;
		if (!sheet) throw new Error("Missing application stylesheet");
		sheet.insertRule(
			"* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }",
			sheet.cssRules.length,
		);
		sheet.insertRule(
			"p { margin-bottom: 2em !important; }",
			sheet.cssRules.length,
		);
	});
	expect(
		await page
			.locator("#panel-start .profile-summary p")
			.first()
			.evaluate((p) => {
				const style = getComputedStyle(p);
				const font = Number.parseFloat(style.fontSize);
				return [
					Number.parseFloat(style.lineHeight) / font,
					Number.parseFloat(style.letterSpacing) / font,
					Number.parseFloat(style.wordSpacing) / font,
					Number.parseFloat(style.marginBottom) / font,
				].map((value) => Math.round(value * 100) / 100);
			}),
	).toEqual([1.5, 0.12, 0.16, 2]);
	const expectReflow = async () => {
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
	};
	const expectVisibleFocus = async (control: Locator) => {
		await expect(control).toBeFocused();
		// Inspect the focused control without scrolling it ourselves. A center
		// covered by the sticky navigation or outside the viewport is not usable.
		await expect
			.poll(() =>
				control.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					const hit = document.elementFromPoint(
						bounds.left + bounds.width / 2,
						bounds.top + bounds.height / 2,
					);
					return element.matches(":focus-visible") && element.contains(hit);
				}),
			)
			.toBe(true);
	};
	const tabTo = async (control: Locator) => {
		for (let step = 0; step < 20; step++) {
			if (await control.evaluate((node) => node === document.activeElement))
				break;
			await page.keyboard.press("Tab");
		}
		await expectVisibleFocus(control);
	};
	await expectReflow();
	await confirmEasyRoster(page);
	const action = page.locator("#clock-card .actions button:visible");
	await tabTo(action);
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Stoppa klockan");
	await expectVisibleFocus(action);
	await page.clock.fastForward(240000);
	await expect(action).toHaveText("Avsluta period");
	await expectVisibleFocus(action);
	await page.keyboard.press("Enter");
	await expect(action).toHaveText("Starta period 2");
	await expectVisibleFocus(action);
	await expectReflow();

	const outgoing = page.getByRole("button", { name: "Spelare 1 på plan" });
	const incoming = page.getByRole("button", {
		name: /^Spelare 5(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
	});
	await tabTo(outgoing);
	await page.keyboard.press("Space");
	await expect(outgoing).toHaveAttribute("aria-pressed", "true");
	await expectVisibleFocus(outgoing);
	await tabTo(incoming);
	await page.keyboard.press("Enter");
	await expectVisibleFocus(
		page.getByRole("button", { name: "Spelare 5 på plan" }),
	);
	await expect(page.getByTestId("elapsed")).toHaveText("04:00");
	await expectReflow();

	await page.getByRole("tab", { name: "Match", exact: true }).focus();
	await page.keyboard.press("ArrowRight");
	await expectVisibleFocus(
		page.getByRole("tab", { name: "Matchrapport", exact: true }),
	);
	await expect(
		page.getByRole("tabpanel", { name: "Matchrapport" }),
	).toBeVisible();
	await expect(page.locator("#report-matched")).toHaveText("1");
	await expect(
		page.getByRole("row", { name: "Spelare 1 04:00 00:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:00 04:00 00:00 00:00 00:00" }),
	).toBeVisible();
	await expectReflow();
	await page.clock.resume();
	expect(
		(
			await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
				.analyze()
		).violations,
	).toEqual([]);
});

test("rotation lists retain full named identities and selection cancellation has no match event", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const long = "X".repeat(40);
	await page.getByLabel("Spelarnamn").selectOption("named");
	for (let i = 0; i < 6; i++) {
		await page.getByLabel("Nytt namn").fill(long);
		await page.getByRole("button", { name: "Lägg till" }).click();
	}
	await confirmEasyRoster(page);
	const toggle = page.getByRole("button", { name: "Visa bytesförslag" });
	const out = page.getByRole("list", { name: "Ut", exact: true });
	const into = page.getByRole("list", { name: "In", exact: true });
	const apply = page.getByRole("button", { name: "Bekräfta föreslagna byten" });
	const selected = page.getByRole("button", {
		name: `Spelare 1: ${long} på plan`,
		exact: true,
	});
	const cancel = page.getByRole("button", { name: "Avbryt val" });
	await toggle.click();
	await page.locator("#start").click();
	await page.clock.fastForward(181000);
	await expect(page.getByTestId("remaining")).toHaveText("00:59");
	await expect(out.getByRole("listitem")).toHaveText([
		`${long} (3)`,
		`${long} (4)`,
	]);
	await expect(into.getByRole("listitem")).toHaveText([
		`${long} (5)`,
		`${long} (6)`,
	]);
	await expect(page.locator("#on-court #player-change-3")).toHaveText(
		"Ut (förslag)",
	);
	await expect(page.locator("#bench #player-change-5")).toHaveText(
		"In (förslag)",
	);
	await expect(apply).toBeHidden();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	const first = await out.getByRole("listitem").first().elementHandle();
	await page.clock.fastForward(1000);
	expect(await first?.evaluate((node) => node.isConnected)).toBe(true);
	await selected.click();
	await expect(selected).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#player-change-1")).toHaveText("Ut (vald)");
	await expect(selected).toHaveAccessibleDescription(/Ut \(vald\)/);
	await expect(selected.locator(".player-change")).toHaveCount(0);
	await expect(cancel).toBeVisible();
	await cancel.focus();
	await page.keyboard.press("Enter");
	await expect(cancel).toBeHidden();
	await expect(selected).toBeFocused();
	await expect(selected).toHaveAttribute("aria-pressed", "false");
	await show(page, "Matchrapport");
	const events = page
		.getByRole("list", { name: "Registrerade byten" })
		.getByRole("listitem");
	await expect(events).toHaveCount(0);
	await show(page, "Match");
	await toggle.click();
	await expect(out).toBeHidden();
	await expect(into).toBeHidden();
	await expect(page.locator(".player-change:visible")).toHaveCount(0);
	await toggle.click();
	await page.clock.fastForward(58000);
	await expect(out).toBeHidden();
	await expect(apply).toBeHidden();
	await page.getByRole("button", { name: "Avsluta period" }).click();
	await expect(out.getByRole("listitem")).toHaveText([
		`${long} (3)`,
		`${long} (4)`,
	]);
	await expect(apply).toBeVisible();
	await apply.click();
	await expect(out).toBeHidden();
	await expect(page.locator("#last-event")).toContainText("04:00");
	await expect(page.locator("#last-event")).toHaveAttribute(
		"data-assessment",
		"rule-matched",
	);
	await show(page, "Matchrapport");
	await expect(events).toHaveCount(1);
	await show(page, "Match");
	await page.clock.resume();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(320);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("Rules show selected profile rules before confirmation and separate development evidence", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#314 accurate scope and evidence categories",
		},
	],
}, async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	const profile = page.getByLabel("Matchprofil", { exact: true });
	await profile.selectOption("basketball.easy-basket-blue-u10.v1");
	await show(page, "Regler och råd");
	const panel = page.getByRole("tabpanel", { name: "Regler och råd" });
	const local = panel.getByRole("listitem").filter({
		has: page.getByRole("link", { name: "Skåne – lokal information" }),
	});
	await expect(local).toContainText("Information ·");
	await expect(local).toContainText("Kontrollera arrangören");
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"Inga poäng räknas eller visas på resultattavla",
	);
	await show(page, "Start");
	await profile.selectOption("basketball.easy-basket-purple-u12.v1");
	await show(page, "Regler och råd");
	await expect(page.locator("#recovery-status")).toContainText(
		"Lokal sparning är avstängd",
	);
	await expect(page.locator("#recovery-enable")).toBeHidden();
	const rules = panel.locator("#rules-profile-content ul");
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"Lila U12",
	);
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"Rullande klocka · Byten i periodpaus · Lagtimeouter: 0 · Inga offentliga resultat",
	);
	await expect(rules.getByRole("link")).toHaveCount(4);
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"endast för nivåindelning",
	);
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"Inga tabeller",
	);
	await expect(
		rules.getByRole("listitem").filter({
			has: page.getByRole("link", {
				name: "SBBF – Tävlingsbestämmelser för Easy Basket",
			}),
		}),
	).toContainText("Regel ·");
	await expect(
		rules.getByRole("listitem").filter({
			has: page.getByRole("link", {
				name: "SBBF – RF:s utvecklingsanvisningar för barn",
			}),
		}),
	).toContainText("Rekommendation ·");
	await show(page, "Start");
	await confirmEasyRoster(page);
	await show(page, "Regler och råd");
	await expect(panel.locator("#rules-profile-content")).toContainText(
		"Lila U12",
	);
	await expect(rules.getByRole("link")).toHaveCount(4);
	await expect(rules.getByText("Skåne – lokal information")).toHaveCount(0);
	await expect(
		panel.getByText("Riktlinjer och erfarenheter i Sverige"),
	).toBeVisible();
	await expect(
		panel.getByText("Internationella erfarenheter och forskning"),
	).toBeVisible();
	await expect(panel.locator("#rules-international")).toContainText("USA");
	for (const link of await panel.getByRole("link").all()) {
		expect(await link.getAttribute("href")).toMatch(/^https:\/\//);
		await expect(link).toHaveAttribute("target", "_blank");
		await expect(link).toHaveAttribute("rel", "noopener noreferrer");
		const box = await link.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(48);
	}
	await show(page, "Match");
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await show(page, "Regler och råd");
	const first = rules.getByRole("link").first();
	await first.focus();
	await page.clock.fastForward(10000);
	await expect(first).toBeFocused();
	await show(page, "Match");
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.clock.resume();
	await show(page, "Regler och råd");
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 844, height: 390 },
		{ width: 820, height: 1180 },
	]) {
		await page.setViewportSize(viewport);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(viewport.width);
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	}
	await show(page, "Match");
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
});

test("visual byteskontroll follows real time and only announces checkpoint transitions", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#305 visual-first substitution reminder",
		},
	],
}, async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	const reminder = page.locator("#rotation-reminder");
	const cue = page.locator("#rotation-reminder-message");
	const countdown = page.locator("#rotation-reminder-time");
	const announcement = page.locator("#rotation-announcement");
	const liveNode = await announcement.elementHandle();
	const mutations = await announcement.evaluateHandle((node) => {
		let count = 0;
		const observer = new MutationObserver((records) => {
			count += records.length;
		});
		observer.observe(node, {
			childList: true,
			subtree: true,
			characterData: true,
		});
		return { count: () => count, stop: () => observer.disconnect() };
	});
	const clock = page.locator("#clock-card");
	const toggle = page.getByRole("button", { name: "Visa bytesförslag" });
	const apply = page.getByRole("button", {
		name: "Bekräfta föreslagna byten",
	});
	await toggle.click();
	await expect(reminder).toBeHidden();
	await page.locator("#start").click();
	await page.clock.fastForward(179000);
	await expect(reminder).toBeVisible();
	await expect(cue).toHaveText("Nästa byteskontroll");
	await expect(countdown).toHaveText("01:01");
	const checkpoint = page.getByRole("region", {
		name: "Byteskontroll",
		exact: true,
	});
	const court = page.getByRole("region", { name: "På plan", exact: true });
	const bench = page.getByRole("region", { name: "På bänk", exact: true });
	await expect(checkpoint).toBeVisible();
	await expect(checkpoint.locator("#rotation-reminder")).toBeVisible();
	expect(
		await clock.evaluate((node) =>
			node.nextElementSibling?.getAttribute("aria-labelledby"),
		),
	).toBe("checkpoint-title");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(0);
	const node = await reminder.elementHandle();
	await page.locator("#stop").focus();
	await page.clock.fastForward(1000);
	await expect(cue).toHaveText("Förbered byte");
	await expect(countdown).toHaveText("01:00");
	await expect(clock).toHaveAttribute("data-cue", "upcoming");
	await expect(
		checkpoint
			.getByRole("list", { name: "Ut", exact: true })
			.getByRole("listitem"),
	).toHaveText(["Spelare 3", "Spelare 4"]);
	await expect(
		checkpoint
			.getByRole("list", { name: "In", exact: true })
			.getByRole("listitem"),
	).toHaveText(["Spelare 5", "Spelare 6"]);
	await expect(announcement).toContainText("Förbered byte");
	expect(await mutations.evaluate((value) => value.count())).toBe(1);
	const viewports =
		test.info().project.name === "phone"
			? [
					{ width: 320, height: 640 },
					{ width: 390, height: 844 },
				]
			: [
					{ width: 820, height: 1180 },
					{ width: 1100, height: 900 },
				];
	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		const clockBounds = await clock.boundingBox();
		const checkpointBounds = await checkpoint.boundingBox();
		const courtBounds = await court.boundingBox();
		const benchBounds = await bench.boundingBox();
		if (!clockBounds || !checkpointBounds || !courtBounds || !benchBounds)
			throw new Error("Missing match-day region");
		if (viewport.width >= 900) {
			expect(clockBounds.x + clockBounds.width).toBeLessThan(
				checkpointBounds.x,
			);
			expect(clockBounds.y).toBe(checkpointBounds.y);
			expect(courtBounds.x + courtBounds.width).toBeLessThan(benchBounds.x);
			expect(courtBounds.y).toBe(benchBounds.y);
		} else {
			expect(clockBounds.y + clockBounds.height).toBeLessThan(
				checkpointBounds.y,
			);
			expect(courtBounds.y + courtBounds.height).toBeLessThan(benchBounds.y);
		}
		expect(checkpointBounds.y + checkpointBounds.height).toBeLessThan(
			courtBounds.y,
		);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(viewport.width);
		const clockSize = await page
			.getByTestId("elapsed")
			.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
		const countdownSize = await countdown.evaluate((node) =>
			Number.parseFloat(getComputedStyle(node).fontSize),
		);
		expect(clockSize).toBeGreaterThan(countdownSize);
	}
	const cardBackground = await checkpoint.evaluate(
		(node) => getComputedStyle(node).backgroundColor,
	);
	const upcomingStyle = await reminder.evaluate((node) => {
		const style = getComputedStyle(node);
		return {
			background: style.backgroundColor,
			border: style.borderInlineStartWidth,
		};
	});
	await expect(page.locator("#stop")).toBeFocused();
	expect(
		await reminder.evaluate((el) => el.getAnimations({ subtree: true }).length),
	).toBe(0);
	const announced = await announcement.textContent();
	await page.clock.fastForward(1000);
	await expect(countdown).toHaveText("00:59");
	await expect(announcement).toHaveText(announced ?? "");
	await show(page, "Matchrapport");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(2);
	await show(page, "Match");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(2);
	await page.locator("#stop").click();
	await expect(cue).toHaveText("Pausad byteskontroll");
	await expect(clock).toHaveAttribute("data-cue", "neutral");
	await page.clock.fastForward(10000);
	await expect(countdown).toHaveText("00:59");
	await page.locator("#resume").click();
	await expect(cue).toHaveText("Förbered byte");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(2);
	await page.clock.fastForward(58000);
	await expect(countdown).toHaveText("00:01");
	await expect(apply).toBeHidden();
	await page.clock.fastForward(1000);
	await expect(countdown).toHaveText("00:00");
	await expect(cue).toHaveText("Kontrollera byte – bekräfta periodpaus");
	await expect(announcement).toContainText("Kontrollera byte");
	expect(await mutations.evaluate((value) => value.count())).toBe(3);
	const dueStyle = await reminder.evaluate((node) => {
		const style = getComputedStyle(node);
		return {
			background: style.backgroundColor,
			border: style.borderInlineStartWidth,
		};
	});
	expect(
		await checkpoint.evaluate((node) => getComputedStyle(node).backgroundColor),
	).not.toBe(cardBackground);
	expect(dueStyle.background).not.toBe(upcomingStyle.background);
	expect(Number.parseInt(dueStyle.border, 10)).toBeGreaterThan(
		Number.parseInt(upcomingStyle.border, 10),
	);
	expect(
		await reminder.evaluate((el) => el.getAnimations({ subtree: true }).length),
	).toBe(0);
	await page.clock.resume();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await expect(apply).toBeHidden();
	expect(await node?.evaluate((el) => el.isConnected)).toBe(true);
	await toggle.click();
	await expect(reminder).toBeHidden();
	await expect(clock).toHaveAttribute("data-cue", "neutral");
	expect(
		await checkpoint.evaluate((node) => getComputedStyle(node).backgroundColor),
	).toBe(cardBackground);
	await toggle.click();
	await expect(cue).toHaveText("Kontrollera byte – bekräfta periodpaus");
	await expect(announcement).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(4);
	await page.locator("#end").click();
	await expect(cue).toHaveText("Kontrollera bytesförslag i periodpaus");
	await expect(apply).toBeVisible();
	await apply.click();
	await expect(apply).toBeHidden();
	await expect(reminder).toBeHidden();
	await expect(page.getByTestId("elapsed")).toHaveText("04:00");
	expect(await mutations.evaluate((value) => value.count())).toBe(6);
	expect(await liveNode?.evaluate((node) => node.isConnected)).toBe(true);
	await mutations.evaluate((value) => value.stop());
	await mutations.dispose();
});

test("no-change and final-period reminders do not imply a substitution", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#305 visual-first substitution reminder",
		},
	],
}, async ({ page }) => {
	await page.getByLabel("Antal spelare", { exact: true }).fill("4");
	await confirmEasyRoster(page);
	const reminder = page.locator("#rotation-reminder");
	const cue = page.locator("#rotation-reminder-message");
	const apply = page.getByRole("button", { name: "Bekräfta föreslagna byten" });
	await page.getByRole("button", { name: "Visa bytesförslag" }).click();
	for (let period = 1; period <= 8; period++) {
		await page.locator("#start").click();
		await page.clock.fastForward(180000);
		if (period === 8) await expect(reminder).toBeHidden();
		else {
			await expect(cue).toHaveText("Inget byte föreslås");
			await expect(page.locator("#rotation-reminder-time")).toHaveText("01:00");
			await expect(page.locator("#clock-card")).toHaveAttribute(
				"data-cue",
				"neutral",
			);
			await expect(page.locator("#rotation-announcement")).toBeEmpty();
		}
		await page.clock.fastForward(60000);
		await expect(apply).toBeHidden();
		if (period === 8) await expect(reminder).toBeHidden();
		await page.locator("#end").click();
		if (period < 8) await expect(cue).toHaveText("Inget byte föreslås");
		else await expect(reminder).toBeHidden();
	}
});

test("the optional reminder pulse is finite and only starts on new checkpoints", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#305 visual-first substitution reminder",
		},
	],
}, async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await confirmEasyRoster(page);
	await page.getByRole("button", { name: "Visa bytesförslag" }).click();
	await page.locator("#start").click();
	const reminder = page.locator("#rotation-reminder");
	const style = () =>
		reminder.evaluate((node) => {
			const css = getComputedStyle(node);
			return {
				name: css.animationName,
				duration: Number.parseFloat(css.animationDuration),
				iterations: css.animationIterationCount,
			};
		});
	expect((await style()).name).toBe("none");
	await page.clock.fastForward(180000);
	const headsUp = await style();
	expect(headsUp.name).not.toBe("none");
	expect(headsUp.duration).toBeGreaterThan(0);
	expect(headsUp.duration).toBeLessThan(5);
	expect(headsUp.iterations).toBe("1");
	await show(page, "Matchrapport");
	await show(page, "Match");
	expect((await style()).name).toBe("none");
	await page.locator("#stop").click();
	expect((await style()).name).toBe("none");
	await page.locator("#resume").click();
	expect((await style()).name).toBe("none");
	await page.clock.fastForward(60000);
	const due = await style();
	expect(due.name).not.toBe("none");
	expect(due.duration).toBeGreaterThan(0);
	expect(due.duration).toBeLessThan(5);
	expect(due.iterations).toBe("1");
	await reminder.evaluate(async (node) => {
		await Promise.all(
			node.getAnimations().map((animation) => animation.finished),
		);
	});
	await expect.poll(async () => (await style()).name).toBe("none");
	await show(page, "Matchrapport");
	await show(page, "Match");
	expect((await style()).name).toBe("none");
	await page.getByRole("button", { name: "Visa bytesförslag" }).click();
	expect((await style()).name).toBe("none");
	await page.getByRole("button", { name: "Visa bytesförslag" }).click();
	await page.locator("#end").click();
	await page.locator("#start").click();
	await show(page, "Matchrapport");
	await page.clock.fastForward(180000);
	await show(page, "Match");
	await expect(page.locator("#rotation-reminder-time")).toHaveText("01:00");
	await expect(page.locator("#rotation-announcement")).toBeEmpty();
	expect((await style()).name).toBe("none");
});

test("pre-match selection blocks undercapacity and preserves a reversible explicit numbered roster", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	const choice = (id: number) =>
		page.getByRole("combobox", { name: `Välj spelare ${id}`, exact: true });
	const count = page.getByLabel("Antal spelare", { exact: true });
	await count.fill("6");
	await expect(page.locator("#roster-selection-count")).toHaveText(
		"6 av 6 spelare valda",
	);
	await choice(2).focus();
	await page.keyboard.press("ArrowDown");
	await expect(choice(2)).toHaveValue("excluded");
	await expect(choice(2)).toBeFocused();
	await choice(4).selectOption("excluded");
	await choice(6).selectOption("excluded");
	await expect(page.locator("#roster-selection-count")).toHaveText(
		"3 av 6 spelare valda",
	);
	await expect(page.locator("#roster-notice")).toHaveText(
		"Välj minst 4 spelare.",
	);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await expect(
		page.getByRole("tab", { name: "Start", exact: true }),
	).toHaveAttribute("aria-selected", "true");
	await choice(4).selectOption("selected");
	await expect(page.locator("#roster-selection-count")).toHaveText(
		"4 av 6 spelare valda",
	);
	await confirmEasyRoster(page);
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(page.locator("#bench button")).toHaveCount(0);
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await show(page, "Matchrapport");
	await expect(page.locator("#participation tr")).toHaveCount(4);
	await show(page, "Start");
	await expect(choice(2)).toBeDisabled();
	await expect(choice(2)).toHaveValue("excluded");
});

test("equal-size duplicate-name selection requires confirmation and existing tactical consent", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	await page.getByLabel("Spelarnamn").selectOption("named");
	for (const name of [
		"Removed Fiction",
		"Kim",
		"Kim",
		"Alex",
		"Bo",
		"C Fiction",
		"D Fiction",
	]) {
		await page.getByLabel("Nytt namn").fill(name);
		await page.getByRole("button", { name: "Lägg till", exact: true }).click();
	}
	await page
		.getByRole("combobox", { name: "Välj spelare 3: Kim", exact: true })
		.selectOption("excluded");
	await page
		.getByRole("button", { name: "Ta bort spelare 1", exact: true })
		.click();
	const first = page.getByRole("combobox", {
		name: "Välj spelare 2: Kim",
		exact: true,
	});
	const second = page.getByRole("combobox", {
		name: "Välj spelare 3: Kim",
		exact: true,
	});
	await expect(first).toHaveValue("selected");
	await expect(second).toHaveValue("excluded");
	await expect(page.getByLabel("Namn för spelare 3")).toHaveValue("Kim");
	await expect(
		page.locator('#roster-selection-rows [data-player-card="3"]'),
	).toHaveCount(1);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	const manuallyUnknown = page.getByRole("combobox", {
		name: "D Fiction (7) tillgänglighet",
	});
	await manuallyUnknown.selectOption("unknown");
	await page.getByRole("button", { name: "Alla valda på plats" }).click();
	await expect(manuallyUnknown).toHaveValue("unknown");
	await page.getByRole("button", { name: "Bekräfta tillgänglighet" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 7 D Fiction Okänd" }),
	).toBeVisible();
	await page
		.getByRole("button", { name: "Planera placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Föreslå placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Bekräfta placeringar", exact: true })
		.click();
	await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
	await show(page, "Start");
	await first.selectOption("excluded");
	await second.selectOption("selected");
	await expect(page.locator("#roster-selection-count")).toHaveText(
		"5 av 6 spelare valda",
	);
	await expect(page.locator("#roster-notice")).toHaveText(
		"Bekräfta spelarvalet på Start före matchstart.",
	);
	await expect(page.locator("#start")).toBeDisabled();
	await first.selectOption("selected");
	await second.selectOption("excluded");
	await expect(page.locator("#start")).toBeEnabled();
	await first.selectOption("excluded");
	await second.selectOption("selected");
	page.once("dialog", (dialog) => dialog.dismiss());
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await expect(
		page.getByRole("tab", { name: "Start", exact: true }),
	).toHaveAttribute("aria-selected", "true");
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
	await show(page, "Start");
	page.once("dialog", (dialog) => dialog.accept());
	await confirmEasyRoster(page);
	await expect(page.locator("#start")).toBeEnabled();
	await expect(page.locator("#plan-markers button")).toHaveCount(0);
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-revisions li")).toHaveCount(0);
});

test("senior setup ignores Easy Basket candidate selection and keeps its existing roster count", {
	tag: ["@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await page
		.getByRole("combobox", { name: "Välj spelare 2", exact: true })
		.selectOption("excluded");
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption("basketball.standard-senior-fiba-2026-v1-1.v1");
	await expect(page.locator("#roster-selection")).toBeHidden();
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await expect(page.locator("#on-court button")).toHaveCount(5);
	await expect(page.locator("#bench button")).toHaveCount(1);
});

test("observed eligibility, vacancy fill and return conserve actual match time", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473 #426" }],
}, async ({ page }) => {
	await expect(
		page.getByRole("heading", { name: "Basket", level: 1 }),
	).toBeVisible();
	const caution = page.getByText(
		"Kontrollera lokala tävlingsregler och följ matchens tidtagare. Detta är tränarens egen matchnotering.",
		{ exact: true },
	);
	await expect(caution).toBeVisible();
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await expect(
		page.locator("#roster-selection-rows [data-player-card]"),
	).toHaveCount(6);
	await expect(
		page.getByRole("combobox", { name: "Spelare 1 tillgänglighet" }),
	).toHaveValue("");
	await expect(
		page.getByRole("combobox", { name: "Spelare 1 tillgänglighet" }),
	).toBeDisabled();
	await page
		.getByRole("combobox", { name: "Välj spelare 6", exact: true })
		.selectOption("expectedLater");
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	const confirmation = page.getByRole("button", {
		name: "Bekräfta tillgänglighet",
	});
	await expect(
		page.getByRole("heading", { name: "Dagens tillgänglighet" }),
	).toBeVisible();
	await expect(confirmation).toBeDisabled();
	await page.getByRole("button", { name: "Alla valda på plats" }).click();
	await expect(confirmation).toBeDisabled();
	await page.getByRole("button", { name: "Öka antal spelare" }).click();
	await expect(confirmation).toBeHidden();
	await expect(page.locator("#easy-availability-setup")).toBeHidden();
	await expect(page.locator("#easy-availability-confirm")).toBeDisabled();
	await page.getByRole("button", { name: "Minska antal spelare" }).click();
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await expect(confirmation).toBeDisabled();
	const status = (id: number) =>
		page.getByRole("combobox", { name: `Spelare ${id} tillgänglighet` });
	await expect(
		page
			.locator('#roster-selection-rows [data-player-card="6"]')
			.getByRole("combobox"),
	).toHaveCount(2);
	await expect(status(6)).toHaveValue("");
	await status(5).selectOption("unknown");
	await status(4).selectOption("unavailable");
	await status(4).selectOption("");
	await page.getByRole("button", { name: "Alla valda på plats" }).click();
	await expect(status(4)).toHaveValue("");
	await status(4).selectOption("available");
	await expect(status(5)).toHaveValue("unknown");
	await expect(status(6)).toHaveValue("");
	await status(6).selectOption("notArrived");
	await status(1).selectOption("unavailable");
	await status(2).selectOption("unavailable");
	await expect(confirmation).toBeDisabled();
	await status(1).selectOption("available");
	await status(2).selectOption("available");
	await confirmation.click();
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(
		page.getByRole("button", {
			name: /^Spelare 6(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toHaveCount(0);
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await expect(page.locator("#waiting-players")).toContainText("Inte på plats");
	await page.setViewportSize({ width: 1100, height: 900 });
	const desktop = await page.locator("#match-content").evaluate((content) => {
		const clock = content.querySelector("#clock-card")?.getBoundingClientRect();
		const board = content.getBoundingClientRect();
		if (!clock) throw new Error("Missing match clock");
		return { clock: clock.width, content: board.width };
	});
	expect(desktop.clock).toBeGreaterThanOrEqual(desktop.content - 1);
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 390, height: 844 },
	]) {
		await page.setViewportSize(viewport);
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(
			page.getByRole("heading", { name: "Basket", level: 1 }),
		).toBeInViewport({ ratio: 1 });
		const layout = await page.evaluate(() => ({
			width: innerWidth,
			height: innerHeight,
			scrollY,
			regions: [
				"main > header",
				".tabs",
				"#recovery-status",
				"#match-notice",
				"#clock-card",
				"#rotation-card",
				"#lineup-card",
				"#court-enclosure",
			].map((selector) => {
				const node = document.querySelector(selector);
				return {
					selector,
					box: node?.getBoundingClientRect().toJSON(),
					display: node ? getComputedStyle(node).display : "missing",
				};
			}),
		}));
		const navigation = await page
			.getByRole("tablist", { name: "Matchplanering" })
			.evaluate((nav) => {
				const bounds = nav.getBoundingClientRect();
				const tabs = [
					...nav.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
				].map((tab) => {
					const box = tab.getBoundingClientRect();
					return {
						id: tab.id,
						left: box.left,
						right: box.right,
						top: box.top,
						bottom: box.bottom,
						width: box.width,
						height: box.height,
					};
				});
				return {
					scrollWidth: nav.scrollWidth,
					clientWidth: nav.clientWidth,
					bounds: bounds.toJSON(),
					tabs,
				};
			});
		expect(navigation.scrollWidth).toBeLessThanOrEqual(navigation.clientWidth);
		expect(navigation.tabs).toHaveLength(7);
		for (const tab of navigation.tabs) {
			expect(tab.width).toBeGreaterThanOrEqual(48);
			expect(tab.height).toBeGreaterThanOrEqual(48);
			expect(tab.left).toBeGreaterThanOrEqual(navigation.bounds.left);
			expect(tab.right).toBeLessThanOrEqual(navigation.bounds.right);
			expect(tab.top).toBeGreaterThanOrEqual(navigation.bounds.top);
			expect(tab.bottom).toBeLessThanOrEqual(navigation.bounds.bottom);
			expect(tab.bottom).toBeLessThanOrEqual(viewport.height);
		}
		await expect(
			page.locator("#clock-card"),
			JSON.stringify(layout),
		).toBeInViewport({ ratio: 0.75 });
		await expect(
			page.locator("#court-enclosure"),
			JSON.stringify(layout),
		).toBeInViewport({ ratio: 0.75 });
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(viewport.width);
		const waiting = page.getByRole("button", {
			name: "Spelare 6 Inte på plats",
		});
		const bounds = await waiting.boundingBox();
		expect(bounds?.width).toBeGreaterThanOrEqual(48);
		expect(bounds?.height).toBeGreaterThanOrEqual(48);
	}

	await page.getByRole("button", { name: "Spelare 2 på plan" }).click();
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("button", { name: "Avbryt val" }).click();
	await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
	await page.getByRole("button", { name: "Ta ur spel: Spelare 1" }).click();
	await expect(page.locator("#on-court button")).toHaveCount(3);
	await expect(page.locator("#selection")).toHaveText(
		"Välj en avbytare för en ledig plats.",
	);
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toBeEnabled();
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toHaveAttribute("aria-pressed", "false");
	await expect(
		page.getByRole("button", {
			name: /^Spelare 1(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toHaveCount(0);
	await page.clock.fastForward(5000);
	const waiting = page.getByRole("button", {
		name: "Spelare 6 Inte på plats",
	});
	await waiting.focus();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Bekräfta på plats: Spelare 6" }),
	).toBeFocused();
	await page
		.getByRole("button", { name: "Bekräfta på plats: Spelare 6" })
		.click();
	await expect(page.locator("#on-court button")).toHaveCount(3);
	await page
		.getByRole("button", {
			name: /^Spelare 6(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		})
		.click();
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await page.clock.fastForward(5000);
	await page.getByRole("button", { name: "Spelare 1 Ej tillgänglig" }).click();
	await page
		.getByRole("button", { name: "Bekräfta på plats: Spelare 1" })
		.click();
	await expect(
		page.getByRole("button", {
			name: /^Spelare 1(?: (?:Ändra status|Byt in|Fyll plats))? på bänk$/,
		}),
	).toBeVisible();
	await page.clock.fastForward(5000);
	await page.locator("#stop").click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:25");
	await show(page, "Matchrapport");
	await expect(caution).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 1 00:10 00:05 00:00 00:10 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 6 00:10 00:00 00:15 00:00 00:00" }),
	).toBeVisible();
	await expect(
		page.getByRole("row", { name: "Spelare 5 00:00 00:00 00:00 00:00 00:25" }),
	).toBeVisible();
	await expect(page.locator("#report-spread")).toHaveText("Ej jämförbart");
	await expect(page.locator("#easy-observed-trace li")).toHaveText([
		"00:10 · Spelare 1: Ej tillgänglig · Spelare 2, Spelare 3, Spelare 4",
		"00:15 · Spelare 6: På plats · Spelare 2, Spelare 3, Spelare 4",
		"00:15 · Uppställning · Spelare 2, Spelare 3, Spelare 4, Spelare 6",
		"00:20 · Spelare 1: På plats · Spelare 2, Spelare 3, Spelare 4, Spelare 6",
	]);
});

test("bench status actions disarm a proposed pair or vacancy without inserting the player", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#473 #426 separate observed eligibility and lineup",
		},
	],
}, async ({ page }) => {
	await page.getByLabel("Antal spelare", { exact: true }).fill("7");
	await confirmEasyRoster(page);
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	const courtPlayer = (id: number) =>
		page.getByRole("button", { name: `Spelare ${id} på plan`, exact: true });
	const benchPlayer = (
		id: number,
		action: "Byt in" | "Fyll plats" | "Ändra status",
	) =>
		page.getByRole("button", {
			name: `Spelare ${id} ${action} på bänk`,
			exact: true,
		});
	const statusShortcut = (id: number) =>
		page.getByRole("button", {
			name: `Ändra status: Spelare ${id}`,
			exact: true,
		});
	const withdraw = (id: number) =>
		page.getByRole("button", {
			name: `Ta ur spel: Spelare ${id}`,
			exact: true,
		});
	const trace = page.locator("#easy-observed-trace li");
	await courtPlayer(2).click();
	await expect(benchPlayer(5, "Byt in")).toContainText("Byt in");
	await expect(statusShortcut(5)).toHaveText("Ändra status");
	await statusShortcut(5).click();
	await expect(withdraw(5)).toBeFocused();
	await expect(courtPlayer(2)).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(trace).toHaveCount(0);
	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await withdraw(5).click();
	await expect(
		page.getByRole("button", { name: "Spelare 5 Ej tillgänglig" }),
	).toBeFocused();
	await expect(page.locator("#on-court button")).toHaveCount(4);

	await courtPlayer(1).click();
	await withdraw(1).click();
	await expect(page.locator("#on-court button")).toHaveCount(3);
	await expect(benchPlayer(6, "Fyll plats")).toContainText("Fyll plats");
	await statusShortcut(6).click();
	await expect(withdraw(6)).toBeFocused();
	await expect(page.locator("#on-court button")).toHaveCount(3);
	await expect(trace).toHaveCount(2);
	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await withdraw(6).click();
	await expect(page.locator("#on-court button")).toHaveCount(3);
	await expect(benchPlayer(7, "Fyll plats")).toContainText("Fyll plats");
	await benchPlayer(7, "Fyll plats").click();
	await expect(courtPlayer(7)).toBeFocused();
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await expect(trace).toHaveText([
		"00:10 · Spelare 5: Ej tillgänglig · Spelare 1, Spelare 2, Spelare 3, Spelare 4",
		"00:10 · Spelare 1: Ej tillgänglig · Spelare 2, Spelare 3, Spelare 4",
		"00:10 · Spelare 6: Ej tillgänglig · Spelare 2, Spelare 3, Spelare 4",
		"00:10 · Uppställning · Spelare 2, Spelare 3, Spelare 4, Spelare 7",
	]);
});
