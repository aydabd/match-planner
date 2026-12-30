import {
	type DrivePayload,
	payloadFileName,
} from "../../src/core/drivePayload.js";
import { formatTime } from "../../src/core/match.js";
import {
	encryptJson,
	securePackageToJson,
} from "../../src/core/securePackage.js";
import { newRoster, rosterToJson } from "../../src/core/storage.js";
import {
	EMPTY_TEAMS_FILE,
	teamsFileToJson,
	withActiveTeam,
	withTeam,
} from "../../src/core/teams.js";
import {
	STORAGE_KEYS,
	teamScoped,
} from "../../src/sports/football/appStorage.js";
import { DEFAULT_FORMAT } from "../../src/sports/football/formations.js";
import { makeMatchFile } from "../../tests/support/matchFiles.js";
import { expect, test } from "../fixtures.js";

test.skip(
	process.env.VITE_MATCHPLANNER_PREVIEW !== "1",
	"Requires a preview build and its commit-specific base path",
);

test("preview keeps the release storage, other previews and offline data untouched", async ({
	page,
	setup,
	data,
}) => {
	await setup.open();
	await page.evaluate(() => {
		localStorage.setItem("matchplanner:teams:v1", "release sentinel");
		sessionStorage.setItem(
			"preview:/other/:matchplanner:teams:v1",
			"other preview",
		);
	});
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await setup.addPlayers(["Demo 1"]);
	await page.reload();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
	).toHaveValue("Demo 1");

	await page.getByText("Om appen och sparad data", { exact: true }).click();
	await expect(page.locator("body")).not.toContainText(/Drive|offlinekopia/, {
		useInnerText: true,
	});
	await expect(
		page.getByRole("link", { name: "Hämta in och spara data", exact: true }),
	).toBeVisible();
	await page.goto("statistics/");
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Hämta in och spara data", exact: true }),
	).toBeVisible();
	await page.goto("about/");
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(page.locator("body")).not.toContainText(
		"Sidan fungerar utan nät.",
		{ useInnerText: true },
	);

	await data.goto();
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(data.driveConnectButton).toBeHidden();
	await expect(page.locator("body")).not.toContainText("Drive", {
		useInnerText: true,
	});
	const payload: DrivePayload = {
		schemaVersion: 1,
		kind: "match",
		teamId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
		match: makeMatchFile({
			matchId: "demo-preview-match",
			names: Array.from({ length: 9 }, (_, i) => `Demo ${i + 1}`),
		}),
	};
	const password = "fiktiv-testkod";
	await data.chooseFiles([
		{
			name: await payloadFileName(payload),
			contents: securePackageToJson(await encryptJson(password, payload)),
		},
	]);
	await expect(data.importPasswordField).toBeVisible();
	await data.unlock(password);
	await expect(data.importApplyButton).toBeEnabled();
	await data.importApplyButton.click();
	await expect(data.importPlacement).toBeVisible();
	await expect(data.importPlacement).not.toContainText("Drive", {
		useInnerText: true,
	});
	await data
		.placementButton(data.importPlacement, "Slå ihop med det här laget")
		.click();
	await expect(data.importPlacement).not.toContainText("Drive", {
		useInnerText: true,
	});
	await data.placementButton(data.importPlacement, "Slå ihop").click();
	await expect(data.messages).toHaveText(["1 ny match lästes in."]);
	await expect(data.count).toHaveText("1 match över 1 månad.");
	await expect(data.importDriveHint).toBeHidden();
	const storage = await page.evaluate(async () => ({
		release: localStorage.getItem("matchplanner:teams:v1"),
		other: sessionStorage.getItem("preview:/other/:matchplanner:teams:v1"),
		previewKeys: Object.keys(sessionStorage).filter((key) =>
			key.startsWith(`preview:${location.pathname.replace(/data\/$/, "")}:`),
		),
		workers: await navigator.serviceWorker.getRegistrations(),
	}));
	expect(storage.release).toBe("release sentinel");
	expect(storage.other).toBe("other preview");
	expect(storage.previewKeys.length).toBeGreaterThan(0);
	expect(storage.workers).toHaveLength(0);
});

test("fictional practice advances real periods and keeps ordinary records unchanged", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/305 (preview simulation)",
	},
}, async ({ page, setup, match, history }) => {
	await setup.open();
	await setup.addPlayers(["Ordinarie demo"]);
	const teamId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
	const teams = teamsFileToJson(
		withActiveTeam(
			withTeam(EMPTY_TEAMS_FILE, {
				id: teamId,
				name: "Fiktivt produktionslag",
			}),
			teamId,
		),
	);
	const roster = newRoster({
		formatId: DEFAULT_FORMAT.id,
		players: [{ id: "prod-demo-1", name: "Fiktiv produktion" }],
	});
	const releaseEntries: [string, string][] = [
		[STORAGE_KEYS.teams, teams],
		[teamScoped(STORAGE_KEYS.draft, teamId), rosterToJson(roster)],
	];
	await page.evaluate((entries) => {
		for (const [key, value] of entries) localStorage.setItem(key, value);
	}, releaseEntries);
	const ordinaryBytes = () =>
		page.evaluate(() => {
			const entries = (store: Storage): [string, string | null][] =>
				Array.from({ length: store.length }, (_, i) => store.key(i))
					.filter((key): key is string => key !== null)
					.sort()
					.map((key) => [key, store.getItem(key)]);
			return {
				local: entries(localStorage),
				session: entries(sessionStorage).filter(
					([key]) => !key.includes(":practice"),
				),
			};
		});
	const ordinary = await ordinaryBytes();
	const navLabels = await page.locator("#pageNav a").allTextContents();
	const positions = () =>
		page.evaluate(() => {
			const y = (id: string) =>
				document.querySelector(id)?.getBoundingClientRect().top ?? -1;
			return [
				y(".football-intro-banner"),
				y("#pageNav"),
				y("#teamSwitcher"),
				y(".intro"),
			];
		});
	const ordinaryPositions = await positions();
	expect(ordinaryPositions).toEqual(
		[...ordinaryPositions].sort((a, b) => a - b),
	);
	expect(ordinary.local).toHaveLength(2);
	expect(
		ordinary.session.some(([key]) => key.includes(STORAGE_KEYS.draft)),
	).toBe(true);
	const scenario = page.getByText(/^Övningsscenario:/);
	await expect(scenario).toContainText("fiktiva spelare");
	await expect(scenario).toContainText("Du styr själv och kan testa fritt.");
	await page.getByRole("button", { name: "Öva med fiktiva spelare" }).click();
	await expect(
		page.getByRole("button", { name: "Numrerad trupp" }),
	).toBeVisible();
	await expect(match.root).toBeHidden();
	await expect(scenario).toBeVisible();
	await page.getByRole("button", { name: "Numrerad trupp" }).click();
	await expect(page).toHaveURL(/\/practice\/start\//);
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
	).toHaveValue("Spelare 1");
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
	).toHaveJSProperty("readOnly", true);
	await expect(
		setup.teamSizes.getByRole("radio", { name: "7v7" }),
	).toBeChecked();
	await expect(
		page.getByRole("textbox", { name: /^Namn, spelare / }),
	).toHaveCount(9);
	await expect(page.locator("#teamSwitcherNewBtn")).toBeDisabled();
	await expect(page.locator("#pageNav a")).toHaveText(navLabels);
	const practicePositions = await positions();
	expect(practicePositions).toEqual(
		[...practicePositions].sort((a, b) => a - b),
	);
	const originalViewport = page.viewportSize();
	if (!originalViewport) throw new Error("Missing viewport");
	for (const width of [320, 390, 1280]) {
		await page.setViewportSize({ width, height: originalViewport.height });
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
	}
	await page.setViewportSize(originalViewport);
	await expect(page.locator("#dataOpenBtn")).toHaveAttribute(
		"aria-disabled",
		"true",
	);
	await expect(page.locator("#dataOpenBtn")).toHaveCSS("cursor", "not-allowed");
	await expect(page.locator("label.file-btn")).toHaveCSS(
		"cursor",
		"not-allowed",
	);
	await page.locator("#addPlayerBtn").click();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 10" }),
	).toHaveValue("Spelare 10");
	await page.getByRole("link", { name: "Om", exact: true }).click();
	await expect(page).toHaveURL(/\/practice\/about\//);
	await expect(page.locator("#policyRules article").first()).toBeVisible();
	await page.getByRole("link", { name: "Start", exact: true }).click();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
	).toHaveValue("Spelare 1");
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 10" }),
	).toHaveValue("Spelare 10");
	await page.getByRole("button", { name: "Ta bort Spelare 10" }).click();
	await page.reload();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 10" }),
	).toHaveCount(0);
	await page.locator("#startMatchBtn").click();
	await expect(match.root).toBeVisible();
	await expect(page.getByText("Övningsläge – fiktiva spelare")).toBeVisible();
	const advance = page.getByRole("button", { name: "+30 sekunder" });
	const end = page.getByRole("button", { name: "Till periodslut" });
	const checkpoint = page.getByRole("button", {
		name: "Till nästa byteskontroll",
	});
	await expect(checkpoint).toBeDisabled();
	await expect(advance).toBeDisabled();
	await match.startClock();
	await page.clock.runFor(10000);
	await expect(match.time).toHaveText("00:10");
	await advance.click();
	await expect(match.time).toHaveText("00:40");
	const on = (await match.pitchPlayers.allTextContents())[0];
	const off = (await match.benchPlayers.allTextContents())[0];
	if (!on || !off) throw new Error("Missing fictional players");
	await match.swapTemporarily(on, off, "Till nästa byte");
	await expect(match.pitchPlayer(off)).toBeVisible();
	await expect(
		page.getByRole("button", {
			name: "Lägg till spelare som kom sent",
			includeHidden: true,
		}),
	).toHaveCount(1);
	await expect(page.locator("#teamSwitcherNewBtn")).toBeDisabled();
	await page.clock.runFor(1000);
	await expect(match.time).toHaveText("00:41");
	await page.clock.setSystemTime(
		await page.evaluate(() => Date.now() + 120000),
	);
	await page.reload();
	await expect(match.time).toHaveText("00:41");
	await expect(match.pitchPlayer(off)).toBeVisible();
	await expect(advance).toBeEnabled();
	expect(await ordinaryBytes()).toEqual(ordinary);
	await page.clock.runFor(1000);
	await expect(match.time).toHaveText("00:42");
	await match.pauseButton.click();
	await page.clock.runFor(10000);
	await expect(match.time).toHaveText("00:42");
	await expect(advance).toBeDisabled();
	await expect(checkpoint).toBeDisabled();
	await match.continueButton.click();
	await page.clock.runFor(1000);
	await expect(match.time).toHaveText("00:43");
	const lineupBeforeCheckpoint = await match.pitchPlayers.allTextContents();
	await checkpoint.click();
	await expect(match.time).toHaveText(
		formatTime(DEFAULT_FORMAT.defaultRotationSeconds),
	);
	await expect(match.swapStatus).toHaveText(
		"Dags att byta, en i taget eller alla på en gång",
	);
	await expect(match.swapInNewTeamButton).toBeVisible();
	await expect(match.swapRows.first()).toBeVisible();
	await expect(match.pitchPlayers).toHaveText(lineupBeforeCheckpoint);
	await expect(checkpoint).toBeDisabled();
	await page.clock.fastForward(
		(roster.periodSeconds - roster.rotationSeconds + 10) * 1000,
	);
	await expect(match.time).toHaveText("20:00");
	await page.clock.runFor(10000);
	await expect(match.time).toHaveText("20:00");
	await expect(end).toBeDisabled();
	await expect(checkpoint).toBeDisabled();
	await match.nextPeriodButton.click();
	const secondPeriodFirstLineup = await match.pitchPlayers.allTextContents();
	await checkpoint.click();
	await expect(match.time).toHaveText("30:00");
	await expect(match.swapInNewTeamButton).toBeVisible();
	await match.swapInNewTeamButton.click();
	await expect(match.swapInNewTeamButton).toBeHidden();
	await expect(checkpoint).toBeDisabled();
	const secondPeriodSecondLineup = await match.pitchPlayers.allTextContents();
	await end.click();
	await match.nextPeriodButton.click();
	const thirdPeriodLineup = await match.pitchPlayers.allTextContents();
	await advance.click();
	await match.root.locator("#matchMenu summary").press("Enter");
	await page
		.getByRole("button", { name: "Lägg till spelare som kom sent" })
		.press("Enter");
	const late = match.root.getByLabel("Namn på spelaren som kom sent");
	await expect(late).toHaveValue("Spelare 10");
	await expect(late).toHaveJSProperty("readOnly", true);
	await late.press("Enter");
	await expect(match.benchPlayer("Spelare 10")).toBeVisible();
	await expect(match.playtime("Spelare 10")).toHaveText("00:00");
	await end.click();
	await expect(page).toHaveURL(/\/practice\/report\//);
	await expect(
		page.getByRole("heading", { name: "Speltid", exact: true }),
	).toBeVisible();
	const expected = [
		{ name: on, firstPeriod: 40 },
		{ name: off, firstPeriod: roster.periodSeconds - 40 },
	].map(({ name, firstPeriod }) => {
		const secondPeriod =
			(secondPeriodFirstLineup.includes(name) ? roster.rotationSeconds : 0) +
			(secondPeriodSecondLineup.includes(name)
				? roster.periodSeconds - roster.rotationSeconds
				: 0);
		const thirdPeriod = thirdPeriodLineup.includes(name)
			? roster.periodSeconds
			: 0;
		return {
			name,
			periods: [firstPeriod, secondPeriod, thirdPeriod],
			total: firstPeriod + secondPeriod + thirdPeriod,
		};
	});
	for (const player of expected) {
		const cells = page
			.locator("#reportPlaytime")
			.getByRole("row")
			.filter({
				has: page.getByRole("rowheader", { name: player.name, exact: true }),
			})
			.getByRole("cell");
		await expect(cells.first()).toHaveText(formatTime(player.total));
		for (const [index, seconds] of player.periods.entries()) {
			await expect(cells.nth(index + 1)).toHaveText(formatTime(seconds));
		}
		await expect(cells.last()).toContainText(
			formatTime(roster.periods * roster.periodSeconds - player.total),
		);
	}
	const lateCells = page
		.locator("#reportPlaytime")
		.getByRole("row")
		.filter({
			has: page.getByRole("rowheader", {
				name: "Spelare 10 · Kom sent",
				exact: true,
			}),
		})
		.getByRole("cell");
	await expect(lateCells.first()).toHaveText("00:00");
	await expect(lateCells.last()).toHaveText("19:30");
	await expect(page.locator("#reportCoachChangeList")).toContainText(
		"Period 1, 00:40: Tränaren gjorde ett manuellt byte utan schemalagd tid.",
	);
	const scheduledSwap = page
		.locator("#reportSwaps tbody tr")
		.first()
		.getByRole("cell");
	await expect(scheduledSwap.nth(0)).toHaveText("2");
	await expect(scheduledSwap.nth(1)).toHaveText("30:00");
	await expect(scheduledSwap.nth(2)).toHaveText("30:00");
	await expect(scheduledSwap.nth(3)).toHaveText("i tid");
	await expect(
		page.getByRole("button", { name: "Spara matchfil" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Kopiera som text" }),
	).toHaveCount(0);
	await expect(page.locator("#reportDeviations textarea")).toHaveCount(0);
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(page.getByText("1 match över 1 månad.")).toBeVisible();
	await expect(page.getByText("Startat och speltid")).toBeVisible();
	for (const player of expected) {
		const cells = history
			.row("Startat och speltid", player.name)
			.getByRole("cell");
		await expect(cells.first()).toHaveText("1");
		await expect(cells.nth(3)).toHaveText(
			`${Math.round(player.total / 60)} min`,
		);
		await expect(cells.nth(4)).toHaveText(
			`${Math.round(player.total / 60)} min`,
		);
	}
	await expect(
		page
			.getByRole("row")
			.filter({
				has: page.getByRole("rowheader", { name: "Spelare 1", exact: true }),
			})
			.first(),
	).toContainText("60 min");
	await page.getByRole("link", { name: "Säsongsrapport", exact: true }).click();
	await expect(page).toHaveURL(/\/practice\/seasonReport\//);
	await expect(
		page.locator("#historyResults .season-report-player").first(),
	).toBeVisible();
	await expect(page.locator("#seasonReportPassword")).toBeDisabled();
	await page.getByRole("button", { name: "Avsluta övningsläge" }).click();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
	).toHaveValue("Ordinarie demo");
	expect(await ordinaryBytes()).toEqual(ordinary);
	await page.goBack();
	await expect(
		page.getByRole("button", { name: "Numrerad trupp" }),
	).toBeVisible();
	await expect(page.getByText("Startat och speltid")).toHaveCount(0);
	expect(await ordinaryBytes()).toEqual(ordinary);
	expect(
		await page.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":practice")),
		),
	).toEqual([]);
});

test("ordinary and practice coaches see equal outcomes for the same fictional match", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/305 (practice journey parity)",
	},
}, async ({ page, setup, match, history }) => {
	const names = Array.from({ length: 9 }, (_, i) => `Spelare ${i + 1}`);
	async function coachJourney(mode: "ordinary" | "practice") {
		await setup.open();
		if (mode === "practice") {
			const invite = page.getByRole("button", {
				name: "Öva med fiktiva spelare",
			});
			await invite.click();
			await page.getByRole("button", { name: "Numrerad trupp" }).click();
		} else {
			await setup.addPlayers(names);
			await setup.markGoalkeeper("Spelare 1");
		}
		await expect(setup.players).toHaveInputValues(names);
		await setup.setMatchLength(1, 5);
		await setup.minutesBetweenSwaps.fill("2");
		await setup.minutesBetweenSwaps.blur();
		await setup.startButton.click();
		await match.startClock();
		await page.clock.runFor(10000);
		const advance = async () => {
			if (mode === "practice")
				await page.getByRole("button", { name: "+30 sekunder" }).click();
			else await page.clock.fastForward(30000);
		};
		await advance();
		await expect(match.time).toHaveText("00:40");
		const initial = await match.pitchPlayers.allTextContents();
		const on = initial[0];
		const off = (await match.benchPlayers.allTextContents())[0];
		if (!on || !off) throw new Error("Missing fictional players");
		await match.swapTemporarily(on, off, "Till nästa byte");
		await expect(match.pitchPlayer(off)).toBeVisible();
		await advance();
		await expect(match.time).toHaveText("01:10");
		await match.root.locator("#matchMenu summary").press("Enter");
		await page
			.getByRole("button", { name: "Lägg till spelare som kom sent" })
			.press("Enter");
		const late = match.root.getByLabel("Namn på spelaren som kom sent");
		if (mode === "ordinary") await late.fill("Spelare 10");
		await expect(late).toHaveValue("Spelare 10");
		await late.press("Enter");
		await expect(match.benchPlayer("Spelare 10")).toBeVisible();
		await expect(match.playtime("Spelare 10")).toHaveText("00:00");
		if (mode === "practice")
			await page.getByRole("button", { name: "Till periodslut" }).click();
		else await page.clock.fastForward(230000);
		await expect(
			page.getByRole("heading", { name: "Speltid", exact: true }),
		).toBeVisible();
		const lateRow = page
			.locator("#reportPlaytime")
			.getByRole("row")
			.filter({
				has: page.getByRole("rowheader", {
					name: "Spelare 10 · Kom sent",
					exact: true,
				}),
			});
		await expect(lateRow.getByRole("cell").first()).toHaveText("00:00");
		await expect(lateRow.getByRole("cell").last()).toHaveText("03:50");
		const reportRows = await page
			.locator("#reportPlaytime tbody tr")
			.allTextContents();
		const changes = await page.locator("#reportCoachChangeList").textContent();
		await page.getByRole("link", { name: "Statistik", exact: true }).click();
		await expect(history.count).toHaveText("1 match över 1 månad.");
		const stats = await Promise.all(
			[...names, "Spelare 10"].map(async (name) => {
				const row = history.row("Startat och speltid", name);
				await expect(row).toBeVisible();
				return row.getByRole("cell").allTextContents();
			}),
		);
		return { initial, reportRows: reportRows.sort(), changes, stats };
	}
	const practice = await test.step("Practice synthetic coach journey", () =>
		coachJourney("practice"));
	await page.getByRole("button", { name: "Avsluta övningsläge" }).click();
	const ordinary = await test.step("Ordinary synthetic coach journey", () =>
		coachJourney("ordinary"));
	expect(practice).toEqual(ordinary);
});

test("named practice squad loads existing fictional match history once", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description:
			"https://github.com/aydabd/match-planner/issues/305 (fictional fixture reuse)",
	},
}, async ({ page, setup, history, match }) => {
	await setup.open();
	await setup.addPlayers(["Ordinarie demo"]);
	const first = page.getByRole("textbox", {
		name: "Namn, spelare 1",
		exact: true,
	});
	const enter = async (label: string, size = "7v7") => {
		await page.getByRole("button", { name: "Öva med fiktiva spelare" }).click();
		await expect(page.getByRole("button", { name: label })).toBeDisabled();
		await page
			.getByRole("combobox", { name: "Spelform (fiktiv trupp)" })
			.selectOption(size);
		await page.getByRole("button", { name: label }).click();
		await expect(first).toHaveValue("Alva");
		await expect(first).toHaveJSProperty("readOnly", true);
	};
	const exit = async () => {
		await page.getByRole("button", { name: "Avsluta övningsläge" }).click();
		await expect(first).toHaveValue("Ordinarie demo");
	};
	await enter("Fiktiv trupp Röda");
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(history.count).toHaveText(
		"Inga matcher än. Spela en match eller läs in matchfiler.",
	);
	await exit();
	await enter("Fiktiv trupp med 8 exempelmatcher");
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(history.count).toHaveText("8 matcher över 1 månad.");
	await expect(
		history.row("Startat och speltid", "Alva").getByRole("cell").nth(3),
	).toHaveText("160 min");
	await exit();
	await enter("Fiktiv trupp med säsongshistorik");
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(history.count).toHaveText("6 matcher över 6 månader.");
	const alva = history.row("Startat och speltid", "Alva");
	await expect(alva.getByRole("cell").nth(0)).toHaveText("6");
	await expect(alva.getByRole("cell").nth(3)).toHaveText("120 min");
	await page.getByRole("link", { name: "Start", exact: true }).click();
	await page.reload();
	await expect(first).toHaveValue("Alva");
	await setup.setMatchLength(1, 5);
	await setup.startButton.click();
	await match.startClock();
	await expect(match.pitchPlayer("Alva")).toBeVisible();
	await page.getByRole("button", { name: "Till periodslut" }).click();
	await expect(
		page.getByRole("heading", { name: "Speltid", exact: true }),
	).toBeVisible();
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(history.count).toHaveText(/^7 matcher över /);
	await expect(alva.getByRole("cell").nth(3)).toHaveText("125 min");
	await page.reload();
	await expect(history.count).toHaveText(/^7 matcher över /);
	await exit();
	await page.getByRole("link", { name: "Statistik", exact: true }).click();
	await expect(history.count).toHaveText(
		"Inga matcher än. Spela en match eller läs in matchfiler.",
	);
});

for (const [size, players, historyLabel, count, minutes] of [
	[
		"5v5",
		7,
		"Fiktiv trupp med 8 exempelmatcher",
		"8 matcher över 1 månad.",
		360,
	],
	[
		"9v9",
		11,
		"Fiktiv trupp med säsongshistorik",
		"6 matcher över 6 månader.",
		450,
	],
	[
		"11v11",
		13,
		"Fiktiv trupp med 8 exempelmatcher",
		"8 matcher över 1 månad.",
		640,
	],
] as const) {
	test(`named ${size} practice uses its fictional roster and actual history`, {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/305 (fictional fixture formats)",
		},
	}, async ({ page, setup, history, match }) => {
		await setup.open();
		await setup.addPlayers(["Ordinarie demo"]);
		await page.getByRole("button", { name: "Öva med fiktiva spelare" }).click();
		const choice = page.getByRole("button", { name: historyLabel });
		await expect(choice).toBeDisabled();
		await page
			.getByRole("combobox", { name: "Spelform (fiktiv trupp)" })
			.selectOption(size);
		await choice.click();
		await expect(
			setup.teamSizes.getByRole("radio", { name: size }),
		).toBeChecked();
		await expect(
			page.getByRole("textbox", { name: /^Namn, spelare / }),
		).toHaveCount(players);
		await page.getByRole("link", { name: "Statistik", exact: true }).click();
		await expect(history.count).toHaveText(count);
		await expect(
			history.row("Startat och speltid", "Alva").getByRole("cell").nth(3),
		).toHaveText(`${minutes} min`);
		await page.getByRole("link", { name: "Start", exact: true }).click();
		await page.reload();
		await expect(
			setup.teamSizes.getByRole("radio", { name: size }),
		).toBeChecked();
		if (size === "11v11") {
			await expect(setup.periodMinutes).toHaveValue("40");
			await expect(setup.elevenDuration).toHaveValue("");
			await setup.elevenDuration.selectOption("15");
			await expect(setup.periodMinutes).toHaveValue("40");
			await setup.elevenDuration.selectOption("manual");
		}
		await setup.setMatchLength(1, 5);
		await setup.startButton.click();
		await match.startClock();
		await expect(match.pitchPlayer("Alva")).toBeVisible();
		await page.getByRole("button", { name: "Till periodslut" }).click();
		await page.getByRole("link", { name: "Statistik", exact: true }).click();
		await expect(
			history.row("Startat och speltid", "Alva").getByRole("cell").nth(3),
		).toHaveText(`${minutes + 5} min`);
		await page.getByRole("button", { name: "Avsluta övningsläge" }).click();
		await expect(
			page.getByRole("textbox", { name: "Namn, spelare 1", exact: true }),
		).toHaveValue("Ordinarie demo");
	});
}
