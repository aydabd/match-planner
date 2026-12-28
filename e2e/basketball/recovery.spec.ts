import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const START = new Date("2026-09-05T09:00:00");
test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: new Date(START.getTime() - 60000) });
	await page.clock.pauseAt(START);
	await page.goto("./");
});

test("explicit recovery preserves paused numeric match without storing drafts or names", async ({
	page,
}) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	const start = page.getByRole("tab", { name: "Start", exact: true });
	await page.getByLabel("Spelarnamn").selectOption("named");
	for (const name of [
		"Alice Fiction",
		"Bob Fiction",
		"C Fiction",
		"D Fiction",
		"E Fiction",
	]) {
		await page.getByLabel("Nytt namn").fill(name);
		await page.getByRole("button", { name: "Lägg till" }).click();
	}
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("bekräftat lag");
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await page.locator("#start").click();
	await page.clock.fastForward(15000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	const saved = await page.evaluate(() => Object.values(sessionStorage));
	expect(saved).toHaveLength(1);
	expect(saved[0]).not.toContain("Fiction");
	await page.reload();
	await expect(start).toHaveAttribute("aria-selected", "true");
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:15");
	await expect(
		page.getByRole("button", { name: "Spelare 1 på plan" }),
	).toBeVisible();
	await expect(page.getByText("Alice Fiction")).toHaveCount(0);
});

test("running recovery asks for continuity and does not invent time from an unverified gap", async ({
	page,
}) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await page.locator("#start").click();
	await page.clock.fastForward(12000);
	await page.reload();
	// No coach confirmation yet: pagehide stored actual observed time.
	const saved = await page.evaluate(() => Object.values(sessionStorage)[0]);
	await page.clock.fastForward(3000);
	await page.setViewportSize({ width: 320, height: 640 });
	const resume = page.getByRole("button", { name: "Återuppta sparad match" });
	await resume.focus();
	await resume.press("Enter");
	const status = page.locator("#recovery-status");
	await expect(status).toContainText("Klockan var igång");
	await expect(status).toBeFocused();
	await expect(status).toBeInViewport();
	await expect(
		page.getByRole("button", {
			name: "Bekräfta att klockan gick och uppställningen var oförändrad",
		}),
	).toBeInViewport();
	await expect(
		page
			.getByRole("region", { name: "Lokal återställning" })
			.locator("#recovery-status"),
	).toHaveCount(1);
	expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
		saved,
	);
	await page
		.getByRole("button", {
			name: "Bekräfta att klockan gick och uppställningen var oförändrad",
		})
		.click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:15");
	await expect(
		page.getByRole("button", { name: "Spelare 1 på plan" }),
	).toBeVisible();
});

test("a nested localhost path is not a trusted recovery scope", async ({
	page,
}) => {
	test.skip(
		new URL(page.url()).pathname === "/",
		"Requires configured local nested mount",
	);
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("inte tillåten");
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("a malformed record remains unchanged until deliberately deleted, preserving other browser keys", async ({
	page,
}) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.evaluate(() => {
		sessionStorage.setItem(
			"matchplanner:recovery:v1:http://localhost:4174:/:basketball:development",
			"{",
		);
		sessionStorage.setItem("unrelated-setting", "untouched");
	});
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText("ogiltig");
	expect(await page.evaluate(() => sessionStorage.length)).toBe(2);
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText("raderats");
	expect(await page.evaluate(() => Object.entries(sessionStorage))).toEqual([
		["unrelated-setting", "untouched"],
	]);
});

test("isolated built bytes prove production tab recovery, contention, and preview storage isolation without external requests", async ({
	page,
	context,
}) => {
	const origin = "https://aydabd.github.io";
	const production = "/match-planner/basketball/";
	const preview = `/match-planner/pulls/42/commits/sha-${"a".repeat(40)}/basketball/`;
	const otherPreview = `/match-planner/pulls/42/commits/sha-${"b".repeat(40)}/basketball/`;
	const headerAsset = readFileSync("dist-basketball/index.html", "utf8").match(
		/<img class="basketball-header-shot" src="\.\/(assets\/header-shot-[A-Za-z0-9_-]+\.webp)"/,
	)?.[1];
	if (!headerAsset) throw new Error("Missing built basketball header asset");
	expect(readFileSync(resolve("dist-basketball", headerAsset))).toEqual(
		readFileSync("src/sports/basketball/header-shot.webp"),
	);
	// Serve exact already-built assets on the canonical origin. Every other request is aborted.
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		const mount = [production, preview, otherPreview].find((path) =>
			url.pathname.startsWith(path),
		);
		if (url.origin !== origin || !mount) {
			await route.abort();
			return;
		}
		const asset = url.pathname.slice(mount.length);
		if (asset === "") {
			await route.fulfill({
				path: resolve("dist-basketball/index.html"),
				contentType: "text/html",
			});
			return;
		}
		if (asset === headerAsset) {
			await route.fulfill({
				path: resolve("dist-basketball", headerAsset),
				contentType: "image/webp",
			});
			return;
		}
		if (!/^assets\/index-[A-Za-z0-9_-]+\.(js|css)$/.test(asset)) {
			await route.abort();
			return;
		}
		await route.fulfill({
			path: resolve("dist-basketball", asset),
			contentType: asset.endsWith(".css") ? "text/css" : "text/javascript",
		});
	});
	await page.goto(`${origin}${production}`);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	expect(await page.evaluate(() => localStorage.length)).toBe(0);
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
	const initialId = await page.evaluate(
		() => JSON.parse(Object.values(localStorage)[0]).matchId as string,
	);
	expect(initialId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
	);
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await page.locator("#start").click();
	await page.clock.fastForward(8000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	const before = await page.evaluate(() => ({
		local: Object.entries(localStorage),
		session: sessionStorage.length,
	}));
	expect(before.local).toHaveLength(1);
	expect(before.session).toBe(0);
	expect(JSON.parse(before.local[0]?.[1] ?? "null")).toMatchObject({
		schemaVersion: 2,
		matchId: initialId,
	});
	const second = await context.newPage();
	await second.clock.install({ time: new Date(START.getTime() - 60000) });
	await second.clock.pauseAt(new Date(START.getTime() + 10000));
	await second.goto(`${origin}${production}`);
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"En annan flik",
	);
	await page.close();
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.getByTestId("elapsed")).toHaveText("00:08");
	// This same-origin preview must use session storage and leave production localStorage intact.
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await second
		.getByRole("button", {
			name: "Avsluta lokal sparning (behåll sparad match)",
		})
		.click();
	const prodValue = await second.evaluate(() => Object.entries(localStorage));
	expect(JSON.parse(prodValue[0]?.[1] ?? "null").matchId).toBe(initialId);
	await second.goto(`${origin}${preview}`);
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
	await second.getByRole("button", { name: "Spara match lokalt" }).click();
	await second
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	expect(await second.evaluate(() => Object.entries(localStorage))).toEqual(
		prodValue,
	);
	expect(await second.evaluate(() => sessionStorage.length)).toBe(1);
	const previewSnapshot = await second.evaluate(
		() => Object.values(sessionStorage)[0],
	);
	const previewId = JSON.parse(previewSnapshot).matchId;
	expect(previewId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
	);
	expect(previewId).not.toBe(initialId);
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	const rosterCount = second.locator("#count");
	await rosterCount.fill(String(Number(await rosterCount.inputValue()) + 1));
	await second
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	const nextMatchId = await second.evaluate(
		() => JSON.parse(Object.values(sessionStorage)[0]).matchId as string,
	);
	expect(nextMatchId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
	);
	expect(nextMatchId).not.toBe(previewId);
	await second.goto(`${origin}${otherPreview}`);
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
	expect(await second.evaluate(() => Object.entries(localStorage))).toEqual(
		prodValue,
	);
	// A real numeric v1-shaped record remains restorable but gets no new identity.
	await second.evaluate(
		({ raw, origin }) => {
			const snapshot = JSON.parse(raw);
			snapshot.schemaVersion = 1;
			delete snapshot.matchId;
			sessionStorage.setItem(
				`matchplanner:recovery:v1:${origin}:/match-planner:basketball:preview:42:${"b".repeat(40)}`,
				JSON.stringify(snapshot),
			);
		},
		{ raw: previewSnapshot, origin },
	);
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.getByTestId("elapsed")).toHaveText("00:00");
	const readLegacy = () =>
		second.evaluate(() =>
			JSON.parse(
				sessionStorage.getItem(
					`matchplanner:recovery:v1:https://aydabd.github.io:/match-planner:basketball:preview:42:${"b".repeat(40)}`,
				) ?? "null",
			),
		);
	const legacyRestored = await readLegacy();
	expect(legacyRestored).toMatchObject({ schemaVersion: 1 });
	expect(legacyRestored).not.toHaveProperty("matchId");
	await second.locator("#rotation-toggle").click();
	const legacyUpdated = await readLegacy();
	expect(legacyUpdated).toMatchObject({
		schemaVersion: 1,
		rotationEnabled: true,
	});
	expect(legacyUpdated).not.toHaveProperty("matchId");
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await rosterCount.fill(String(Number(await rosterCount.inputValue()) + 1));
	await second
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	const newSnapshot = await readLegacy();
	expect(newSnapshot.schemaVersion).toBe(2);
	expect(newSnapshot.matchId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
	);
	expect(newSnapshot.matchId).not.toBe(previewId);
});
