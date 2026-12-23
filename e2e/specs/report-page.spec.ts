import { expect, test } from "../fixtures.js";

/** /report/ as its own real page (issue #93): direct nav, empty state, and
 * picking the report to show from ?matchId= or falling back to the latest. */
test.describe("Report page", () => {
	test("with nothing saved yet, shows a Swedish empty state and a way back", async ({
		page,
	}) => {
		await page.goto("report/");
		await expect(
			page.getByRole("heading", { name: "Ingen matchrapport att visa" }),
		).toBeVisible();
		// The report content itself must not also render behind the empty
		// state - toggled via the `hidden` property, not just aria/text.
		await expect(page.locator("#reportView")).toBeHidden();

		await page.getByRole("link", { name: "Till start" }).click();
		await expect(page.getByRole("heading", { name: "Ny match" })).toBeVisible();
	});

	test("an unknown ?matchId falls back to the most recent report", async ({
		startedMatch: match,
		report,
		page,
	}) => {
		await match.startClock();
		await match.play(3);
		await match.endMatch();
		await expect(report.root).toBeVisible();

		await page.goto("report/?matchId=does-not-exist");
		await expect(report.root).toBeVisible();
		await expect(report.playtimeRows).toHaveCount(8);
		await expect(
			page.getByRole("region", { name: "SvFF:s speltidsrekommendation" }),
		).toContainText(
			"Speltidsrekommendationen kunde inte bedömas: fullständigt matchunderlag saknas.",
		);
		// The empty state must not also render behind the shown report.
		await expect(page.locator("#reportEmptyState")).toBeHidden();
	});

	test("shows the sourced recommendation after a complete 7v7 match", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		for (let period = 1; period <= 3; period++) {
			// A single callback catches up the period, as after a screen lock.
			await page.clock.fastForward(20 * 60_000);
			if (period < 3) await match.nextPeriodButton.click();
		}
		// Match completion already redirects to the saved report. Wait for it
		// instead of starting a competing navigation.
		await expect(page).toHaveURL(/\/report\/\?matchId=[^&]+&from=match$/);
		const assessment = page.getByRole("region", {
			name: "SvFF:s speltidsrekommendation",
		});
		await expect(assessment).toContainText(
			/SvFF:s rekommendation om speltid: \d av 8 bedömbara spelare nådde 40:00/,
		);
		await expect(
			assessment.getByRole("link", { name: "SvFF:s rekommendation (PDF)" }),
		).toHaveAttribute("href", /7mot7-2025\.pdf$/);
		await expect(page.locator("#reportFeedback")).not.toContainText(
			"SvFF:s rekommendation om speltid",
		);
	});

	test("shows the shared nav with Matchrapport marked current", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(3);
		await match.endMatch();
		await expect(page).toHaveURL(/\/report\/\?matchId=[^&]+&from=match$/);

		const nav = page.locator("#pageNav");
		await expect(
			nav.getByRole("link", { name: "Matchrapport", exact: true }),
		).toHaveAttribute("aria-current", "page");
	});
});
