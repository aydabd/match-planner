import { devices, expect, type Page, test } from "@playwright/test";
import { DataPage } from "../pages/DataPage.js";
import { HistoryPage } from "../pages/HistoryPage.js";
import { MatchPage } from "../pages/MatchPage.js";
import { ReportPage } from "../pages/ReportPage.js";
import { SetupPage } from "../pages/SetupPage.js";
import { TeamSwitcher } from "../pages/TeamSwitcher.js";
import { SQUAD } from "../support/squads.js";
import { migrationServer, prepareMigration } from "./fixture.ts";

async function installClock(page: Page) {
	const start = new Date("2026-09-05T09:00:00");
	await page.clock.install({ time: new Date(start.getTime() - 60_000) });
	await page.clock.pauseAt(start);
}

const storageSnapshot = (page: Page) =>
	page.evaluate(() =>
		Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b)),
	);

test("legacy installed worker upgrades without losing coach data or capturing sibling routes", async ({
	browser,
}) => {
	const fixture = prepareMigration(process.env);
	console.log(
		`Legacy migration ${fixture.mode}: candidate ${fixture.version} ${fixture.commit}`,
	);
	const server = await migrationServer(fixture.old, fixture.candidate);
	// HTTP(S) uses a non-forwarding proxy, including worker fetches. Browser loopback
	// bypass is intentional for the local fixture, not an OS-level egress policy.
	const context = await browser
		.newContext({
			...devices["Pixel 7"],
			baseURL: server.url,
			serviceWorkers: "allow",
			proxy: { server: new URL(server.url).origin, bypass: "127.0.0.1" },
			reducedMotion: "reduce",
			locale: "sv-SE",
		})
		.catch(async (error: unknown) => {
			await server.close();
			throw error;
		});
	try {
		const page = await context.newPage();
		await installClock(page);
		const setup = new SetupPage(page);
		const match = new MatchPage(page);
		const report = new ReportPage(page);
		const team = new TeamSwitcher(page);
		await setup.open();
		await page.waitForFunction(
			() => navigator.serviceWorker.controller !== null,
		);
		await page.reload();
		await expect(page.locator("[data-app-version]").first()).toHaveText(
			"0.28.0",
		);
		await setup.addPlayers(SQUAD);
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		await match.endMatch();
		await expect(report.playtimeRows).toHaveCount(SQUAD.length);
		const bookmark = page.url();
		expect(new URL(bookmark).searchParams.get("matchId")).toBeTruthy();
		await page.goto("statistics/anteckningar/");
		const history = new HistoryPage(page);
		await history.choosePlayerForNotes(SQUAD[0]);
		await history.addDevelopmentNote({
			area: "Tekniskt",
			note: "Synthetic migration note",
		});
		await expect(history.developmentNotes()).toContainText([
			"2026-09-05 · Tekniskt: Synthetic migration note",
		]);
		await setup.open();
		await team.createTeam("Migration test B");
		await setup.addPlayers(SQUAD.map((name) => `${name} B`));
		await setup.startMatch();
		await match.startClock();
		await match.play(1);
		const out = await match.pitchPlayers.first().textContent();
		const incoming = await match.benchPlayers.first().textContent();
		if (!out || !incoming) throw new Error("Missing synthetic lineup");
		// Use the old app's actual substitution workflow, not a crafted session.
		await match.pitchPlayers.first().click();
		await match.benchPlayer(incoming.trim()).click();
		await match.swapPanel
			.getByRole("button", { name: "1 min", exact: true })
			.click();
		await match.pauseButton.click();
		await expect(match.pitchPlayer(incoming.trim())).toBeVisible();
		await expect(match.pitchPlayer(out.trim())).toHaveCount(0);
		const pausedTime = await match.time.textContent();
		const lineup = await match.pitchPlayers.allTextContents();
		await page.evaluate(async () => {
			localStorage.setItem("migration-other-app", "preserve");
			localStorage.setItem(
				"matchplanner:basketball:matches:v1:t1",
				"basketball-sentinel",
			);
			localStorage.setItem(
				"matchplanner:handball:matches:v1:t1",
				"handball-sentinel",
			);
			await (await caches.open("matchplanner-basketball-v1.0.0")).put(
				`${location.origin}/match-planner/directory/`,
				new Response("foreign-cache"),
			);
			await caches.open("fotbollsbyten-v1");
		});
		const oldStorage = await storageSnapshot(page);
		const savedSession = oldStorage.find(([key]) =>
			key.startsWith("matchplanner:session:v1:"),
		);
		if (!savedSession) throw new Error("Missing old saved session");
		const oldSession = JSON.parse(savedSession[1]) as Record<string, unknown>;
		expect(oldSession.running).toBe(false);
		expect(Array.isArray(oldSession.timeline)).toBe(true);
		expect(oldSession.tempSwaps).toEqual(
			expect.arrayContaining([expect.any(Object)]),
		);
		expect(await page.evaluate(() => caches.keys())).toContain(
			"matchplanner-v0.28.0",
		);
		const oldTab = await context.newPage();
		await installClock(oldTab);
		await oldTab.goto("data/");
		await expect(new DataPage(oldTab).root).toBeVisible();
		// Keep the old controlled document open during the worker update.
		server.upgrade();
		await page.evaluate(async () => {
			const registration = await navigator.serviceWorker.getRegistration();
			if (
				!registration ||
				registration.scope !== new URL("/match-planner/", location.origin).href
			)
				throw new Error("Missing legacy worker scope");
			if (
				navigator.serviceWorker.controller?.scriptURL !==
				new URL("/match-planner/sw.js", location.origin).href
			)
				throw new Error("Wrong old worker script");
			const changed = new Promise<void>((resolve) =>
				navigator.serviceWorker.addEventListener(
					"controllerchange",
					() => resolve(),
					{ once: true },
				),
			);
			await registration.update();
			await changed;
			const current = await navigator.serviceWorker.getRegistration();
			if (
				current?.scope !== new URL("/match-planner/", location.origin).href ||
				navigator.serviceWorker.controller?.scriptURL !==
					new URL("/match-planner/sw.js", location.origin).href
			)
				throw new Error("Wrong upgraded worker scope or script");
		});
		await page.reload();
		await expect(page.locator("[data-app-version]").first()).toHaveText(
			fixture.version,
		);
		await expect(match.time).toHaveText(pausedTime ?? "");
		await expect(match.pitchPlayers).toHaveText(lineup);
		const restored = await page.evaluate(
			(key) => localStorage.getItem(key),
			savedSession[0],
		);
		if (restored === null) throw new Error("Session lost in upgrade");
		const newSession = JSON.parse(restored) as Record<string, unknown>;
		for (const field of [
			"matchId",
			"clock",
			"timeline",
			"currentAssignment",
			"tempSwaps",
			"running",
		])
			expect(newSession[field]).toEqual(oldSession[field]);
		for (const [key, value] of oldStorage.filter(
			([key]) => !key.includes(":session:"),
		))
			expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
				value,
			);
		await oldTab.reload();
		await expect(oldTab.locator("[data-app-version]").first()).toHaveText(
			fixture.version,
		);
		await expect(new TeamSwitcher(oldTab).select.locator("option")).toHaveCount(
			2,
		);
		// Switch away only after proving the paused session and lineup survived.
		await setup.open();
		await team.switchTo("Mitt lag");
		await page.goto("statistics/");
		await expect(new HistoryPage(page).count).toHaveText(
			"1 match över 1 månad.",
		);
		await page.goto("statistics/anteckningar/");
		await history.choosePlayerForNotes(SQUAD[0]);
		await expect(history.developmentNotes()).toContainText([
			"2026-09-05 · Tekniskt: Synthetic migration note",
		]);
		await page.goto(bookmark);
		await expect(report.playtimeRows).toHaveCount(SQUAD.length);
		// Warmed new report assets must remain usable with the exact old bookmark offline.
		await context.setOffline(true);
		try {
			await page.goto(bookmark);
			await expect(report.playtimeRows).toHaveCount(SQUAD.length);
		} finally {
			await context.setOffline(false);
		}
		for (const path of ["directory/", "basketball/", "handball/", "pulls/1/"]) {
			const result = await page.evaluate(
				async (path) =>
					(await fetch(new URL(`../${path}`, location.href))).text(),
				path,
			);
			expect(result).toBe(`${path.slice(0, -1)}-sentinel`);
		}
		const cachesAfter = await page.evaluate(async (version) => {
			const names = await caches.keys();
			if (!names.includes(`matchplanner-v${version}`))
				throw new Error("Candidate worker did not create its cache");
			const cache = await caches.open(`matchplanner-v${version}`);
			const foreign = await caches.open("matchplanner-basketball-v1.0.0");
			return {
				names,
				urls: (await cache.keys()).map((key) => key.url),
				sentinel: await (
					await foreign.match(`${location.origin}/match-planner/directory/`)
				)?.text(),
			};
		}, fixture.version);
		expect(cachesAfter.names).not.toContain("matchplanner-v0.28.0");
		expect(cachesAfter.names).not.toContain("fotbollsbyten-v1");
		expect(cachesAfter.sentinel).toBe("foreign-cache");
		expect(
			cachesAfter.urls.some((url) =>
				/matchId=|\/(directory|basketball|handball|pulls)\//.test(url),
			),
		).toBe(false);
	} finally {
		try {
			await context.close();
		} finally {
			await server.close();
		}
	}
});
