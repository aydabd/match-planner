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
		page.getByRole("textbox", { name: "Namn, spelare 1" }),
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
	expect(ordinary.local).toHaveLength(2);
	expect(
		ordinary.session.some(([key]) => key.includes(STORAGE_KEYS.draft)),
	).toBe(true);
	const scenario = page.getByText(/^Övningsscenario:/);
	await expect(scenario).toContainText(
		`9 fiktiva spelare · ${DEFAULT_FORMAT.label}`,
	);
	await expect(scenario).toContainText("Du styr själv och kan testa fritt.");
	await page.getByRole("button", { name: "Öva med fiktiva spelare" }).click();
	await expect(
		page.getByRole("button", { name: "Öva med fiktiva spelare" }),
	).toBeVisible();
	await expect(match.root).toBeHidden();
	await expect(scenario).toBeVisible();
	await page.getByRole("button", { name: "Öva med fiktiva spelare" }).click();
	await expect(match.root).toBeVisible();
	await expect(scenario).toBeVisible();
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
		page.getByRole("button", { name: "Lägg till spelare som kom sent" }),
	).toHaveCount(0);
	await expect(page.locator("#teamSwitcher")).toHaveCount(0);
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
	await page.getByRole("button", { name: "Avsluta övningsläge" }).click();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1" }),
	).toHaveValue("Ordinarie demo");
	expect(await ordinaryBytes()).toEqual(ordinary);
	await page.goBack();
	await expect(
		page.getByRole("button", { name: "Öva med fiktiva spelare" }),
	).toBeVisible();
	await expect(page.getByText("Startat och speltid")).toHaveCount(0);
	expect(await ordinaryBytes()).toEqual(ordinary);
	expect(
		await page.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":practice")),
		),
	).toEqual([]);
});
