import type { Page } from "@playwright/test";
import type { StoredReport } from "../../src/core/report.js";
import { STORAGE_KEYS } from "../../src/sports/football/appStorage.js";
import type { MatchSession } from "../../src/ui/sessionStorage.js";
import { expect, test } from "../fixtures.js";
import { SECOND_SWAP, SQUAD } from "../support/squads.js";

/** Pretend the page was closed for a while: the last save is older. */
async function backdateSave(page: Page, minutes: number): Promise<void> {
	await page.evaluate((ms) => {
		// Session is scoped to the active team (#118): matchplanner:session:v1
		// suffixed with its id.
		const teams = JSON.parse(
			localStorage.getItem("matchplanner:teams:v1") ?? "{}",
		);
		const key = `matchplanner:session:v1:${teams.activeTeamId}`;
		const session = JSON.parse(localStorage.getItem(key) ?? "{}");
		session.lastTickMs -= ms;
		localStorage.setItem(key, JSON.stringify(session));
	}, minutes * 60_000);
}

test.describe("Resuming after the page reloads", () => {
	test("denied session reads block match and setup without replacing the saved record", {
		tag: ["@business", "@critical"],
	}, async ({ startedMatch: match, page }) => {
		const { key, raw } = await page.evaluate(
			({ teams, session }) => {
				const team = localStorage.getItem(teams);
				if (team === null) throw new Error("Missing test team");
				const key = `${session}:${(JSON.parse(team) as { activeTeamId: string }).activeTeamId}`;
				const raw = localStorage.getItem(key);
				localStorage.setItem("test-denied-session", "1");
				return { key, raw };
			},
			{ teams: STORAGE_KEYS.teams, session: STORAGE_KEYS.session },
		);
		expect(raw).not.toBeNull();
		await page.addInitScript((key) => {
			const get = Storage.prototype.getItem;
			Storage.prototype.getItem = function (name) {
				if (name === key && get.call(this, "test-denied-session") === "1")
					throw new Error("Storage unavailable");
				return get.call(this, name);
			};
		}, key);
		await page.reload();
		const alert = page.locator("#app").getByRole("alert");
		await expect(alert).toHaveText(
			"Den sparade matchen kunde inte läsas eller bekräftas. Inga matchuppgifter ersätts. Kontrollera lagringen och försök igen.",
		);
		await expect(match.root).toHaveCount(0);
		await page.goto("./");
		await expect(alert).toBeVisible();
		await page.evaluate(() => localStorage.removeItem("test-denied-session"));
		expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
			raw,
		);
	});

	test("a stale live match cannot discard a different active team's session", {
		tag: ["@business", "@critical"],
	}, async ({ startedMatch: match, page }) => {
		const { key, raw, otherKey, otherRaw } = await page.evaluate(
			({ teams, session }) => {
				const stored = localStorage.getItem(teams);
				if (stored === null) throw new Error("Missing test team");
				const registry = JSON.parse(stored) as {
					schemaVersion: 1;
					activeTeamId: string;
					teams: { id: string; name: string }[];
				};
				const key = `${session}:${registry.activeTeamId}`;
				const raw = localStorage.getItem(key);
				if (raw === null) throw new Error("Missing session");
				const otherKey = `${session}:other`;
				const otherRaw = JSON.stringify({
					...(JSON.parse(raw) as MatchSession),
					matchId: "other-match",
				});
				localStorage.setItem(otherKey, otherRaw);
				localStorage.setItem(
					teams,
					JSON.stringify({
						...registry,
						activeTeamId: "other",
						teams: [...registry.teams, { id: "other", name: "Other" }],
					}),
				);
				return { key, raw, otherKey, otherRaw };
			},
			{ teams: STORAGE_KEYS.teams, session: STORAGE_KEYS.session },
		);
		await match.editSquad();
		await expect(match.root).toBeVisible();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Matchen kunde inte nollställas. Kontrollera lagringen och försök igen.",
		);
		expect(
			await page.evaluate(
				({ key, otherKey }) => [
					localStorage.getItem(key),
					localStorage.getItem(otherKey),
				],
				{ key, otherKey },
			),
		).toEqual([raw, otherRaw]);
	});

	test("live play visibly reports a rejected session write until storage acknowledges recovery", {
		tag: ["@business", "@critical"],
	}, async ({ startedMatch: match, page }) => {
		const { key, raw } = await page.evaluate(
			({ teams, session }) => {
				const team = localStorage.getItem(teams);
				if (team === null) throw new Error("Missing test team");
				const key = `${session}:${(JSON.parse(team) as { activeTeamId: string }).activeTeamId}`;
				const raw = localStorage.getItem(key);
				localStorage.setItem("test-denied-live-write", "1");
				const set = Storage.prototype.setItem;
				Storage.prototype.setItem = function (name, value) {
					if (name === key && this.getItem("test-denied-live-write") === "1")
						return;
					set.call(this, name, value);
				};
				return { key, raw };
			},
			{ teams: STORAGE_KEYS.teams, session: STORAGE_KEYS.session },
		);
		expect(raw).not.toBeNull();
		await match.startClock();
		await match.play(1);
		await expect(page.locator("#clockNotice")).toHaveText(
			"Matchens ändringar kunde inte sparas. De kan gå förlorade vid omladdning. Kontrollera lagringen.",
		);
		expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
			raw,
		);
		await page.evaluate(() =>
			localStorage.removeItem("test-denied-live-write"),
		);
		await match.play(1);
		await expect(page.locator("#clockNotice")).toHaveText("");
		expect(
			await page.evaluate((key) => localStorage.getItem(key), key),
		).not.toBe(raw);
	});

	test("a missing team registry blocks live saving without creating a replacement team", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description: "https://github.com/aydabd/match-planner/issues/503",
		},
	}, async ({ startedMatch: match, page }) => {
		await match.startClock();
		await match.play(1);
		const saved = await page.evaluate(
			({ teams, session }) => {
				const registry = localStorage.getItem(teams);
				if (registry === null) throw new Error("Missing test team");
				const key = `${session}:${(JSON.parse(registry) as { activeTeamId: string }).activeTeamId}`;
				const raw = localStorage.getItem(key);
				if (raw === null) throw new Error("Missing test session");
				localStorage.removeItem(teams);
				return { registry, key, raw };
			},
			{ teams: STORAGE_KEYS.teams, session: STORAGE_KEYS.session },
		);
		await match.play(1);
		await expect(page.locator("#clockNotice")).toHaveText(
			"Matchens ändringar kunde inte sparas. De kan gå förlorade vid omladdning. Kontrollera lagringen.",
		);
		expect(
			await page.evaluate(
				({ teams, key }) => [
					localStorage.getItem(teams),
					localStorage.getItem(key),
				],
				{ teams: STORAGE_KEYS.teams, key: saved.key },
			),
		).toEqual([null, saved.raw]);
		await page.evaluate(
			({ teams, registry }) => localStorage.setItem(teams, registry),
			{ teams: STORAGE_KEYS.teams, registry: saved.registry },
		);
		await match.play(1);
		await expect(page.locator("#clockNotice")).toHaveText("");
		await expect(match.time).toHaveText("03:00");
		const current = await page.evaluate(
			(key) => JSON.parse(localStorage.getItem(key) ?? "null") as MatchSession,
			saved.key,
		);
		expect(current.clock.periodElapsed).toBe(180);
	});

	test("a running match keeps running where it was", async ({
		startedMatch: match,
		page,
	}) => {
		await match.playRotationAndSwap();
		await match.play(4);

		await page.reload();

		await expect(match.root).toBeVisible();
		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.time).toHaveText("14:00");
		await expect(match.periodTimeLeft).toHaveText("06:00 kvar av perioden");
		await expect(match.pitchPlayers).toHaveText(SECOND_SWAP.pitch);
		// Still running: no need to press start again.
		await expect(match.pauseButton).toBeVisible();
		await match.play(1);
		await expect(match.time).toHaveText("15:00");
	});

	test("a match the coach paused stays paused, whatever time passes", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(4);
		await match.pauseButton.click();

		await backdateSave(page, 30);
		await page.reload();

		await expect(match.time).toHaveText("04:00");
		await expect(match.continueButton).toBeVisible();
	});

	test("counts the time the page was away, with the swaps and playtime that follow", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(4);

		await backdateSave(page, 3);
		await page.reload();

		await expect(match.time).toHaveText("07:00");
		await expect(match.playtime("Alva")).toHaveText("07:00");
		await expect(match.pauseButton).toBeVisible();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Klockan fortsatte medan sidan var borta och har räknat in 03:00.",
		);
	});

	test("catch-up cannot hide an unacknowledged live session", {
		tag: ["@business", "@critical"],
	}, async ({ startedMatch: match, page }) => {
		await match.startClock();
		await match.play(4);
		await backdateSave(page, 3);
		const key = await page.evaluate(
			({ teams, session }) => {
				const raw = localStorage.getItem(teams);
				if (raw === null) throw new Error("Missing test team");
				return `${session}:${(JSON.parse(raw) as { activeTeamId: string }).activeTeamId}`;
			},
			{ teams: STORAGE_KEYS.teams, session: STORAGE_KEYS.session },
		);
		await page.addInitScript((key) => {
			const set = Storage.prototype.setItem;
			Storage.prototype.setItem = function (name, value) {
				if (name === key) return;
				set.call(this, name, value);
			};
		}, key);
		await page.reload();
		await expect(match.time).toHaveText("07:00");
		const notice = page.locator("#clockNotice");
		await expect(notice).toHaveText(
			"Matchens ändringar kunde inte sparas. De kan gå förlorade vid omladdning. Kontrollera lagringen.",
		);
		await match.pauseButton.click();
		await page.clock.fastForward(21_000);
		await expect(notice).toHaveText(
			"Matchens ändringar kunde inte sparas. De kan gå förlorade vid omladdning. Kontrollera lagringen.",
		);
	});

	test("keeps the history failure visible if the final period ends while the page is away", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/503#issuecomment-8272281243",
		},
	}, async ({ setup, match, report, page }) => {
		await setup.open();
		await setup.setMatchLength(1, 5);
		await setup.addPlayers(SQUAD);
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		const key = await page.evaluate(
			({ teams, matches }) => {
				const raw = localStorage.getItem(teams);
				if (raw === null) throw new Error("Missing test team");
				const { activeTeamId } = JSON.parse(raw) as { activeTeamId: string };
				const key = `${matches}:${activeTeamId}`;
				localStorage.setItem(key, "[null]");
				return key;
			},
			{ teams: STORAGE_KEYS.teams, matches: STORAGE_KEYS.matches },
		);
		await backdateSave(page, 5);
		await page.reload();
		const notice = page.locator("#clockNotice");
		await expect(notice).toHaveText(
			"Matchhistoriken kunde inte sparas eller läsas. Kontrollera lagringen och försök igen.",
		);
		await expect(match.pitchPlayers.first()).toBeDisabled();
		await expect(
			match.root.locator("#benchList .bench-chip").first(),
		).toBeDisabled();
		await expect(match.root.locator("#addLateBtn")).toBeDisabled();
		await match.pitchPlayers.first().dispatchEvent("click");
		await expect(match.swapPanel).not.toHaveClass(/show/);
		await page.clock.fastForward(21_000);
		await expect(notice).toHaveText(
			"Matchhistoriken kunde inte sparas eller läsas. Kontrollera lagringen och försök igen.",
		);
		await match.showReportButton.click();
		await expect(report.root).toBeVisible();
		await expect(report.root.locator("#reportShareStatus")).toHaveText(
			"Matchhistoriken kunde inte sparas eller läsas. Kontrollera lagringen och försök igen.",
		);
		expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
			"[null]",
		);
	});

	test("reloads and retries an unacknowledged report without changing the saved match facts", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/503#issuecomment-8272548768",
		},
	}, async ({ setup, match, report, page }) => {
		await setup.open();
		await setup.setMatchLength(1, 5);
		await setup.addPlayers(SQUAD);
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		const key = await page.evaluate(
			({ teams, matches, reports }) => {
				const raw = localStorage.getItem(teams);
				if (raw === null) throw new Error("Missing test team");
				const { activeTeamId } = JSON.parse(raw) as { activeTeamId: string };
				const reportKey = `${reports}:${activeTeamId}`;
				localStorage.setItem("test-block-report", "1");
				const set = Storage.prototype.setItem;
				Storage.prototype.setItem = function (name, value) {
					if (name === reportKey && this.getItem("test-block-report") === "1")
						return;
					set.call(this, name, value);
				};
				return `${matches}:${activeTeamId}`;
			},
			{
				teams: STORAGE_KEYS.teams,
				matches: STORAGE_KEYS.matches,
				reports: STORAGE_KEYS.reports,
			},
		);
		await match.endMatch();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Rapporten kunde inte sparas. Kontrollera lagringen och välj Visa matchrapport för att försöka igen.",
		);
		const saved = await page.evaluate((key) => localStorage.getItem(key), key);
		expect(saved).not.toBeNull();
		await page.clock.fastForward(30_000);
		await page.evaluate((coachName) => {
			localStorage.removeItem("test-block-report");
			localStorage.setItem(coachName, "Changed coach");
		}, STORAGE_KEYS.coachName);
		await page.reload();
		await match.showReportButton.click();
		await expect(report.root).toBeVisible();
		expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
			saved,
		);
	});

	test("a running legacy match can complete after storage writes recover", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description: "https://github.com/aydabd/match-planner/issues/503",
		},
	}, async ({ setup, match, report, page }) => {
		await setup.open();
		await setup.setMatchLength(1, 5);
		await setup.addPlayers(SQUAD);
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		const saved = await page.evaluate(
			({ teams, session, reports }) => {
				const registry = localStorage.getItem(teams);
				if (registry === null) throw new Error("Missing test team");
				const { activeTeamId } = JSON.parse(registry) as {
					activeTeamId: string;
				};
				const key = `${session}:${activeTeamId}`;
				const stored = localStorage.getItem(key);
				if (stored === null) throw new Error("Missing session");
				const legacy = JSON.parse(stored) as MatchSession;
				delete legacy.matchId;
				delete legacy.tactics;
				const raw = JSON.stringify(legacy);
				localStorage.setItem(key, raw);
				localStorage.setItem("test-denied-legacy-write", "1");
				return { key, raw, reportKey: `${reports}:${activeTeamId}` };
			},
			{
				teams: STORAGE_KEYS.teams,
				session: STORAGE_KEYS.session,
				reports: STORAGE_KEYS.reports,
			},
		);
		await page.addInitScript((key) => {
			const set = Storage.prototype.setItem;
			Storage.prototype.setItem = function (name, value) {
				if (
					this === localStorage &&
					name === key &&
					this.getItem("test-denied-legacy-write") === "1"
				)
					return;
				set.call(this, name, value);
			};
		}, saved.key);
		await page.reload();
		await expect(match.time).toHaveText("01:00");
		await match.play(1);
		await expect(match.time).toHaveText("02:00");
		await match.endMatch();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Rapporten kunde inte sparas. Kontrollera lagringen och välj Visa matchrapport för att försöka igen.",
		);
		expect(
			await page.evaluate((key) => localStorage.getItem(key), saved.key),
		).toBe(saved.raw);
		await page.evaluate(() =>
			localStorage.removeItem("test-denied-legacy-write"),
		);
		await match.showReportButton.click();
		await expect(report.root).toBeVisible();
		const result = await page.evaluate(({ key, reportKey }) => {
			const session = localStorage.getItem(key);
			const reports = localStorage.getItem(reportKey);
			if (session === null || reports === null)
				throw new Error("Missing saved completion");
			return {
				terminal: JSON.parse(session) as MatchSession,
				reports: JSON.parse(reports) as StoredReport[],
			};
		}, saved);
		expect(result.terminal.matchId).toBeTruthy();
		expect(result.terminal.clock.phase).toBe("finished");
		expect(
			result.reports.map(({ matchId, report }) => ({
				matchId,
				played: report.playedSeconds,
			})),
		).toEqual([{ matchId: result.terminal.matchId, played: 120 }]);
	});

	test("reset after a failed completion records the next match under its own identity", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/503#issuecomment-8272654884",
		},
	}, async ({ setup, match, report, page }) => {
		await setup.open();
		await setup.setMatchLength(1, 5);
		await setup.addPlayers(SQUAD);
		await setup.markGoalkeeper("Hugo");
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		const { key, sessionKey, firstId } = await page.evaluate(
			({ teams, matches, session }) => {
				const raw = localStorage.getItem(teams);
				if (raw === null) throw new Error("Missing team");
				const { activeTeamId } = JSON.parse(raw) as { activeTeamId: string };
				const sessionKey = `${session}:${activeTeamId}`;
				const saved = localStorage.getItem(sessionKey);
				if (saved === null) throw new Error("Missing session");
				const firstId = (JSON.parse(saved) as { matchId: string }).matchId;
				const key = `${matches}:${activeTeamId}`;
				localStorage.setItem(key, "[null]");
				return { key, sessionKey, firstId };
			},
			{
				teams: STORAGE_KEYS.teams,
				matches: STORAGE_KEYS.matches,
				session: STORAGE_KEYS.session,
			},
		);
		await match.keeper.click();
		await expect(match.root.locator("#keeperPanel")).toBeVisible();
		await page.clock.fastForward(5 * 60_000);
		await expect(match.root.locator("#keeperPanel")).toBeHidden();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Matchhistoriken kunde inte sparas eller läsas. Kontrollera lagringen och försök igen.",
		);
		await page.evaluate((key) => localStorage.removeItem(key), key);
		const finishedRaw = await page.evaluate((sessionKey) => {
			const raw = localStorage.getItem(sessionKey);
			const remove = Storage.prototype.removeItem;
			Storage.prototype.removeItem = function (name) {
				if (name === sessionKey) return;
				remove.call(this, name);
			};
			return raw;
		}, sessionKey);
		expect(finishedRaw).not.toBeNull();
		await match.resetMatch();
		await expect(page.locator("#clockNotice")).toHaveText(
			"Matchen kunde inte nollställas. Kontrollera lagringen och försök igen.",
		);
		await expect(match.showReportButton).toBeVisible();
		expect(
			await page.evaluate(
				(sessionKey) => localStorage.getItem(sessionKey),
				sessionKey,
			),
		).toBe(finishedRaw);
		await page.reload();
		await expect(match.showReportButton).toBeVisible();
		await match.resetMatch();
		const secondId = await page.evaluate((sessionKey) => {
			const raw = localStorage.getItem(sessionKey);
			if (raw === null) throw new Error("Missing new session");
			return (JSON.parse(raw) as { matchId: string }).matchId;
		}, sessionKey);
		expect(secondId).not.toBe(firstId);
		await match.startClock();
		await match.play(1);
		await match.endMatch();
		await expect(report.root).toBeVisible();
		expect(
			await page.evaluate((key) => {
				const raw = localStorage.getItem(key);
				if (raw === null) throw new Error("Missing saved history");
				return (JSON.parse(raw) as { audit: { matchId: string } }[]).map(
					(file) => file.audit.matchId,
				);
			}, key),
		).toEqual([secondId]);
	});

	test("a swap that fell due while the page was away shows how late it is", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(4);

		await backdateSave(page, 7);
		await page.reload();

		await expect(match.swapInNewTeamButton).toBeVisible();
		await expect(match.timeLeft).toHaveText("Dags att byta! 01:00 sen");
	});

	test("a period that ended while the page was away is over, not stuck", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(4);

		await backdateSave(page, 30);
		await page.reload();

		await expect(match.timeLeft).toHaveText("Period 1 är slut.");
		await expect(match.periodTimeLeft).toHaveText("00:00 kvar av perioden");
		await expect(match.nextPeriodButton).toBeVisible();
	});

	test("says only what it counted when a period ended while the page was away", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(4);

		await backdateSave(page, 30);
		await page.reload();

		// 4 min were played, the period is 20 min: 16 min more were counted,
		// not the 30 min the page was away.
		await expect(page.locator("#clockNotice")).toHaveText(
			"Klockan fortsatte medan sidan var borta och har räknat in 16:00.",
		);
	});

	test("does not run fast when the device clock jumps back", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(2);

		await page.clock.setSystemTime(new Date("2026-09-05T08:00:00"));
		await match.play(1);

		await expect(match.time).toHaveText("03:00");
	});

	test("a phone that pauses its timers catches up when they run again", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(1);

		// One late timer callback after two minutes of locked screen.
		await page.clock.fastForward(2 * 60_000);

		await expect(match.time).toHaveText("03:00");
		await expect(match.playtime("Alva")).toHaveText("03:00");
	});

	test("a reload mid-swap keeps what's still due and does not repeat the swap already made", async ({
		startedMatch: match,
		page,
	}) => {
		await match.startClock();
		await match.play(10);
		await match.play(20 / 60);
		// Two substitutions are due (Greta in for Ebba, Hugo in for Filip);
		// only the first is made before the reload.
		await match.confirmSwap("Greta");

		await page.reload();

		await expect(match.pitchPlayer("Greta")).toBeVisible();
		await expect(match.benchPlayer("Ebba")).toBeVisible();
		await expect(match.swapRows.locator(".swap-title")).toHaveText([
			"Hugo in för Filip",
		]);
		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 1");

		await match.confirmSwap("Hugo");

		await expect(match.periodAndSwap).toHaveText("Period 1 av 3, byte 2");
		await expect(match.swapRows).toHaveCount(0);
		await expect(match.playtime("Ebba")).toHaveText("10:20");
		await expect(match.playtime("Filip")).toHaveText("10:20");
	});
});

test("invalid recovered actual assignment blocks catch-up without rewriting history or starting fresh", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#392 invalid actual assignment preserves saved facts",
		},
	],
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.play(2);
	const saved = await page.evaluate(() => {
		const key = Object.keys(localStorage).find((key) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!key) throw new Error("Missing saved match");
		const session = JSON.parse(
			localStorage.getItem(key) ?? "null",
		) as MatchSession;
		const current = session.currentAssignment;
		const pitch = current && Object.values(current.zones).flat()[0];
		if (!current || !pitch) throw new Error("Missing observed player");
		current.bench.push(pitch);
		session.lastTickMs = (session.lastTickMs ?? 0) - 180000;
		const raw = JSON.stringify(session);
		localStorage.setItem(key, raw);
		return { key, raw };
	});
	await page.reload();
	await expect(
		page.getByRole("heading", { name: "Sparad match behöver åtgärdas" }),
	).toBeVisible();
	await expect(match.root).toBeHidden();
	await page.clock.fastForward(180000);
	expect(
		await page.evaluate((key) => localStorage.getItem(key), saved.key),
	).toBe(saved.raw);
	const intentKey = await page.evaluate((key) => {
		const intent = key.replace(":session:", ":matchStartIntent:");
		localStorage.setItem(intent, "stale-marker");
		sessionStorage.setItem(`${intent}:snapshot`, "different-tab-marker");
		return intent;
	}, saved.key);
	await page.goto("./");
	await expect(
		page.getByRole("heading", { name: "Sparad match behöver åtgärdas" }),
	).toBeVisible();
	expect(
		await page.evaluate(
			(key) => [
				localStorage.getItem(key),
				sessionStorage.getItem(`${key}:snapshot`),
			],
			intentKey,
		),
	).toEqual([null, null]);
	expect(
		await page.evaluate((key) => localStorage.getItem(key), saved.key),
	).toBe(saved.raw);
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	expect(
		await page.evaluate((key) => localStorage.getItem(key), saved.key),
	).toBe(saved.raw);
	await page.getByRole("button", { name: "Tryck igen för att radera" }).click();
	await expect(page.getByRole("heading", { name: "Ny match" })).toBeVisible();
	expect(
		await page.evaluate((key) => localStorage.getItem(key), saved.key),
	).toBeNull();
});

test("stale recovered rest metadata never creates a new lineup or adds unknown playtime", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#392 stale temporary return does not alter actual facts",
		},
	],
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.play(2);
	await page.getByRole("button", { name: "Ändra nästa uppställning" }).click();
	const editor = page.getByRole("group", { name: "Nästa uppställning" });
	await editor.getByRole("button", { name: "Hugo", exact: true }).click();
	await editor.getByRole("button", { name: "Greta", exact: true }).click();
	await page.getByRole("button", { name: "Klar med ändringar" }).click();
	const before = await page.evaluate(() => {
		const key = Object.keys(localStorage).find((key) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!key) throw new Error("Missing saved match");
		const session = JSON.parse(
			localStorage.getItem(key) ?? "null",
		) as MatchSession;
		const current = session.currentAssignment;
		const zone =
			current &&
			Object.entries(current.zones).find(([, ids]) => ids.length > 0);
		if (!current || !zone?.[1][0]) throw new Error("Missing observed player");
		session.tempSwaps = [
			{
				zoneId: zone[0],
				idx: 0,
				outId: "unknown",
				inId: zone[1][0],
				remainingSeconds: 1,
			},
		];
		session.lastTickMs = (session.lastTickMs ?? 0) - 60000;
		localStorage.setItem(key, JSON.stringify(session));
		return {
			key,
			timeline: session.timeline,
			assignment: current,
			tactics: session.tactics,
			pending: session.pendingSwap,
		};
	});
	await page.reload();
	await expect(match.time).toHaveText("03:00");
	await expect(match.playtime("Alva")).toHaveText("03:00");
	const current = await page.evaluate(
		(key) => JSON.parse(localStorage.getItem(key) ?? "null") as MatchSession,
		before.key,
	);
	expect(current.currentAssignment).toEqual(before.assignment);
	expect(current.timeline).toEqual(before.timeline);
	expect(current.tactics).toEqual(before.tactics);
	expect(current.pendingSwap).toEqual(before.pending);
	expect(current.tempSwaps).toEqual([]);
});

test("a recovered running match without a known wall anchor pauses without retro-credit", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#392 unknown elapsed recovery retains recorded time",
		},
	],
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.play(2);
	await page.evaluate(() => {
		const key = Object.keys(localStorage).find((key) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!key) throw new Error("Missing saved match");
		const saved = JSON.parse(
			localStorage.getItem(key) ?? "null",
		) as MatchSession;
		delete saved.lastTickMs;
		localStorage.setItem(key, JSON.stringify(saved));
	});
	await page.reload();
	await expect(match.time).toHaveText("02:00");
	await expect(match.continueButton).toBeVisible();
	await expect(page.locator("#clockNotice")).toContainText(
		"Tiden sedan matchen sparades är okänd",
	);
	await match.play(1);
	await expect(match.time).toHaveText("02:00");
	await match.continueButton.click();
	await expect(page.locator("#clockNotice")).toBeEmpty();
	await match.play(1);
	await expect(match.time).toHaveText("03:00");
});

test("blocked recovery discard refuses an exact-record replacement after the first confirmation tap", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description:
				"#392 explicit discard only deletes displayed team and raw record",
		},
	],
}, async ({ startedMatch: match, page }) => {
	await match.startClock();
	await match.play(1);
	const key = await page.evaluate(() => {
		const key = Object.keys(localStorage).find((key) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!key) throw new Error("Missing saved match");
		const saved = JSON.parse(
			localStorage.getItem(key) ?? "null",
		) as MatchSession;
		saved.currentAssignment = null;
		localStorage.setItem(key, JSON.stringify(saved));
		return key;
	});
	await page.reload();
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	const replacement = await page.evaluate((key) => {
		const saved = JSON.parse(
			localStorage.getItem(key) ?? "null",
		) as MatchSession;
		saved.matchId = "replacement";
		const raw = JSON.stringify(saved);
		localStorage.setItem(key, raw);
		return raw;
	}, key);
	await page.getByRole("button", { name: "Tryck igen för att radera" }).click();
	await expect(
		page.getByText("Sparningen har ändrats. Ingen match raderades.", {
			exact: false,
		}),
	).toBeVisible();
	expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
		replacement,
	);
	await expect(match.root).toBeHidden();
});

for (const replacementValid of [true, false]) {
	test(`initial record replacement ${replacementValid ? "valid" : "invalid"} is reclassified without overwrite`, {
		tag: ["@business", "@critical"],
		annotation: [
			{
				type: "requirement",
				description:
					"#392 initial recovery classification binds exact captured bytes",
			},
		],
	}, async ({ startedMatch: match, page }) => {
		await match.startClock();
		await match.play(1);
		await match.pauseButton.click();
		const records = await page.evaluate((validReplacement) => {
			const key = Object.keys(localStorage).find((key) =>
				key.startsWith("matchplanner:session:v1:"),
			);
			if (!key) throw new Error("Missing saved match");
			const valid = JSON.parse(
				localStorage.getItem(key) ?? "null",
			) as MatchSession;
			const invalid = { ...valid, currentAssignment: null };
			const prior = JSON.stringify(validReplacement ? invalid : valid);
			const replacement = JSON.stringify(validReplacement ? valid : invalid);
			localStorage.setItem(key, prior);
			return { key, prior, replacement, matchId: valid.matchId };
		}, replacementValid);
		await page.addInitScript(({ key, prior, replacement }) => {
			const get = Storage.prototype.getItem;
			const set = Storage.prototype.setItem;
			Storage.prototype.getItem = function (name) {
				const value = get.call(this, name);
				if (this === localStorage && name === key && value === prior)
					set.call(this, name, replacement);
				return value;
			};
		}, records);
		await page.reload();
		if (replacementValid) {
			await expect(match.root).toBeVisible();
			await expect(match.time).toHaveText("01:00");
			await expect(match.continueButton).toBeVisible();
			const saved = await page.evaluate(
				(key) =>
					JSON.parse(localStorage.getItem(key) ?? "null") as MatchSession,
				records.key,
			);
			expect(saved.matchId).toBe(records.matchId);
			expect(saved.currentAssignment).not.toBeNull();
		} else {
			await expect(
				page.getByRole("heading", { name: "Sparad match behöver åtgärdas" }),
			).toBeVisible();
			await expect(match.root).toBeHidden();
			expect(
				await page.evaluate((key) => localStorage.getItem(key), records.key),
			).toBe(records.replacement);
		}
	});
}
