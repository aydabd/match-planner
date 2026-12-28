import { expect, test } from "../fixtures.js";
import { KICKOFF } from "../support/squads.js";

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
