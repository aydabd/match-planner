import { expect, type Page, test } from "@playwright/test";
import {
	createBasketballController,
	createEasyBasketballController,
} from "../../src/sports/basketball/clockController.js";
import { MAX_EASY_AVAILABILITY_EVENTS } from "../../src/sports/basketball/easyAvailability.js";
import { EASY_BASKET_ORANGE_U11 } from "../../src/sports/basketball/policy.js";
import {
	encodeBasketballSnapshot,
	encodeEasyBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import { disabledSchematicPlan } from "../../src/sports/basketball/schematicPlan.js";
import { emptyTacticalHistory } from "../../src/sports/basketball/tacticalHistory.js";
import { canonicalBasketballFixture } from "./canonicalFixture.js";
import { confirmEasyRoster, selectOrangeU11 } from "./profileFixture.js";

const developmentKey =
	"matchplanner:recovery:v1:http://localhost:4174:/:basketball:development";
async function seedLegacyMatch(page: Page, key: string, version: 1 | 4) {
	const controller = createBasketballController(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4],
		() => 0,
		EASY_BASKET_ORANGE_U11.id,
	);
	const facts = {
		confirmed: true,
		checkpoint: controller.checkpoint(await page.evaluate(() => Date.now())),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
	};
	const raw = encodeBasketballSnapshot(
		version === 1
			? { schemaVersion: 1, ...facts }
			: {
					schemaVersion: 4,
					...facts,
					identity: {
						schemaVersion: 2,
						matchId: "e52212ef-90c0-49d5-9d0b-a5bf5bb141c1",
					},
					tacticalHistory: emptyTacticalHistory("complete"),
				},
	);
	await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), {
		key,
		raw,
	});
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
}

const START = new Date("2026-09-05T09:00:00");
test.beforeEach(async ({ page }) => {
	await page.clock.install({ time: new Date(START.getTime() - 60000) });
	await page.clock.pauseAt(START);
	await page.goto("./");
	await selectOrangeU11(page);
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
	await confirmEasyRoster(page);
	await page
		.getByRole("button", { name: "Planera placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Föreslå placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Bekräfta placeringar", exact: true })
		.click();
	await page
		.getByRole("button", {
			name: "Spelare 1: Alice Fiction Vänster vinge på plan",
			exact: true,
		})
		.click();
	await page
		.getByRole("button", {
			name: "Spelare 2: Bob Fiction Höger vinge på plan",
			exact: true,
		})
		.click();
	await page.locator("#start").click();
	await page.clock.fastForward(15000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page
		.getByRole("button", {
			name: "Spelare 1: Alice Fiction Höger vinge på plan",
			exact: true,
		})
		.click();
	await page
		.getByRole("button", {
			name: "Spelare 5 E Fiction Byt in på bänk",
			exact: true,
		})
		.click();
	const saved = await page.evaluate(() => Object.values(sessionStorage));
	expect(saved).toHaveLength(1);
	expect(saved[0]).not.toContain("Fiction");
	expect(JSON.parse(saved[0] ?? "null")).toMatchObject({
		schemaVersion: 6,
		tacticalHistory: {
			coverage: "complete",
			revisions: [{ sequence: 1 }, { sequence: 2 }],
		},
	});
	await page.reload();
	await expect(start).toHaveAttribute("aria-selected", "true");
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:15");
	await expect(
		page.getByRole("button", {
			name: "Spelare 5 Höger vinge på plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		page.getByRole("button", {
			name: "Spelare 2 Vänster vinge på plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(page.getByText("Alice Fiction")).toHaveCount(0);
	await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
	await expect(page.locator("#tactical-revisions li")).toHaveCount(2);
	await start.click();
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText("raderats");
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
	await expect(page.locator("#tactical-revisions li")).toHaveCount(0);
	await page.getByRole("tab", { name: "Match", exact: true }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:15");
	await expect(
		page.getByRole("button", {
			name: "Spelare 5 Höger vinge på plan",
			exact: true,
		}),
	).toBeVisible();
	await start.click();
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
	const recreated = await page.evaluate(() =>
		JSON.parse(Object.values(sessionStorage)[0]),
	);
	expect(recreated).toMatchObject({
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
		checkpoint: { elapsedMs: 15000 },
	});
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText("raderats");
	await page.reload();
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
});

test("running recovery asks for continuity and does not invent time from an unverified gap", async ({
	page,
}) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await confirmEasyRoster(page);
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
			name: "Bekräfta klocka, uppställning och tillgänglighet",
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
			name: "Bekräfta klocka, uppställning och tillgänglighet",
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
	const { origin, production, preview, otherPreview } =
		await canonicalBasketballFixture(context);
	await page.goto(`${origin}${production}`);
	await selectOrangeU11(page);
	await confirmEasyRoster(page);
	expect(await page.evaluate(() => localStorage.length)).toBe(0);
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
	const initialId = await page.evaluate(
		() => JSON.parse(Object.values(localStorage)[0]).identity.matchId as string,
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
		schemaVersion: 6,
		identity: { schemaVersion: 2, matchId: initialId },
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
	expect(JSON.parse(prodValue[0]?.[1] ?? "null").identity.matchId).toBe(
		initialId,
	);
	await second.goto(`${origin}${preview}`);
	await second.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
	await second.getByRole("button", { name: "Spara match lokalt" }).click();
	await selectOrangeU11(second);
	await confirmEasyRoster(second);
	expect(await second.evaluate(() => Object.entries(localStorage))).toEqual(
		prodValue,
	);
	expect(await second.evaluate(() => sessionStorage.length)).toBe(1);
	const previewSnapshot = await second.evaluate(
		() => Object.values(sessionStorage)[0],
	);
	const previewId = JSON.parse(previewSnapshot).identity.matchId;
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
	expect(await second.evaluate(() => Object.values(sessionStorage)[0])).toBe(
		previewSnapshot,
	);
	await second.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText("raderats");
	await confirmEasyRoster(second);
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await second.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"sparad lokalt",
	);
	const nextMatchId = await second.evaluate(
		() =>
			JSON.parse(Object.values(sessionStorage)[0]).identity.matchId as string,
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
	await seedLegacyMatch(
		second,
		`matchplanner:recovery:v1:${origin}:/match-planner:basketball:preview:42:${"b".repeat(40)}`,
		1,
	);
	const readLegacy = () =>
		second.evaluate(() =>
			JSON.parse(
				sessionStorage.getItem(
					`matchplanner:recovery:v1:https://aydabd.github.io:/match-planner:basketball:preview:42:${"b".repeat(40)}`,
				) ?? "null",
			),
		);
	const legacyRestored = await readLegacy();
	expect(legacyRestored).toMatchObject({
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	});
	expect(legacyRestored.identity).not.toHaveProperty("matchId");
	await second.locator("#rotation-toggle").click();
	const legacyUpdated = await readLegacy();
	expect(legacyUpdated).toMatchObject({
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		rotationEnabled: true,
	});
	expect(legacyUpdated.identity).not.toHaveProperty("matchId");
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await rosterCount.fill(String(Number(await rosterCount.inputValue()) + 1));
	await second
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	expect(await readLegacy()).toEqual(legacyUpdated);
	await second.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(second.locator("#recovery-status")).toContainText("raderats");
	await confirmEasyRoster(second);
	await second.getByRole("tab", { name: "Start", exact: true }).click();
	await second.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(second.locator("#recovery-status")).toContainText(
		"sparad lokalt",
	);
	const newSnapshot = await readLegacy();
	expect(newSnapshot.schemaVersion).toBe(6);
	expect(newSnapshot.identity.matchId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
	);
	expect(newSnapshot.identity.matchId).not.toBe(previewId);
});

test("restored byteskontroll recomputes from confirmed match time without stale announcements", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#305 visual-first substitution reminder",
		},
	],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await confirmEasyRoster(page);
	await page.getByRole("button", { name: "Visa bytesförslag" }).click();
	await page.locator("#start").click();
	await page.clock.fastForward(181000);
	await page.locator("#stop").click();
	const before = await page.evaluate(() =>
		JSON.parse(Object.values(sessionStorage)[0]),
	);
	await page.reload();
	const observeAnnouncement = () =>
		page.locator("#rotation-announcement").evaluateHandle((node) => {
			let count = 0;
			const observer = new MutationObserver((records) => {
				count += records.length;
			});
			observer.observe(node, {
				childList: true,
				subtree: true,
				characterData: true,
			});
			return { count: () => count, stop: () => observer.disconnect() };
		});
	const mutations = await observeAnnouncement();
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.locator("#rotation-reminder-message")).toHaveText(
		"Pausad byteskontroll",
	);
	await expect(page.locator("#rotation-reminder-time")).toHaveText("00:59");
	await expect(page.locator("#rotation-announcement")).toBeEmpty();
	await expect(page.locator("#clock-card")).toHaveAttribute(
		"data-cue",
		"neutral",
	);
	await page.locator("#resume").click();
	await expect(page.locator("#rotation-reminder-message")).toHaveText(
		"Förbered byte",
	);
	await expect(page.locator("#rotation-announcement")).toBeEmpty();
	expect(await mutations.evaluate((value) => value.count())).toBe(0);
	await page.clock.fastForward(59000);
	await expect(page.locator("#rotation-reminder-message")).toHaveText(
		"Kontrollera byte – bekräfta periodpaus",
	);
	await expect(page.locator("#rotation-announcement")).toContainText(
		"Kontrollera byte",
	);
	const after = await page.evaluate(() =>
		JSON.parse(Object.values(sessionStorage)[0]),
	);
	expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
	expect(await mutations.evaluate((value) => value.count())).toBe(1);
	await mutations.evaluate((value) => value.stop());
	await mutations.dispose();
	await page.locator("#end").click();
	await expect(page.locator("#rotation-announcement")).toHaveText(
		"Kontrollera bytesförslag i periodpaus. Ut: Spelare 3, Spelare 4. In: Spelare 5, Spelare 6.",
	);
	await page.reload();
	const restoredAnnouncement = page.locator("#rotation-announcement");
	const restoredMutations = await observeAnnouncement();
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(
		page.getByRole("button", { name: "Bekräfta föreslagna byten" }),
	).toBeVisible();
	await expect(restoredAnnouncement).toBeEmpty();
	await page.getByRole("button", { name: "Föreslå byten" }).click();
	await expect(restoredAnnouncement).toBeEmpty();
	expect(await restoredMutations.evaluate((value) => value.count())).toBe(0);
	await restoredMutations.evaluate((value) => value.stop());
	await restoredMutations.dispose();
});

test("damaged optional audit preserves the valid restored match until explicit new history", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#426 damaged optional tactical audit",
		},
	],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await seedLegacyMatch(page, developmentKey, 4);
	await page.locator("#start").click();
	await page.clock.fastForward(12000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.reload();
	await page.evaluate(() => {
		const key = Object.keys(sessionStorage)[0];
		if (!key) throw new Error("Missing stored match");
		const raw = JSON.parse(sessionStorage.getItem(key) ?? "null");
		raw.tacticalHistory = { invalid: true };
		sessionStorage.setItem(key, JSON.stringify(raw));
	});
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:12");
	await page.getByRole("button", { name: "Planera placeringar" }).click();
	await expect(
		page.getByRole("button", { name: "Bekräfta placeringar" }),
	).toBeDisabled();
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	await page.clock.fastForward(1000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	expect(
		await page.evaluate(
			() => JSON.parse(Object.values(sessionStorage)[0]).tacticalHistory,
		),
	).toEqual({ invalid: true });
	await page.getByRole("button", { name: "Påbörja ny planhistorik" }).click();
	await expect(
		page.getByRole("button", { name: "Bekräfta placeringar" }),
	).toBeEnabled();
	await expect(page.getByTestId("elapsed")).toHaveText("00:13");
	expect(
		await page.evaluate(
			() => JSON.parse(Object.values(sessionStorage)[0]).tacticalHistory,
		),
	).toEqual({ coverage: "unknown-prefix", revisions: [] });
});

test("near-cap damaged audit pauses writes but current actual changes can be saved after explicit restart", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description: "#426 damaged audit capacity preserves previous bytes",
		},
	],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await seedLegacyMatch(page, developmentKey, 4);
	await page.locator("#start").click();
	await page.clock.fastForward(12000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page.reload();
	await page.evaluate(() => {
		const key = Object.keys(sessionStorage)[0];
		if (!key) throw new Error("Missing stored match");
		const raw = JSON.parse(sessionStorage.getItem(key) ?? "null");
		delete raw.tacticalHistory;
		const core = JSON.stringify(raw);
		const retained = JSON.stringify(
			"x".repeat(1024 * 1024 - core.length - ',"tacticalHistory":""'.length),
		);
		sessionStorage.setItem(
			key,
			`${core.slice(0, -1)},"tacticalHistory":${retained}}`,
		);
	});
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:12");
	const saved = await page.evaluate(() => Object.values(sessionStorage)[0]);
	await page
		.getByRole("button", { name: "Spelare 1 på plan", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Spelare 5 på bänk", exact: true })
		.click();
	await expect(page.locator("#tactical-notice")).toContainText(
		"Lokal sparning är pausad",
	);
	await expect(page.getByTestId("elapsed")).toHaveText("00:12");
	expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
		saved,
	);
	await expect(page.locator("#last-event")).toContainText("1 ut, 5 in");
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	await page.clock.fastForward(228000);
	await page.getByRole("button", { name: "Avsluta period" }).click();
	for (let period = 2; period <= 8; period++) {
		await page.locator("#start").click();
		await page.clock.fastForward(240000);
		await page.getByRole("button", { name: "Avsluta period" }).click();
	}
	await expect(page.getByTestId("elapsed")).toHaveText("32:00");
	expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
		saved,
	);
	const restart = page.getByRole("button", { name: "Påbörja ny planhistorik" });
	await restart.focus();
	await restart.press("Enter");
	await expect(
		page.getByRole("button", { name: "Visa matchrapport" }),
	).toBeFocused();
	expect(
		await page.evaluate(() => JSON.parse(Object.values(sessionStorage)[0])),
	).toMatchObject({
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
		checkpoint: {
			state: {
				phase: "complete",
				elapsedSeconds: 1920,
				lineup: [5, 2, 3, 4],
				substitutions: [{ outgoing: [1], incoming: [5] }],
			},
		},
	});
});

for (const replaceRoster of [false, true]) {
	test(`OFF then explicit deletion ${replaceRoster ? "preserves a different live audit" : "clears the same live audit"}`, {
		tag: ["@business", "@critical"],
		annotation: [
			{
				type: "requirement",
				description:
					"#426 explicit saved tactical history deletion does not resurrect or clear unrelated live records",
			},
		],
	}, async ({ page }) => {
		test.skip(
			new URL(page.url()).pathname !== "/",
			"Local nested mount is deliberately denied",
		);
		const start = page.getByRole("tab", { name: "Start", exact: true });
		const commitPlan = async () => {
			await page
				.getByRole("button", { name: "Planera placeringar", exact: true })
				.click();
			await page
				.getByRole("button", { name: "Föreslå placeringar", exact: true })
				.click();
			await page
				.getByRole("button", { name: "Bekräfta placeringar", exact: true })
				.click();
		};
		await page.getByRole("button", { name: "Spara match lokalt" }).click();
		await confirmEasyRoster(page);
		await commitPlan();
		const prior = await page.evaluate(() => Object.values(sessionStorage)[0]);
		await start.click();
		await page
			.getByRole("button", {
				name: "Avsluta lokal sparning (behåll sparad match)",
			})
			.click();
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#tactical-revisions li")).toHaveCount(1);
		await start.click();
		if (replaceRoster) {
			await page.getByLabel("Antal spelare", { exact: true }).fill("9");
			page.once("dialog", (dialog) => dialog.accept());
			await confirmEasyRoster(page);
			await commitPlan();
			await start.click();
		}
		await page.getByRole("button", { name: "Spara match lokalt" }).click();
		await expect(page.locator("#recovery-status")).toContainText(
			"En sparad match finns",
		);
		expect(await page.evaluate(() => Object.values(sessionStorage)[0])).toBe(
			prior,
		);
		await page.getByRole("button", { name: "Radera sparad match" }).click();
		await expect(page.locator("#recovery-status")).toContainText("raderats");
		await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
		await expect(page.locator("#tactical-revisions li")).toHaveCount(
			replaceRoster ? 1 : 0,
		);
		await start.click();
		await page.getByRole("button", { name: "Spara match lokalt" }).click();
		await expect(page.locator("#recovery-status")).toContainText(
			"sparad lokalt",
		);
		const current = await page.evaluate(() =>
			JSON.parse(Object.values(sessionStorage)[0]),
		);
		expect(current.tacticalHistory.coverage).toBe(
			replaceRoster ? "complete" : "unknown-prefix",
		);
		expect(current.tacticalHistory.revisions).toHaveLength(
			replaceRoster ? 1 : 0,
		);
		if (replaceRoster)
			expect(current.identity.matchId).not.toBe(
				JSON.parse(prior).identity.matchId,
			);
		else expect(current.plan).toEqual(JSON.parse(prior).plan);
	});
}

test("Easy damaged future audit cannot become available when actual time catches up", {
	tag: ["@business", "@critical"],
	annotation: [
		{
			type: "requirement",
			description:
				"#502 damaged Easy audit cannot promote on later actual evidence",
		},
	],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	const recoveryStatus = page.locator("#recovery-status");
	await seedLegacyMatch(page, developmentKey, 4);
	await page.locator("#start").click();
	await page.clock.fastForward(12000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	const earlier = await page.evaluate(() => {
		const key = Object.keys(sessionStorage)[0];
		if (!key) throw new Error("Missing saved match");
		return { key, raw: sessionStorage.getItem(key) };
	});
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	await page.clock.fastForward(1000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await page
		.getByRole("button", { name: "Planera placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Föreslå placeringar", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Bekräfta placeringar", exact: true })
		.click();
	const damaged = await page.evaluate(({ key, raw }) => {
		const future = JSON.parse(sessionStorage.getItem(key) ?? "null");
		const past = JSON.parse(raw ?? "null");
		if (
			past.checkpoint.state.elapsedSeconds !== 12 ||
			future.checkpoint.state.elapsedSeconds !== 13 ||
			future.tacticalHistory.revisions[0]?.elapsedSeconds !== 13
		)
			throw new Error("Expected actual earlier and future checkpoints");
		past.tacticalHistory = future.tacticalHistory;
		return JSON.stringify(past);
	}, earlier);
	await page.reload();
	await page.evaluate(
		({ key, raw }) => {
			sessionStorage.setItem(key, raw);
		},
		{ key: earlier.key, raw: damaged },
	);
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:12");
	await expect(page.locator("#tactical-notice")).toContainText(
		"Planändringar kunde inte återställas",
	);
	await expect(recoveryStatus).toContainText("sparad lokalt");
	await page.getByRole("button", { name: "Återuppta klockan" }).click();
	const prior = await page.evaluate(
		(key) => sessionStorage.getItem(key),
		earlier.key,
	);
	await page.clock.fastForward(1000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:13");
	await expect(page.locator("#tactical-notice")).toContainText(
		"inte ska kunna bli bekräftad automatiskt",
	);
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), earlier.key),
	).toBe(prior);
	await page
		.getByRole("button", { name: "Spelare 1 på plan", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Spelare 5 på bänk", exact: true })
		.click();
	await expect(page.locator("#last-event")).toContainText("1 ut, 5 in");
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), earlier.key),
	).toBe(prior);
	await page.getByRole("button", { name: "Påbörja ny planhistorik" }).click();
	await expect(recoveryStatus).toContainText("sparad lokalt");
	const saved = await page.evaluate(
		(key) => JSON.parse(sessionStorage.getItem(key) ?? "null"),
		earlier.key,
	);
	expect(saved).toMatchObject({
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
		checkpoint: {
			state: {
				elapsedSeconds: 13,
				lineup: [5, 2, 3, 4],
				substitutions: [{ outgoing: [1], incoming: [5] }],
			},
		},
	});
	await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
	await expect(page.locator("#tactical-revisions li")).toHaveCount(0);
});

test("pre-match selected names never persist and recovery retains stable selected match IDs", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	await page.getByLabel("Spelarnamn").selectOption("named");
	for (const name of [
		"One Fiction",
		"Excluded Fiction",
		"Three Fiction",
		"Four Fiction",
		"Five Fiction",
		"Six Fiction",
	]) {
		await page.getByLabel("Nytt namn").fill(name);
		await page.getByRole("button", { name: "Lägg till", exact: true }).click();
	}
	await page
		.getByRole("combobox", {
			name: "Välj spelare 2: Excluded Fiction",
			exact: true,
		})
		.selectOption("excluded");
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await confirmEasyRoster(page);
	await expect(
		page.getByRole("button", {
			name: "Spelare 3: Three Fiction på plan",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: /Excluded Fiction/ }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", {
			name: "Spelare 6 Six Fiction Ändra status på bänk",
			exact: true,
		}),
	).toBeVisible();
	await page.locator("#start").click();
	await page.clock.fastForward(10000);
	await page.getByRole("button", { name: "Stoppa klockan" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
	const raw = await page.evaluate(() => Object.values(sessionStorage)[0]);
	expect(raw).not.toContain("Fiction");
	const checkpoint = JSON.parse(raw).checkpoint;
	expect(checkpoint.baseline.selected).toEqual([1, 3, 4, 5, 6]);
	expect(checkpoint.baseline.expectedLater).toEqual([]);
	await page.reload();
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:10");
	await expect(page.locator("#on-court button")).toHaveCount(4);
	await expect(page.locator("#bench button")).toHaveCount(1);
	await page.getByRole("tab", { name: "Matchrapport", exact: true }).click();
	await expect(page.locator("#participation tr")).toHaveCount(5);
});

test("ready observed capacity preserves active saved identity until explicit discard", {
	tag: ["@business", "@critical"],
	annotation: [{ type: "requirement", description: "#473" }],
}, async ({ page }) => {
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested mount is deliberately denied",
	);
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: EASY_BASKET_ORANGE_U11.id,
			selected: [1, 2, 3, 4, 5],
			expectedLater: [],
			observed: {
				1: "available",
				2: "available",
				3: "available",
				4: "available",
				5: "available",
			},
			lineup: [1, 2, 3, 4],
		},
		() => 0,
	);
	for (let index = 0; index < MAX_EASY_AVAILABILITY_EVENTS; index++) {
		controller.dispatch({
			type: "observe",
			id: 5,
			status: index % 2 === 0 ? "unavailable" : "available",
		});
	}
	const raw = encodeEasyBasketballSnapshot({
		schemaVersion: 6,
		confirmed: true,
		identity: {
			schemaVersion: 2,
			matchId: "e52212ef-90c0-49d5-9d0b-a5bf5bb141c1",
		},
		checkpoint: controller.checkpoint(await page.evaluate(() => Date.now())),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
		tacticalHistory: emptyTacticalHistory("complete"),
	});
	await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), {
		key: developmentKey,
		raw,
	});
	await page.getByRole("button", { name: "Återuppta sparad match" }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await page
		.getByRole("button", { name: "Spelare 5 Ändra status på bänk" })
		.click();
	await page.getByRole("button", { name: "Ta ur spel: Spelare 5" }).click();
	const recoveryStatus = page.locator("#recovery-status");
	await expect(recoveryStatus).toContainText("för stor");
	expect(
		await recoveryStatus.evaluate((element) => element.nextElementSibling?.id),
	).toBe("panel-start");
	await recoveryStatus.focus();
	await expect(recoveryStatus).toBeFocused();
	await expect(recoveryStatus).toBeInViewport();
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await expect(page.locator("#recovery-status")).toContainText("för stor");
	await page.getByLabel("Antal spelare", { exact: true }).fill("6");
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await page.clock.fastForward(1000);
	await expect(page.locator("#roster-notice")).toContainText(
		"Avsluta lokal sparning",
	);
	await expect(
		page.getByRole("button", { name: "Bekräfta tillgänglighet" }),
	).toBeHidden();
	await expect(page.locator("#easy-availability-setup")).toBeHidden();
	await expect(page.locator("#easy-availability-confirm")).toBeDisabled();
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), developmentKey),
	).toBe(raw);
	await page.getByRole("tab", { name: "Match", exact: true }).click();
	await expect(page.getByTestId("elapsed")).toHaveText("00:00");
	await page.getByRole("button", { name: "Spelare 5 Ej tillgänglig" }).click();
	await expect(
		page.getByRole("button", { name: "Bekräfta på plats: Spelare 5" }),
	).toBeVisible();
	await page.getByRole("tab", { name: "Start", exact: true }).click();
	await page.getByRole("button", { name: "Radera sparad match" }).click();
	await expect(page.locator("#recovery-status")).toContainText("raderats");
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), developmentKey),
	).toBeNull();
	await confirmEasyRoster(page);
	await expect(
		page.getByRole("button", { name: "Spelare 6 Ändra status på bänk" }),
	).toBeVisible();
});
