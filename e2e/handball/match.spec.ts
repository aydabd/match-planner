import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { canonicalHandballFixture } from "./canonicalFixture.js";
import {
	observeReadyAvailability,
	planCurrentRoster,
	selectRosterPlayer,
} from "./prepareMatch.js";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const show = async (
	page: Page,
	name: "Planera" | "Match" | "Matchrapport" | "Regler och råd" | "Om",
) => {
	if (name === "Planera" || name === "Match")
		await page.locator("#start-tab").click();
	else await page.getByRole("tab", { name, exact: true }).click();
};
async function openRosterSettings(page: Page) {
	await show(page, "Planera");
	const setup = page.locator("#setup-disclosure");
	if (!(await setup.evaluate((node: HTMLDetailsElement) => node.open)))
		await setup.locator("summary").first().click();
}

async function openDisclosure(
	page: Page,
	id: "clock-options" | "attack-options",
) {
	const details = page.locator(`#${id}`);
	if (!(await details.evaluate((node: HTMLDetailsElement) => node.open))) {
		await details.locator("summary").click();
	}
}
const time = (page: Page, value: string) =>
	page.getByLabel("Aktuell officiell tid (mm:ss)").fill(value);
function requestedWidth(page: Page): number {
	const viewport = page.viewportSize();
	if (!viewport) throw new Error("Missing browser viewport");
	return viewport.width;
}
async function expectReflow(page: Page) {
	const reflow = await page.evaluate(
		(width) => ({
			viewportFits: innerWidth <= width,
			contentFits: document.documentElement.scrollWidth <= width,
		}),
		requestedWidth(page),
	);
	expect(reflow).toEqual({ viewportFits: true, contentFits: true });
}
async function setupLineup(page: Page, count = 8) {
	await openRosterSettings(page);
	const profile = page.getByLabel("Matchprofil", { exact: true });
	if (!(await profile.inputValue()))
		await profile.selectOption({ label: "U11" });
	await page.getByLabel("Antal spelare").fill(String(count));
	await click(page, "Skapa lag");
	await planCurrentRoster(page);
}
async function kickoff(page: Page) {
	await setupLineup(page);
	await expect(page.locator("#start")).toHaveCSS(
		"background-color",
		"rgb(35, 70, 109)",
	);
	await page.locator("#start").click();
}
const previewMount = process.env.HANDBALL_PREVIEW_BASE_PATH ?? "/";
test.beforeEach(async ({ page }) => {
	await page.goto("./");
	expect(new URL(page.url()).pathname).toBe(previewMount);
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
});

test("editorial header fits every screen and settles after a single intro", async ({
	page,
	browser,
}) => {
	const expectHeaderLayout = async (target: Page) => {
		const band = target.locator(".header-heading");
		const heading = band.getByRole("heading", {
			name: "Handboll",
			level: 1,
			exact: true,
		});
		const photo = band.locator(".header-shot");
		await expect(heading).toBeVisible();
		await expect(photo).toBeVisible();
		await expect(target.locator("header")).toHaveText("MatchPlanner Handboll");
		const layout = await band.evaluate((node) => {
			const bounds = node.getBoundingClientRect();
			const title = node
				.querySelector(".header-title")
				?.getBoundingClientRect();
			const visual = node
				.querySelector(".header-shot")
				?.getBoundingClientRect();
			const header = node.closest("header");
			const tabs = document.querySelector(".page-nav");
			const active = document.querySelector("#coach-workspace");
			const settings = document
				.querySelector("#settings-title")
				?.getBoundingClientRect();
			const roster = document
				.querySelector("#roster-title")
				?.getBoundingClientRect();
			const confirm = document
				.querySelector("#confirm-roster")
				?.getBoundingClientRect();
			const recovery = document
				.querySelector("#recovery-controls")
				?.getBoundingClientRect();
			if (
				!title ||
				!visual ||
				!header ||
				!tabs ||
				!active ||
				!settings ||
				!roster ||
				!confirm ||
				!recovery
			)
				throw new Error("Missing header or Start workflow content");
			return {
				headingFits: title.left >= bounds.left && title.right <= visual.left,
				photoFits:
					Math.abs(visual.right - bounds.right) <= 1 &&
					Math.abs(visual.width - visual.height) <= 1 &&
					visual.top >= bounds.top &&
					visual.bottom <= bounds.bottom,
				pageOrder:
					header.nextElementSibling === tabs &&
					tabs.nextElementSibling === active &&
					header.getBoundingClientRect().bottom <=
						tabs.getBoundingClientRect().top &&
					tabs.getBoundingClientRect().bottom <=
						active.getBoundingClientRect().top,
				startOrder:
					settings.bottom <= roster.top &&
					roster.bottom <= confirm.top &&
					confirm.bottom <= recovery.top,
			};
		});
		expect(layout).toEqual({
			headingFits: true,
			photoFits: true,
			pageOrder: true,
			startOrder: true,
		});
		await expect(target.getByRole("tab")).toHaveText([
			"Planera",
			"Matchrapport",
			"Statistik",
			"Data",
			"Regler och råd",
			"Om",
		]);
		await expectReflow(target);
	};

	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.reload();
	const picture = page.locator(".header-shot img");
	await expect(picture).toHaveAttribute("alt", "");
	await expect
		.poll(() =>
			picture.evaluate(
				(node: HTMLImageElement) =>
					node.complete &&
					node.naturalWidth === 192 &&
					node.naturalHeight === 192,
			),
		)
		.toBe(true);
	await expect(page.locator("header input, header button")).toHaveCount(0);
	const motion = await picture.evaluate((node) => {
		const style = getComputedStyle(node);
		return {
			name: style.animationName,
			duration: style.animationDuration,
			iterations: style.animationIterationCount,
			active: node.getAnimations().map((animation) => {
				const timing = animation.effect?.getTiming();
				return { duration: timing?.duration, iterations: timing?.iterations };
			}),
		};
	});
	expect(motion.name).toBe("header-shot-intro");
	expect(motion.duration).toBe("3.2s");
	expect(motion.iterations).toBe("1");
	expect(motion.active.length).toBeLessThanOrEqual(1);
	for (const animation of motion.active)
		expect(animation).toEqual({ duration: 3200, iterations: 1 });

	const start = page.getByRole("tab", { name: "Planera", exact: true });
	await start.focus();
	await expectHeaderLayout(page);
	for (const viewport of [
		{ width: 320, height: 760 },
		{ width: 390, height: 844 },
		{ width: 768, height: 1024 },
	]) {
		await page.setViewportSize(viewport);
		await expectHeaderLayout(page);
	}
	await picture.evaluate(async (node) => {
		await Promise.all(
			node.getAnimations().map((animation) => animation.finished),
		);
	});
	await expect
		.poll(() => picture.evaluate((node) => node.getAnimations().length))
		.toBe(0);
	await expect(start).toBeFocused();
	const finalTransform = await picture.evaluate(
		(node) => getComputedStyle(node).transform,
	);
	expect(finalTransform).toBe("matrix(1.025, 0, 0, 1.025, 0, 0)");

	const context = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		reducedMotion: "reduce",
	});
	try {
		const desktop = await context.newPage();
		await desktop.goto(page.url());
		await expectHeaderLayout(desktop);
		const still = desktop.locator(".header-shot img");
		await expect
			.poll(() =>
				still.evaluate(
					(node: HTMLImageElement) =>
						node.complete && node.naturalWidth === 192,
				),
			)
			.toBe(true);
		expect(await still.evaluate((node) => node.getAnimations().length)).toBe(0);
		await expect(still).toHaveCSS("animation-name", "none");
		expect(
			await still.evaluate((node) => getComputedStyle(node).transform),
		).toBe(finalTransform);
		await expect(
			(await new AxeBuilder({ page: desktop }).analyze()).violations,
		).toEqual([]);
	} finally {
		await context.close();
	}
});

test("tabs isolate focused views and preserve a confirmed match and roster", async ({
	page,
}) => {
	const startTab = page.getByRole("tab", { name: "Planera", exact: true });
	const matchTab = page.getByRole("tab", { name: "Match", exact: true });
	const reportTab = page.getByRole("tab", {
		name: "Matchrapport",
		exact: true,
	});
	await expect(startTab).toHaveAttribute("aria-selected", "true");
	await expect(
		page.getByRole("status").and(page.locator("#setup-message")),
	).toBeEmpty();
	await expect(startTab).toHaveCSS("background-color", "rgb(35, 70, 109)");
	await expect(page.getByRole("tabpanel")).toHaveCount(1);
	await expect(page.getByRole("heading", { name: "Matchklocka" })).toHaveCount(
		0,
	);
	await expect(
		page.getByRole("heading", { name: "Deltagande i matchen" }),
	).toHaveCount(0);
	await startTab.focus();
	await page.keyboard.press("ArrowRight");
	await expect(reportTab).toBeFocused();
	await expect(reportTab).toHaveAttribute("aria-selected", "true");
	await startTab.click();
	const lineupTime = page.getByRole("status").and(page.locator("#lineup-time"));
	const selection = page.getByRole("status").and(page.locator("#selection"));
	const lastEvent = page
		.getByRole("status")
		.and(page.locator("#last-event-announcement"));
	await expect(page.locator(".lineup-panel")).toBeHidden();
	await expect(lineupTime).toHaveCount(0);
	await expect(selection).toHaveCount(0);
	await expect(lastEvent).toHaveCount(0);
	await expect(page.locator("#start")).toBeDisabled();
	await page.keyboard.press("End");
	const aboutTab = page.getByRole("tab", { name: "Om", exact: true });
	await expect(aboutTab).toBeFocused();
	await expect(aboutTab).toHaveAttribute("aria-selected", "true");
	await page.keyboard.press("ArrowLeft");
	await expect(
		page.getByRole("tab", { name: "Regler och råd", exact: true }),
	).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(
		page.getByRole("tab", { name: "Data", exact: true }),
	).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(
		page.getByRole("tab", { name: "Statistik", exact: true }),
	).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(reportTab).toBeFocused();
	await expect(reportTab).toHaveAttribute("aria-selected", "true");
	await page.keyboard.press("Tab");
	await expect(
		page.getByText("Registrerade händelser", { exact: true }),
	).toBeFocused();
	await page.keyboard.press("Shift+Tab");
	await expect(reportTab).toBeFocused();
	await page.keyboard.press("Home");
	await expect(startTab).toBeFocused();
	await expect(page.getByRole("tabpanel")).toHaveCount(1);
	await expectReflow(page);
	await setupLineup(page);
	await expect(startTab).toHaveAttribute("aria-selected", "true");
	await expect(lineupTime).toBeEmpty();
	await expect(selection).toBeEmpty();
	await expect(lastEvent).toBeEmpty();
	await page.locator("#start").click();
	await expect(matchTab).toHaveAttribute("aria-selected", "true");
	await expect(startTab).toHaveCount(0);
	await expect(
		page.getByRole("tabpanel", { name: "Match", exact: true }),
	).toHaveCount(1);
	await time(page, "00:30");
	await click(page, "Registrera tid");
	await click(page, "Spelare 2 på plan");
	await expect(lineupTime).toHaveText("Tid för lagändring: 00:30");
	await expect(lineupTime).toBeVisible();
	await expect(selection).toHaveText(
		"Ut: Spelare 2. Välj spelaren som går in.",
	);
	await expect(selection).toBeVisible();
	await reportTab.click();
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	const keeperRow = page.getByRole("row").filter({
		has: page.getByRole("rowheader", { name: "Spelare 1", exact: true }),
	});
	await expect(keeperRow.getByRole("cell")).toHaveText([
		"00:30",
		"Tillgänglig utanför plan: 00:00 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00",
		"00:30",
	]);
	await expectReflow(page);
	await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
		[],
	);
	await matchTab.click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByLabel("Målvakt", { exact: true })).toHaveValue("1");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(selection).toBeEmpty();
	await expect(lastEvent).toContainText("Ut: Spelare 2");
	await expect(lastEvent).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Spelare 8 på plan" }),
	).toBeVisible();
	await reportTab.click();
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("2 ut, 8 in");
	await matchTab.click();
	await page.locator("#setup-disclosure summary").first().click();
	await expect(page.getByLabel("Antal spelare")).toBeDisabled();
	await expect(startTab).toHaveCount(0);
	await expectReflow(page);
	await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
		[],
	);
});

test("coach chooses actual kickoff group and swaps at the official observation", async ({
	page,
}) => {
	const start = page.locator("#start");
	await expect(start).toBeDisabled();
	const setupStatus = page
		.getByRole("status")
		.and(page.locator("#setup-message"));
	await expect(setupStatus).toBeEmpty();
	await page.getByLabel("Antal spelare").fill("17");
	await expect(setupStatus).toContainText("Välj");
	await expect(setupStatus).toBeVisible();
	await click(page, "Skapa lag");
	await expect(start).toBeDisabled();
	await page.locator("#roster").evaluate((form) => {
		form.dispatchEvent(
			new Event("submit", { bubbles: true, cancelable: true }),
		);
	});
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByRole("tab", { name: "Planera" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(start).toBeDisabled();
	await setupLineup(page);
	await expect(start).toBeEnabled();
	const rosterStatus = page
		.getByRole("status")
		.and(page.locator("#roster-notice"));
	await expect(rosterStatus).toBeEmpty();
	await expect(page.locator(".clock-primary")).toContainText(
		"Registrerad officiell tid",
	);
	await expect(page.locator("#elapsed").locator("..")).toContainText(
		"Registrerad officiell tid",
	);
	await openRosterSettings(page);
	await page.getByLabel("Antal spelare").fill("9");
	await expect(rosterStatus).toContainText(
		"Bekräfta matchprofil och antal spelare",
	);
	await expect(rosterStatus).toBeVisible();
	await expect(start).toBeDisabled();
	await openRosterSettings(page);
	await page.getByLabel("Antal spelare").fill("8");
	await page.locator("#start").click();
	await expect(page.locator("#coach-workspace .lineup-panel")).toBeVisible();
	await expect(page.locator("#court-surface")).toBeInViewport();
	await expect(page.locator("#elapsed")).toBeInViewport();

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
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await expect(page.getByTestId("remaining")).toHaveText("19:30");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("2 ut, 8 in");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Observerad ordning och bollinnehav stämmer");
	await show(page, "Match");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", {
			name: "Spelare 2 00:30 Tillgänglig utanför plan: 00:30 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00 00:00",
		}),
	).toBeVisible();
	await expect(
		page.getByRole("row", {
			name: "Spelare 8 00:30 Tillgänglig utanför plan: 00:30 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00 00:00",
		}),
	).toBeVisible();
	await expect(
		page.getByRole("row", {
			name: "Spelare 1 01:00 Tillgänglig utanför plan: 00:00 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00 01:00",
		}),
	).toBeVisible();
	await show(page, "Match");
	await time(page, "00:59");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("01:00");
	await expect(
		page.getByRole("button", { name: "Spelare 3 på plan" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Spelare 2 Tillgänglig utanför plan" }),
	).toBeVisible();
	await time(page, "01:00");
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan" }),
	).toBeVisible();
	await click(page, "Spelare 1 MV på plan");
	await click(page, "Ta bort vald spelare");
	await expect(page.getByLabel("Målvakt", { exact: true })).toHaveValue(
		"unknown",
	);
	await time(page, "01:10");
	await click(page, "Registrera tid");
	await show(page, "Matchrapport");
	await expect(
		page.getByText("Okänd målvaktstid:", { exact: false }),
	).toHaveText("Okänd målvaktstid: 00:10");
	await show(page, "Match");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("empty");
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveCount(0);
	await expect(page.locator("#keeper-status")).toHaveText("Målvakt: tomt mål");
	await time(page, "01:20");
	await click(page, "Registrera tid");
	await show(page, "Matchrapport");
	await expect(
		page.getByText("Okänd målvaktstid:", { exact: false }),
	).toHaveText("Okänd målvaktstid: 00:10");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Målvakt: tomt mål");
	await show(page, "Match");
	await click(page, "Spelare 3 Tillgänglig utanför plan");
	await click(page, "Registrera inträde");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("3");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Målvakt: spelare 3");
	await show(page, "Match");
	await click(page, "Stoppa klockan");
	await expect(
		page
			.locator("#coach-workspace")
			.getByText("Officiell klocka stoppad", { exact: true }),
	).toBeVisible();
	await click(page, "Återuppta klockan");
	await expect(
		page
			.locator("#coach-workspace")
			.getByText("Officiell klocka pågår", { exact: true }),
	).toBeVisible();
	await expect(page.getByLabel("Bollinnehav")).toHaveValue("unknown");
	await expectReflow(page);
});

test("coach confirms a scoped profile before kickoff and observes its own match time", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "https://github.com/aydabd/match-planner/issues/305 (AC 1)",
	},
}, async ({ page }) => {
	const profile = page.getByLabel("Matchprofil", { exact: true });
	const start = page.locator("#start");
	await expect(profile.locator("option")).toHaveText([
		"Välj matchprofil",
		"U11",
		"U12",
		"U13",
		"U14",
		"U15",
		"U16",
		"U17",
		"U19 (tvåårig klass)",
	]);
	await expect(profile).toHaveValue("handball.hf-syd-u11-2026-27.v1");
	const banner = page.locator(".header-heading");
	const sportHeading = banner.getByRole("heading", {
		name: "Handboll",
		level: 1,
		exact: true,
	});
	const settings = page.locator(
		"#start-panel section[aria-labelledby='settings-title']",
	);
	const activeProfile = settings.locator("#profile-title");
	const activeScope = settings.locator("#profile-scope");
	const activeFormat = settings.locator("#format");
	const assertGenericHeader = async () => {
		await expect(sportHeading).toBeVisible();
		await expect(page.locator("header")).toHaveText("MatchPlanner Handboll");
		await expect(
			page.locator(
				"header #profile-title, header #profile-scope, header #format",
			),
		).toHaveCount(0);
	};
	await assertGenericHeader();
	await expect(activeProfile).toBeVisible();
	await expect(activeProfile).toHaveText("HF Syd U11");
	await expect(activeScope).toHaveText("Seriespel · Fullstor plan · 2026-27");
	await expect(activeFormat).toHaveText("7 mot 7 · 2 × 20 minuter");
	await setupLineup(page);
	await expect(start).toBeEnabled();
	await openRosterSettings(page);
	await profile.selectOption("handball.hf-syd-u12-2026-27.v1");
	await assertGenericHeader();
	await expect(activeProfile).toHaveText("HF Syd U11");
	await expect(activeFormat).toHaveText("7 mot 7 · 2 × 20 minuter");
	await expect(settings.locator("#draft-format")).toHaveText(
		"7 mot 7 · 2 × 25 minuter",
	);
	await openRosterSettings(page);
	await assertGenericHeader();
	await expect(activeProfile).toBeVisible();
	await expect(start).toBeDisabled();
	const disabledKeeper = page.getByRole("button", {
		name: "Spelare 1 MV planerad uppställning",
	});
	await expect(disabledKeeper).toBeDisabled();
	await expect(disabledKeeper).toHaveCSS(
		"background-color",
		"rgb(255, 248, 233)",
	);
	await expect(disabledKeeper).toHaveCSS("border-top-style", "dashed");
	await expect(disabledKeeper).toHaveCSS("cursor", "default");
	await expect(disabledKeeper.locator(".marker-number")).toHaveCSS(
		"background-color",
		"rgb(101, 95, 89)",
	);
	await expect(page.getByTestId("remaining")).toHaveText("20:00");
	await expect(
		page.getByText(
			"Bekräfta matchprofil och antal spelare med Skapa lag under Planera.",
			{
				exact: true,
			},
		),
	).toBeVisible();
	await openRosterSettings(page);
	await expect(
		page.getByText(
			"Skapa lag nollställer den tidigare laguppställningen och anfallsplanen.",
		),
	).toBeVisible();
	await click(page, "Skapa lag");

	await openRosterSettings(page);
	await assertGenericHeader();
	await expect(activeProfile).toBeVisible();
	await expect(activeProfile).toHaveText("HF Syd U12");
	await expect(activeScope).toHaveText("Seriespel · Fullstor plan · 2026-27");
	await expect(activeFormat).toHaveText("7 mot 7 · 2 × 25 minuter");
	await show(page, "Match");
	await page.locator("#setup-disclosure summary").first().click();
	await assertGenericHeader();
	await expect(activeProfile).toBeHidden();
	await expect(page.getByTestId("remaining")).toHaveText("25:00");
	await expect(page.locator("#count")).toHaveValue("8");
	await show(page, "Planera");
	await planCurrentRoster(page);
	await page.locator("#start").click();
	await expect(page.locator("#match-profile")).toBeDisabled();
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
	await expect(page.locator("#match-profile")).toBeDisabled();
	await page.locator("#start").click();
	await time(page, "25:00");
	await click(page, "Avsluta halvlek");
	await expect(
		page
			.locator("#coach-workspace")
			.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await show(page, "Matchrapport");
	await assertGenericHeader();
	await expect(activeProfile).toBeHidden();
	await expect(page.getByTestId("measured")).toHaveText("50:00");
	await show(page, "Match");
	await expect(page.locator("#match-profile")).toBeDisabled();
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
	await openDisclosure(page, "clock-options");
	await click(page, "Utbildningstimeout observerad");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Spelare lämnade planen under utbildningstimeout");
	await expect(
		page.getByRole("list", { name: "Registrerade händelser" }),
	).toContainText("Ej bedömt");
	await show(page, "Match");
	await time(page, "10:05");
	await click(page, "Återuppta klockan");
	await expect(page.getByRole("alert")).toBeVisible();
	await openDisclosure(page, "clock-options");
	await click(page, "Korrigera klockan");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("10:00");
	await expect(
		page.locator("#report-panel").getByText("Delvis mätt", { exact: true }),
	).toBeVisible();
	await show(page, "Match");
	await click(page, "Återuppta klockan");
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	const clockStatus = page.locator("#status");
	await expect(clockStatus).toHaveText("Halvtid");
	await expect(clockStatus).toBeVisible();
	const availabilityShortcut = page.getByRole("button", {
		name: "Ändra tillgänglighet",
	});
	await expect(availabilityShortcut).toBeEnabled();
	await availabilityShortcut.click();
	await expect(page.locator("#bench button").first()).toBeFocused();
	await page.locator("#start").click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	await expect(
		page
			.locator("#coach-workspace")
			.getByText("Matchen är avslutad", { exact: true }),
	).toBeVisible();
	await expect(availabilityShortcut).toBeHidden();
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("39:55");
	await expect(
		page.locator("#report-panel").getByText("Delvis mätt", { exact: true }),
	).toBeVisible();
	await show(page, "Match");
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
	await openDisclosure(page, "clock-options");
	await click(page, "Avsluta ofullständig vid senast registrerad tid");
	await expect(
		page
			.locator("#coach-workspace")
			.getByText("Matchen är ofullständig", { exact: true }),
	).toBeVisible();
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:42");
	await show(page, "Match");
	await expect(page.locator("#start")).toBeDisabled();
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
	await show(page, "Matchrapport");
	await expect(page.locator("#report-setup-required")).toBeVisible();
	await expect(page.getByTestId("measured")).toBeHidden();
	await show(page, "Planera");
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
		await desktop
			.getByLabel("Matchprofil", { exact: true })
			.selectOption({ label: "U11" });
		const court = desktop.getByTestId("court-schematic");
		await expect(court).toBeHidden();
		await expect(desktop.locator("#start")).toBeDisabled();
		await setupLineup(desktop);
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
		await expect(desktop.locator("#keeper-status")).toBeHidden();
		const hoverKeeper = desktop.getByRole("button", {
			name: "Spelare 1 MV planerad uppställning",
		});
		await hoverKeeper.hover();
		await expect(hoverKeeper).toHaveCSS(
			"background-color",
			"rgb(255, 248, 233)",
		);
		await expect(hoverKeeper).toHaveCSS("border-top-width", "2px");
		await expect(hoverKeeper).toHaveCSS("border-top-style", "dashed");
		await expect(hoverKeeper).toHaveCSS("cursor", "pointer");
		const start = desktop.locator("#start");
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
		const liveKeeper = desktop.getByRole("button", {
			name: "Spelare 1 MV på plan",
		});
		await liveKeeper.hover();
		await expect(liveKeeper).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expect(liveKeeper).toHaveCSS("border-top-width", "0px");
		await expect(liveKeeper).toHaveCSS("cursor", "pointer");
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
			name: "Spelare 1 MV på plan",
			exact: true,
		});
		await tabTo(player);
		await desktop.keyboard.press("Space");
		await expect(player).toBeFocused();
		await expect(player).toHaveAttribute("aria-pressed", "true");
		await tabTo(
			desktop.getByRole("button", {
				name: "Spelare 8 Tillgänglig utanför plan",
			}),
		);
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
			await expectReflow(desktop);
			const bounds = await court.boundingBox();
			expect(bounds).not.toBeNull();
			if (bounds)
				expect(bounds.width / bounds.height).toBeCloseTo(
					bounds.width <= 420 ? 0.5 : 2,
					1,
				);
			const control = await official.boundingBox();
			expect(control?.height).toBeGreaterThanOrEqual(44);
		}
		await desktop.setViewportSize({ width: 320, height: 760 });
		const attack = desktop.getByRole("button", {
			name: "Aktivera anfallsplan",
		});
		await tabTo(attack);
		await desktop.keyboard.press("Enter");
		await tabTo(desktop.locator("#attack-options summary"));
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
			.evaluateAll(
				(nodes, width) =>
					nodes.map((node) => {
						const bounds = node.getBoundingClientRect();
						return {
							name: node.id || node.textContent?.trim() || node.tagName,
							within: bounds.left >= 0 && bounds.right <= width,
							minimumWidth: node.matches("button, input, select") ? 44 : 24,
							width: bounds.width,
							height: bounds.height,
						};
					}),
				requestedWidth(desktop),
			);
		await expectReflow(desktop);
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
			desktop
				.locator("#coach-workspace")
				.getByText("Matchen är avslutad", { exact: true }),
		).toBeVisible();
		await expect(
			desktop.getByRole("button", { name: "Visa matchrapport" }),
		).toBeFocused();
		await desktop.keyboard.press("Enter");
		await expect(desktop.locator("#report-view-title")).toBeFocused();
	} finally {
		await context.close();
	}
});

test("optional attacking plan follows committed lineup without changing match time", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description:
			"#379 direct court planning; #426 H1 accepted tactical revisions",
	},
}, async ({ page }) => {
	await setupLineup(page, 12);
	async function verifyShirt(
		marker: Locator,
		keeper: boolean,
		planned: boolean,
	) {
		const actual = await marker.evaluate((button) => {
			const shirt = button.querySelector(".marker-number");
			const role = button.querySelector(".marker-role");
			const court = document.querySelector("#court-surface svg > rect");
			const area = document.querySelector("#court-end path[fill]");
			if (!shirt || !role || !court || !area)
				throw new Error("Missing court marker");
			const luminance = (color: string) => {
				const values = color
					.match(/\d+(?:\.\d+)?/g)
					?.slice(0, 3)
					.map(Number);
				if (values?.length !== 3) throw new Error("Missing RGB color");
				const [r = 0, g = 0, b = 0] = values.map((value) => {
					const v = value / 255;
					return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const contrast = (a: string, b: string) => {
				const x = luminance(a),
					y = luminance(b);
				return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
			};
			const control = getComputedStyle(button);
			const jersey = getComputedStyle(shirt);
			const plate = getComputedStyle(role);
			return {
				background: control.backgroundColor,
				borderWidth: control.borderTopWidth,
				borderStyle: control.borderTopStyle,
				silhouette: jersey.clipPath.startsWith("polygon("),
				jerseyColor: jersey.backgroundColor,
				numberContrast: contrast(jersey.color, jersey.backgroundColor),
				courtContrast: contrast(
					jersey.backgroundColor,
					getComputedStyle(court).fill,
				),
				areaContrast: contrast(
					jersey.backgroundColor,
					getComputedStyle(area).fill,
				),
				roleContrast: contrast(plate.color, plate.backgroundColor),
				cursor: control.cursor,
			};
		});
		expect(actual.background).toBe(
			planned ? "rgb(255, 248, 233)" : "rgba(0, 0, 0, 0)",
		);
		expect(actual.borderWidth).toBe(planned ? "2px" : "0px");
		if (planned) expect(actual.borderStyle).toBe("dashed");
		expect(actual.silhouette).toBe(true);
		expect(actual.jerseyColor).toBe(
			keeper ? "rgb(138, 76, 19)" : "rgb(35, 70, 109)",
		);
		expect(actual.numberContrast).toBeGreaterThanOrEqual(4.5);
		expect(actual.courtContrast).toBeGreaterThanOrEqual(3);
		expect(actual.areaContrast).toBeGreaterThanOrEqual(3);
		expect(actual.roleContrast).toBeGreaterThanOrEqual(4.5);
		expect(actual.cursor).toBe("pointer");
	}
	async function verifyCourt(expected: readonly string[]) {
		const geometry = await page
			.locator("#on-court button[data-player-id]")
			.evaluateAll((buttons, width) => {
				const court = document
					.querySelector("#court-surface")
					?.getBoundingClientRect();
				const boxes = buttons.map((button) => button.getBoundingClientRect());
				const neutral = document
					.querySelector("#unassigned-zone")
					?.getBoundingClientRect();
				const neutralFit = buttons.every(
					(button, index) =>
						!button.closest("#unassigned-zone") ||
						Boolean(
							neutral &&
								boxes[index] &&
								boxes[index].left >= neutral.left &&
								boxes[index].right <= neutral.right &&
								boxes[index].top >= neutral.top &&
								boxes[index].bottom <= neutral.bottom,
						),
				);
				return {
					ids: buttons.map((button) => button.getAttribute("data-player-id")),
					neutralFit,
					fit: Boolean(
						court &&
							buttons.every((button, index) => {
								const box = boxes[index];
								return (
									box !== undefined &&
									box.width >= 44 &&
									box.height >= 44 &&
									(button.closest("#unassigned-zone") ||
										(box.left >= court.left &&
											box.right <= court.right &&
											box.top >= court.top &&
											box.bottom <= court.bottom))
								);
							}),
					),
					markersSeparated: [...document.querySelectorAll("#court-players > *")]
						.map((marker) => marker.getBoundingClientRect())
						.every((box, i, all) =>
							all
								.slice(i + 1)
								.every(
									(other) =>
										box.right <= other.left ||
										other.right <= box.left ||
										box.bottom <= other.top ||
										other.bottom <= box.top,
								),
						),
					neutralOutside: Boolean(
						court &&
							neutral &&
							(neutral.height === 0 || neutral.top >= court.bottom),
					),
					separated: boxes.every((box, i) =>
						boxes
							.slice(i + 1)
							.every(
								(other) =>
									box.right <= other.left ||
									other.right <= box.left ||
									box.bottom <= other.top ||
									other.bottom <= box.top,
							),
					),
					reflow:
						innerWidth <= width &&
						document.documentElement.scrollWidth <= width,
				};
			}, requestedWidth(page));
		expect(new Set(geometry.ids)).toEqual(new Set(expected));
		expect(geometry.ids).toHaveLength(expected.length);
		expect(geometry.fit).toBe(true);
		expect(geometry.neutralFit).toBe(true);
		expect(geometry.neutralOutside).toBe(true);
		expect(geometry.separated).toBe(true);
		expect(geometry.markersSeparated).toBe(true);
		expect(geometry.reflow).toBe(true);
	}
	const viewport = page.viewportSize();
	if (!viewport) throw new Error("Missing browser viewport");
	const initial = ["1", "2", "3", "4", "5", "6", "7"];
	await page.setViewportSize({ width: 320, height: 760 });
	await expect(
		page.getByRole("region", { name: "På plan – utan position" }),
	).toBeVisible();
	await expect(page.locator("#unassigned-players button")).toHaveCount(6);
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveCount(1);
	await expect(page.locator("#attack-unassigned")).toContainText("Spelare 2");
	await verifyCourt(initial);
	await expect(page.locator("#court-surface .empty-role")).toHaveCount(0);
	await expect(
		page.locator("#court-players [data-position=keeper] .marker-role"),
	).toHaveText("MV");
	await expect(
		page.locator("#court-players button[data-position=keeper]"),
	).toHaveAccessibleName("Spelare 1 MV planerad uppställning");
	expect(
		await page
			.locator("#court-players button[data-position=keeper]")
			.textContent(),
	).toBe("1 MV");
	await verifyShirt(
		page.locator("#court-players button[data-position=keeper]"),
		true,
		true,
	);
	await expect(page.locator("#attack-direction")).toContainText(
		"Anfallsriktning",
	);
	await selectRosterPlayer(page, 1);
	await page.locator("#plan-move").click();
	await page.locator("#plan-move").click();
	await expect(page.locator("#unassigned-players button")).toHaveCount(7);
	await expect(page.locator("#court-players button")).toHaveCount(0);
	await verifyCourt(initial);
	await page.locator("#plan-keeper").click();
	await page.setViewportSize(viewport);
	const roles = page.getByRole("list", { name: "Planerade anfallsroller" });
	const player = page.getByLabel("Spelare för anfallsroll");
	const role = page.getByLabel("Anfallsroll", { exact: true });
	await expect(roles).toBeHidden();
	expect(
		await page
			.locator("#attack-toggle")
			.evaluate((toggle) =>
				["on-court", "bench", "plan-keeper"].every((id) =>
					Boolean(
						(document.getElementById(id)?.compareDocumentPosition(toggle) ??
							0) & Node.DOCUMENT_POSITION_FOLLOWING,
					),
				),
			),
	).toBe(true);
	await page.getByRole("button", { name: "Aktivera anfallsplan" }).focus();
	await page.keyboard.press("Enter");
	await page.locator("#plan-apply").click();
	await expect(page.locator("#court-players button")).toHaveCount(7);
	await expect(page.locator("#court-players .empty-role")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Föreslå positioner" }),
	).toBeDisabled();
	await openDisclosure(page, "attack-options");
	const attackStatus = page
		.getByRole("status")
		.and(page.locator("#attack-message"));
	await expect(attackStatus).toBeEmpty();
	await expect(player.locator('option[value="1"]')).toHaveCount(0);
	for (const id of ["3", "4", "5", "6", "7"]) {
		await player.selectOption(id);
		await click(page, "Rensa spelarens roll");
		await page.locator("#plan-apply").click();
	}
	await player.selectOption("2");
	await role.selectOption("V6");
	await page.getByRole("button", { name: "Tilldela roll" }).focus();
	await page.keyboard.press("Enter");
	await expect(page.locator("#planning-status")).toContainText(
		"Tillämpad plan",
	);
	await expect(attackStatus).toBeVisible();
	await expect(roles).toContainText("Vänsterkant (V6): Spelare 2");
	await expect(page.locator("#court-players .empty-role")).toHaveCount(5);
	await expect(
		page.locator("#court-players [data-position=V6] .marker-role"),
	).toHaveText("V6");
	await expect(
		page.locator("#court-players [data-position=V6] .marker-number"),
	).toHaveText("2");
	await expect(
		page.locator("#court-players button[data-position=V6]"),
	).toHaveAccessibleName("Spelare 2 V6 planerad uppställning");
	expect(
		await page.locator("#court-players button[data-position=V6]").textContent(),
	).toBe("2 V6");
	await verifyShirt(
		page.locator("#court-players button[data-position=V6]"),
		false,
		true,
	);
	await player.selectOption("3");
	await click(page, "Tilldela roll");
	await expect(roles).toContainText("Vänsterkant (V6): Spelare 2");
	await role.selectOption("M9");
	await click(page, "Tilldela roll");
	await page.locator("#plan-apply").click();
	await page.locator("#start").click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await time(page, "00:30");
	await page.setViewportSize({ width: 320, height: 760 });
	await verifyCourt(initial);
	const outgoing = page.getByRole("button", {
		name: "Spelare 2 V6 på plan",
		exact: true,
	});
	await verifyShirt(outgoing, false, false);
	await outgoing.focus();
	await page.keyboard.press("Space");
	await expect(outgoing).toBeFocused();
	await expect(outgoing).toHaveAttribute("aria-pressed", "true");
	await expect(outgoing).toHaveCSS("outline-width", "3px");
	await expect(outgoing).toHaveCSS("outline-color", "rgb(22, 59, 114)");
	await expect(outgoing.locator(".marker-role")).toHaveCSS(
		"background-color",
		"rgb(35, 70, 109)",
	);
	const incoming = page.getByRole("button", {
		name: "Spelare 12 Tillgänglig utanför plan",
		exact: true,
	});
	for (let step = 0; step < 50; step++) {
		await page.keyboard.press("Tab");
		if (await incoming.evaluate((node) => node === document.activeElement))
			break;
	}
	await expect(incoming).toBeFocused();
	await expect(outgoing).toHaveCSS("outline-width", "2px");
	await expect(outgoing).toHaveCSS("outline-color", "rgb(36, 35, 35)");
	await page.keyboard.press("Enter");
	await expect(roles).toContainText("Vänsterkant (V6): Spelare 12");
	await expect(roles).toContainText("Mittnia (M9): Spelare 3");
	await expect(player).toHaveValue("");
	await expect(page.locator("#attack-unassigned")).not.toContainText(
		"Spelare 12",
	);
	await expect(
		page.locator(
			"#court-players button[data-position=V6][data-player-id='12']",
		),
	).toBeFocused();
	await verifyCourt(["1", "3", "4", "5", "6", "7", "12"]);
	await page.setViewportSize(viewport);
	await time(page, "00:29");
	await click(page, "Spelare 3 M9 på plan");
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(roles).toContainText("Mittnia (M9): Spelare 3");
	await time(page, "00:30");
	await page.getByLabel("Målvakt", { exact: true }).selectOption("3");
	await expect(roles).toContainText("Mittnia (M9): Ej tilldelad");
	await expect(page.locator("#attack-unassigned")).toContainText("Spelare 1");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	await expect(page.locator("#tactical-count")).toHaveText("6");
	await show(page, "Match");
	await click(page, "Spelare 12 V6 på plan");
	await click(page, "Ledig position: Högerkant (H6)");
	await expect(
		page.locator("#court-players [data-position=H6] .marker-number"),
	).toHaveText("12");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await page.setViewportSize({ width: 320, height: 760 });
	const marker = page.locator("#court-players [data-position=H6]");
	await expect(marker).toHaveAccessibleName("Spelare 12 H6 på plan");
	await expect(marker).toHaveAccessibleDescription(
		"Högerkant (H6): Spelare 12",
	);
	const bounds = await marker.boundingBox();
	expect(bounds?.width).toBeGreaterThanOrEqual(44);
	expect(bounds?.height).toBeGreaterThanOrEqual(44);
	await expectReflow(page);
	await page.setViewportSize(viewport);
	await player.selectOption("12");
	await role.selectOption("H6");
	await click(page, "Rensa spelarens roll");
	await expect(roles).toContainText("Högerkant (H6): Ej tilldelad");
	await click(page, "Tilldela roll");
	await click(page, "Avaktivera och rensa anfallsplan");
	await expect(roles).toBeHidden();
	await expect(page.locator("#court-players button")).toHaveCount(1);
	await expect(page.locator("#court-players .empty-role")).toHaveCount(0);
	await click(page, "Aktivera anfallsplan");
	await expect(roles).toContainText("Högerkant (H6): Spelare 5");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	await expect(page.locator("#tactical-count")).toHaveText("9");
	await show(page, "Match");
	await expect(page.locator("#court-players button")).toHaveCount(7);
	await expect(page.locator("#court-players .marker-name")).toHaveCount(0);
	await expect(page.locator("#court-players .empty-role")).toHaveCount(0);
	for (const position of ["V6", "M6", "H6", "V9", "M9", "H9"]) {
		const role = page.locator(
			`#court-players [data-position=${position}] .marker-role`,
		);
		await expect(role).toHaveText(position);
		await expect(role).toBeVisible();
	}
	await expect(page.locator("#unassigned-players button")).toHaveCount(0);
	await expect(page.locator("#bench button")).toHaveCount(5);
	for (const size of [
		{ width: 320, height: 760 },
		{ width: 844, height: 390 },
		{ width: 768, height: 1024 },
		{ width: 1280, height: 900 },
	]) {
		await page.setViewportSize(size);
		await verifyCourt(["1", "3", "4", "5", "6", "7", "12"]);
		const formation = await page.locator("#court-surface").evaluate((court) => {
			const bounds = court.getBoundingClientRect();
			const portrait = bounds.height > bounds.width;
			const center = (position: string) => {
				const marker = court.querySelector(
					`button[data-position="${position}"]`,
				);
				if (!marker) throw new Error("Missing role marker");
				const box = marker.getBoundingClientRect();
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			};
			const keeper = center("keeper");
			const back = center("M9");
			const pivot = center("M6");
			const left = center("V6");
			const right = center("H6");
			const arrow = document.querySelector(".direction-arrow");
			if (!arrow) throw new Error("Missing attack direction");
			const drawing = court.querySelector("svg");
			if (!drawing) throw new Error("Missing court drawing");
			const transform = getComputedStyle(drawing).transform;
			return {
				drawing: portrait
					? new DOMMatrix(transform).b === -1 &&
						new DOMMatrix(transform).c === 1
					: transform === "none",
				direction: getComputedStyle(arrow, "::after").content.includes(
					portrait ? "↑" : "→",
				),
				depth: portrait
					? keeper.y > back.y && back.y > pivot.y
					: keeper.x < back.x && back.x < pivot.x,
				wings: portrait
					? left.x < pivot.x && pivot.x < right.x
					: left.y < pivot.y && pivot.y < right.y,
			};
		});
		expect(formation).toEqual({
			drawing: true,
			direction: true,
			depth: true,
			wings: true,
		});
	}
	await page.setViewportSize({ width: 320, height: 760 });
	const audit = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
		.analyze();
	expect(audit.violations).toEqual([]);
	await openDisclosure(page, "clock-options");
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
	const start = page.locator("#start");
	await page.getByLabel("Antal spelare").fill("8");
	await mode.selectOption("named");
	await expect(page.getByLabel("Antal spelare")).toBeHidden();
	await expect(start).toBeDisabled();
	await click(page, "Skapa lag");
	await expect(page.getByRole("alert")).toBeVisible();
	const add = page.getByLabel("Spelarens namn", { exact: true });
	await add.fill("   ");
	await click(page, "Lägg till");
	await expect(page.getByRole("alert")).toBeVisible();
	await add.fill("Remove me");
	await click(page, "Lägg till");
	await click(page, "Ta bort spelare 1");
	await expect(page.locator("#roster-count")).toHaveText("0 / 16");
	for (let id = 1; id <= 8; id++) {
		await add.fill(
			id === 1 || id === 3 || id === 8
				? " Alex "
				: id === 2
					? "A".repeat(40)
					: `Test ${id}`,
		);
		await click(page, "Lägg till");
		const field = page.getByLabel(`Namn för spelare ${id}`);
		await expect(field).toHaveAttribute("autocomplete", "off");
		await expect(field).toHaveAttribute("spellcheck", "false");
		await expect(field).toHaveAttribute("autocorrect", "off");
		await expect(field).toHaveAttribute("autocapitalize", "none");
		expect(await field.getAttribute("name")).toBeNull();
	}
	await expect(page.locator("#roster-count")).toHaveText("8 / 16");
	await page.getByLabel("Namn för spelare 1").fill("   ");
	await click(page, "Skapa lag");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(start).toBeDisabled();
	await page.getByLabel("Namn för spelare 1").fill(" Alex ");
	await click(page, "Skapa lag");
	await planCurrentRoster(page);
	await expect(page.getByRole("alert")).toBeHidden();
	await openRosterSettings(page);
	await mode.selectOption("numbered");
	await expect(start).toBeDisabled();
	await expect(
		page.locator('.lineup-panel button[data-player-id="1"]'),
	).toBeDisabled();
	await mode.selectOption("named");
	await expect(start).toBeEnabled();
	await start.click();
	await expect(page.locator("#roster-mode")).toBeDisabled();
	await time(page, "00:30");
	await page.getByRole("button", { name: "Spelare 1 MV Alex på plan" }).focus();
	await page.keyboard.press("Space");
	await page
		.getByRole("button", { name: "Spelare 8 · Alex Tillgänglig utanför plan" })
		.focus();
	await page.keyboard.press("Space");
	await expect(page.locator("#last-event-pair dd")).toHaveText([
		"Spelare 1 · Alex",
		"Spelare 8 · Alex",
	]);
	await expect(
		page.getByRole("button", { name: "Spelare 8 · Alex på plan" }),
	).toBeFocused();
	await expect(
		page.locator("#unassigned-players [data-player-id='8']"),
	).toBeFocused();
	await expect(page.locator("#attack-unassigned")).toContainText(
		"Spelare 8 · Alex",
	);
	const incomingMarker = page.locator(
		"#unassigned-players [data-player-id='8']",
	);
	await expect(incomingMarker).toHaveText("8");
	await expect(incomingMarker).toHaveAccessibleName("Spelare 8 · Alex på plan");
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveCount(0);
	await page.getByLabel("Målvakt", { exact: true }).selectOption("8");
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveAccessibleName("Spelare 8 MV Alex på plan");
	await expect(page.locator("#keeper-status")).toHaveText(
		"Målvakt: spelare 8 · Alex",
	);
	await click(page, "Aktivera anfallsplan");
	await openDisclosure(page, "attack-options");
	await page.getByLabel("Spelare för anfallsroll").selectOption("2");
	await page.getByLabel("Anfallsroll", { exact: true }).selectOption("V6");
	await click(page, "Tilldela roll");
	await expect(
		page.getByRole("list", { name: "Planerade anfallsroller" }),
	).toContainText(`Spelare 2 · ${"A".repeat(40)}`);
	const namedMarker = page.locator("#court-players [data-position=V6]");
	await expect(namedMarker.locator(".marker-number")).toHaveText("2");
	await expect(namedMarker.locator(".marker-role")).toHaveText("V6");
	await expect(namedMarker.locator(".marker-name")).toHaveText("A".repeat(40));
	await expect(namedMarker).toHaveAccessibleName(
		`Spelare 2 V6 ${"A".repeat(40)} på plan`,
	);
	expect(await namedMarker.textContent()).toBe(`2 V6 ${"A".repeat(40)}`);
	const namedKeeper = page.locator("#court-players [data-position=keeper]");
	await expect(namedKeeper.locator(".marker-number")).toHaveText("8");
	await expect(namedKeeper.locator(".marker-role")).toHaveText("MV");
	await expect(namedKeeper.locator(".marker-name")).toHaveText("Alex");
	await expect(namedKeeper).toHaveAccessibleName("Spelare 8 MV Alex på plan");
	expect(await namedKeeper.textContent()).toBe("8 MV Alex");
	for (const [id, position] of [
		[3, "M6"],
		[4, "H6"],
		[5, "V9"],
		[6, "M9"],
		[7, "H9"],
	] as const) {
		await page.getByLabel("Spelare för anfallsroll").selectOption(String(id));
		await page
			.getByLabel("Anfallsroll", { exact: true })
			.selectOption(position);
		await click(page, "Tilldela roll");
	}
	await expect(page.locator("#court-players .marker-name")).toHaveCount(7);
	const duplicate = page.locator("#court-players [data-position=M6]");
	await expect(duplicate.locator(".marker-name")).toHaveText("Alex");
	await expect(duplicate).toHaveAccessibleName("Spelare 3 M6 Alex på plan");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await show(page, "Matchrapport");
	await expect(
		page.getByRole("row", {
			name: "Spelare 8 · Alex 00:30 Tillgänglig utanför plan: 00:30 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00 00:30",
		}),
	).toBeVisible();
	await show(page, "Match");
	await page.setViewportSize({ width: 320, height: 760 });
	await expectReflow(page);
	for (const marker of [namedMarker, namedKeeper]) {
		await expect(marker.locator(".marker-name")).toBeVisible();
		await expect(marker.locator(".marker-name")).toHaveCSS(
			"color",
			"rgb(35, 70, 109)",
		);
		await expect(marker.locator(".marker-name")).toHaveCSS(
			"background-color",
			"rgb(255, 248, 233)",
		);
		const sizing = await marker.evaluate((button) => {
			const box = button.getBoundingClientRect();
			const name = button.querySelector(".marker-name");
			if (!name) throw new Error("Missing local marker name");
			const label = name.getBoundingClientRect();
			return {
				target: box.width >= 44 && box.height >= 44,
				contained:
					label.left >= box.left &&
					label.right <= box.right &&
					label.top >= box.top &&
					label.bottom <= box.bottom,
				ellipsis: getComputedStyle(name).textOverflow === "ellipsis",
				fits: name.scrollWidth <= name.clientWidth,
			};
		});
		expect(sizing).toEqual({
			target: true,
			contained: true,
			ellipsis: true,
			fits: marker === namedKeeper,
		});
	}
	expect(
		(
			await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
				.analyze()
		).violations,
	).toEqual([]);
	await page.setViewportSize({ width: 320, height: 640 });
	await namedMarker.focus();
	const beforeSelection = await page.evaluate(() => scrollY);
	const beforeMarker = await namedMarker.evaluate(
		(node) => node.getBoundingClientRect().top,
	);
	await page.keyboard.press("Space");
	await expect(namedMarker).toBeFocused();
	expect(await page.evaluate(() => scrollY)).toBe(beforeSelection);
	expect(
		await namedMarker.evaluate((node) => node.getBoundingClientRect().top),
	).toBe(beforeMarker);
	await expect(page.locator(".lineup-space #availability-panel")).toBeVisible();
	const contextAdjacent = await page
		.locator("#availability-panel")
		.evaluate((panel) => {
			const workspace = panel.closest(".lineup-space");
			const court = workspace?.querySelector("#on-court");
			const bench = workspace?.querySelector(".bench-panel");
			const action = panel.querySelector("#availability-available");
			if (!court || !bench || !action || !workspace) return false;
			const courtBox = court.getBoundingClientRect();
			const benchBox = bench.getBoundingClientRect();
			const panelBox = panel.getBoundingClientRect();
			const workspaceBox = workspace.getBoundingClientRect();
			const actionBox = action.getBoundingClientRect();
			return (
				courtBox.right <= benchBox.left &&
				panelBox.left >= workspaceBox.left &&
				panelBox.right <= workspaceBox.right &&
				action.contains(
					document.elementFromPoint(
						actionBox.x + actionBox.width / 2,
						actionBox.y + actionBox.height / 2,
					),
				)
			);
		});
	expect(contextAdjacent).toBe(true);
	await expect(page.locator("#availability-current")).toHaveText(
		`Spelare 2 · ${"A".repeat(40)}: Tillgänglig`,
	);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await click(page, "Avbryt val");
	await expect(namedMarker).toBeFocused();
	await page.setViewportSize({ width: 390, height: 844 });
	await namedMarker.tap();
	await expect(page.locator("#availability-current")).toHaveText(
		`Spelare 2 · ${"A".repeat(40)}: Tillgänglig`,
	);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.setViewportSize({ width: 320, height: 760 });
	await click(page, "Spelare 1 · Alex Tillgänglig utanför plan");
	await expect(page.locator("#last-event-pair dd")).toHaveText([
		`Spelare 2 · ${"A".repeat(40)}`,
		"Spelare 1 · Alex",
	]);
	await expectReflow(page);
	expect(
		await page.evaluate(() => [localStorage.length, sessionStorage.length]),
	).toEqual([0, 0]);
	await page.reload();
	await expect(mode).toHaveValue("numbered");
	await expect(page.getByText("Alex", { exact: false })).toHaveCount(0);
});

test("start proposal is explicit, editable and separate from match observations", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 planned vs actual court journey",
	},
}, async ({ page }) => {
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await expect(page.locator("#start")).toBeDisabled();
	await page.locator("#plan-bulk").click();
	await selectRosterPlayer(page, 8);
	await page.locator("#plan-keeper").click();
	await page.locator("#plan-suggest").click();
	await expect(
		page.locator("#court-players button[data-player-id]"),
	).toHaveCount(7);
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveAccessibleName("Spelare 8 MV planerad uppställning");
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toBeEnabled();
	await expect(page.locator("#start")).toBeDisabled();
	await page.locator("#plan-apply").click();
	await expect(page.locator("#start")).toBeEnabled();
	await selectRosterPlayer(page, 2);
	await page.locator('.lineup-panel button[data-player-id="7"]').click();
	await expect(page.locator("#start")).toBeDisabled();
	await page.locator("#plan-cancel").click();
	await expect(
		page.locator("#court-players [data-player-id='2']"),
	).toBeVisible();
	await expect(page.locator("#court-players [data-player-id='7']")).toHaveCount(
		0,
	);
	await selectRosterPlayer(page, 2);
	await page.locator('.lineup-panel button[data-player-id="7"]').click();
	await page.locator("#plan-apply").click();
	await expect(
		page.locator("#court-players [data-player-id='7']"),
	).toBeVisible();
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await expect(page.locator("#events li")).toHaveCount(0);
	await show(page, "Planera");
	await page.locator("#availability-bulk").click();
	await page.locator("#start").click();
	await expect(page.locator("#coach-workspace #on-court")).toBeVisible();
	await expect(
		page.locator("#court-players [data-player-id='7']"),
	).toBeVisible();
	await expect(page.locator("#elapsed")).toHaveText("00:00");
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("visible starting draft wraps long names and shows legal vacancies", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.getByLabel("Spelarnamn").selectOption("named");
	const add = page.getByLabel("Spelarens namn", { exact: true });
	const longName = "W".repeat(40);
	for (let id = 1; id <= 5; id++) {
		await add.fill(id === 1 ? longName : `Test ${id}`);
		await click(page, "Lägg till");
	}
	await click(page, "Skapa lag");
	await planCurrentRoster(page, { lineup: [1, 2, 3, 4, 5], suggest: true });
	await expect(page.locator("#planning-status")).toContainText("5/7");
	await expect(
		page.locator("#court-players [data-position=keeper]"),
	).toHaveAccessibleName(`Spelare 1 MV ${longName} planerad uppställning`);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await expect(page.locator("#start")).toBeEnabled();
});

test("the review card makes registered countdown and preparation visible beside the clock", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/305 (visual-first substitution reminder)",
	},
}, async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await kickoff(page);
	const card = page.locator("#review-reminder");
	const progress = page.getByRole("progressbar", {
		name: "Registrerad tid i halvleken",
	});
	const countdown = page.getByRole("timer", {
		name: "Tid till byteskontroll (registrerad tid)",
	});
	await expect(card).toBeVisible();
	await expect(countdown).toBeHidden();
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("2");
	await expect(countdown).toHaveText("02:00");
	await expect(countdown).toHaveCSS("font-variant-numeric", "tabular-nums");
	expect((await countdown.boundingBox())?.height).toBeGreaterThan(30);
	const officialClock = page.getByRole("timer", {
		name: "Senast registrerad officiell tid",
	});
	const estimatedClock = page.getByRole("timer", {
		name: "Uppskattad matchtid",
	});
	await expect(officialClock).toBeVisible();
	await expect(estimatedClock).toBeVisible();
	await expect(progress).toBeVisible();
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 390, height: 844 },
		{ width: 820, height: 1024 },
		{ width: 900, height: 1024 },
		{ width: 1280, height: 900 },
	]) {
		await page.setViewportSize(viewport);
		await expect(page.locator("#coach-workspace .lineup-panel")).toBeVisible();
		const layout = await card.evaluate((node) => {
			const clock = document.querySelector("#elapsed");
			const estimate = document.querySelector("#coach-elapsed");
			const review = document.querySelector("#review-time");
			const workspace = node.closest("#coach-workspace");
			if (!clock || !estimate || !review || !workspace)
				throw new Error("Missing match workspace");
			const size = (element: Element) =>
				Number.parseFloat(getComputedStyle(element).fontSize);
			return {
				sameWorkspace:
					workspace.contains(clock) && workspace.contains(estimate),
				primaryClock:
					size(clock) > size(estimate) && size(clock) > size(review),
			};
		});
		expect(layout).toEqual({ sameWorkspace: true, primaryClock: true });
		await expectReflow(page);
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(card).toHaveCSS("animation-name", "none");
	await page.emulateMedia({ reducedMotion: "no-preference" });
	const waitingColor = await card.evaluate(
		(node) => getComputedStyle(node).backgroundColor,
	);
	await expect(card).toHaveAttribute("data-review-state", "waiting");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(card).toContainText("Förbered byte");
	await expect(countdown).toHaveText("01:00");
	await expect(card).toHaveAttribute("data-review-state", "soon");
	const soonColor = await card.evaluate(
		(node) => getComputedStyle(node).backgroundColor,
	);
	expect(soonColor).not.toBe(waitingColor);
	const announcement = page.locator("#review-announcement");
	await expect(announcement).toContainText("Förbered byte");
	await expect(card).toHaveCSS("animation-name", "review-prepare-pulse");
	await expect(card).toHaveCSS("animation-iteration-count", "1");
	await expect(card).toHaveCSS("animation-duration", "1.6s");
	await time(page, "02:00");
	await click(page, "Registrera tid");
	await expect(card).toContainText("Dags att kontrollera byte");
	await expect(countdown).toHaveText("00:00");
	await expect(card).toHaveAttribute("data-review-state", "due");
	expect(
		await card.evaluate((node) => getComputedStyle(node).backgroundColor),
	).not.toBe(soonColor);
	await expect(card).toHaveCSS("animation-name", "review-due-pulse");
	await expect(card).toHaveCSS("animation-iteration-count", "1");
	await expect(announcement).toContainText("Dags att kontrollera byte");
	await page.emulateMedia({ reducedMotion: "reduce" });
	await expect(card).toHaveCSS("animation-name", "none");
	await expect(page.locator("#review-pair")).toContainText("Spelare 2");
	await expect(page.locator("#review-pair")).toContainText("Spelare 8");
	const apply = page.getByRole("button", {
		name: "Registrera föreslaget byte",
	});
	await apply.focus();
	await page.evaluate(() =>
		document
			.querySelector("#official-time")
			?.dispatchEvent(new Event("input", { bubbles: true })),
	);
	await expect(apply).toBeFocused();
	await expect(apply).toHaveCSS("background-color", "rgb(35, 70, 109)");
	await expect(page.locator("#review-pair").getByRole("term")).toHaveText([
		"Ut",
		"In",
	]);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await click(page, "Stoppa klockan");
	await expect(countdown).toBeHidden();
	await expect(apply).toBeHidden();
	await expect(card).toContainText("Påminnelsen pausad under stopp.");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("02:00");
	await expect(page.locator("#substitution-count")).toHaveText("0");
});

test("returning to a match does not replay a reminder pulse without a new official checkpoint", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#305 visual-first substitution reminder transition",
	},
}, async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await kickoff(page);
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("2");
	const card = page.locator("#review-reminder");
	const running = () =>
		card.evaluate((node) =>
			node
				.getAnimations()
				.some((animation) => animation.playState === "running"),
		);
	const announcement = page.locator("#review-announcement");
	const returnWithoutAnnouncement = async () => {
		const count = await announcement.evaluate((node) => {
			const observer = new MutationObserver(() => {});
			observer.observe(node, {
				childList: true,
				characterData: true,
				subtree: true,
			});
			const match = document.querySelector<HTMLButtonElement>("#start-tab");
			if (!match) throw new Error("Missing match tab");
			match.click();
			const count = observer.takeRecords().length;
			observer.disconnect();
			return count;
		});
		expect(count).toBe(0);
	};
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(card).toHaveCSS("animation-name", "review-prepare-pulse");
	await show(page, "Matchrapport");
	await returnWithoutAnnouncement();
	expect.soft(await running()).toBe(false);
	await expect(card).toContainText("Förbered byte");
	await time(page, "02:00");
	await click(page, "Registrera tid");
	await expect(card).toHaveCSS("animation-name", "review-due-pulse");
	await page.waitForFunction(
		() =>
			!document
				.querySelector("#review-reminder")
				?.getAnimations()
				.some((animation) => animation.playState === "running"),
	);
	await show(page, "Matchrapport");
	await returnWithoutAnnouncement();
	expect.soft(await running()).toBe(false);
	await expect(card).toContainText("Dags att kontrollera byte");
	await click(page, "Hoppa över förslaget");
	await show(page, "Matchrapport");
	await page.evaluate(() => {
		const official = document.querySelector<HTMLInputElement>("#official-time");
		const observe = document.querySelector<HTMLButtonElement>("#observe");
		if (!official || !observe)
			throw new Error("Missing official clock controls");
		official.value = "03:00";
		official.dispatchEvent(new Event("input", { bubbles: true }));
		observe.click();
	});
	await returnWithoutAnnouncement();
	await expect(card).toContainText("Förbered byte");
	await expect(announcement).toContainText("Förbered byte");
	expect.soft(await running()).toBe(false);
});

test("no bench or partial registered time cannot present an actionable reminder", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#305 visual-first substitution reminder eligibility",
	},
}, async ({ page }) => {
	await setupLineup(page, 7);
	await page.locator("#start").click();
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("2");
	const card = page.locator("#review-reminder");
	await expect(card).toContainText(
		"Ingen rekommendation: inga spelare utanför plan.",
	);
	await expect(page.locator("#review-countdown")).toBeHidden();
	await expect(page.locator("#review-proposal")).toBeHidden();
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await time(page, "00:30");
	await openDisclosure(page, "clock-options");
	await click(page, "Korrigera klockan");
	await expect(card).toContainText("Ingen rekommendation: delvis mätt tid.");
	await expect(page.locator("#review-countdown")).toBeHidden();
	await expect(page.locator("#review-proposal")).toBeHidden();
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("01:00");
	await expect(page.locator("#quality")).toHaveText("Delvis mätt");
});

test("optional reviews use observed time, explicit ignore, manual changes and observed swap facts", async ({
	page,
}) => {
	await kickoff(page);
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toHaveCount(0);
	const pending = page.getByRole("button", {
		name: "Spelare 2 på plan",
		exact: true,
	});
	await pending.click();
	await expect(pending).toHaveAttribute("aria-pressed", "true");
	await click(page, "Aktivera bytespåminnelser");
	await expect(pending).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#selection")).toHaveText("");
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	const interval = page.getByLabel("Kontrollintervall (minuter)");
	await expect(interval).toHaveValue("");
	await interval.selectOption("2");
	const status = page.locator("#review-status");
	await expect(status).toContainText("02:00");
	await time(page, "01:00");
	await expect(status).toContainText("02:00");
	await click(page, "Registrera tid");
	await expect(status).toContainText("01:00");
	await expect(page.locator("#review-pair")).toContainText("Spelare 2");
	await expect(page.locator("#review-pair")).toContainText("Spelare 8");
	await expect(page.locator("#review-reminder")).toHaveAttribute(
		"data-review-state",
		"soon",
	);
	const repeatedAnnouncement = await page
		.locator("#review-announcement")
		.evaluate((node) => {
			const observer = new MutationObserver(() => {});
			observer.observe(node, {
				childList: true,
				characterData: true,
				subtree: true,
			});
			const official =
				document.querySelector<HTMLInputElement>("#official-time");
			if (!official) throw new Error("Missing official clock input");
			for (const value of ["01:01", "01:00"]) {
				official.value = value;
				official.dispatchEvent(new Event("input", { bubbles: true }));
			}
			const count = observer.takeRecords().length;
			observer.disconnect();
			return count;
		});
	expect(repeatedAnnouncement).toBe(0);
	await expect(page.locator("#review-reason")).toHaveText(
		"Mest mätt speltid bland utespelare, minst bland bekräftat tillgängliga utanför plan.",
	);
	const recorded = page.locator("#last-event-pair");
	const confirmation = page.locator("#last-event-announcement");
	await expect(recorded).toBeHidden();
	await click(page, "Hoppa över förslaget");
	await expect(recorded).toBeHidden();
	await expect(confirmation).not.toContainText("Registrerat byte");
	await expect(status).toContainText("02:00");
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toHaveCount(0);
	await time(page, "02:00");
	await click(page, "Registrera tid");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(recorded.locator("dd")).toHaveText(["Spelare 2", "Spelare 8"]);
	await expect(confirmation).toContainText("02:00");
	await expect(status).toContainText("02:00");
	await time(page, "03:00");
	await click(page, "Registrera tid");
	await expect(page.locator("#review-pair")).toContainText("Spelare 3");
	await expect(page.locator("#review-pair")).toContainText("Spelare 2");
	await time(page, "03:01");
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toBeDisabled();
	await click(page, "Registrera tid");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.getByLabel("Bollinnehav").selectOption("own");
	await page.getByLabel("Utträdesordning").selectOption("true");
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await click(page, "Registrera föreslaget byte");
	await expect(recorded.locator("dd")).toHaveText(["Spelare 3", "Spelare 2"]);
	await expect(confirmation).toHaveText(
		"Registrerat byte. Halvlek 1 · 03:01. Ut: Spelare 3. In: Spelare 2. Observerad ordning och bollinnehav stämmer. Bekräftad tillgänglighet vid händelsen.",
	);
	await expect(
		page.getByRole("button", { name: "Spelare 2 på plan", exact: true }),
	).toBeFocused();
	await expect(page.getByTestId("elapsed")).toHaveText("03:01");
	await expect(status).toContainText("02:00");
	await show(page, "Matchrapport");
	const events = page.locator("#events");
	await expect(events.locator("li")).toHaveCount(3);
	await expect(events.locator("li").nth(1)).toContainText("02:00 · 2 ut, 8 in");
	await expect(events.locator("li").nth(2)).toContainText("03:01 · 3 ut, 2 in");
	await expect(events.locator("li").nth(1)).toContainText("Ej bedömt");
	await expect(events.locator("li").nth(2)).toContainText(
		"Observerad ordning och bollinnehav stämmer",
	);
	await show(page, "Match");
	await click(page, "Avaktivera bytespåminnelser");
	await time(page, "04:30");
	await click(page, "Registrera tid");
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toHaveCount(0);
	await expect(page.getByTestId("elapsed")).toHaveText("04:30");
});

test("report summaries describe actual measured play and narrow observed substitution evidence", async ({
	page,
}) => {
	await show(page, "Matchrapport");
	await expect(page.locator("#report-phase")).toHaveText(
		"Bekräfta matchprofil och trupp",
	);
	await expect(page.locator("#players-with-time")).toHaveText("—");
	await expect(page.locator("#nominal-time")).toHaveText("—");
	await expect(page.locator("#participation tr")).toHaveCount(0);
	await setupLineup(page);
	await show(page, "Matchrapport");
	await expect(page.locator("#report-phase")).toHaveText("Ej startad");
	await expect(page.locator("#quality")).toHaveText("Ingen mätt tid");
	await expect(page.locator("#spread")).toHaveText("—");
	await expect(page.locator("#nominal-time")).toHaveText("40:00");
	await expect(page.locator("#players-with-time")).toHaveText("0/8");
	await expect(page.locator("#participation tr")).toHaveCount(8);
	await expect(page.locator("#substitution-count")).toHaveText("0");
	await show(page, "Planera");
	await page.locator("#start").click();
	await time(page, "00:30");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.getByLabel("Bollinnehav").selectOption("own");
	await page.getByLabel("Utträdesordning").selectOption("true");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await time(page, "00:50");
	await click(page, "Spelare 3 på plan");
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await show(page, "Matchrapport");
	await expect(page.locator("#report-phase")).toHaveText("Pågående match");
	await expect(page.getByTestId("measured")).toHaveText("00:50");
	await expect(page.locator("#players-with-time")).toHaveText("8/8");
	await expect(page.locator("#spread")).toHaveText("00:30");
	await expect(page.locator("#substitution-count")).toHaveText("2");
	await expect(page.locator("#rule-matched-count")).toHaveText("1");
	await expect(page.locator("#unassessed-count")).toHaveText("1");
	await expect(page.locator("#deviation-count")).toHaveText("0");
	await expect(page.locator("#exception-count")).toHaveText("0");
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await show(page, "Match");
	await time(page, "00:40");
	await openDisclosure(page, "clock-options");
	await click(page, "Korrigera klockan");
	await show(page, "Matchrapport");
	await expect(page.locator("#quality")).toHaveText("Delvis mätt");
	await expect(page.getByTestId("measured")).toHaveText("00:50");
	await expect(page.locator("#spread")).toHaveText("00:30");
	await expect(page.locator("#substitution-count")).toHaveText("2");
});

test("optional estimated countdown warns without recording official time or suggesting a swap", async ({
	page,
}) => {
	await page.clock.install();
	await setupLineup(page, 9);
	await click(page, "Aktivera anfallsplan");
	await click(page, "Spelare 2 V6 planerad uppställning");
	await click(page, "Spelare 3 M6 planerad uppställning");
	await page.locator("#plan-apply").click();
	await page.locator("#start").click();
	await expect(
		page.getByRole("button", { name: "Uppskattad nedräkning" }),
	).toHaveCount(0);
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("3");
	const toggle = page.getByRole("button", { name: "Uppskattad nedräkning" });
	const estimate = page.locator("#estimate-clock");
	const warning = page.locator("#estimate-warning");
	const coach = page.locator("#coach-elapsed");
	const displayedSeconds = async (locator: Locator) => {
		const value = (await locator.innerText()).match(/(\d{2}):(\d{2})/);
		if (!value) throw new Error("Missing displayed match time");
		return Number(value[1]) * 60 + Number(value[2]);
	};
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(estimate).toBeHidden();
	await toggle.click();
	await expect(estimate).toContainText("Registrera officiell tid");
	await page.clock.fastForward(121_000);
	await expect(warning).toBeHidden();
	await click(page, "Registrera tid");
	await expect(estimate).toContainText("≈");
	await page.clock.fastForward(10_000);
	const coachBefore = await displayedSeconds(coach);
	const estimateBefore = await displayedSeconds(estimate);
	expect(coachBefore).toBeGreaterThanOrEqual(10);
	expect(estimateBefore).toBeLessThanOrEqual(170);
	await click(page, "Spelare 9 Tillgänglig utanför plan");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Ej tillgänglig");
	expect(await displayedSeconds(coach)).toBeGreaterThanOrEqual(coachBefore);
	expect(await displayedSeconds(estimate)).toBeLessThanOrEqual(estimateBefore);
	await expect(page.locator("#last-event-announcement")).toBeEmpty();
	await expect(page.locator("#review-reminder")).toHaveAttribute(
		"data-review-state",
		"waiting",
	);
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 3");
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await page.clock.fastForward(111_000);
	await expect(warning).toHaveText(
		"Kontrollera officiell tid – kontrollen kan närma sig.",
	);
	await expect(warning).toBeVisible();
	await expect(page.locator("#review-reminder")).toHaveAttribute(
		"data-review-state",
		"waiting",
	);
	await expect(page.locator("#review-time")).toHaveText("03:00");
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toHaveCount(0);
	await expect(page.getByLabel("Aktuell officiell tid (mm:ss)")).toHaveValue(
		"00:00",
	);
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await expect(page.locator("#events li")).toHaveCount(2);
	await expect(page.locator("#tactical-count")).toHaveText("1");
	await show(page, "Match");
	await expect(estimate).toContainText("Registrera officiell tid");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(estimate).toContainText("≈");
	await page.evaluate(() =>
		document.dispatchEvent(new Event("visibilitychange")),
	);
	await expect(estimate).toContainText("Registrera officiell tid");
	await click(page, "Registrera tid");
	await expect(estimate).toContainText("≈");
	await click(page, "Stoppa klockan");
	await expect(estimate).toHaveText("Uppskattningen är pausad.");
	await page.clock.fastForward(121_000);
	await expect(warning).toBeHidden();
	await click(page, "Återuppta klockan");
	await expect(estimate).toContainText("≈");
	await openDisclosure(page, "clock-options");
	await click(page, "Utbildningstimeout observerad");
	await expect(estimate).toHaveText("Uppskattningen är pausad.");
	await click(page, "Återuppta klockan");
	await page.clock.fastForward(61_000);
	await expect(warning).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("01:00");
	await time(page, "02:00");
	await click(page, "Registrera tid");
	await expect(warning).toBeHidden();
	await expect(
		page.getByRole("button", { name: "Registrera föreslaget byte" }),
	).toBeEnabled();
	await expect(page.locator("#review-pair")).toContainText("Spelare 2");
	await expect(page.locator("#review-pair")).toContainText("Spelare 8");
	await click(page, "Hoppa över förslaget");
	await expect(estimate).toContainText("Registrera officiell tid");
	await click(page, "Registrera tid");
	await expect(estimate).toContainText("≈");
	await page.clock.fastForward(5_000);
	const beforeInactive = await displayedSeconds(coach);
	expect(beforeInactive).toBeGreaterThanOrEqual(125);
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Ej tillgänglig");
	await expect(page.locator("#review-message")).toContainText(
		"ingen bekräftat tillgänglig",
	);
	await expect(estimate).toHaveText("Uppskattningen är pausad.");
	expect(await displayedSeconds(coach)).toBeGreaterThanOrEqual(beforeInactive);
	await expect(
		page.getByRole("button", {
			name: "Spelare 8 Ej tillgänglig utanför plan",
			exact: true,
		}),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 8: Ej tillgänglig",
	);
	await expect(page.locator("#availability-available")).toBeEnabled();
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Tillgänglig");
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 8: Tillgänglig",
	);
	await expect(estimate).toContainText("Registrera officiell tid");
	await click(page, "Registrera tid");
	await expect(estimate).toContainText("≈");
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	await expect(estimate).toHaveText("Uppskattningen är pausad.");
	await page.locator("#start").click();
	await expect(estimate).toContainText("≈");
	await time(page, "00:01");
	await openDisclosure(page, "clock-options");
	await click(page, "Korrigera klockan");
	await expect(estimate).toHaveText("Uppskattningen är pausad.");
	await toggle.click();
	await expect(estimate).toBeHidden();
});

test("live clock distinguishes estimated and official time and shows relevant match controls", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await setupLineup(page);
	const start = page.locator("#start");
	const observe = page.locator("#observe");
	const stop = page.locator("#stop");
	const resume = page.locator("#resume");
	const end = page.locator("#end");
	const report = page.locator("#clock-report");
	const official = page.getByLabel("Aktuell officiell tid (mm:ss)");
	const progress = page.getByRole("progressbar", {
		name: "Registrerad tid i halvleken",
	});
	const clock = page.getByRole("timer", {
		name: "Senast registrerad officiell tid",
	});
	await expect(start).toHaveText("Starta matchen");
	await expect(start).toBeEnabled();
	await show(page, "Match");
	await expect(observe).toBeHidden();
	await expect(stop).toBeHidden();
	await expect(resume).toBeHidden();
	await expect(end).toBeHidden();
	await expect(report).toBeHidden();
	await expect(official).toBeHidden();
	await expect(clock).toHaveText("00:00");
	await expect(progress).toHaveAttribute("value", "0");
	await expect(progress).toHaveAttribute("max", "1200");
	const clockSize = await clock.evaluate((node) =>
		Number.parseFloat(getComputedStyle(node).fontSize),
	);
	const estimatedSize = await page
		.getByRole("timer", { name: "Uppskattad matchtid" })
		.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
	const remainingSize = await page
		.getByTestId("remaining")
		.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
	expect(clockSize).toBeGreaterThan(remainingSize);
	expect(clockSize).toBeGreaterThan(estimatedSize);
	await show(page, "Planera");
	await start.click();
	await expect(start).toBeHidden();
	await expect(official).toBeFocused();
	await expect(observe).toBeVisible();
	await expect(stop).toBeVisible();
	await expect(end).toBeVisible();
	await expect(resume).toBeHidden();
	await time(page, "01:00");
	await observe.click();
	await expect(clock).toHaveText("01:00");
	await expect(progress).toHaveAttribute("value", "60");
	await stop.click();
	await expect(resume).toBeFocused();
	await expect(observe).toBeHidden();
	await expect(stop).toBeHidden();
	await expect(clock).toHaveText("01:00");
	await resume.click();
	await expect(official).toBeFocused();
	await time(page, "20:00");
	await end.click();
	await expect(start).toBeVisible();
	await expect(start).toHaveText("Starta nästa halvlek");
	await expect(progress).toHaveAttribute("value", "1200");
	await start.click();
	await expect(clock).toHaveText("00:00");
	await expect(progress).toHaveAttribute("value", "0");
	await time(page, "20:00");
	await end.click();
	await expect(start).toBeHidden();
	await expect(report).toBeVisible();
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 844, height: 390 },
		{ width: 820, height: 1024 },
	]) {
		await page.setViewportSize(viewport);
		await expectReflow(page);
		const size = await report.boundingBox();
		expect(size?.height).toBeGreaterThanOrEqual(48);
		expect(size?.width).toBeGreaterThanOrEqual(48);
	}
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await report.click();
	await expect(
		page.getByRole("tabpanel", { name: "Matchrapport" }),
	).toBeVisible();
	await expect(page.locator("#report-view-title")).toBeFocused();
});

test("running coach clock never silently records time and needs synchronization after interruption", async ({
	page,
}) => {
	await page.clock.install();
	await page.setViewportSize({ width: 320, height: 640 });
	await kickoff(page);
	const estimate = page.getByRole("timer", { name: "Uppskattad matchtid" });
	const observed = page.getByRole("timer", {
		name: "Senast registrerad officiell tid",
	});
	await page.clock.fastForward(5000);
	await expect(estimate).toHaveText("00:05");
	await expect(observed).toHaveText("00:00");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await page.clock.fastForward(2000);
	await show(page, "Match");
	await expect(estimate).toHaveText("00:07");
	await time(page, "00:07");
	await click(page, "Registrera tid");
	await page.clock.fastForward(2000);
	await expect(estimate).toHaveText("00:09");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(estimate).toHaveText("00:09");
	await expect(observed).toHaveText("00:07");
	await time(page, "00:09");
	await click(page, "Stoppa klockan");
	await page.clock.fastForward(10000);
	await expect(estimate).toHaveText("00:09");
	await click(page, "Återuppta klockan");
	await page.clock.fastForward(3000);
	await expect(estimate).toHaveText("00:12");
	await page.evaluate(() =>
		document.dispatchEvent(new Event("visibilitychange")),
	);
	await expect(estimate).toHaveText("—");
	await expect(page.getByText("Synka med tidtagaren.")).toBeVisible();
	await page.clock.fastForward(5000);
	await expect(estimate).toHaveText("—");
	await time(page, "00:15");
	await click(page, "Registrera tid");
	await expect(observed).toHaveText("00:15");
	await page.clock.fastForward(2000);
	await expect(estimate).toHaveText("00:17");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:15");
	await show(page, "Match");
	await time(page, "19:59");
	await click(page, "Registrera tid");
	await page.clock.fastForward(5000);
	await expect(estimate).toHaveText("20:00");
	await expect(observed).toHaveText("19:59");
	await expect(page.getByText("Kontrollera slutsignalen.")).toBeVisible();
	await expect(page.locator("#end")).toBeVisible();
	await page.clock.resume();
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("visible outgoing and incoming choices preserve coach control and actual substitution feedback", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#305 recorded substitution confirmation",
	},
}, async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await kickoff(page);
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("2");
	await time(page, "01:00");
	await click(page, "Registrera tid");
	await expect(page.locator("#review-outgoing")).toHaveText("Spelare 2");
	await expect(page.locator("#review-incoming")).toHaveText("Spelare 8");
	await expect(page.locator("#review-announcement")).toContainText(
		"Ut: Spelare 2. In: Spelare 8.",
	);
	const player = page.getByRole("button", {
		name: "Spelare 2 på plan",
		exact: true,
	});
	await player.click();
	await expect(player).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#selection")).toContainText("Ut: Spelare 2");
	const incoming = page.getByRole("button", {
		name: "Spelare 8 Tillgänglig utanför plan",
		exact: true,
	});
	await expect(incoming).toHaveAttribute("data-incoming-choice", "true");
	await click(page, "Avbryt val");
	await expect(player).toBeFocused();
	await expect(player).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#cancel-selection")).toBeHidden();
	await show(page, "Matchrapport");
	await expect(page.locator("#events li")).toHaveCount(1);
	await show(page, "Match");
	const recorded = page.locator("#last-event");
	const pair = page.locator("#last-event-pair");
	const confirmation = page.locator("#last-event-announcement");
	await expect(pair).toBeHidden();
	await time(page, "99:00");
	await player.click();
	await incoming.click();
	await expect(page.locator("#official-time")).toHaveAttribute(
		"aria-invalid",
		"true",
	);
	await expect(pair).toBeHidden();
	await expect(confirmation).not.toContainText("Registrerat byte");
	await time(page, "01:10");
	await incoming.click();
	await expect(page.getByTestId("elapsed")).toHaveText("01:10");
	await expect(
		page.getByRole("button", { name: "Spelare 8 på plan", exact: true }),
	).toBeVisible();
	await expect(recorded).toContainText(
		"Senaste enskilda byte · Halvlek 1 · 01:10",
	);
	await expect(pair).toBeVisible();
	await expect(pair.locator("dt")).toHaveText(["Ut", "In"]);
	await expect(pair.locator("dd")).toHaveText(["Spelare 2", "Spelare 8"]);
	await expect(recorded).toContainText("Ej bedömt");
	await expect(confirmation).toHaveText(
		"Registrerat byte. Halvlek 1 · 01:10. Ut: Spelare 2. In: Spelare 8. Ej bedömt. Bekräftad tillgänglighet vid händelsen.",
	);
	await expect(recorded).toHaveCSS("animation-name", "none");
	await expect(
		page.getByRole("button", { name: "Spelare 8 på plan", exact: true }),
	).toBeFocused();
	const position = await recorded.evaluate((node) => {
		const court = document.querySelector("#court-surface");
		if (!court) throw new Error("Missing court");
		return (
			node.getBoundingClientRect().bottom <= court.getBoundingClientRect().top
		);
	});
	expect(position).toBe(true);
	await time(page, "01:30");
	const repeated = await confirmation.evaluate((node) => {
		const observer = new MutationObserver(() => {});
		observer.observe(node, {
			childList: true,
			characterData: true,
			subtree: true,
		});
		const button = document.querySelector<HTMLButtonElement>("#observe");
		if (!button || button.disabled)
			throw new Error("Official observation unavailable");
		button.click();
		const count = observer.takeRecords().length;
		observer.disconnect();
		return count;
	});
	expect(repeated).toBe(0);
	await expect(page.getByTestId("elapsed")).toHaveText("01:30");
	await expect(recorded).toContainText("Halvlek 1 · 01:10");
	await expect(pair.locator("dd")).toHaveText(["Spelare 2", "Spelare 8"]);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await show(page, "Matchrapport");
	await expect(page.locator("#events li")).toHaveCount(2);
	await expect(page.locator("#events li").last()).toContainText(
		"01:10 · 2 ut, 8 in",
	);
	await expect(page.getByTestId("measured")).toHaveText("01:30");
	const row = (id: number) =>
		page.getByRole("row").filter({
			has: page.getByRole("rowheader", { name: `Spelare ${id}`, exact: true }),
		});
	await expect(row(2).getByRole("cell")).toHaveText([
		"01:10",
		"Tillgänglig utanför plan: 00:20 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00",
		"00:00",
	]);
	await expect(row(8).getByRole("cell")).toHaveText([
		"00:20",
		"Tillgänglig utanför plan: 01:10 Inte anlänt: 00:00 Ej tillgänglig: 00:00 Okänd tillgänglighet: 00:00",
		"00:00",
	]);
	await show(page, "Match");
	await expect(confirmation).toBeEmpty();
	await expect(pair.locator("dd")).toHaveText(["Spelare 2", "Spelare 8"]);
});

test("Rules distinguish proposed and confirmed match rules without changing recorded facts", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/403 (applicable rules and recorded facts)",
	},
}, async ({ page }) => {
	const rulesPanel = page.getByRole("tabpanel", { name: "Regler och råd" });
	await show(page, "Regler och råd");
	await expect(rulesPanel).toBeVisible();
	await expect(rulesPanel.locator("#rules-profiles")).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U11",
	);
	await expect(rulesPanel.locator("#rules-profiles")).toBeVisible();
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"Utbildningstimeout omkring 10:00",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"1–2 minuter",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"visas inte i hallen",
	);
	await expect(
		rulesPanel.getByRole("link", { name: /Resultatrapportering/ }),
	).toHaveAttribute(
		"href",
		"https://svenskhandboll.se/hf-syd/tavling/bestammelser/matchprotokoll-och-resultatrapportering-spelad-match",
	);
	await show(page, "Planera");
	await setupLineup(page);
	await show(page, "Regler och råd");
	await expect(rulesPanel.locator("#rules-profiles")).toContainText(
		"HF Syd U11",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"2 × 20 minuter",
	);
	await expect(
		rulesPanel.locator("#rules-profiles section").first(),
	).toContainText("lika mycket speltid");
	await openRosterSettings(page);
	await page
		.getByLabel("Matchprofil")
		.selectOption("handball.hf-syd-u12-2026-27.v1");
	await show(page, "Regler och råd");
	await expect(rulesPanel.locator("#rules-profiles")).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U12",
	);
	await expect(rulesPanel.locator("#rules-profiles")).toContainText(
		"Bekräftad matchprofil: HF Syd U11",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"2 × 25 minuter",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").last()).toContainText(
		"2 × 20 minuter",
	);
	await setupLineup(page);
	await show(page, "Regler och råd");
	await expect(rulesPanel.locator("#rules-profiles")).toContainText(
		"HF Syd U12",
	);
	await expect(rulesPanel.locator("#rules-profiles ul").first()).toContainText(
		"2 × 25 minuter",
	);
	await expect(
		rulesPanel.locator("#rules-profiles section").first(),
	).toContainText("flera olika positioner");
	const links = rulesPanel.getByRole("link");
	await expect(links).toHaveCount(8);
	for (const link of await links.all()) {
		await expect(link).toHaveAttribute("href", /^https:\/\//);
		await expect(link).toHaveAttribute("target", "_blank");
		await expect(link).toHaveAttribute("rel", "noopener noreferrer");
	}
	for (const viewport of [
		{ width: 320, height: 760 },
		{ width: 768, height: 1024 },
		{ width: 1440, height: 900 },
	]) {
		await page.setViewportSize(viewport);
		await expectReflow(page);
	}
	await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
		[],
	);
	await show(page, "Planera");
	await page.locator("#start").click();
	await time(page, "00:30");
	await click(page, "Registrera tid");
	await show(page, "Matchrapport");
	const eventsBefore = await page.locator("#events").innerText();
	await show(page, "Regler och råd");
	await show(page, "Om");
	await show(page, "Match");
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	await expect(page.getByLabel("Målvakt", { exact: true })).toHaveValue("1");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:30");
	expect(await page.locator("#events").innerText()).toBe(eventsBefore);
});

test("older profile permits an empty goal and separates observed exit order from unassessed stops", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#405 U15/U16 exact older profile",
	},
}, async ({ page, context }) => {
	const { origin, previewA } = await canonicalHandballFixture(context);
	await page.goto(origin + previewA);
	const profile = page.getByLabel("Matchprofil", { exact: true });
	await profile.selectOption({ label: "U15" });
	await expect(page.locator("#draft-guidance")).toHaveText(
		"Byten enligt seniorregler · Lagtimeout",
	);
	await expect(page.locator("#draft-format")).toHaveText(
		"7 mot 7 · 2 × 25 minuter",
	);
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U15",
	);
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"Ingen utbildningstimeout",
	);
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"Byte kräver inte eget bollinnehav",
	);
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"matchstart utan målvakt är ej bedömd",
	);
	await expect(page.locator("#rules-profiles section").first()).toContainText(
		"minst två i både anfall och försvar",
	);
	await openRosterSettings(page);
	await profile.selectOption({ label: "U16" });
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U16",
	);
	await expect(page.locator("#rules-profiles section").first()).toContainText(
		"individuella utvecklingsmål",
	);
	await setupLineup(page);
	await page.locator("#plan-empty-keeper").click();
	await click(page, "Aktivera anfallsplan");
	await page.locator("#plan-apply").click();
	await expect(page.locator("#court-players button")).toHaveCount(6);
	await expect(
		page
			.locator("#unassigned-players")
			.getByRole("button", { name: "Spelare 7 planerad uppställning" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Föreslå positioner" }),
	).toBeDisabled();
	await expect(page.locator("#start")).toBeEnabled();
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"Lagtimeout: högst 2 per lag och match, 1 per halvlek",
	);
	await expect(page.locator("#rules-profiles ul").first()).not.toContainText(
		"Utbildningstimeout",
	);
	await expect(page.locator("#rules-profiles section").first()).toContainText(
		"individuella utvecklingsmål",
	);
	await show(page, "Planera");
	await page.locator("#start").click();
	await time(page, "00:30");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await expect(page.getByLabel("Bollinnehav")).toBeHidden();
	await expect(page.getByLabel("Observerat undantag av domare")).toBeHidden();
	await page.getByLabel("Utträdesordning").selectOption("true");
	await click(page, "Spelare 1 V6 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(page.locator("#last-event")).toContainText(
		"Observerad utträdesordning stämmer",
	);
	await openDisclosure(page, "clock-options");
	await expect(page.locator("#education")).toBeHidden();
	await time(page, "12:30");
	await click(page, "Stoppa klockan");
	await expect(page.locator("#education-tip")).toBeHidden();
	await page.getByLabel("Utträdesordning").selectOption("true");
	await click(page, "Spelare 2 M6 på plan");
	await click(page, "Spelare 1 Tillgänglig utanför plan");
	await expect(page.locator("#last-event")).toContainText("Ej bedömt");
	await click(page, "Återuppta klockan");
	await time(page, "25:00");
	await click(page, "Avsluta halvlek");
	await click(page, "Spelare 3 H6 på plan");
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await expect(page.locator("#last-event")).toContainText("Ej bedömt");
	await show(page, "Planera");
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	await page.reload();
	await expect(profile).toHaveValue("");
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-resume").click();
	await expect(profile).toHaveValue("handball.hf-syd-u16-2026-27.v1");
	await expect(page.locator("#last-event")).toContainText("Halvlek 1 · 25:00");
	await expect(page.locator("#last-event-pair dd")).toHaveText([
		"Spelare 3",
		"Spelare 2",
	]);
	await expect(page.locator("#last-event-announcement")).toBeEmpty();
	await expect(page.locator("#last-event")).toHaveCSS("animation-name", "none");
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText(
		"Bekräftad matchprofil: HF Syd U16",
	);
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"Ingen utbildningstimeout",
	);
	await show(page, "Match");
	await expect(page.locator("#recovery-sync")).toBeVisible();
	await expect(
		page.locator('#recovery-clock option[value="education-timeout"]'),
	).toHaveCount(0);
	await page.locator("#recovery-half").selectOption("1");
	await page.locator("#recovery-phase").selectOption("half-pause");
	await page.locator("#recovery-clock").selectOption("stopped");
	await page.locator("#recovery-time").fill("25:00");
	for (const id of [1, 2, 4, 5, 6, 7, 8])
		await page.locator(`#recovery-lineup input[value="${id}"]`).check();
	await page.locator("#recovery-keeper").selectOption("empty");
	await page.locator("#recovery-confirm-lineup").check();
	await page.locator("#recovery-sync-apply").click();
	await expect(page.locator("#recovery-sync")).toBeHidden();
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await time(page, "25:00");
	await click(page, "Avsluta halvlek");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("50:00");
	await expect(page.locator("#rule-matched-count")).toHaveText("1");
	await expect(page.locator("#unassessed-count")).toHaveText("2");
	await expect(page.locator("#exception-result")).toBeHidden();
	await expect(page.locator("#education-result")).toBeHidden();
	await expect(page.locator("#report-team-timeout")).toContainText(
		"Lagtimeout mäts inte i appen.",
	);
	await expectReflow(page);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await click(page, "Öppna lokal historik");
	await click(page, "Skapa arkivlag");
	await page
		.getByLabel("Lag", { exact: true })
		.selectOption({ label: "Lag 1" });
	await click(page, "Skapa säsong");
	await page
		.getByLabel("Säsong", { exact: true })
		.selectOption({ label: "Säsong 1" });
	await page
		.getByLabel("Ny arkivprofil", { exact: true })
		.selectOption({ label: "HF Syd U16 · 2026-27" });
	await click(page, "Lägg till profil");
	await page
		.getByLabel("Arkivprofil", { exact: true })
		.selectOption({ label: "HF Syd U16 · 2026-27" });
	await page.getByLabel("Matchdatum").fill("2026-12-29");
	await page.getByLabel("Mätdata").selectOption("observed");
	await click(page, "Spara avslutad match");
	await page.getByRole("tab", { name: "Statistik", exact: true }).click();
	const stats = page.locator("#statistics-panel");
	for (const value of [
		"Registrerad matchtid: 50:00",
		"Speltid: 350:00 · Mätt tid utanför plan: 50:00 (tillgänglighet ej bedömd)",
		"Målvaktstid: 00:00 · Okänd målvaktstid: 00:00",
		"Observerad utträdesordning stämmer: 1",
		"Avvikelser (utträdesordning): 0 · Ej bedömda byten: 2",
	])
		await expect(stats.getByText(value, { exact: true })).toBeVisible();
	await expect(stats).not.toContainText("Officiella undantag");
	await expect(stats).not.toContainText("utbildningstimeout");
	await expect(stats).toContainText("Lagtimeout mäts inte i appen.");
});

test("fresh match requires an explicit profile before showing profile rules", async ({
	page,
}) => {
	await page.reload();
	const profile = page.getByLabel("Matchprofil", { exact: true });
	await expect(profile).toHaveValue("");
	await expect(page.locator("#count")).toHaveValue("");
	await expect(page.locator("#confirm-roster")).toBeDisabled();
	await expect(page.locator("#profile-summary")).toBeHidden();
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText(
		"Välj matchprofil under Planera",
	);
	await expect(page.locator("#rules-profiles section")).toHaveCount(0);
	await expect(page.locator("#rules-general")).toContainText("barn");
	await show(page, "Om");
	await expect(page.getByRole("tabpanel", { name: "Om" })).toContainText(
		"Version",
	);
	await expect(page.getByRole("tabpanel", { name: "Om" })).not.toContainText(
		"Utbildningstimeout",
	);
	await show(page, "Planera");
	await expect(page.getByLabel("Matchprofil", { exact: true })).toBeVisible();
	await expect(page.locator("#start")).toBeDisabled();
	await openRosterSettings(page);
	await profile.selectOption({ label: "U16" });
	await expect(page.locator("#confirm-roster")).toBeEnabled();
	await page.locator("#profile-guidance summary").click();
	await expect(page.getByRole("tab", { name: "Planera" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	const inline = page.locator("#start-guidance");
	await expect(inline).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U16",
	);
	const inlineRules = await inline.locator("ul").innerText();
	await show(page, "Regler och råd");
	expect(await page.locator("#rules-profiles ul").innerText()).toBe(
		inlineRules,
	);
	await expect(page.locator("#rules-profiles")).toContainText(
		"Vald matchprofil (ej bekräftad): HF Syd U16",
	);
	await expect(page.locator("#rules-profiles ul").first()).toContainText(
		"2 × 25 minuter",
	);
	await openRosterSettings(page);
	await click(page, "Skapa lag");
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText(
		"Bekräftad matchprofil: HF Syd U16",
	);
});

test("U17 and two-year U19 retain scoped rules, full official time, observations and archive identity", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#405 U17/U19 exact youth series profiles",
	},
}, async ({ page, context }) => {
	const { origin, previewA } = await canonicalHandballFixture(context);
	await page.goto(origin + previewA);
	const profile = page.getByLabel("Matchprofil", { exact: true });
	await expect(profile).toHaveValue("");
	await profile.selectOption({ label: "U17" });
	await expect(page.locator("#draft-format")).toHaveText(
		"7 mot 7 · 2 × 30 minuter",
	);
	await show(page, "Regler och råd");
	await expect(page.locator("#rules-profiles")).toContainText("HF Syd U17");
	await openRosterSettings(page);
	await profile.selectOption({ label: "U19 (tvåårig klass)" });
	await show(page, "Regler och råd");
	const rules = page.locator("#rules-profiles");
	await expect(rules).toContainText("HF Syd U19 (tvåårig klass)");
	await expect(rules).toContainText("högst 3 per lag och match, 2 per halvlek");
	await expect(rules).toContainText("högst 1 under de sista 5 minuterna");
	await expect(rules).toContainText("Ingen lagtimeout i förlängning");
	await expect(rules).toContainText("individuella utvecklingsmål");
	await setupLineup(page);
	await page.locator("#plan-empty-keeper").click();
	await page.locator("#plan-apply").click();
	await page.locator("#start").click();
	await time(page, "00:30");
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await expect(page.getByLabel("Bollinnehav")).toBeHidden();
	await page.getByLabel("Utträdesordning").selectOption("true");
	await click(page, "Spelare 7 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(page.locator("#last-event")).toContainText(
		"Observerad utträdesordning stämmer",
	);
	await time(page, "30:00");
	await click(page, "Avsluta halvlek");
	await show(page, "Planera");
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	await page.reload();
	await expect(profile).toHaveValue("");
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-resume").click();
	await expect(profile).toHaveValue("handball.hf-syd-u19-2026-27.v1");
	await show(page, "Match");
	await expect(page.locator("#recovery-sync")).toBeVisible();
	await page.locator("#recovery-half").selectOption("1");
	await page.locator("#recovery-phase").selectOption("half-pause");
	await page.locator("#recovery-clock").selectOption("stopped");
	await page.locator("#recovery-time").fill("30:00");
	for (const id of [1, 2, 3, 4, 5, 6, 8])
		await page.locator(`#recovery-lineup input[value="${id}"]`).check();
	await page.locator("#recovery-keeper").selectOption("empty");
	await page.locator("#recovery-confirm-lineup").check();
	await page.locator("#recovery-sync-apply").click();
	await expect(page.locator("#recovery-sync")).toBeHidden();
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await time(page, "30:00");
	await click(page, "Avsluta halvlek");
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("60:00");
	await expect(page.locator("#rule-matched-count")).toHaveText("1");
	await expect(page.locator("#education-result")).toBeHidden();
	await expect(page.locator("#report-team-timeout")).toContainText(
		"Lagtimeout mäts inte i appen.",
	);
	await expectReflow(page);
	await page.getByRole("tab", { name: "Data", exact: true }).click();
	await click(page, "Öppna lokal historik");
	await click(page, "Skapa arkivlag");
	await page
		.getByLabel("Lag", { exact: true })
		.selectOption({ label: "Lag 1" });
	await click(page, "Skapa säsong");
	await page
		.getByLabel("Säsong", { exact: true })
		.selectOption({ label: "Säsong 1" });
	await page
		.getByLabel("Ny arkivprofil", { exact: true })
		.selectOption({ label: "HF Syd U19 · 2026-27" });
	await click(page, "Lägg till profil");
	await page
		.getByLabel("Arkivprofil", { exact: true })
		.selectOption({ label: "HF Syd U19 · 2026-27" });
	await page.getByLabel("Matchdatum").fill("2026-12-29");
	await page.getByLabel("Mätdata").selectOption("observed");
	await click(page, "Spara avslutad match");
	await page.getByRole("tab", { name: "Statistik", exact: true }).click();
	const stats = page.locator("#statistics-panel");
	await expect(
		stats.getByText("Registrerad matchtid: 60:00", { exact: true }),
	).toBeVisible();
	await expect(
		stats.getByText(
			"Speltid: 420:00 · Mätt tid utanför plan: 60:00 (tillgänglighet ej bedömd)",
			{ exact: true },
		),
	).toBeVisible();
	await expect(stats).toContainText("Lagtimeout mäts inte i appen.");
	await expectReflow(page);
});

test("accepted attack edits and a correction remain separate from observed match facts", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#426 H1 accepted plan audit",
	},
}, async ({ page }) => {
	await setupLineup(page);
	await click(page, "Aktivera anfallsplan");
	await page.locator("#plan-apply").click();
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-count")).toHaveText("0");
	await show(page, "Planera");
	await click(page, "Spelare 2 V6 planerad uppställning");
	await click(page, "Avbryt val");
	await click(page, "Spelare 2 V6 planerad uppställning");
	await click(page, "Spelare 3 M6 planerad uppställning");
	await page.locator("#plan-apply").click();
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-count")).toHaveText("1");
	await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
	await show(page, "Planera");
	await openDisclosure(page, "attack-options");
	await page.getByLabel("Spelare för anfallsroll").selectOption("3");
	await page.getByLabel("Anfallsroll", { exact: true }).selectOption("V6");
	await click(page, "Tilldela roll");
	await page.locator("#tactical-reverse").click();
	await expect(page.locator("#tactical-reverse")).toBeDisabled();
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 2");
	await page.getByLabel("Spelare för anfallsroll").selectOption("2");
	await page.getByLabel("Anfallsroll", { exact: true }).selectOption("M6");
	await click(page, "Byt positioner");
	await page.locator("#plan-apply").click();
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 3");
	await page.locator("#tactical-reverse").click();
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 2");
	await page.locator("#start").click();
	await time(page, "00:30");
	await page.locator("#observe").click();
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.locator("#possession").selectOption("own");
	await page.locator("#exit-order").selectOption("true");
	await click(page, "Spelare 2 V6 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 8");
	await click(page, "Avaktivera och rensa anfallsplan");
	await show(page, "Matchrapport");
	await expect(page.locator("#tactical-count")).toHaveText("4");
	await expect(page.locator("#tactical-revisions li")).toHaveCount(4);
	await expect(page.locator("#tactical-revisions li").last()).toContainText(
		"Korrigerar ändring 3",
	);
	await expect(page.locator("#substitution-count")).toHaveText("1");
	await expect(page.locator("#measured")).toHaveText("00:30");
});

test("late arrival and withdrawal affect confirmed eligibility without inventing play", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 observed availability, actual time and measured report",
	},
}, async ({ page }) => {
	await openRosterSettings(page);
	await page.getByLabel("Antal spelare").fill("9");
	await click(page, "Skapa lag");
	const availability = page.getByRole("region", {
		name: "Observerad tillgänglighet",
	});
	const selector = page.getByLabel("Spelare för tillgänglighet");
	const shortcut = page.getByRole("button", { name: "Ändra tillgänglighet" });
	await expect(page.locator("#court-surface")).toBeVisible();
	await expect(
		page.getByRole("region", { name: "Spelaråtgärder" }),
	).toBeVisible();
	await expect(availability).toHaveCount(0);
	await expect(selector).toBeHidden();
	await expect(shortcut).toBeHidden();
	await selectRosterPlayer(page, 8);
	await expect(availability).toBeVisible();
	await observeReadyAvailability(page, 8, "expected");
	await expect(page.locator("#availability-current")).toContainText(
		"Inte anlänt",
	);
	await expect(page.locator("#plan-participation")).toHaveValue("unknown");
	await observeReadyAvailability(page, 9, "unavailable");
	await expect(page.locator("#availability-current")).toContainText(
		"Ej tillgänglig",
	);
	await planCurrentRoster(page);
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await expect(page.locator("#substitution-count")).toHaveText("0");
	await show(page, "Planera");
	await expect(
		page.locator('#bench button[data-player-id="8"]'),
	).toHaveAccessibleName(
		"Spelare 8 Tillgänglig Observerat: Inte anlänt planerad bänk",
	);
	await expect(
		page.locator('#bench button[data-player-id="9"]'),
	).toHaveAccessibleName(
		"Spelare 9 Tillgänglig Observerat: Ej tillgänglig planerad bänk",
	);
	await expectReflow(page);
	await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
		[],
	);
	await page.locator("#start").click();
	await expect(shortcut).toBeVisible();
	await expect(shortcut).toBeEnabled();
	const eventsBeforeShortcut = await page.locator("#events li").count();
	await time(page, "02:00");
	await shortcut.focus();
	await page.keyboard.press("Enter");
	await expect(selector).toBeHidden();
	const waiting = page.getByRole("button", {
		name: "Spelare 8 Inte anlänt utanför plan",
		exact: true,
	});
	await expect(waiting).toBeFocused();
	await expect(waiting).toBeEnabled();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await expect(page.getByLabel("Aktuell officiell tid (mm:ss)")).toHaveValue(
		"02:00",
	);
	await expect(page.locator("#events li")).toHaveCount(eventsBeforeShortcut);
	await page.keyboard.press("Enter");
	await expect(page.locator("#availability-current")).toContainText(
		"Spelare 8: Inte anlänt",
	);
	await expect(waiting).not.toHaveAttribute("data-incoming-choice", "true");
	await click(page, "Avbryt val");
	await expect(waiting).toBeFocused();
	await expect(page.locator("#availability-current")).toBeHidden();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await page.keyboard.press("Enter");
	const confirmAvailable = page.locator("#availability-available");
	await expect(confirmAvailable).toBeFocused();
	page.once("dialog", (dialog) => dialog.dismiss());
	await page.keyboard.press("Enter");
	await expect(waiting).toBeVisible();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Tillgänglig");
	const eligible = page.getByRole("button", {
		name: "Spelare 8 Tillgänglig utanför plan",
		exact: true,
	});
	await expect(page.locator("#cancel-selection")).toBeFocused();
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 8: Tillgänglig",
	);
	await expect(eligible).toBeEnabled();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await time(page, "02:30");
	await click(page, "Spelare 2 på plan");
	await click(page, "Spelare 8 Tillgänglig utanför plan");
	await time(page, "03:00");
	await click(page, "Spelare 8 på plan");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Ej tillgänglig");
	await expect(
		page.getByRole("button", {
			name: "Spelare 8 Ej tillgänglig utanför plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(6);
	await click(page, "Spelare 2 Tillgänglig utanför plan");
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(6);
	await click(page, "Registrera inträde");
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await time(page, "03:15");
	await click(page, "Spelare 8 Ej tillgänglig utanför plan");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Tillgänglig");
	await expect(
		page.getByRole("button", {
			name: "Spelare 8 Tillgänglig utanför plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await time(page, "03:30");
	await page.locator("#observe").click();
	await show(page, "Matchrapport");
	const row = page.locator("#participation tr").filter({
		has: page.getByRole("rowheader", { name: "Spelare 8", exact: true }),
	});
	await expect(row).toContainText("00:30");
	await expect(row).toContainText("Inte anlänt: 02:00");
	await expect(row).toContainText("Tillgänglig utanför plan: 00:45");
	await expect(row).toContainText("Ej tillgänglig: 00:15");
	await expect(row).toContainText("Okänd tillgänglighet: 00:00");
	await expect(page.getByTestId("measured")).toHaveText("03:30");
	await expectReflow(page);
});

test("observed conflicting entry remains factual and never becomes a recommendation", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 explicit actual eligibility deviation",
	},
}, async ({ page }) => {
	await setupLineup(page);
	await observeReadyAvailability(page, 8, "unavailable");
	await page.locator("#start").click();
	await click(page, "Aktivera bytespåminnelser");
	await page.getByLabel("Kontrollintervall (minuter)").selectOption("1");
	await time(page, "00:30");
	await page.locator("#observe").click();
	await expect(page.locator("#review-message")).toContainText(
		"ingen bekräftat tillgänglig",
	);
	await click(page, "Spelare 2 på plan");
	const unavailable = page.getByRole("button", {
		name: "Spelare 8 Ej tillgänglig utanför plan",
		exact: true,
	});
	await expect(unavailable).not.toHaveAttribute("data-incoming-choice", "true");
	await unavailable.click();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await expect(page.locator("#last-event-pair")).toBeHidden();
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Registrera observerad avvikelse");
	await expect(page.locator("#last-event-eligibility")).toContainText(
		"Avvikelse",
	);
	await expect(page.locator("#review-message")).toContainText(
		"avvikande tillgänglighet",
	);
	await time(page, "01:00");
	await page.locator("#observe").click();
	await show(page, "Matchrapport");
	const row = page.locator("#participation tr").filter({
		has: page.getByRole("rowheader", { name: "Spelare 8", exact: true }),
	});
	await expect(row.getByRole("cell").first()).toHaveText("00:30");
	await expect(row).toContainText("Ej tillgänglig: 00:30");
});

test("kickoff with unknown or conflicting availability requires factual acknowledgement without promotion", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 explicit kickoff availability acknowledgement",
	},
}, async ({ page }) => {
	await openRosterSettings(page);
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await planCurrentRoster(page, { actual: "none" });
	let kickoffMessage = "";
	page.once("dialog", async (dialog) => {
		kickoffMessage = dialog.message();
		await dialog.dismiss();
	});
	await page.locator("#start").click();
	expect(kickoffMessage).toContain("Tillgänglighet ej bedömd");
	await expect(page.locator("#start")).toBeEnabled();
	await show(page, "Matchrapport");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await expect(page.locator("#events li")).toHaveCount(0);
	await show(page, "Planera");
	await observeReadyAvailability(page, 2, "unavailable");
	page.once("dialog", async (dialog) => {
		kickoffMessage = dialog.message();
		await dialog.accept();
	});
	await page.locator("#start").click();
	expect(kickoffMessage).toContain("Avvikelse från registrerad tillgänglighet");
	await expect(page.locator("#availability-oncourt")).toContainText(
		"Spelare 2: Ej tillgänglig",
	);
	await time(page, "00:30");
	await page.locator("#observe").click();
	await show(page, "Matchrapport");
	await expect(page.locator("#events li").first()).toContainText(
		"Avvikelse från registrerad tillgänglighet",
	);
	await expect(page.locator("#substitution-count")).toHaveText("0");
	await expect(
		page.getByText(
			"Tillgänglighet vid observerade inträden/rolländringar (inte beslut om spelbehörighet):",
			{ exact: false },
		),
	).toBeVisible();
	const player = page.getByRole("row").filter({
		has: page.getByRole("rowheader", { name: "Spelare 2", exact: true }),
	});
	await expect(player.getByRole("cell").first()).toHaveText("00:30");
});

test("keeper withdrawal leaves vacancy and halftime return is not an insertion", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 contextual keeper and halftime availability",
	},
}, async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await kickoff(page);
	await time(page, "01:00");
	await click(page, "Spelare 1 MV på plan");
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Ej tillgänglig");
	const waiting = page.getByRole("button", {
		name: "Spelare 1 Ej tillgänglig utanför plan",
		exact: true,
	});
	await expect(page.locator("#cancel-selection")).toBeFocused();
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 1: Ej tillgänglig",
	);
	await expect(page.locator("#cancel-selection")).toBeInViewport();
	await expect(waiting).toBeVisible();
	await expect(page.locator("#keeper-status")).toHaveText("Målvakt: okänd");
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(6);
	await time(page, "20:00");
	await click(page, "Avsluta halvlek");
	await expect(page.locator("#status")).toHaveText("Halvtid");
	await waiting.click();
	await click(page, "Tillgänglig");
	const eligible = page.getByRole("button", {
		name: "Spelare 1 Tillgänglig utanför plan",
		exact: true,
	});
	await expect(page.locator("#cancel-selection")).toBeFocused();
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 1: Tillgänglig",
	);
	await expect(eligible).toBeVisible();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(6);
	await expect(page.locator("#keeper-status")).toHaveText("Målvakt: okänd");
	await expectReflow(page);
	await show(page, "Matchrapport");
	await expect(page.locator("#measured")).toHaveText("20:00");
	const row = page.getByRole("row").filter({
		has: page.getByRole("rowheader", { name: "Spelare 1", exact: true }),
	});
	await expect(row.getByRole("cell").first()).toHaveText("01:00");
	await expect(row).toContainText("Ej tillgänglig: 19:00");
	await expect(page.locator("#substitution-count")).toHaveText("0");
});

test("availability shortcut disarms a selected outgoing player before keyboard entry", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#474 contextual availability cannot confirm a pending pair",
	},
}, async ({ page }) => {
	await kickoff(page);
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.locator("#possession").selectOption("own");
	await page.locator("#exit-order").selectOption("true");
	await page.locator("#exception").selectOption("false");
	await time(page, "00:20");
	const events = await page.locator("#events li").count();
	const player = page.getByRole("button", {
		name: "Spelare 2 på plan",
		exact: true,
	});
	const incoming = page.getByRole("button", {
		name: "Spelare 8 Tillgänglig utanför plan",
		exact: true,
	});
	await player.click();
	await expect(incoming).toHaveAttribute("data-incoming-choice", "true");
	await page.getByRole("button", { name: "Ändra tillgänglighet" }).focus();
	await page.keyboard.press("Enter");
	await expect(incoming).toBeFocused();
	await expect(player).toHaveAttribute("aria-pressed", "false");
	await expect(incoming).not.toHaveAttribute("data-incoming-choice", "true");
	await page.keyboard.press("Enter");
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 8: Tillgänglig",
	);
	await expect(player).toBeVisible();
	await expect(incoming).toBeVisible();
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await expect(page.locator("#events li")).toHaveCount(events);
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await expect(page.locator("#official-time")).toHaveValue("00:20");
	await expect(page.locator("#last-event-pair")).toBeHidden();
	for (const id of ["possession", "exit-order", "exception"])
		await expect(page.locator(`#${id}`)).toHaveValue("unknown");
	await click(page, "Avbryt val");
	await player.click();
	await incoming.click();
	await expect(page.locator("#last-event-pair dd")).toHaveText([
		"Spelare 2",
		"Spelare 8",
	]);
	await expect(page.getByTestId("elapsed")).toHaveText("00:20");
});

test("accepted non-removing availability clears a pending pair and its observations", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description:
			"#474 availability cannot retain observations for an invalidated pair",
	},
}, async ({ page }) => {
	await setupLineup(page, 9);
	await observeReadyAvailability(page, 9, "expected");
	await page.locator("#start").click();
	await page
		.getByText("Frivilliga observationer för nästa byte", { exact: true })
		.click();
	await page.locator("#possession").selectOption("own");
	await page.locator("#exit-order").selectOption("true");
	await page.locator("#exception").selectOption("false");
	await time(page, "00:30");
	const player = page.getByRole("button", {
		name: "Spelare 2 på plan",
		exact: true,
	});
	await player.click();
	await click(page, "Spelare 9 Inte anlänt utanför plan");
	await expect(player).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#remove")).toBeHidden();
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Tillgänglig");
	await expect(player).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#cancel-selection")).toBeFocused();
	await expect(page.locator("#availability-current")).toHaveText(
		"Spelare 9: Tillgänglig",
	);
	await expect(
		page.getByRole("button", {
			name: "Spelare 9 Tillgänglig utanför plan",
			exact: true,
		}),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#on-court button[data-player-id]")).toHaveCount(7);
	await expect(page.getByTestId("elapsed")).toHaveText("00:30");
	for (const id of ["possession", "exit-order", "exception"])
		await expect(page.locator(`#${id}`)).toHaveValue("unknown");
	await expect(page.locator("#last-event-pair")).toBeHidden();
	await show(page, "Matchrapport");
	await expect(page.locator("#substitution-count")).toHaveText("0");
});

test("coach applies a planned court lineup without recording actual participation", async ({
	page,
}) => {
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await expect(page.getByRole("tab", { name: "Planera" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.locator("#coach-workspace #on-court")).toBeVisible();
	await expect(page.locator("#court-surface")).toBeInViewport();
	await expect(page.locator("#plan-bulk")).toBeInViewport();
	await expect(page.locator("#availability-bulk")).toBeInViewport();
	const boardParent = await page
		.locator(".lineup-panel")
		.evaluateHandle((board) => board.parentElement);
	await click(page, "Planera okända som tillgängliga");
	await page
		.locator(
			'#waiting button[data-player-id="1"], #bench button[data-player-id="1"]',
		)
		.click();
	await expect(page.locator("#plan-participation")).toBeInViewport({
		ratio: 1,
	});
	await expect(page.locator("#availability-available")).toBeInViewport({
		ratio: 1,
	});
	await click(page, "Välj som målvakt");
	await click(page, "Föreslå startuppställning");
	await click(page, "Tillämpa plan");
	await expect(page.locator("#planning-status")).toContainText("Tillämpad");
	await expect(
		page.locator("#coach-workspace #on-court button[data-player-id]"),
	).toHaveCount(7);
	await click(page, "Bekräfta övriga okända spelare som tillgängliga");
	await page.locator("#start").click();
	await expect(page.locator("#coach-workspace #on-court")).toBeVisible();
	expect(
		await page
			.locator(".lineup-panel")
			.evaluate((board, parent) => board.parentElement === parent, boardParent),
	).toBe(true);
	await expect(page.locator("#court-surface")).toBeInViewport();
	await expect(page.locator("#elapsed")).toBeInViewport();
	await expect(page.locator("#elapsed")).toHaveText("00:00");
});

test("selecting a waiting player keeps the court board and context stable", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"#426 #474 A4/A5 stable player-first context and keyboard access",
	},
}, async ({ page }) => {
	const expectVisibleFocus = async () => {
		const focused = page.locator(":focus");
		await expect(focused).toBeInViewport({ ratio: 1 });
		expect(
			await focused.evaluate((node) => {
				const rect = node.getBoundingClientRect();
				return node.contains(
					document.elementFromPoint(
						rect.x + rect.width / 2,
						rect.y + rect.height / 2,
					),
				);
			}),
		).toBe(true);
	};
	for (const viewport of [
		{ width: 320, height: 640 },
		{ width: 390, height: 844 },
		{ width: 1100, height: 900 },
	]) {
		await page.setViewportSize(viewport);
		await page.reload();
		await page
			.getByLabel("Matchprofil", { exact: true })
			.selectOption({ label: "U11" });
		await page.getByLabel("Antal spelare").fill("8");
		await click(page, "Skapa lag");
		const magnet = page.locator('#waiting button[data-player-id="1"]');
		await magnet.scrollIntoViewIfNeeded();
		await expect(magnet).toBeInViewport({ ratio: 1 });
		const before = await magnet.boundingBox();
		if (!before) throw new Error("Missing waiting player");
		const y = await page.evaluate(() => window.scrollY);
		await page.mouse.click(
			before.x + before.width / 2,
			before.y + before.height / 2,
		);
		await expect(page.locator("#plan-player-context")).toBeVisible();
		await expect(page.locator("#plan-participation")).toBeInViewport({
			ratio: 1,
		});
		for (const target of [magnet, page.locator("#plan-participation")]) {
			expect(
				await target.evaluate((node) => {
					const rect = node.getBoundingClientRect();
					return node.contains(
						document.elementFromPoint(
							rect.x + rect.width / 2,
							rect.y + rect.height / 2,
						),
					);
				}),
			).toBe(true);
		}
		const after = await magnet.boundingBox();
		if (!after) throw new Error("Missing selected player");
		expect(Math.abs(after.y - before.y)).toBeLessThan(2);
		expect(await page.evaluate(() => window.scrollY)).toBe(y);
		await expect(page.locator("#cancel-selection")).toBeVisible();
		await page.locator("#cancel-selection").click();
		await expect(magnet).toBeFocused();
		await magnet.focus();
		await page.keyboard.press("Enter");
		await expect(page.locator("#plan-participation")).toBeFocused();
		await expectVisibleFocus();
		await expectReflow(page);
		// Configure and start through the same board.
		await planCurrentRoster(page);
		await page.locator("#start").click();
		await expectVisibleFocus();
		const onCourt = page.locator('#on-court button[data-player-id="1"]');
		await onCourt.scrollIntoViewIfNeeded();
		const bench = page.locator('#bench button[data-player-id="8"]');
		const liveBefore = await onCourt.boundingBox();
		if (!liveBefore) throw new Error("Missing live player");
		const liveScroll = await page.evaluate(() => window.scrollY);
		await page.mouse.click(
			liveBefore.x + liveBefore.width / 2,
			liveBefore.y + liveBefore.height / 2,
		);
		await expect(page.locator("#elapsed")).toBeInViewport({ ratio: 1 });
		await expect(bench).toBeInViewport({ ratio: 1 });
		await expect(page.locator("#remove")).toBeInViewport({ ratio: 1 });
		for (const target of [onCourt, bench, page.locator("#remove")]) {
			expect(
				await target.evaluate((node) => {
					const rect = node.getBoundingClientRect();
					return node.contains(
						document.elementFromPoint(
							rect.x + rect.width / 2,
							rect.y + rect.height / 2,
						),
					);
				}),
			).toBe(true);
		}
		expect(await page.evaluate(() => window.scrollY)).toBe(liveScroll);
		const liveAfter = await onCourt.boundingBox();
		expect(liveAfter?.y).toBe(liveBefore.y);
		await page.locator("#cancel-selection").click();
		await onCourt.focus();
		await page.keyboard.press("Enter");
		await expect(onCourt).toBeFocused();
		await expect(onCourt).toHaveAttribute("aria-pressed", "true");
		const contextAction = page.locator("#availability-unavailable");
		for (let step = 0; step < 50; step++) {
			await page.keyboard.press("Shift+Tab");
			if (
				await contextAction.evaluate((node) => node === document.activeElement)
			)
				break;
		}
		await expect(contextAction).toBeFocused();
		await expectVisibleFocus();
	}
});

test("same match amendment requires a new plan without rewriting prior facts", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#474 A2/A4 accepted revision and late readiness",
	},
}, async ({ page }) => {
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await planCurrentRoster(page, { actual: "none" });
	await page
		.locator("#on-court")
		.evaluate((node) => node.setAttribute("data-board-test", "same"));
	await show(page, "Matchrapport");
	await expect(page.locator("#accepted-plan-count")).toHaveText("1");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await show(page, "Planera");
	await selectRosterPlayer(page, 8);
	await page.locator("#plan-participation").selectOption("unavailable");
	await expect(page.locator("#start")).toBeDisabled();
	await page.locator("#plan-cancel").click();
	await expect(page.locator("#start")).toBeEnabled();
	await selectRosterPlayer(page, 8);
	page.once("dialog", (dialog) => dialog.accept());
	await page.getByText("Ändra truppen", { exact: true }).click();
	await page.locator("#plan-replace-member").click();
	await expect(
		page.locator('.lineup-panel button[data-player-id="8"]'),
	).toHaveCount(0);
	await expect(
		page.locator('.lineup-panel button[data-player-id="9"]'),
	).toBeVisible();
	await expect(page.locator("#plan-participation")).toHaveValue("unknown");
	await expect(page.locator("#availability-current")).toContainText("Okänd");
	await expect(page.locator("#start")).toBeDisabled();
	await page.locator("#plan-participation").selectOption("available");
	await page.locator("#plan-apply").click();
	await expect(page.locator("#plan-apply")).toBeDisabled();
	await show(page, "Matchrapport");
	await expect(page.locator("#accepted-plan-count")).toHaveText("2");
	await expect(page.getByTestId("measured")).toHaveText("00:00");
	await show(page, "Planera");
	await page.locator("#availability-bulk").click();
	await page.locator("#start").click();
	await expect(page.locator("#coach-workspace #on-court")).toHaveAttribute(
		"data-board-test",
		"same",
	);
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await show(page, "Matchrapport");
	await expect(page.locator("#accepted-plan-count")).toHaveText("2");
});
