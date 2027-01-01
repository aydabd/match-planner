import { expect, test } from "../fixtures.js";
import { SQUAD } from "../support/squads.js";

// 7v7: 6 outfield players plus a keeper. The test squad has 8 players.

test.describe("Goalkeepers", () => {
	test.beforeEach(async ({ setup }) => {
		await setup.open();
		await setup.addPlayers(SQUAD);
	});

	test("marking a goalkeeper picks the starting keeper and needs one more player", async ({
		setup,
	}) => {
		await expect(setup.startingKeeper).toBeHidden();
		await expect(setup.squadCount).toHaveText("8 av minst 6");

		await setup.markGoalkeeper("Hugo");

		await expect(setup.startingKeeper).toBeVisible();
		await expect(setup.startingKeeper).toHaveValue(/p\d+/);
		await expect(setup.startingKeeper.locator("option:checked")).toHaveText(
			"Hugo",
		);
		await expect(setup.squadCount).toHaveText("8 av minst 7");
	});

	test("an unassigned goalkeeper can be explicitly selected from the bench", async ({
		setup,
		match,
	}) => {
		const name = "Greta";
		await setup.startMatch();
		const empty = match.pitchArea.getByRole("button", {
			name: "Välj målvakt",
		});
		await expect(empty).toBeVisible();
		await expect(empty).toHaveAccessibleDescription("Målvakt");
		await expect(match.keeper).toHaveCount(0);
		await empty.press("Enter");
		const panel = match.root.locator("#keeperPanel");
		const select = panel.getByLabel("Ny målvakt");
		const confirm = panel.getByRole("button", { name: "Byt målvakt" });
		await expect(select).toHaveValue("");
		await expect(confirm).toBeDisabled();
		await select.selectOption({ label: name });
		await confirm.press("Enter");
		await expect(match.keeper).toHaveText(name);
		await expect(match.keeper).toBeFocused();
		await expect(empty).toHaveCount(0);
		await expect(match.pitchPlayers).toHaveCount(6);
		await expect(match.benchPlayers).toHaveCount(1);
		await match.startClock();
		await match.play(1 / 60);
		await expect(match.time).toHaveText("00:01");
		await match.resetMatch();
		await expect(match.keeper).toHaveText(name);
		await expect(match.pitchPlayers).toHaveCount(6);
		await expect(match.benchPlayers).toHaveCount(1);
		expect(
			[
				...(await match.pitchPlayers.allTextContents()),
				...(await match.benchPlayers.allTextContents()),
				await match.keeper.innerText(),
			].sort(),
		).toEqual([...SQUAD].sort());
	});

	test("a ready pitch keeper selection refuses a guessed cover and a deliberate bench choice succeeds", {
		tag: ["@critical", "@business"],
		annotation: {
			type: "requirement",
			description: "#392 A2a explicit keeper membership",
		},
	}, async ({ setup, match }) => {
		await setup.startMatch();
		const pitch = await match.pitchPlayers.allTextContents();
		const bench = await match.benchPlayers.allTextContents();
		await match.pitchArea.getByRole("button", { name: "Välj målvakt" }).click();
		const panel = match.root.locator("#keeperPanel");
		const select = panel.getByLabel("Ny målvakt");
		const confirm = panel.getByRole("button", { name: "Byt målvakt" });
		await select.selectOption({ label: "Alva" });
		await confirm.click();
		await expect(panel.getByRole("status")).toContainText(
			"Alva kan inte gå i mål just nu",
		);
		await expect(match.keeper).toHaveCount(0);
		await expect(match.pitchPlayers).toHaveText(pitch);
		await expect(match.benchPlayers).toHaveText(bench);
		await expect(match.time).toHaveText("00:00");
		await select.selectOption({ label: "Greta" });
		await confirm.click();
		await expect(match.keeper).toHaveText("Greta");
		await expect(match.pitchPlayers).toHaveText(pitch);
	});

	test("a stale break keeper choice does not start the next period or change saved facts", {
		tag: ["@critical", "@business"],
		annotation: {
			type: "requirement",
			description: "#392 A2a atomic period keeper choice",
		},
	}, async ({ setup, match, page }) => {
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(20);
		await expect(match.nextPeriodKeeper).toBeVisible();
		await match.nextPeriodKeeper.selectOption({ label: "Alva" });
		await match.takeOutForRestOfMatch("Alva");
		const before = await page.evaluate(() => {
			const key = Object.keys(localStorage).find((key) =>
				key.startsWith("matchplanner:session:v1:"),
			);
			if (!key) throw new Error("Missing saved match");
			return { key, raw: localStorage.getItem(key) };
		});
		await match.nextPeriodButton.click();
		await expect(match.root.locator("#clockNotice")).toContainText(
			"Nästa period kan inte startas",
		);
		await expect(match.time).toHaveText("20:00");
		await expect(match.keeper).toHaveText("Hugo");
		expect(
			await page.evaluate((key) => localStorage.getItem(key), before.key),
		).toBe(before.raw);
		await match.nextPeriodKeeper.selectOption({ label: "Hugo (målvakt)" });
		await match.nextPeriodButton.click();
		await expect(match.periodAndSwap).toContainText("Period 2 av 3");
		await expect(match.keeper).toHaveText("Hugo");
	});

	test("completed and recovered completed matches refuse keeper edits without changing facts", {
		tag: ["@critical", "@business"],
		annotation: {
			type: "requirement",
			description: "#392 A2a completed keeper integrity",
		},
	}, async ({ setup, match, report, page }) => {
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		await match.keeper.click();
		const panel = match.root.locator("#keeperPanel");
		await panel.getByLabel("Ny målvakt").selectOption({ label: "Greta" });
		await match.endMatch();
		await report.backButton.click();
		for (let visit = 0; visit < 2; visit++) {
			await expect(match.showReportButton).toBeVisible();
			const before = await page.evaluate(() => {
				const key = Object.keys(localStorage).find((key) =>
					key.startsWith("matchplanner:session:v1:"),
				);
				if (!key) throw new Error("Missing saved match");
				return { key, raw: localStorage.getItem(key) };
			});
			await expect(match.keeper).toHaveText("Hugo");
			await expect(match.keeper).toBeDisabled();
			await match.keeper.dispatchEvent("click");
			await expect(panel).toBeHidden();
			await panel.locator("#keeperPanelConfirm").dispatchEvent("click");
			await expect(match.keeper).toHaveText("Hugo");
			expect(
				await page.evaluate((key) => localStorage.getItem(key), before.key),
			).toBe(before.raw);
			if (visit === 0) await page.reload();
		}
	});

	test("kickoff closes vacant keeper selection and temporary swaps cannot introduce a keeper", async ({
		setup,
		match,
	}) => {
		await setup.startMatch();
		await match.pitchArea.getByRole("button", { name: "Välj målvakt" }).click();
		const panel = match.root.locator("#keeperPanel");
		await panel.getByLabel("Ny målvakt").selectOption({ label: "Alva" });
		await match.startClock();
		await expect(panel).toBeHidden();
		await expect(
			match.pitchArea.locator(".keeper-unassigned-status"),
		).toHaveText(
			"Målvakt ej vald. Välj målvakt före avspark eller i truppinställningarna.",
		);
		await expect(
			match.pitchArea.getByRole("button", { name: "Välj målvakt" }),
		).toHaveCount(0);
		await match.swapTemporarily("Alva", "Greta", "1 min");
		await match.play(1);
		await expect(match.pitchPlayer("Alva")).toBeVisible();
		await expect(match.keeper).toHaveCount(0);
		await expect(match.pitchPlayers).toHaveCount(6);
		await expect(match.benchPlayers).toHaveCount(2);
		await expect(match.time).toHaveText("01:00");
	});

	test("limited rules require a starting keeper in setup and reset preserves the vacant goal", async ({
		setup,
		match,
	}) => {
		await setup.chooseTeamRules("Ersättare");
		await setup.startMatch();
		await expect(
			match.pitchArea.locator(".keeper-unassigned-status"),
		).toHaveText(
			"Målvakt ej vald. Välj startande målvakt i truppinställningarna.",
		);
		await expect(
			match.pitchArea.getByRole("button", { name: "Välj målvakt" }),
		).toHaveCount(0);
		await match.startClock();
		await match.play(1 / 60);
		await expect(match.limitedStatus).toHaveText(
			"Byten kvar 5/5 · Tillfällen kvar 3/3",
		);
		await match.resetMatch();
		await expect(match.keeper).toHaveCount(0);
		await expect(match.pitchPlayers).toHaveCount(6);
		await expect(match.benchPlayers).toHaveCount(2);
		await expect(
			match.pitchArea.getByRole("button", { name: "Välj målvakt" }),
		).toHaveCount(0);
	});

	test("the keeper stays in goal while the outfield rotates, and earns minutes", async ({
		setup,
		match,
	}) => {
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();

		await expect(match.keeper).toHaveText("Hugo");
		await expect(match.pitchPlayers).not.toContainText(["Hugo"]);
		await expect(match.benchPlayer("Hugo")).toHaveCount(0);

		await match.playRotationAndSwap();

		await expect(match.keeper).toHaveText("Hugo");
		await expect(match.pitchPlayers).toHaveCount(6);
		await expect(match.playtime("Hugo")).toHaveText("10:00");
		await expect(
			match.root.locator(".pt-name", { hasText: "Hugo" }),
		).toContainText("i mål");
	});

	test("at a period break another keeper can take over for the next period", async ({
		setup,
		match,
	}) => {
		await setup.markGoalkeeper("Hugo");
		await setup.markGoalkeeper("Greta");
		await setup.startMatch();
		await match.playRotationAndSwap();
		await match.keeper.focus();
		await match.play(10);
		await expect(match.keeper).toBeFocused();
		await expect(match.nextPeriodKeeper).toBeVisible();

		await match.nextPeriodKeeper.selectOption({ label: "Greta (målvakt)" });
		await match.nextPeriodButton.click();

		await expect(match.keeper).toHaveText("Greta");
		await expect(match.nextPeriodKeeper).toBeHidden();
		// Hugo now plays outfield or rests like everyone else.
		const hugoPlays = match.root
			.locator("#pitch .chip:not(.gk), #benchList .bench-name")
			.filter({ hasText: "Hugo" });
		await expect(hugoPlays).toHaveCount(1);
	});

	test("the keeper can be changed mid-period, e.g. after an injury", async ({
		setup,
		match,
	}) => {
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(3);

		const panel = match.root.locator("#keeperPanel");
		await match.keeper.press("Enter");
		await expect(panel).toBeVisible();
		const select = panel.getByLabel("Ny målvakt");
		await select.selectOption({ label: "Greta" });
		await panel.getByRole("button", { name: "Avbryt" }).press("Enter");
		await expect(panel).toBeHidden();
		await expect(match.keeper).toHaveText("Hugo");
		await expect(match.keeper).toBeFocused();
		await expect(match.time).toHaveText("03:00");

		await match.keeper.press("Enter");
		await expect(panel).toBeVisible();
		await select.selectOption({ label: "Greta" });
		const confirm = panel.getByRole("button", { name: "Byt målvakt" });
		await confirm.focus();
		await match.play(1 / 60);
		await expect(confirm).toBeFocused();
		await expect(select.locator("option:checked")).toHaveText("Greta");
		await confirm.press("Enter");
		await expect(panel).toBeHidden();
		await expect(match.keeper).toBeFocused();
		await expect(match.time).toHaveText("03:01");

		await expect(match.keeper).toHaveText("Greta");
		await expect(match.pitchPlayers.or(match.benchPlayers)).toContainText([
			"Hugo",
		]);
	});
	test("a blocked keeper change keeps the selected player, status and keyboard focus", async ({
		setup,
		match,
	}) => {
		await setup.removePlayer("Greta");
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(1 / 60);
		await expect(match.benchPlayers).toHaveCount(0);

		// With seven players and no bench, a defender who has played cannot
		// then take the attacker's seat when changing keeper.
		const panel = match.root.locator("#keeperPanel");
		const select = panel.getByLabel("Ny målvakt");
		const confirm = panel.getByRole("button", { name: "Byt målvakt" });
		await match.keeper.press("Enter");
		await select.selectOption({ label: "Alva" });
		await confirm.press("Enter");
		await expect(match.keeper).toHaveText("Alva");
		await expect(match.keeper).toBeFocused();
		const lineup = await match.pitchPlayers.allTextContents();

		await match.keeper.press("Enter");
		await select.selectOption({ label: "Cleo" });
		await confirm.press("Enter");

		await expect(panel).toBeVisible();
		await expect(select.locator("option:checked")).toHaveText("Cleo");
		await expect(confirm).toBeFocused();
		await expect(panel.getByRole("status")).toContainText(
			"Cleo kan inte gå i mål just nu",
		);
		await expect(match.keeper).toHaveText("Alva");
		await expect(match.pitchPlayers).toHaveText(lineup);
		await expect(match.benchPlayers).toHaveCount(0);
		await expect(match.time).toHaveText("00:01");
		await match.play(1 / 60);
		await expect(confirm).toBeFocused();
		await expect(select.locator("option:checked")).toHaveText("Cleo");
		await expect(panel.getByRole("status")).toContainText(
			"Cleo kan inte gå i mål just nu",
		);
		await expect(match.time).toHaveText("00:02");
	});
});

test("duplicate keeper names stay distinct in setup and live keeper selection", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "https://github.com/aydabd/match-planner/issues/377",
	},
}, async ({ setup, match }) => {
	await setup.open();
	await setup.addPlayers([
		"Alva",
		"Bo",
		"Cleo",
		"Dino",
		"Ebba",
		"Kim (8) (målvakt)",
		"Kim",
		"Kim",
	]);
	await expect(setup.players).toHaveInputValues([
		"Alva",
		"Bo",
		"Cleo",
		"Dino",
		"Ebba",
		"Kim (8) (målvakt)",
		"Kim",
		"Kim",
	]);
	await expect(
		setup.root.getByRole("button", { name: "Ta bort Kim (7)", exact: true }),
	).toHaveCount(1);
	await expect(
		setup.root.getByRole("button", { name: "Ta bort Kim (8)", exact: true }),
	).toHaveCount(1);
	await setup.markGoalkeeper("Kim (7)");
	await setup.markGoalkeeper("Kim (8)");
	await expect(setup.startingKeeper.locator("option")).toHaveText([
		"Kim (7)",
		"Kim (8)",
	]);
	await setup.startingKeeper.selectOption({ label: "Kim (7)" });
	await setup.startMatch();
	await expect(match.keeper).toHaveAccessibleName("Kim (7)");
	await match.startClock();
	await match.keeper.press("Enter");
	const select = match.root.getByLabel("Ny målvakt");
	await expect(
		select
			.locator("option")
			.filter({ hasText: /^Kim \(8\) \(målvakt\) \(6\)$/ }),
	).toHaveCount(1);
	await select.selectOption({ label: "Kim (8) (målvakt) (8)" });
	await match.addLatePlayer("Kim");
	await expect(select.locator("option:checked")).toHaveText(
		"Kim (8) (målvakt) (8)",
	);
	await expect(
		select.locator("option").filter({ hasText: /^Kim \(9\)$/ }),
	).toHaveCount(1);
	await match.root.getByRole("button", { name: "Byt målvakt" }).press("Enter");
	await expect(match.keeper).toHaveAccessibleName("Kim (8)");
	await expect(match.keeper).toBeFocused();
	await expect(
		match.benchPlayers.filter({ hasText: /^Kim \(7\)$/ }),
	).toBeVisible();
});
