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
			await expect(startedMatch.swapInNewTeamButton).toBeVisible();
			expect(await accessibilityViolations(page)).toEqual([]);
		});
	});
}
