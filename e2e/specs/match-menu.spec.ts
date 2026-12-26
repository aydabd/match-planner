import { expect, test } from "../fixtures.js";
import { SECOND_SWAP, SQUAD } from "../support/squads.js";

test.describe("Match menu", () => {
	test("a late arrival joins the bench and the playtime list", async ({
		startedMatch: match,
	}) => {
		const menu = match.root.locator("#matchMenu");
		const summary = menu.locator("summary");
		const addLate = menu.getByRole("button", {
			name: "Lägg till spelare som kom sent",
		});
		const input = match.root.getByLabel("Namn på spelaren som kom sent");
		await summary.press("Enter");
		await addLate.press("Enter");
		await expect(input).toBeFocused();
		await input.fill("Ines");
		await input.press("Enter");

		await expect(input).toBeHidden();
		await expect(match.benchPlayer("Ines")).toBeFocused();
		await expect(match.playtime("Ines")).toHaveText("00:00");

		// The second player can share a name; focus belongs to the new arrival.
		await summary.press("Enter");
		await addLate.press("Enter");
		await input.fill("Ines");
		await input.press("Enter");
		const arrivals = match.benchPlayer("Ines");
		await expect(arrivals).toHaveCount(2);
		await expect(arrivals.last()).toBeFocused();

		await summary.press("Enter");
		await addLate.press("Enter");
		await expect(input).toBeFocused();
		await summary.press("Enter");
		await addLate.press("Enter");
		await expect(input).toBeHidden();
		await expect(summary).toBeFocused();
	});

	test("testing a swap at kickoff keeps focus on Pause when the same team continues", async ({
		startedMatch: match,
	}) => {
		const menu = match.root.locator("#matchMenu");
		await menu.locator("summary").press("Enter");
		await menu
			.getByRole("button", { name: "Testa ett byte (hoppa till slutet)" })
			.press("Enter");
		await expect(menu).not.toHaveAttribute("open");
		await expect(match.swapRows).toHaveCount(0);
		await expect(match.root.locator(".preview-none")).toHaveText(
			"Samma lag fortsätter.",
		);
		await expect(match.pauseButton).toBeFocused();
		await expect(match.time).toHaveText("00:00");
		await match.play(2 / 60);
		await expect(match.pauseButton).toBeFocused();
		await expect(match.time).toHaveText("00:02");
		await expect(match.swapInNewTeamButton).toBeVisible();
	});

	test("testing a swap during play focuses its first action without restarting match time", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(1 / 60);
		await expect(match.time).toHaveText("00:01");
		await expect(match.nextIn).toHaveText(SECOND_SWAP.comingIn);
		await expect(match.nextOut).toHaveText(SECOND_SWAP.goingOut);

		const menu = match.root.locator("#matchMenu");
		await menu.locator("summary").press("Enter");
		await menu
			.getByRole("button", { name: "Testa ett byte (hoppa till slutet)" })
			.press("Enter");
		await expect(menu).not.toHaveAttribute("open");
		await expect(match.swapRows.locator(".swap-title")).toHaveText(
			SECOND_SWAP.substitutions,
		);
		const firstSwap = match.swapRows.first().getByRole("button");
		await expect(firstSwap).toBeFocused();
		await expect(match.time).toHaveText("00:01");
		await match.play(2 / 60);
		await expect(firstSwap).toBeFocused();
		await expect(match.time).toHaveText("00:03");
		await expect(match.swapInNewTeamButton).toBeVisible();
		await match.pauseButton.press("Enter");
		await match.swapInNewTeamButton.press("Enter");
		await expect(match.continueButton).toBeFocused();
		await expect(match.time).toHaveText("00:03");
		await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
		await expect(match.swapAnnouncement).toBeEmpty();
	});

	test("editing the squad goes back to setup with the squad kept", async ({
		startedMatch: match,
		setup,
	}) => {
		await match.editSquad();

		await expect(setup.root).toBeVisible();
		await expect(setup.players).toHaveInputValues(SQUAD);
	});

	test("resetting while a swap is due lets the coach start the clock again", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(10);
		await expect(match.swapInNewTeamButton).toBeVisible();

		await match.resetMatch();

		await expect(match.time).toHaveText("00:00");
		await expect(match.swapInNewTeamButton).toBeHidden();
		await expect(match.swapAnnouncement).toBeEmpty();
		await expect(match.startClockButton).toBeVisible();
		await expect(match.startClockButton).toBeEnabled();
	});

	test("reset asks for a second tap, then starts the match over", async ({
		startedMatch: match,
	}) => {
		await match.playRotationAndSwap();
		await expect(match.swapNumber).toHaveText("2");

		const menu = match.root.locator("#matchMenu");
		await menu.locator("summary").press("Enter");
		await menu
			.getByRole("button", { name: "Nollställ matchen" })
			.press("Enter");
		const confirm = menu.getByRole("button", {
			name: "Tryck igen för att nollställa",
		});
		await expect(confirm).toBeFocused();
		await expect(menu).toHaveAttribute("open", "");
		await confirm.press("Enter");
		await expect(menu).not.toHaveAttribute("open");
		await expect(match.startClockButton).toBeFocused();

		await expect(match.swapNumber).toHaveText("1");
		await expect(match.time).toHaveText("00:00");
		for (const name of SQUAD) {
			await expect(match.playtime(name)).toHaveText("00:00");
		}
	});
});
