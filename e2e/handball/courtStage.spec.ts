import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const requirement = {
	type: "requirement",
	description:
		"https://github.com/aydabd/match-planner/issues/426 court-first match day",
};
const meta = { tag: ["@business", "@critical"], annotation: requirement };

const button = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) =>
	page.getByRole("tab", { name, exact: true });

/** Create a U11 team of ten and open the match view before kickoff. */
async function prepare(page: Page, names: readonly string[] = []) {
	await page.goto("./");
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
	if (names.length) {
		await page.getByLabel("Spelarnamn", { exact: true }).selectOption("named");
		for (const name of names) {
			await page.getByLabel("Spelarens namn", { exact: true }).fill(name);
			await button(page, "Lägg till").click();
		}
	} else await page.getByLabel("Antal spelare").fill("10");
	await button(page, "Skapa lag").click();
	await tab(page, "Match").click();
}

/** Confirm seven players as available, on court, with player 1 in goal. */
async function chooseLineup(page: Page) {
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await page.locator("#bench button").first().click();
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
}

test(
	"a coach can choose the goalkeeper and kick off beside the court",
	meta,
	async ({ page }) => {
		await prepare(page);
		await expect(page.locator("#official-controls")).toBeHidden();
		await chooseLineup(page);
		await page.locator("#start").click();
		await expect(page.locator("#official-time")).toBeVisible();
	},
);

test(
	"a coach substitutes, changes goalkeeper and corrects a wrong time",
	meta,
	async ({ page }) => {
		await prepare(page);
		await chooseLineup(page);
		await page.locator("#start").click();
		await expect(page.locator("#unassigned-players button")).toHaveCount(6);
		await expect(page.locator("#bench button")).toHaveCount(3);

		await test.step("tap the player out, then the player in", async () => {
			await page.locator("#official-time").fill("01:00");
			await page.locator("#unassigned-players button").first().click();
			await page.locator("#bench button").first().click();
			await expect(page.locator("#last-event-pair")).toBeVisible();
			await expect(page.locator("#last-event-assessment")).toBeVisible();
			await expect(page.locator("#elapsed")).toHaveText("01:00");
		});

		await test.step("keep goalkeeper, removal and errors in reach", async () => {
			await page.getByLabel("Målvakt", { exact: true }).selectOption("unknown");
			await expect(page.locator("#keeper-status")).toBeVisible();
			await page.locator("#unassigned-players button").first().click();
			await expect(button(page, "Ta bort vald spelare")).toBeVisible();
			await button(page, "Avbryt val").click();
			await page.locator("#official-time").fill("x");
			await button(page, "Registrera tid").click();
			await expect(page.locator("#error")).toBeVisible();
		});

		await test.step("stay within the screen width and accessible", async () => {
			const fits = await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			);
			expect(fits).toBe(true);
			const results = await new AxeBuilder({ page })
				.include("#match-panel")
				.analyze();
			expect(results.violations).toEqual([]);
		});
	},
);

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 390, height: 844 },
]) {
	test(
		`every player on court can be tapped at ${viewport.width}px`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			await prepare(page);
			await chooseLineup(page);
			await page.locator("#start").click();
			await button(page, "Aktivera anfallsplan").click();
			const players = page.locator("#court-players button");
			await expect(players).toHaveCount(7);
			for (const player of await players.all())
				await player.click({ trial: true });
		},
	);
}

test(
	"names stay visible and the tabs stay usable by keyboard",
	meta,
	async ({ page }) => {
		const names = ["Ada", "Bo", "Cy", "Di", "Eli", "Fia", "Gus", "Hal"];
		await prepare(page, names);
		await chooseLineup(page);
		await page.locator("#start").click();
		await expect(
			page.locator('#unassigned-players button[data-name="Bo"]'),
		).toBeVisible();
		await tab(page, "Matchplan").click();
		await tab(page, "Matchplan").press("ArrowRight");
		await expect(tab(page, "Match")).toBeFocused();
		await expect(tab(page, "Match")).toBeVisible();
	},
);

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 1100, height: 900 },
	{ width: 1024, height: 1366 },
]) {
	test(
		`the goalkeeper stays tappable with unassigned players at ${viewport.width}px`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			// The longest allowed names, with and without places to wrap.
			const names = Array.from({ length: 8 }, (_, index) =>
				(index % 2 ? "Anna Maria " : "Alexandra").repeat(5).slice(0, 39),
			).map((name, index) => `${name}${index}`);
			await prepare(page, names);
			await chooseLineup(page);
			await page.locator("#start").click();
			await expect(page.locator("#unassigned-players button")).toHaveCount(6);
			await page
				.locator("#court-players button[data-position=keeper]")
				.click({ trial: true });
		},
	);
}

for (const viewport of [
	{ width: 360, height: 780 },
	{ width: 390, height: 844 },
	{ width: 1100, height: 900 },
	{ width: 1280, height: 800 },
])
	test(
		`clock, court, bench and a due swap fit one ${viewport.width}px screen`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			await prepare(page);
			await page.locator("#availability-bulk").click();
			await page.locator("#proposal-keeper").selectOption({ index: 1 });
			await button(page, "Föreslå startuppställning").click();
			await button(page, "Använd förslag").click();
			await page.locator("#start").click();
			await button(page, "Aktivera bytespåminnelser").click();
			await page
				.getByLabel("Kontrollintervall (minuter)")
				.selectOption({ label: "3" });
			await page.locator("#official-time").fill("03:00");
			await button(page, "Registrera tid").click();
			await page.evaluate(() => scrollTo(0, 0));

			const out = page.locator(".stage-surface [data-swap=Ut]");
			const incoming = page.locator(".stage-rail [data-swap=In]");
			await expect(out).toHaveCount(1);
			await expect(incoming).toHaveCount(1);
			const bar = await page.locator(".bottom-bar").boundingBox();
			for (const part of [
				page.locator("#elapsed"),
				page.locator("#court-surface"),
				page.locator("#court-players [data-position=keeper]"),
				out,
				incoming,
				page.locator("#review-apply"),
				page.locator("#review-ignore"),
			]) {
				const box = await part.boundingBox();
				expect(box?.y).toBeGreaterThanOrEqual(0);
				expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
					bar?.y ?? 0,
				);
			}
			const court = await page.locator(".stage").boundingBox();
			const next = await page.locator("#review-reminder").boundingBox();
			expect(
				(next?.y ?? 0) - (court?.y ?? 0) - (court?.height ?? 0),
			).toBeLessThanOrEqual(12);

			await page.locator("#review-apply").click();
			await expect(page.locator("#last-event-pair")).toBeVisible();
			await expect(page.locator("[data-swap]")).toHaveCount(0);
		},
	);

test(
	"Ut marks the right player before positions are assigned",
	meta,
	async ({ page }) => {
		await prepare(page);
		await chooseLineup(page);
		// Player 2 rests first, so someone later in the group is next out.
		await page.locator("#start").click();
		await button(page, "Aktivera bytespåminnelser").click();
		await page
			.getByLabel("Kontrollintervall (minuter)")
			.selectOption({ label: "3" });
		await page.locator("#official-time").fill("01:00");
		await page.locator("#unassigned-players button").first().click();
		await page.locator("#bench button").first().click();
		await page.locator("#official-time").fill("04:00");
		await button(page, "Registrera tid").click();

		const out = page.locator("#unassigned-players [data-swap=Ut]");
		await expect(out).toHaveCount(1);
		await expect(out).not.toHaveAttribute("data-player-id", "2");
		await expect(out).toHaveCSS("position", "relative");
		await expect(page.locator("#review-outgoing")).toHaveText(
			`Spelare ${await out.getAttribute("data-player-id")}`,
		);
	},
);

test(
	"large text moves the bench below instead of squeezing the court",
	meta,
	async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await prepare(page);
		await page.locator("#availability-bulk").click();
		await page.locator("#proposal-keeper").selectOption({ index: 1 });
		await button(page, "Föreslå startuppställning").click();
		await button(page, "Använd förslag").click();
		await page.evaluate(() => {
			document.documentElement.style.fontSize = "32px";
		});
		const overlaps = await page
			.locator("#court-players button")
			.evaluateAll((nodes) => {
				const boxes = nodes.map((node) => node.getBoundingClientRect());
				return boxes.flatMap((a, i) =>
					boxes
						.slice(i + 1)
						.filter(
							(b) =>
								a.right > b.left &&
								b.right > a.left &&
								a.bottom > b.top &&
								b.bottom > a.top,
						),
				).length;
			});
		expect(overlaps).toBe(0);
		const clockFits = await page
			.locator(".clock-grid strong")
			.evaluateAll((nodes) =>
				nodes.every((node) => node.scrollWidth <= node.clientWidth + 1),
			);
		expect(clockFits).toBe(true);
		const court = await page.locator("#court-surface").boundingBox();
		const bench = await page.locator("#bench").boundingBox();
		expect(bench?.y).toBeGreaterThanOrEqual(
			(court?.y ?? 0) + (court?.height ?? 0),
		);
	},
);

for (const viewport of [
	{ width: 568, height: 320 },
	{ width: 667, height: 375 },
	{ width: 844, height: 390 },
])
	test(
		`the court lies down on a ${viewport.width}px phone held sideways`,
		meta,
		async ({ page }) => {
			await page.setViewportSize(viewport);
			await prepare(page);
			const court = await page.locator("#court-surface").boundingBox();
			const bench = await page.locator(".stage-rail").boundingBox();
			expect(court?.width).toBeGreaterThan(court?.height ?? Infinity);
			expect(bench?.x).toBeGreaterThan((court?.x ?? 0) + (court?.width ?? 0));
		},
	);
