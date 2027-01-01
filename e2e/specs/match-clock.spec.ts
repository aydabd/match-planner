import { expect, test } from "../fixtures.js";
import { KICKOFF, SECOND_SWAP } from "../support/squads.js";

// The test squad plays 7v7: 3 periods of 20 minutes, a swap every 10 minutes.

test.describe("Running the match clock", () => {
	test("before kickoff the lineup, period and next swap are shown", async ({
		startedMatch: match,
	}) => {
		await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
		await expect(match.benchPlayers).toHaveText(KICKOFF.bench);
		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 1");
		await expect(match.periodTimeLeft).toHaveText("20:00 kvar av perioden");
		await expect(match.time).toHaveText("00:00");
		await expect(match.timeLeft).toHaveText("10:00 kvar till nästa byte");
		await expect(match.startClockButton).toBeVisible();
	});

	test("the clock starts, pauses and continues", async ({
		startedMatch: match,
	}) => {
		await match.startClockButton.press("Enter");
		await expect(match.pauseButton).toBeFocused();
		await match.play(2);
		await expect(match.pauseButton).toBeFocused();
		await expect(match.time).toHaveText("02:00");
		await expect(match.periodTimeLeft).toHaveText("18:00 kvar av perioden");

		await match.pauseButton.press("Enter");
		await expect(match.continueButton).toBeFocused();
		await match.play(1);
		await expect(match.time).toHaveText("02:00");

		await match.continueButton.press("Enter");
		await expect(match.pauseButton).toBeFocused();
		const player = match.pitchPlayer("Alva");
		await player.focus();
		await match.play(1);
		await expect(player).toBeFocused();
		await expect(match.time).toHaveText("03:00");
	});

	test("only one clock action is offered at a time", async ({
		startedMatch: match,
	}) => {
		await expect(match.startClockButton).toBeVisible();
		await expect(match.pauseButton).toBeHidden();

		await match.startClock();

		await expect(match.startClockButton).toBeHidden();
		await expect(match.pauseButton).toBeVisible();
	});

	test("once play starts the next swap shows who comes in and goes out", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(1);

		await expect(match.nextIn).toHaveText(SECOND_SWAP.comingIn);
		await expect(match.nextOut).toHaveText(SECOND_SWAP.goingOut);
	});

	test("a due swap does not stop the match; it shows how late the swap is", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(10);
		await expect(match.clock).toHaveClass(/is-due/);
		await expect(match.timeLeft).toHaveText("Dags att byta!");

		await match.play(0.5);

		await expect(match.timeLeft).toHaveText("Dags att byta! 00:30 sen");
		await expect(match.time).toHaveText("10:30");
		await expect(match.pauseButton).toBeVisible();
		// Players on the pitch keep earning minutes until the swap happens.
		await expect(match.playtime("Alva")).toHaveText("10:30");
	});

	test("swapping puts the next team on without restarting match time", async ({
		startedMatch: match,
	}) => {
		await match.playRotationAndSwap();

		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.time).toHaveText("10:00");
		await expect(match.timeLeft).toHaveText("10:00 kvar till nästa byte");
		await expect(match.clock).not.toHaveClass(/is-due/);
		await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
		await expect(match.benchPlayers).toHaveText(SECOND_SWAP.bench);

		await match.play(1);
		await expect(match.time).toHaveText("11:00");
		await expect(match.timeLeft).toHaveText("09:00 kvar till nästa byte");
		await expect(match.periodTimeLeft).toHaveText("09:00 kvar av perioden");
	});

	test("the clock stops at the end of a period; one tap starts the next", async ({
		startedMatch: match,
	}) => {
		await match.playRotationAndSwap();
		await match.pauseButton.focus();
		await match.play(9 + 59 / 60);
		await expect(match.pauseButton).toBeFocused();
		await match.play(1 / 60);

		await expect(match.nextPeriodButton).toBeFocused();
		await expect(match.timeLeft).toHaveText("Period 1 är slut.");
		await expect(match.pauseButton).toBeHidden();
		await expect(match.startClockButton).toBeHidden();
		await match.play(5);
		await expect(match.periodTimeLeft).toHaveText("00:00 kvar av perioden");

		await expect(match.nextPeriodButton).toBeFocused();
		await match.nextPeriodButton.press("Enter");
		await expect(match.pauseButton).toBeFocused();

		await expect(match.periodAndSwap).toHaveText("Period 2 av 3, byte 3");
		await expect(match.periodTimeLeft).toHaveText("20:00 kvar av perioden");
		await expect(match.time).toHaveText("20:00");
		await match.play(1);
		await expect(match.time).toHaveText("21:00");
	});

	test("a focused bulk swap hands focus to the next period action at the break", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(10);
		await match.swapInNewTeamButton.focus();
		await expect(match.swapInNewTeamButton).toBeFocused();
		await match.play(10);
		await expect(match.swapInNewTeamButton).toBeHidden();
		await expect(match.nextPeriodButton).toBeFocused();
		await expect(match.time).toHaveText("20:00");
		await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
		await expect(match.swapAnnouncement).toBeEmpty();
	});

	test("after the last period the match is over and the report opens by itself", async ({
		startedMatch: match,
		report,
	}) => {
		for (let period = 1; period <= 3; period++) {
			if (period > 1) await match.nextPeriodButton.click();
			await match.playRotationAndSwap();
			await match.play(10);
		}

		// The clock reaching the end of the last period is a real navigation
		// to /report/ now (#93), not an in-page state to inspect on /match/.
		await expect(report.root).toBeVisible();
		// Both continuous play and the catch-up report test must account for
		// all eight players and the same 6 x 60-minute playing-time total.
		await expect(report.summary).not.toHaveCount(0);
		await expect(report.playtimeRows).toHaveCount(8);
		await expect(report.root.locator("#reportPlaytimeSummary")).toContainText(
			"Snitt 45:00",
		);
	});

	test("playtime counts only for players on the pitch", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(3);

		await expect(match.playtime("Alva")).toHaveText("03:00");
		await expect(match.playtime("Greta")).toHaveText("00:00");
	});
});

test("explicitly continues the unchanged sparse group when the next full rotation is impossible", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#392 A2a explicit safe sparse period",
	},
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	for (const name of ["Alva", "Bo", "Cleo"])
		await match.takeOutForRestOfMatch(name);
	await expect(match.pitchPlayers).toHaveCount(5);
	await match.play(20);
	const lineup = await match.pitchPlayers.allTextContents();
	const before = await page.evaluate(() => {
		const key = Object.keys(localStorage).find((key) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!key) throw new Error("Missing saved match");
		return { key, raw: localStorage.getItem(key) };
	});
	await match.nextPeriodButton.click();
	await expect(match.time).toHaveText("20:00");
	await expect(match.pitchPlayers).toHaveText(lineup);
	expect(
		await page.evaluate((key) => localStorage.getItem(key), before.key),
	).toBe(before.raw);
	const retain = match.root.getByRole("button", {
		name: "Starta nästa period med nuvarande uppställning",
	});
	await expect(retain).toBeVisible();
	await retain.click();
	await expect(match.periodAndSwap).toContainText("Period 2 av 3");
	await expect(match.pitchPlayers).toHaveText(lineup);
	await match.play(1 / 60);
	await expect(match.time).toHaveText("20:01");
});
