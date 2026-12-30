import { expect, test } from "@playwright/test";
import { canonicalBasketballFixture } from "./canonicalFixture.js";
import { selectOrangeU11 } from "./profileFixture.js";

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
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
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
		.getByRole("button", { name: "Spelare 5: E Fiction på bänk", exact: true })
		.click();
	const saved = await page.evaluate(() => Object.values(sessionStorage));
	expect(saved).toHaveLength(1);
	expect(saved[0]).not.toContain("Fiction");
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
	const { origin, production, preview, otherPreview } =
		await canonicalBasketballFixture(context);
	await page.goto(`${origin}${production}`);
	await selectOrangeU11(page);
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
	await selectOrangeU11(second);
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
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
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
