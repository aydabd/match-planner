import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { matchFileToJson } from "../../src/core/matchFile.js";
import { makeMatchFile } from "../../tests/support/matchFiles.js";
import { expect, test } from "../fixtures.js";

/** WCAG A/AA violations detectable by axe on the current screen. */
async function accessibilityViolations(page: Page) {
	// axe schedules its own timers, so the paused fake clock must run while it
	// scans. Call this last in a test: time assertions after it would not be
	// deterministic.
	await page.clock.resume();
	const results = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
		.analyze();
	return results.violations.flatMap((v) =>
		v.nodes.map(
			(node) => `${v.id} at ${node.target.join(" ")}: ${node.failureSummary}`,
		),
	);
}

test("keyboard controls retain focus while the clock runs", async ({
	startedMatch: match,
	page,
}) => {
	await match.startClock();
	const pitch = match.pitchPlayer("Alva");
	await pitch.focus();
	await match.play(2 / 60);
	await expect(match.time).toHaveText("00:02");
	await expect(pitch).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(pitch).toHaveAttribute("aria-pressed", "true");
	await expect(pitch).toBeFocused();
	await expect(pitch).toHaveCSS("border-top-style", "double");
	await expect(pitch).toHaveCSS("outline-style", "solid");
	const bench = match.benchPlayer("Greta");
	await bench.focus();
	await match.play(1 / 60);
	await expect(bench).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(bench).toHaveAttribute("aria-pressed", "true");
	const duration = match.swapPanel.getByRole("button", {
		name: "1 min",
		exact: true,
	});
	await duration.focus();
	await match.play(1 / 60);
	await expect(duration).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(match.pitchPlayer("Greta")).toBeFocused();
	await match.play(1 / 60);
	await expect(match.pitchPlayer("Greta")).toBeFocused();
	await expect(
		match.benchPlayer("Alva").locator(".bench-countdown"),
	).toBeVisible();
	await match.play(59 / 60);
	await expect(match.time).toHaveText("01:04");
	await expect(match.pitchPlayer("Alva")).toBeFocused();
});

test("matchday controls follow the visible order and long names remain readable", async ({
	setup,
	match,
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 800 });
	await setup.open();
	await setup.chooseTeamSize("11v11");
	await setup.elevenDuration.selectOption("15");
	await setup.enterCustomFormation("9-1");
	const names = Array.from(
		{ length: 12 },
		(_, i) => `Spelare${String(i + 1).padStart(2, "0")}${"L".repeat(31)}`,
	);
	await setup.addPlayers(names);
	await setup.startMatch();
	await expect(match.pitchPlayers).toHaveCount(10);
	await expect(match.benchPlayers).toHaveCount(2);
	expect(
		[
			...(await match.pitchPlayers.allTextContents()),
			...(await match.benchPlayers.allTextContents()),
		].sort(),
	).toEqual([...names].sort());

	const next = page.locator(".next-lineup summary");
	for (const viewport of [
		{ width: 320, height: 800 },
		{ width: 844, height: 390 }, // Phone landscape.
		{ width: 768, height: 1024 }, // Tablet portrait.
		{ width: 1280, height: 800 },
	]) {
		await page.setViewportSize(viewport);
		const clockBox = await match.clock.boundingBox();
		const nextBox = await next.boundingBox();
		const pitchBox = await match.pitchArea.boundingBox();
		if (!clockBox || !nextBox || !pitchBox)
			throw new Error("Matchday controls are not visible");
		expect(nextBox.y).toBeLessThan(pitchBox.y);
		if (viewport.width < 900)
			expect(nextBox.y).toBeGreaterThan(clockBox.y + clockBox.height);
		else expect(nextBox.x).toBeGreaterThan(clockBox.x + clockBox.width);

		await match.startClockButton.focus();
		await page.keyboard.press("Tab");
		await expect(next).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.locator(".next-lineup")).toHaveAttribute("open", "");
		expect(
			await page.evaluate(() => {
				const problems: string[] = [];
				if (document.documentElement.scrollWidth > innerWidth)
					problems.push("Horizontal page overflow");
				const players = document.querySelectorAll<HTMLButtonElement>(
					"#pitch button, #benchList button",
				);
				for (const button of players) {
					const box = button.getBoundingClientRect();
					if (box.width < 44 || box.height < 44)
						problems.push(`Small target: ${button.textContent}`);
					if (button.matches("#pitch .chip")) {
						const jersey = button.querySelector("svg.player-jersey");
						const symbol = jersey?.getBoundingClientRect();
						if (
							!symbol ||
							symbol.width < 20 ||
							symbol.height < 20 ||
							symbol.left < box.left ||
							symbol.right > box.right ||
							symbol.top < box.top ||
							symbol.bottom > box.bottom
						)
							problems.push(
								`Missing or clipped player symbol: ${button.textContent}`,
							);
					}
					const area = button.closest("#pitch, #benchList");
					if (!area) throw new Error("Missing lineup area");
					const bounds = area.getBoundingClientRect();
					if (box.left < bounds.left || box.right > bounds.right)
						problems.push(`Target outside lineup: ${button.textContent}`);
				}
				const names = document.querySelectorAll<HTMLElement>(
					"#pitch button, #benchList button, .chip-ghost, #playtimeList .pt-name",
				);
				for (const element of names) {
					if (
						element.scrollWidth > element.clientWidth ||
						element.scrollHeight > element.clientHeight
					)
						problems.push(`Clipped name: ${element.textContent}`);
				}
				return problems;
			}),
		).toEqual([]);
		await page.keyboard.press("Enter");
		await page.keyboard.press("Tab");
		await expect(match.pitchPlayers.first()).toBeFocused();
	}

	await page.setViewportSize({ width: 320, height: 800 });
	expect(await accessibilityViolations(page)).toEqual([]);
});

test("match controls remain usable with user text spacing at a narrow desktop-equivalent viewport", async ({
	startedMatch: match,
	report,
	page,
}) => {
	// 640 CSS px corresponds to a 1280px-wide desktop at 200% zoom.
	// This intentionally tests reflow and user text spacing, not actual browser zoom.
	await page.setViewportSize({ width: 640, height: 480 });
	const applyTextSpacing = async () => {
		await page.addStyleTag({
			content: `
				* {
					line-height: 1.5 !important;
					letter-spacing: 0.12em !important;
					word-spacing: 0.16em !important;
				}
				p { margin-bottom: 2em !important; }
			`,
		});
		expect(
			await page.locator("body").evaluate((body) => {
				const style = getComputedStyle(body);
				const font = Number.parseFloat(style.fontSize);
				return [
					Number.parseFloat(style.lineHeight) / font,
					Number.parseFloat(style.letterSpacing) / font,
					Number.parseFloat(style.wordSpacing) / font,
				].map((value) => Math.round(value * 100) / 100);
			}),
		).toEqual([1.5, 0.12, 0.16]);
	};
	const expectReflow = async () => {
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
	};

	await applyTextSpacing();
	await expectReflow();
	await match.startClock();
	await match.play(1 / 60);
	await expect(match.time).toHaveText("00:01");
	await match.pauseButton.click();
	await expect(match.continueButton).toBeVisible();
	await expectReflow();
	await match.continueButton.click();
	await match.swapTemporarily("Alva", "Greta", "1 min");
	await expect(match.pitchPlayer("Greta")).toBeVisible();
	await expect(match.time).toHaveText("00:01");
	await expectReflow();
	await match.endMatch();
	await expect(report.root).toBeVisible();
	await applyTextSpacing();
	await expectReflow();
	await expect(report.playtimeRows.first()).toBeVisible();
	await expect(report.backButton).toBeVisible();
	expect(await accessibilityViolations(page)).toEqual([]);
});

for (const colorScheme of ["light", "dark"] as const) {
	test.describe(`Accessibility in ${colorScheme} mode`, () => {
		test.use({ colorScheme });

		test("the setup screen has no WCAG A/AA violations", async ({
			setup,
			page,
		}) => {
			await setup.open();
			await setup.addPlayers(["Alva", "Bo"]);
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("the match screen has no WCAG A/AA violations", async ({
			startedMatch,
			page,
		}) => {
			await expect(startedMatch.startClockButton).toBeVisible();
			const details = startedMatch.root.locator(".next-lineup");
			await details.locator("summary").press("Enter");
			await expect(details).toHaveAttribute("open", "");
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("selected resting player text is readable", async ({
			startedMatch: match,
			page,
		}) => {
			await match.startClock();
			await match.swapTemporarily("Alva", "Greta", "1 min");
			await match.play(1 / 60);
			await match.pitchPlayer("Bo").click();
			const resting = match.benchPlayer("Alva");
			await resting.click();
			await expect(resting).toHaveAttribute("aria-pressed", "true");
			await expect(resting.locator(".bench-countdown")).toBeVisible();
			await expect(resting.locator(".bench-rest")).toBeVisible();
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("the match report has no WCAG A/AA violations", async ({
			startedMatch,
			report,
			page,
		}) => {
			await startedMatch.startClock();
			await startedMatch.play(11);
			await startedMatch.confirmSwap("Greta");
			await startedMatch.endMatch();
			await expect(report.root).toBeVisible();
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("the season history has no WCAG A/AA violations", async ({
			setup,
			data,
			history,
			page,
		}) => {
			await setup.open();
			await data.open();
			await data.importFiles([
				{
					name: "match.json",
					contents: matchFileToJson(makeMatchFile({ seed: 3 })),
				},
			]);
			await history.goto();
			await expect(history.count).toHaveText("1 match över 1 månad.");
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("the Data import preview has no WCAG A/AA violations", async ({
			setup,
			data,
			page,
		}) => {
			await setup.open();
			await data.open();
			await data.chooseFiles([
				{
					name: "match.json",
					contents: matchFileToJson(makeMatchFile({ seed: 3 })),
				},
			]);
			await expect(data.importApplyButton).toBeEnabled();
			await expect(data.secureExportButton).toBeVisible();
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		for (const section of ["season report", "player notes"] as const)
			test(`the ${section} has no WCAG A/AA violations`, async ({
				setup,
				data,
				history,
				page,
			}) => {
				await setup.open();
				await data.open();
				await data.importFiles([
					{
						name: "match.json",
						contents: matchFileToJson(makeMatchFile({ seed: 3 })),
					},
				]);
				if (section === "season report") {
					await history.gotoSeasonReport();
					await expect(history.seasonReportCard).toBeVisible();
				} else {
					await history.gotoNotes();
					await history.choosePlayerForNotes("Alva");
					await expect(history.playerNotesCard).toBeVisible();
				}
				expect(await accessibilityViolations(page)).toEqual([]);
			});

		test("the policy page has no WCAG A/AA violations", async ({
			setup,
			page,
		}) => {
			await setup.open();
			await page
				.locator("#pageNav")
				.getByRole("link", { name: "Om", exact: true })
				.click();
			expect(await accessibilityViolations(page)).toEqual([]);
		});

		test("the match screen has no WCAG A/AA violations when a swap is due", async ({
			startedMatch,
			page,
		}) => {
			await startedMatch.startClock();
			await startedMatch.play(10);
			const swap = startedMatch.swapInNewTeamButton;
			await expect(swap).toBeVisible();
			for (const reducedMotion of ["no-preference", "reduce"] as const) {
				await page.emulateMedia({ reducedMotion });
				await startedMatch.pauseButton.focus();
				await expect(swap).toHaveCSS("animation-name", "none");
				await expect(swap).not.toHaveCSS("box-shadow", "none");
				const staticCue = await swap.evaluate(
					(button) => getComputedStyle(button).boxShadow,
				);
				await page.keyboard.press("Tab");
				await expect(swap).toBeFocused();
				await expect(swap).toHaveCSS("outline-style", "solid");
				await expect(swap).toHaveCSS("outline-width", "3px");
				await expect(swap).not.toHaveCSS("box-shadow", staticCue);
				await expect(swap).not.toHaveCSS("box-shadow", "none");
			}
			expect(await accessibilityViolations(page)).toEqual([]);
		});
	});
}
