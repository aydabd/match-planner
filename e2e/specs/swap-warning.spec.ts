import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { formatTime } from "../../src/core/match.js";
import { matchSecond } from "../../src/core/matchClock.js";
import { parseMatchFile } from "../../src/core/matchFile.js";
import { secondsPlayed, swapDelays } from "../../src/core/timeline.js";
import type { MatchSession } from "../../src/ui/sessionStorage.js";
import { expect, test } from "../fixtures.js";
import { SECOND_SWAP, SQUAD } from "../support/squads.js";

// 7v7 with the test squad: a swap every 10 minutes, 3 periods of 20 minutes.

/** The match as the app saved it, read straight from browser storage. */
async function savedMatchRaw(page: Page): Promise<string> {
	const raw = await page.evaluate(() => {
		// Session is scoped to the active team (#118): matchplanner:session:v1
		// suffixed with its id.
		const teams = JSON.parse(
			localStorage.getItem("matchplanner:teams:v1") ?? "{}",
		);
		return localStorage.getItem(
			`matchplanner:session:v1:${teams.activeTeamId}`,
		);
	});
	if (!raw) throw new Error("no saved match");
	return raw;
}

async function savedMatch(page: Page): Promise<MatchSession> {
	return JSON.parse(await savedMatchRaw(page)) as MatchSession;
}

test.describe("The swap warning", () => {
	test("30 seconds before a swap the coach sees who swaps with whom", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(9);
		await expect(match.swapStatus).toBeHidden();

		await match.play(0.5);

		await expect(match.swapStatus).toHaveText("Byte om 00:30");
		await expect(match.swapRows.locator(".swap-title")).toHaveText(
			SECOND_SWAP.substitutions,
		);
		await expect(match.swapRows.locator(".swap-move")).toHaveText(
			SECOND_SWAP.moves,
		);

		await match.play(0.25);
		await expect(match.swapStatus).toHaveText("Byte om 00:15");
	});
});

test.describe("The swap warning with a screen reader or keyboard", () => {
	test("is announced once, keeps focus on Klart, and announces when due", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(9);
		const details = match.root.locator(".next-lineup");
		const summary = details.locator("summary");
		await summary.focus();
		await summary.press("Enter");
		await expect(details).toHaveAttribute("open", "");
		const disclosure = await summary.elementHandle();
		expect(disclosure).not.toBeNull();
		await match.play(2 / 60);
		await expect(summary).toBeFocused();
		await expect(details).toHaveAttribute("open", "");
		expect(await disclosure?.evaluate((node) => node.isConnected)).toBe(true);

		await match.play(28 / 60);
		await expect(match.swapAnnouncement).toHaveText(
			"Byte snart: Greta in för Ebba, Hugo in för Filip.",
		);
		const klart = match.swapRows.first().getByRole("button");
		await expect(klart).toBeFocused();

		await match.play(5 / 60);

		await expect(klart).toBeFocused();
		await expect(match.swapStatus).toHaveText("Byte om 00:25");
		await expect(match.swapAnnouncement).toHaveText(
			"Byte snart: Greta in för Ebba, Hugo in för Filip.",
		);

		await match.play(25 / 60);
		await expect(match.swapAnnouncement).toHaveText(
			"Dags att byta, en i taget eller alla på en gång",
		);
		await expect(klart).toBeFocused();
		await klart.press("Enter");
		const remaining = match.swapRows.getByRole("button");
		await expect(remaining).toBeFocused();
		await remaining.press("Enter");
		await expect(summary).toBeFocused();
		await expect(match.swapAnnouncement).toBeEmpty();
		await expect(match.time).toHaveText("10:00");
		await match.play(1 / 60);
		await expect(match.swapAnnouncement).toBeEmpty();
	});
});

test("unavailable secure RNG preserves the active match during reset and substitution", async ({
	page,
	startedMatch: match,
}) => {
	await match.startClock();
	await match.play(10);
	const before = await savedMatch(page);
	await page.evaluate(() => {
		Object.defineProperty(crypto, "randomUUID", {
			configurable: true,
			value: undefined,
		});
		Object.defineProperty(crypto, "getRandomValues", {
			configurable: true,
			value: undefined,
		});
	});
	const resetError = page.waitForEvent("pageerror");
	await match.resetMatch();
	expect((await resetError).message).toContain(
		"Secure random identifiers are unavailable",
	);
	expect(await savedMatch(page)).toEqual(before);
	await match.root.getByText("Meny", { exact: true }).click();
	const swapError = page.waitForEvent("pageerror");
	await match.confirmSwap("Greta");
	expect((await swapError).message).toContain(
		"Secure random identifiers are unavailable",
	);
	// Restore the browser's real inherited methods; the original pending swap still works.
	await page.evaluate(() => {
		Reflect.deleteProperty(crypto, "randomUUID");
		Reflect.deleteProperty(crypto, "getRandomValues");
	});
	await match.confirmSwap("Greta");
	await expect(match.pitchPlayer("Greta")).toBeVisible();
	const after = await savedMatch(page);
	expect(after.matchId).toBe(before.matchId);
	expect(after.timeline?.filter((e) => e.type === "substitution")).toHaveLength(
		1,
	);
});

test.describe("Limited new-match reset", () => {
	test.beforeEach(async ({ setup }) => {
		await setup.open();
		await setup.addPlayers(SQUAD);
		await setup.markGoalkeeper("Hugo");
		await setup.chooseTeamRules("Ersättare");
		await setup.startMatch();
	});

	test("restores the original paired keeper and lineup after a changed keeper and withdrawal", {
		tag: ["@critical", "@business"],
	}, async ({ page, match }) => {
		const original = await savedMatch(page);
		await match.startClock();
		await match.play(1 / 60);
		await match.keeper.click();
		const panel = match.root.locator("#keeperPanel");
		await panel.getByLabel("Ny målvakt").selectOption({ label: "Greta" });
		await panel.getByRole("button", { name: "Byt målvakt" }).click();
		await expect(match.keeper).toHaveText("Greta");
		await match.takeOutForRestOfMatch("Alva");
		await expect(match.outOfMatch).toContainText("Alva spelar inte mer idag");
		await match.resetMatch();
		await expect(match.time).toHaveText("00:00");
		await expect(match.keeper).toHaveText("Hugo");
		await expect(match.outOfMatch).not.toContainText(
			"Alva spelar inte mer idag",
		);
		const reset = await savedMatch(page);
		expect(reset.matchId).not.toBe(original.matchId);
		expect(reset.keeperId).toBe(original.keeperId);
		expect(reset.currentAssignment).toEqual(original.currentAssignment);
		expect(reset.timeline).toEqual([]);
		expect(reset.schedulerPlayers).toEqual(original.schedulerPlayers);
	});

	test("a late arrival prevents resetting an incompatible origin without changing saved actual facts", {
		tag: ["@critical", "@business"],
	}, async ({ page, match }) => {
		await match.startClock();
		await match.play(1 / 60);
		await match.addLatePlayer("Ines");
		await match.pauseButton.click();
		const before = await savedMatchRaw(page);
		await match.resetMatch();
		await expect(match.root.locator("#clockNotice")).toContainText(
			"Matchen kan inte nollställas",
		);
		await expect(match.time).toHaveText("00:01");
		await expect(match.benchPlayer("Ines")).toBeVisible();
		expect(await savedMatchRaw(page)).toBe(before);
	});

	test("a legacy original without keeper identity can resume but cannot reset", {
		tag: ["@critical", "@business"],
	}, async ({ page, match }) => {
		await match.startClock();
		await match.play(1 / 60);
		await match.pauseButton.click();
		await page.evaluate(() => {
			const teams = JSON.parse(
				localStorage.getItem("matchplanner:teams:v1") ?? "{}",
			);
			const key = `matchplanner:session:v1:${teams.activeTeamId}`;
			const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
			delete saved.limited.kickoffKeeperId;
			localStorage.setItem(key, JSON.stringify(saved));
		});
		await page.reload();
		await expect(match.time).toHaveText("00:01");
		const before = await savedMatchRaw(page);
		await match.resetMatch();
		await expect(match.root.locator("#clockNotice")).toContainText(
			"Matchen kan inte nollställas",
		);
		await expect(match.keeper).toHaveText("Hugo");
		expect(await savedMatchRaw(page)).toBe(before);
	});
});

test.describe("Substituting one player at a time", () => {
	test("each player's minutes change hands when their swap is made", async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(10);
		await match.play(20 / 60);

		await match.confirmSwap("Greta");

		await expect(match.pitchPlayer("Greta")).toBeVisible();
		await expect(match.benchPlayer("Ebba")).toBeVisible();
		await expect(match.swapRows.locator(".swap-title")).toHaveText([
			"Hugo in för Filip",
		]);
		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 1");

		await match.play(40 / 60);
		await match.confirmSwap("Hugo");

		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.time).toHaveText("11:00");
		await expect(match.swapRows).toHaveCount(0);
		await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
		await expect(match.playtime("Greta")).toHaveText("00:40");
		await expect(match.playtime("Ebba")).toHaveText("10:20");
		await expect(match.playtime("Hugo")).toHaveText("00:00");
		await expect(match.playtime("Filip")).toHaveText("11:00");
	});

	test("a swap can be made early, while the warning is showing", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(9.75);
		await expect(match.time).toHaveText("09:45");

		await match.confirmSwap("Greta");
		await match.confirmSwap("Hugo");

		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.playtime("Ebba")).toHaveText("09:45");
		await expect(match.time).toHaveText("09:45");
		await expect(match.timeLeft).toHaveText("10:00 kvar till nästa byte");
		await match.play(0.25);
		await expect(match.time).toHaveText("10:00");
		await expect(match.timeLeft).toHaveText("09:45 kvar till nästa byte");
		const saved = await savedMatch(page);
		expect(swapDelays(saved.timeline).map((d) => [d.plannedAt, d.at])).toEqual([
			[600, 585],
			[600, 585],
		]);
		await page.reload();
		await expect(match.time).toHaveText("10:00");
		await expect(match.timeLeft).toHaveText("09:45 kvar till nästa byte");
	});

	test('"Byt in nya laget" makes the remaining swaps at once', async ({
		startedMatch: match,
	}) => {
		await match.startClock();
		await match.play(10);
		await match.confirmSwap("Greta");

		await match.swapInNewTeamButton.press("Enter");

		await expect(match.pauseButton).toBeFocused();
		await expect(match.time).toHaveText("10:00");
		await expect(match.swapAnnouncement).toBeEmpty();
		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
		await expect(match.benchPlayers).toHaveText(SECOND_SWAP.bench);
	});
});

test.describe("The match timeline", () => {
	test("gives exactly the minutes shown on screen, and records how late each swap was", async ({
		startedMatch: match,
		page,
	}) => {
		// Two late swaps, a temporary swap, a period break and a new period.
		await match.startClock();
		await match.play(10.5);
		await match.confirmSwap("Greta");
		await match.play(0.5);
		await match.confirmSwap("Hugo");
		await match.play(2);
		await match.swapTemporarily("Alva", "Ebba", "1 min");
		await match.play(7);
		await expect(match.nextPeriodButton).toBeVisible();
		await match.nextPeriodButton.click();
		await match.play(3);
		await match.pauseButton.click();

		const saved = await savedMatch(page);
		const now = matchSecond(saved.clock, saved.plan);
		const played = secondsPlayed(saved.timeline, now);
		const idOf = Object.fromEntries(
			Object.entries(saved.playerNames).map(([id, name]) => [name, id]),
		);

		for (const name of SQUAD) {
			const fromTimeline = played[idOf[name] ?? ""]?.total ?? 0;
			await expect(match.playtime(name)).toHaveText(formatTime(fromTimeline));
			const byLine = Object.values(played[idOf[name] ?? ""]?.byZone ?? {});
			expect(byLine.reduce((sum, s) => sum + s, 0)).toBe(fromTimeline);
		}
		expect(
			swapDelays(saved.timeline).map((d) => [
				saved.playerNames[d.inId],
				d.delaySeconds,
			]),
		).toEqual([
			["Greta", 30],
			["Hugo", 60],
		]);
	});
});

test("coach edits the next lineup without applying it until confirmation", async ({
	startedMatch: match,
	page,
}) => {
	await match.startClock();
	await match.play(1);
	await page.getByRole("button", { name: "Ändra nästa uppställning" }).click();
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	await editor.getByRole("button", { name: "Hugo", exact: true }).click();
	await editor.getByRole("button", { name: "Greta", exact: true }).click();
	await expect(match.benchPlayer("Hugo")).toBeVisible();
	await expect(match.benchPlayer("Greta")).toBeVisible();
	await page.getByRole("button", { name: "Klar med ändringar" }).click();
	await match.play(9.5);
	await match.swapInNewTeamButton.click();
	await expect(match.pitchPlayer("Hugo")).toBeVisible();
	await expect(match.pitchPlayer("Greta")).toBeVisible();
	const saved = await savedMatch(page);
	const idOf = (name: string) =>
		Object.entries(saved.playerNames).find(([, n]) => n === name)?.[0];
	expect(saved.currentAssignment?.zones.fwd).toContain(idOf("Greta"));
	expect(swapDelays(saved.timeline).map((d) => d.delaySeconds)).toEqual([
		30, 30,
	]);
});

test("coach reset restores the original proposal and never changes the live lineup", async ({
	startedMatch: match,
	page,
}) => {
	await match.startClock();
	await match.play(9.5);
	const edit = page.getByRole("button", { name: "Ändra nästa uppställning" });
	await edit.focus();
	await edit.press("Enter");
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	await expect(editor.getByRole("button").first()).toBeFocused();
	const hugo = editor.getByRole("button", { name: "Hugo", exact: true });
	await hugo.focus();
	await hugo.press("Enter");
	await expect(hugo).toBeFocused();
	const ebba = editor.getByRole("button", { name: "Ebba", exact: true });
	await ebba.focus();
	await ebba.press("Enter");
	await expect(ebba).toBeFocused();
	const reset = editor.getByRole("button", {
		name: "Återställ automatiskt förslag",
	});
	await reset.focus();
	await reset.press("Enter");
	await expect(reset).toBeFocused();
	await match.play(1 / 60);
	await expect(reset).toBeFocused();
	const done = editor.getByRole("button", { name: "Klar med ändringar" });
	await done.focus();
	await done.press("Enter");
	await expect(edit).toBeFocused();
	await expect(match.swapRows.locator(".swap-title")).toHaveText(
		SECOND_SWAP.substitutions,
	);
	await expect(match.benchPlayer("Hugo")).toBeVisible();
	await match.play(1);
	await match.endMatch();
	await expect(page.locator("#reportCoachChangeList")).toContainText(
		"Planerat byte 10:00 blev inte helt bekräftat",
	);
	await expect(page.locator("#matchFileSaveBtn")).toBeEnabled();
});

test("the period break closes a focused next-lineup editor without applying its draft", async ({
	setup,
	match,
	page,
}) => {
	await setup.open();
	await setup.setMatchLength(2, 5);
	await setup.addPlayers(SQUAD);
	await setup.startMatch();
	await match.startClock();
	await match.play(4 + 58 / 60);
	await expect(match.time).toHaveText("04:58");
	const before = await savedMatch(page);

	const edit = page.getByRole("button", { name: "Ändra nästa uppställning" });
	await edit.press("Enter");
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	const hugo = editor.getByRole("button", { name: "Hugo", exact: true });
	await hugo.press("Enter");
	const ebba = editor.getByRole("button", { name: "Ebba", exact: true });
	await ebba.press("Enter");
	await expect(ebba).toBeFocused();
	await match.play(1 / 60);
	await expect(ebba).toBeFocused();

	await match.play(1 / 60);
	await expect(editor).toBeHidden();
	await expect(edit).toBeHidden();
	await expect(match.root.locator(".next-lineup summary")).toBeFocused();
	await expect(match.nextPeriodButton).toBeVisible();
	await expect(match.swapAnnouncement).toBeEmpty();
	await expect(match.time).toHaveText("05:00");
	await expect(match.periodTimeLeft).toHaveText("00:00 kvar av perioden");
	const after = await savedMatch(page);
	expect(after.currentAssignment).toEqual(before.currentAssignment);
	expect(after.pendingSwap).toBeNull();
});

test("coach chooses a different bench player and retains the edited plan after reload", async ({
	startedMatch: match,
	page,
}) => {
	await match.startClock();
	await match.play(9.5);
	await page.getByRole("button", { name: "Ändra nästa uppställning" }).click();
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	await editor.getByRole("button", { name: "Hugo", exact: true }).click();
	await editor.getByRole("button", { name: "Ebba", exact: true }).click();
	await editor.getByRole("button", { name: "Klar med ändringar" }).click();
	await page.reload();
	await expect(match.benchPlayer("Hugo")).toBeVisible();
	await expect(match.pitchPlayer("Ebba")).toBeVisible();
	await match.play(1);
	await match.swapInNewTeamButton.click();
	await expect(match.pitchPlayer("Greta")).toBeVisible();
	await expect(match.benchPlayer("Hugo")).toBeVisible();
	await expect(match.pitchPlayer("Ebba")).toBeVisible();
	await expect(match.pitchPlayers).toHaveCount(6);
	await match.endMatch();
	await expect(page.locator("#reportCoachChangeList")).toContainText(
		"Tränaren frångick automatiskt förslag",
	);
	await expect(page.locator("#matchFileSaveBtn")).toBeEnabled();
});

test("duplicate names identify the exact players in the plan and after recovery", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "https://github.com/aydabd/match-planner/issues/377",
	},
}, async ({ setup, match, page }) => {
	await setup.open();
	await setup.addPlayers([
		"Alva",
		"Bo",
		"Cleo",
		"Dino",
		"Alex",
		"Filip",
		"Alex",
		"Hugo",
	]);
	await setup.startMatch();
	await expect(match.pitchPlayer("Alex (5)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alex \(7\)$/ }),
	).toBeVisible();
	await expect(match.pitchPlayer("Alva")).toBeVisible();
	const initial = await savedMatch(page);
	const outId = initial.schedulerOrder[4];
	const inId = initial.schedulerOrder[6];
	expect(outId).not.toBe(inId);
	expect(initial.playerNames[outId ?? ""]).toBe("Alex");
	expect(initial.playerNames[inId ?? ""]).toBe("Alex");

	await match.startClock();
	await match.play(1);
	await expect(match.nextIn).toHaveText(["Alex (7)", "Hugo"]);
	await expect(match.nextOut).toHaveText(["Alex (5)", "Filip"]);
	await match.play(8.5);
	await page.getByRole("button", { name: "Ändra nästa uppställning" }).click();
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	const incoming = editor.getByRole("button", {
		name: "Alex (7)",
		exact: true,
	});
	await incoming.press("Enter");
	await expect(incoming).toHaveAttribute("aria-pressed", "true");
	await expect(
		editor.getByRole("button", { name: "Alex (5)", exact: true }),
	).toHaveAttribute("aria-pressed", "false");
	await incoming.press("Enter");
	await page.getByRole("button", { name: "Klar med ändringar" }).click();
	await expect(match.swapAnnouncement).toContainText(
		"Alex (7) in för Alex (5)",
	);
	await match.play(0.5);
	await page
		.getByRole("button", {
			name: "Klart: Alex (7) in för Alex (5)",
			exact: true,
		})
		.tap();
	await expect(match.pitchPlayer("Alex (7)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alex \(5\)$/ }),
	).toBeVisible();
	await page.reload();
	await expect(match.pitchPlayer("Alex (7)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alex \(5\)$/ }),
	).toBeVisible();
	await expect(match.time).toHaveText("10:00");
	const after = await savedMatch(page);
	expect(after.playerNames).toEqual(initial.playerNames);
	expect(after.currentAssignment?.bench).toContain(outId);
	expect(Object.values(after.currentAssignment?.zones ?? {}).flat()).toContain(
		inId,
	);
	expect(after.timeline).toContainEqual(
		expect.objectContaining({ type: "substitution", inId, outId }),
	);
	await match.confirmSwap("Hugo");
	await match.endMatch();
	await expect(
		page.locator("#reportPlaytime").getByText("Alex", { exact: true }),
	).toHaveCount(2);
	const download = page.waitForEvent("download");
	await page.locator("#matchFileSaveBtn").click();
	const file = parseMatchFile(
		JSON.parse(await readFile(await (await download).path(), "utf8")),
	);
	expect(
		file.squad.players.filter((p) => p.name === "Alex").map((p) => p.id),
	).toEqual([outId, inId]);
	expect(file.squad.players.some((p) => p.name.includes("Alex ("))).toBe(false);
});

test("a late duplicate updates existing labels without changing the saved clock or names", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "https://github.com/aydabd/match-planner/issues/377",
	},
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.play(1);
	await match.pauseButton.click();
	await expect(match.pitchPlayer("Alva")).toBeVisible();
	const initial = await savedMatch(page);
	await match.addLatePlayer("Alva");
	await expect(match.pitchPlayer("Alva (1)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alva \(9\)$/ }),
	).toBeVisible();
	await expect(match.time).toHaveText("01:00");
	const after = await savedMatch(page);
	expect(after.clock).toEqual(initial.clock);
	expect(after.playerNames[after.schedulerOrder[0] ?? ""]).toBe("Alva");
	expect(after.playerNames[after.schedulerOrder[8] ?? ""]).toBe("Alva");
	await page.reload();
	await expect(match.pitchPlayer("Alva (1)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alva \(9\)$/ }),
	).toBeVisible();
	await expect(match.time).toHaveText("01:00");
	await match.pitchPlayer("Alva (1)").tap();
	await match.benchPlayer("Alva (9)").tap();
	await expect(match.swapPanel).toContainText("Alva (9)");
	await expect(match.swapPanel).toContainText("Alva (1)");
	await match.swapPanel
		.getByRole("button", { name: "Till nästa byte", exact: true })
		.tap();
	await expect(match.pitchPlayer("Alva (9)")).toBeVisible();
	await expect(
		match.benchPlayers.filter({ hasText: /^Alva \(1\)$/ }),
	).toBeVisible();
	await expect(match.time).toHaveText("01:00");
	await match.takeOutForRestOfMatch("Alva (9)");
	await expect(match.outOfMatch).toContainText("Alva (9)");
	const returned = await savedMatch(page);
	expect(
		returned.schedulerPlayers[returned.schedulerOrder[8] ?? ""]?.unavailable,
	).toBe(true);
	expect(
		returned.schedulerPlayers[returned.schedulerOrder[0] ?? ""]?.unavailable,
	).toBe(false);
	await match.outOfMatch
		.getByRole("button", { name: "Tillbaka i truppen: Alva (9)", exact: true })
		.tap();
	await expect(match.outOfMatch).toBeHidden();
	const restored = await savedMatch(page);
	expect(
		restored.schedulerPlayers[restored.schedulerOrder[8] ?? ""]?.unavailable,
	).toBe(false);
});

for (const trigger of ["expiry", "undo"] as const) {
	test(`actual rest ${trigger} invalidates edited recommendation and stale confirmation cannot change membership`, {
		tag: ["@business", "@critical"],
		annotation: [
			{
				type: "requirement",
				description:
					"#392 real rest returns invalidate stale pending choices only",
			},
		],
	}, async ({ startedMatch: match, page }) => {
		await match.startClock();
		await match.play(8.5);
		await match.swapTemporarily("Alva", "Greta", "1 min");
		await match.swapTemporarily("Bo", "Hugo", "2 min");
		await page
			.getByRole("button", { name: "Ändra nästa uppställning" })
			.click();
		const draft = await savedMatch(page);
		const current = draft.currentAssignment;
		const next = draft.pendingSwap?.next;
		if (!current || !next) throw new Error("Missing current/next lineup");
		const nextPitch = Object.values(next.zones).flat();
		const alreadyIncoming = nextPitch.some((id) => current.bench.includes(id));
		const first = nextPitch[0];
		const second = alreadyIncoming ? nextPitch[1] : current.bench[0];
		if (!first || !second) throw new Error("Missing editable pair");
		const firstName = draft.playerNames[first];
		const secondName = draft.playerNames[second];
		if (!firstName || !secondName) throw new Error("Missing player labels");
		const editor = page.getByRole("group", { name: "Nästa uppställning" });
		await editor.getByRole("button", { name: firstName, exact: true }).click();
		await editor.getByRole("button", { name: secondName, exact: true }).click();
		await page.getByRole("button", { name: "Klar med ändringar" }).click();
		const stale = await match.swapRows
			.getByRole("button")
			.first()
			.elementHandle();
		if (!stale) throw new Error("Missing confirmation control");
		const before = await savedMatch(page);
		expect(before.pendingSwap?.automatic).toBeDefined();
		if (trigger === "expiry") {
			await match.play(1);
			await expect(match.pitchPlayer("Alva")).toBeVisible();
			await expect(match.benchPlayer("Bo")).toContainText("tillbaka om 01:00");
		} else {
			await match.undoTemporarySwaps();
			await expect(match.pitchPlayer("Alva")).toBeVisible();
			await expect(match.pitchPlayer("Bo")).toBeVisible();
		}
		const after = await savedMatch(page);
		expect(after.pendingSwap?.automatic).toBeUndefined();
		if (trigger === "undo") expect(after.pendingSwap).toBeNull();
		expect(
			after.timeline.filter((event) => event.type === "substitution"),
		).toEqual(before.timeline.filter((event) => event.type === "substitution"));
		await stale.evaluate((node) => {
			if (node instanceof HTMLElement) node.click();
		});
		await stale.dispose();
		expect(await savedMatch(page)).toEqual(after);
	});
}

test("editing the proposal during the bulk confirmation animation cannot apply a stale decision", {
	tag: ["@critical", "@business"],
	annotation: [
		{
			type: "requirement",
			description: "#392 delayed confirmation binds exact current proposal",
		},
	],
}, async ({ startedMatch: match, page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await match.startClock();
	await match.play(10);
	const before = await savedMatch(page);
	await match.swapInNewTeamButton.press("Enter");
	const edit = page.getByRole("button", { name: "Ändra nästa uppställning" });
	await edit.press("Enter");
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	await editor
		.getByRole("button", { name: "Hugo", exact: true })
		.press("Enter");
	await editor
		.getByRole("button", { name: "Ebba", exact: true })
		.press("Enter");
	await editor
		.getByRole("button", { name: "Klar med ändringar" })
		.press("Enter");
	const edited = await savedMatch(page);
	expect(edited.pendingSwap?.next).not.toEqual(before.pendingSwap?.next);
	await page.clock.runFor(380);
	const after = await savedMatch(page);
	expect(after.currentAssignment).toEqual(before.currentAssignment);
	expect(after.timeline).toEqual(before.timeline);
	expect(after.tactics).toEqual(before.tactics);
	expect(after.pendingSwap).toEqual(edited.pendingSwap);
	await match.swapInNewTeamButton.press("Enter");
	await page.clock.runFor(380);
	const confirmed = await savedMatch(page);
	expect(confirmed.pendingSwap).toBeNull();
	expect(confirmed.currentAssignment).toEqual(edited.pendingSwap?.next);
	expect(
		confirmed.timeline.filter((event) => event.type === "substitution").length,
	).toBeGreaterThan(
		before.timeline.filter((event) => event.type === "substitution").length,
	);
});
