import { expect, test } from "../fixtures.js";
import { KICKOFF, SECOND_SWAP } from "../support/squads.js";

test("manually edits the starting lineup and keeps it at kickoff", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "https://github.com/aydabd/match-planner/issues/186 (AC 1–2)",
	},
}, async ({ startedMatch: match, page }) => {
	const before = await match.pitchPlayers.allTextContents();
	const [first, second] = before;
	if (!first || !second) throw new Error("expected two starters");
	await expect(page.getByText(/^Startuppställning:/)).toBeVisible();
	await match.pitchPlayer(first).click();
	// The first tap selects a player without changing the lineup.
	await expect(match.pitchPlayers).toHaveText(before);
	await match.pitchPlayer(second).click();
	await expect(match.pitchPlayers).toHaveText([
		second,
		first,
		...before.slice(2),
	]);
	await match.startClock();
	await expect(match.pitchPlayers).toHaveText([
		second,
		first,
		...before.slice(2),
	]);
	await expect(page.getByText(/^Startuppställning:/)).toBeHidden();
});

test.describe("Making substitutions during play", () => {
	test("a temporary swap shows a rest countdown and reverses itself", async ({
		startedMatch: match,
	}) => {
		await match.startClock();

		await match.swapTemporarily("Alva", "Greta", "1 min");

		await expect(match.pitchPlayer("Greta")).toBeVisible();
		await expect(match.benchPlayer("Alva")).toContainText("tillbaka om 01:00");

		await match.play(0.5);
		await expect(match.benchPlayer("Alva")).toContainText("tillbaka om 00:30");

		await match.play(0.5);
		await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
		await expect(match.benchPlayers).toHaveText(KICKOFF.bench);
	});

	test("a swap until the next rotation has no countdown", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.swapTemporarily("Alva", "Greta", "Till nästa byte");

		await expect(match.pitchPlayer("Greta")).toBeVisible();
		await expect(match.benchPlayer("Alva")).toHaveText("Alva");
	});

	test("temporary swaps can all be undone at once", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.swapTemporarily("Alva", "Greta", "5 min");
		await match.swapTemporarily("Bo", "Hugo", "2 min");

		await match.undoTemporarySwaps();

		await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
		await expect(match.benchPlayers).toHaveText(KICKOFF.bench);
	});

	test("a swap can be cancelled before choosing a duration", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.pitchPlayer("Alva").click();
		await expect(match.swapPanel).toContainText("Alva är vald");

		await match.swapPanel.getByRole("button", { name: "Avbryt" }).click();

		await expect(match.swapPanel).toBeHidden();
		await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	});

	test("an injured player is replaced and can come back later", async ({
		startedMatch: match,
	}) => {
		await match.takeOutForRestOfMatch("Alva");

		await expect(match.outOfMatch).toContainText("Alva spelar inte mer idag");
		await expect(match.pitchPlayer("Alva")).toBeHidden();
		await expect(match.pitchPlayers).toHaveCount(6);

		await match.bringBackIntoSquad("Alva");

		await expect(match.outOfMatch).toBeHidden();
	});
});

test("coach exchanges two live positions without changing total play time", async ({
	startedMatch: match,
	page,
}) => {
	await match.startClock();
	await match.play(1);
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await expect(match.pitchPlayers).toHaveText([
		"Alva",
		"Bo",
		"Ebba",
		"Filip",
		"Cleo",
		"Dino",
	]);
	await match.play(1);
	await expect(match.playtime("Alva")).toHaveText("02:00");
	await expect(match.playtime("Cleo")).toHaveText("02:00");
	await match.endMatch();
	await expect(page.locator("#reportCoachChangeList")).toContainText(
		"Tränaren ändrade positioner",
	);
	await expect(page.locator("#matchFileSaveBtn")).toBeEnabled();
});

test("accepted tactical exchanges remain independent of actual positions and clock", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/426 (Football F1 planned decisions and recovery)",
	},
}, async ({ startedMatch: match, page }) => {
	const initial = await match.pitchPlayers.allTextContents();
	const [first, second] = initial;
	if (!first || !second) throw new Error("expected two starters");
	const toggle = page.locator("#tacticalToggle");
	const confirm = page.locator("#tacticalConfirm");
	const cancel = page.locator("#tacticalCancel");
	const undo = page.locator("#tacticalUndo");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await match.pitchPlayer(first).click();
	await match.pitchPlayer(second).click();
	await cancel.click();
	await expect(match.pitchPlayers).toHaveText(initial);
	await match.pitchPlayer(first).click();
	await match.pitchPlayer(second).click();
	await expect(confirm).toBeEnabled();
	await confirm.click();
	await expect(match.pitchPlayers).toHaveText([
		second,
		first,
		...initial.slice(2),
	]);
	await page.locator("#pitch .keeper-unassigned").click();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#kickoffHint")).toBeVisible();
	await page.locator("#keeperPanelCancel").click();
	await expect(page.locator("#pitch .keeper-unassigned")).toBeVisible();
	await expect(match.pitchPlayers).toHaveText(initial);
	await match.startClock();
	await match.play(1);
	await expect(match.playtime(first)).toHaveText("01:00");
	await page.reload();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(match.pitchPlayers).toHaveText(initial);
	await toggle.click();
	await expect(match.pitchPlayers).toHaveText([
		second,
		first,
		...initial.slice(2),
	]);
	await undo.click();
	await expect(match.pitchPlayers).toHaveText(initial);
	await toggle.click();
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await match.play(1);
	await expect(match.playtime(first)).toHaveText("02:00");
	await match.endMatch();
	await expect(page.locator("#reportTacticalList").locator("li")).toHaveCount(
		2,
	);
	await expect(page.locator("#reportCoachChangeList")).toContainText(
		"Tränaren ändrade positioner",
	);
});

test("a real scheduled substitution invalidates an uncommitted tactical draft without recording it", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/426 (Football F1 stale draft and actual action)",
	},
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	const toggle = page.locator("#tacticalToggle");
	await toggle.press("Enter");
	await match.pitchPlayer("Cleo").press("Enter");
	await match.pitchPlayer("Cleo").press("Enter");
	await expect(page.locator("#tacticalConfirm")).toBeDisabled();
	await match.pitchPlayer("Cleo").press("Enter");
	await match.pitchPlayer("Alva").press("Enter");
	await expect(page.locator("#tacticalConfirm")).toBeEnabled();
	await match.play(10);
	await match.swapInNewTeamButton.click();
	await expect(page.locator("#tacticalConfirm")).toBeDisabled();
	await expect(page.locator("#tacticalStatus")).toContainText(
		"Förslaget avbröts",
	);
	await toggle.click();
	await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
	await expect(match.time).toHaveText("10:00");
	await match.endMatch();
	await expect(page.locator("#reportTacticalList").locator("li")).toHaveCount(
		0,
	);
});

test("an accepted tactical plan stays historical after a temporary actual substitution returns the same players", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/426 (Football F1 no silent reactivation)",
	},
}, async ({ startedMatch: match, page }) => {
	const toggle = page.locator("#tacticalToggle");
	const confirm = page.locator("#tacticalConfirm");
	const undo = page.locator("#tacticalUndo");
	await toggle.click();
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await confirm.click();
	await toggle.click();
	await match.startClock();
	await match.swapTemporarily("Alva", "Greta", "1 min");
	await match.play(1);
	await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	await toggle.click();
	await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	await expect(undo).toBeDisabled();
	await expect(page.locator("#tacticalStatus")).toContainText(
		"Tidigare plan finns i historiken",
	);
	await page.reload();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	await expect(undo).toBeDisabled();
	await expect(page.locator("#tacticalStatus")).toContainText(
		"Tidigare plan finns i historiken",
	);
	await match.endMatch();
	await expect(page.locator("#reportTacticalList").locator("li")).toHaveCount(
		1,
	);
});

test("reset clears the accepted tactical history of the abandoned match", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/426 (Football F1 reset)",
	},
}, async ({ startedMatch: match, page }) => {
	const toggle = page.locator("#tacticalToggle");
	await toggle.click();
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await page.locator("#tacticalConfirm").click();
	await match.resetMatch();
	await page.reload();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.click();
	await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	await expect(page.locator("#tacticalUndo")).toBeDisabled();
	await toggle.click();
	await match.startClock();
	await match.play(1);
	await match.endMatch();
	await expect(page.locator("#reportTacticalList").locator("li")).toHaveCount(
		0,
	);
});

test("catch-up cannot revive a plan after a new valid rest supersedes stale return metadata", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"#392 stale overlapping rests; #426 Football F1 intermediate actual observations",
	},
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.swapTemporarily("Alva", "Greta", "5 min");
	await match.swapTemporarily("Greta", "Alva", "1 min");
	await expect(match.pitchPlayers).toHaveText(KICKOFF.pitch);
	const toggle = page.locator("#tacticalToggle");
	await toggle.click();
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await page.locator("#tacticalConfirm").click();
	await match.pitchPlayer("Cleo").click();
	await match.pitchPlayer("Alva").click();
	await expect(page.locator("#tacticalConfirm")).toBeEnabled();
	await page.clock.fastForward(5 * 60_000);
	await expect(match.time).toHaveText("05:00");
	await expect(page.locator("#tacticalConfirm")).toBeDisabled();
	await expect(match.pitchPlayers).toHaveText(
		KICKOFF.pitch.map((name) => (name === "Alva" ? "Greta" : name)),
	);
	await expect(match.playtime("Alva")).toHaveText("01:00");
	await expect(match.playtime("Greta")).toHaveText("04:00");
	await expect(page.locator("#tacticalStatus")).toContainText(
		"Förslaget avbröts",
	);
	await expect(page.locator("#tacticalUndo")).toBeDisabled();
	await expect(page.locator("#tacticalStatus")).toContainText(
		"Tidigare plan finns i historiken",
	);
});

test("explicit actual position exchange preserves a valid moved cover and an unrelated rest", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#392 preserve independent rest returns and exact playtime",
	},
}, async ({ startedMatch: match }) => {
	await match.startClock();
	await match.swapTemporarily("Alva", "Greta", "1 min");
	await match.swapTemporarily("Bo", "Hugo", "2 min");
	await match.pitchPlayer("Greta").click();
	await match.pitchPlayer("Cleo").click();
	await match.play(1);
	await expect(match.pitchPlayers).toHaveText([
		"Alva",
		"Hugo",
		"Ebba",
		"Filip",
		"Cleo",
		"Dino",
	]);
	await expect(match.benchPlayer("Bo")).toContainText("tillbaka om 01:00");
	await match.play(1);
	await expect(match.pitchPlayers).toHaveText([
		"Alva",
		"Bo",
		"Ebba",
		"Filip",
		"Cleo",
		"Dino",
	]);
	await expect(match.playtime("Alva")).toHaveText("01:00");
	await expect(match.playtime("Greta")).toHaveText("01:00");
	await expect(match.playtime("Hugo")).toHaveText("02:00");
});
