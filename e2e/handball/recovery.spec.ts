import { expect, type Page, test } from "@playwright/test";
import {
	MAX_HANDBALL_SNAPSHOT_BYTES,
	readHandballSnapshot,
} from "../../src/sports/handball/recoverySnapshot.js";
import { canonicalHandballFixture } from "./canonicalFixture.js";

function confirmedSnapshot(raw: string | null) {
	if (raw === null) throw new Error("Missing recovery snapshot");
	const decoded = readHandballSnapshot(raw);
	if (
		decoded.status !== "valid" ||
		decoded.snapshot.version !== 3 ||
		decoded.snapshot.identity.version !== 2
	)
		throw new Error("Expected a valid version 3 recovery snapshot");
	return decoded.snapshot;
}

function confirmedMatchId(raw: string | null): string {
	const { identity } = confirmedSnapshot(raw);
	if (identity.version !== 2) throw new Error("Missing match identity version");
	const { matchId } = identity;
	if (matchId === null) throw new Error("Missing match identity");
	return matchId;
}

test("explicit numeric recovery resumes official observations without inventing playtime", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"#379 #417 recovery identity acceptance; #426 H1 audit recovery and deletion",
	},
}, async ({ page }) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	if (new URL(page.url()).pathname !== "/") {
		await page.locator("#recovery-open").click();
		await expect(page.locator("#recovery-status")).toContainText("denied");
		return;
	}
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", {
				name: `Spelare ${id} Tillgänglig utanför plan`,
				exact: true,
			})
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#attack-toggle").click();
	await page
		.getByRole("button", { name: "Spelare 2 V6 på plan", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Spelare 3 M6 på plan", exact: true })
		.click();
	await page.locator("#start").click();
	await page.locator("#review-toggle").click();
	await page.locator("#review-interval").selectOption("1");
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await expect(page.locator("#review-reminder")).toHaveAttribute(
		"data-review-state",
		"soon",
	);
	expect(
		await page.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":recovery:")),
		),
	).toEqual([]);
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-enable")).toBeEnabled();
	await expect(page.locator("#recovery-status")).toBeFocused();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	await expect(page.locator("#recovery-status")).toBeFocused();
	const entry = await page.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!entry) throw new Error("Missing active recovery snapshot");
	const [key, raw] = entry;
	const matchId = confirmedMatchId(raw);
	expect(confirmedSnapshot(raw).journal.version).toBe(2);
	expect(confirmedSnapshot(raw).tacticalHistory).toMatchObject({
		coverage: "complete",
		revisions: [{ sequence: 1 }],
	});
	expect(confirmedSnapshot(raw).attackPlan.placements).toMatchObject({
		V6: 3,
		M6: 2,
	});
	await page.reload();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"ersätts matchen",
	);
	await page.locator("#recovery-resume").click();
	await expect(page.locator("#recovery-sync")).toBeVisible();
	await expect(page.locator("#review-countdown")).toBeHidden();
	await expect(page.locator("#review-proposal")).toBeHidden();
	await expect(page.locator("#review-announcement")).not.toContainText(
		"Förbered byte",
	);
	await expect(page.locator("#elapsed")).toHaveText("00:30");
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 3");
	await expect(page.locator("#court-role-M6")).toContainText("Spelare 2");
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await page.locator("#recovery-half").selectOption("1");
	await page.locator("#recovery-phase").selectOption("active-half");
	await page.locator("#recovery-clock").selectOption("running");
	await page.locator("#recovery-time").fill("01:00");
	for (let id = 1; id <= 7; id++)
		await page.locator(`#recovery-lineup input[value="${id}"]`).check();
	await page.locator("#recovery-keeper").selectOption("1");
	await page.locator("#recovery-confirm-lineup").check();
	await page.locator("#recovery-sync-apply").click();
	await expect(page.locator("#recovery-sync")).toBeHidden();
	await expect(page.locator("#elapsed")).toHaveText("01:00");
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 3");
	await expect(page.locator("#court-role-M6")).toContainText("Spelare 2");
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await expect(page.locator("#status")).toBeFocused();
	await expect(
		page.getByLabel("Spelare för tillgänglighet").locator('option[value="8"]'),
	).toContainText("Okänd");
	await page.locator("#report-tab").click();
	await expect(
		page.getByRole("row").filter({
			has: page.getByRole("rowheader", { name: "Spelare 8", exact: true }),
		}),
	).toContainText("Tillgänglig utanför plan: 00:30");
	const row = page.getByRole("row").filter({
		has: page.getByRole("rowheader", { name: "Spelare 1", exact: true }),
	});
	await expect(row.getByRole("cell").first()).toHaveText("00:30");
	await expect(page.locator("#measured")).toHaveText("00:30");
	await expect(page.locator("#quality")).toHaveText("Delvis mätt");
	await expect(page.locator("#tactical-count")).toHaveText("1");
	await page.locator("#match-tab").click();
	await page.locator("#official-time").fill("01:15");
	await page.locator("#observe").click();
	await expect(page.locator("#elapsed")).toHaveText("01:15");
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await page.evaluate(() =>
		window.dispatchEvent(
			new PageTransitionEvent("pagehide", { persisted: true }),
		),
	);
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await page.reload();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-resume")).toBeVisible();
	await page.locator("#recovery-resume").click();
	await expect(page.locator("#elapsed")).toHaveText("01:15");
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await page.locator("#start-tab").click();
	await page.locator("#recovery-close").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-discard").click();
	await expect(page.locator("#recovery-status")).toBeFocused();
	expect(
		await page.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":recovery:")),
		),
	).toEqual([]);
	await page.locator("#report-tab").click();
	await expect(page.locator("#tactical-count")).toHaveText("0");
	await expect(page.locator("#tactical-coverage")).toContainText(
		"Tidigare planändringar är okända",
	);
	await page.locator("#start-tab").click();
	await page.locator("#recovery-enable").click();
	const savedAgain = await page.evaluate(
		(key) => sessionStorage.getItem(key),
		key,
	);
	expect(confirmedSnapshot(savedAgain).tacticalHistory).toEqual({
		coverage: "unknown-prefix",
		revisions: [],
	});
});

test("recovery omits display names and declines an existing invalid record or competing lease", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page, context }) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery; root test covers session storage.",
	);
	await page.locator("#roster-mode").selectOption("named");
	for (let id = 1; id <= 8; id++) {
		await page.locator("#new-name").fill(`Fiktiv ${id}`);
		await page.locator("#add-name").click();
	}
	await page.locator("#confirm-roster").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	const entry = await page.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	expect(entry?.[1]).not.toContain("Fiktiv");
	expect(entry?.[1]).toContain('"roster":[1,2,3,4,5,6,7,8]');
	const competing = await context.newPage();
	await competing.goto(page.url());
	await competing.locator("#recovery-open").click();
	await expect(competing.locator("#recovery-status")).toContainText(
		"contended",
	);
	await competing.close();
	await page.locator("#recovery-close").click();
	await expect(page.locator("#recovery-status")).toBeFocused();
	if (!entry) throw new Error("Expected the test recovery record");
	const [key, raw] = entry;
	const snapshot = confirmedSnapshot(raw);
	for (const fixture of [
		{ raw: "invalid", status: "invalid" },
		{ raw: JSON.stringify({ ...snapshot, version: 4 }), status: "unsupported" },
		{
			raw: JSON.stringify({
				...snapshot,
				identity: { version: 2, matchId: "invalid" },
			}),
			status: "invalid",
		},
	]) {
		await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [
			key,
			fixture.raw,
		] as const);
		await page.reload();
		await page.locator("#recovery-open").click();
		await expect(page.locator("#recovery-status")).toContainText(
			fixture.status,
		);
		await expect(page.locator("#recovery-resume")).toBeHidden();
		await expect(page.locator("#recovery-enable")).toBeHidden();
		expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
			fixture.raw,
		);
		await page.locator("#recovery-discard").click();
		expect(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		).toBeNull();
	}
});

test("returning via page lifecycle does not enable recovery for a coach who never opted in", async ({
	page,
}) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", {
				name: `Spelare ${id} Tillgänglig utanför plan`,
				exact: true,
			})
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await page.evaluate(() => {
		window.dispatchEvent(
			new PageTransitionEvent("pagehide", { persisted: true }),
		);
		window.dispatchEvent(
			new PageTransitionEvent("pageshow", { persisted: true }),
		);
	});
	await expect(page.locator("#recovery-sync")).toBeHidden();
	await expect(page.locator("#recovery-match-status")).toBeEmpty();
	await page.locator("#official-time").fill("01:00");
	await page.locator("#observe").click();
	await page.locator("#report-tab").click();
	await expect(page.locator("#measured")).toHaveText("01:00");
	await expect(page.locator("#quality")).toHaveText("Mätta intervall");
	expect(
		await page.evaluate(() => [localStorage.length, sessionStorage.length]),
	).toEqual([0, 0]);
});

test("a failed pagehide save remains visible after a persisted return and official sync", async ({
	page,
}) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", {
				name: `Spelare ${id} Tillgänglig utanför plan`,
				exact: true,
			})
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	await page.locator("#match-tab").click();
	await page.evaluate(() => {
		const write = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key.includes(":recovery:"))
				throw new DOMException("Test quota", "QuotaExceededError");
			return write.call(this, key, value);
		};
		try {
			window.dispatchEvent(
				new PageTransitionEvent("pagehide", { persisted: true }),
			);
		} finally {
			Storage.prototype.setItem = write;
		}
		window.dispatchEvent(
			new PageTransitionEvent("pageshow", { persisted: true }),
		);
	});
	const status = page.locator("#recovery-match-status");
	await expect(status).toContainText("quota");
	await expect(status).toContainText("inaktuell");
	await expect(status).toContainText("sparning är pausad");
	await expect(page.locator("#recovery-sync")).toBeVisible();
	await page.locator("#recovery-half").selectOption("1");
	await page.locator("#recovery-phase").selectOption("active-half");
	await page.locator("#recovery-clock").selectOption("running");
	await page.locator("#recovery-time").fill("01:00");
	for (let id = 1; id <= 7; id++)
		await page.locator(`#recovery-lineup input[value="${id}"]`).check();
	await page.locator("#recovery-keeper").selectOption("1");
	await page.locator("#recovery-confirm-lineup").check();
	await page.locator("#recovery-sync-apply").click();
	await expect(page.locator("#recovery-sync")).toBeHidden();
	await expect(status).toContainText("quota");
	await expect(status).toContainText("sparning är pausad");
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"ersätts matchen",
	);
	await expect(page.locator("#recovery-status")).toContainText("inaktuell");
});

test("changing a saved ready roster requires pausing or deleting recovery first", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description:
			"#417 recovery identity acceptance; #426 H1 unrelated-session deletion",
	},
}, async ({ page }) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	const saved = await page.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!saved) throw new Error("Missing test checkpoint");
	const oldId = confirmedMatchId(saved[1]);
	await page.locator("#count").fill("9");
	await page.locator("#confirm-roster").click();
	await expect(page.locator("#roster-error")).toContainText(
		"Pausa sparning eller radera",
	);
	expect(
		await page.evaluate(([key]) => sessionStorage.getItem(key), saved),
	).toBe(saved[1]);
	await page.locator("#recovery-close").click();
	await page.locator("#confirm-roster").click();
	await expect(page.locator("#match-panel")).toBeVisible();
	expect(
		await page.evaluate(([key]) => sessionStorage.getItem(key), saved),
	).toBe(saved[1]);
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", {
				name: `Spelare ${id} Okänd utanför plan`,
				exact: true,
			})
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#attack-toggle").click();
	await page
		.getByRole("button", { name: "Spelare 2 V6 på plan", exact: true })
		.click();
	await page
		.getByRole("button", { name: "Spelare 3 M6 på plan", exact: true })
		.click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-discard").click();
	await page.locator("#recovery-enable").click();
	const replacement = await page.evaluate(
		([key]) => sessionStorage.getItem(key),
		saved,
	);
	expect(confirmedMatchId(replacement)).not.toBe(oldId);
	expect(confirmedSnapshot(replacement).tacticalHistory).toMatchObject({
		coverage: "complete",
		revisions: [{ sequence: 1 }],
	});
	expect(replacement).toContain('"roster":[1,2,3,4,5,6,7,8,9]');
});

test("canonical production persists after closing the page and preview commits cannot replace its record", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page, context }) => {
	const { origin, production, previewA, previewB } =
		await canonicalHandballFixture(context);
	await page.goto(origin + production);
	await page.locator("#match-profile").selectOption({ label: "U11" });
	await expect
		.poll(() =>
			page
				.locator(".header-shot img")
				.evaluate(
					(image: HTMLImageElement) =>
						image.complete &&
						image.naturalWidth === 192 &&
						image.naturalHeight === 192,
				),
		)
		.toBe(true);

	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	const saved = await page.evaluate(() =>
		Object.entries(localStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!saved) throw new Error("Missing synthetic production checkpoint");
	expect(saved[0]).toContain(":production");
	const productionId = confirmedMatchId(saved[1]);
	expect(saved[1]).toContain('"roster":[1,2,3,4,5,6,7,8]');
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	await page.locator("#recovery-close").click();
	await page.close();

	const reopened = await context.newPage();
	await reopened.goto(origin + production);
	await reopened.locator("#recovery-open").click();
	await reopened.locator("#recovery-resume").click();
	await reopened.locator("#start-tab").click();
	await expect(reopened.locator("#count")).toHaveValue("8");
	await reopened.locator("#confirm-roster").click();
	await expect(reopened.locator("#match-panel")).toBeVisible();
	await reopened.locator("#start-tab").click();
	await reopened.evaluate(() =>
		window.dispatchEvent(
			new PageTransitionEvent("pagehide", { persisted: true }),
		),
	);
	expect(
		confirmedMatchId(
			await reopened.evaluate(([key]) => localStorage.getItem(key), saved),
		),
	).toBe(productionId);
	expect(
		await reopened.evaluate(([key]) => localStorage.getItem(key), saved),
	).toBe(saved[1]);

	await reopened.goto(origin + previewA);
	await reopened.locator("#match-profile").selectOption({ label: "U11" });
	await reopened.locator("#count").fill("9");
	await reopened.locator("#confirm-roster").click();
	await reopened.locator("#start-tab").click();
	await reopened.locator("#recovery-open").click();
	await expect(reopened.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
	await reopened.locator("#recovery-enable").click();
	const firstPreview = await reopened.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!firstPreview) throw new Error("Missing synthetic preview checkpoint");
	expect(firstPreview[0]).toContain("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
	expect(confirmedMatchId(firstPreview[1])).not.toBe(productionId);
	expect(firstPreview[1]).toContain('"roster":[1,2,3,4,5,6,7,8,9]');
	expect(
		await reopened.evaluate(([key]) => localStorage.getItem(key), saved),
	).toBe(saved[1]);
	await reopened.locator("#recovery-close").click();

	await reopened.goto(origin + previewB);
	await reopened.locator("#match-profile").selectOption({ label: "U11" });
	await reopened.locator("#count").fill("10");
	await reopened.locator("#confirm-roster").click();
	await reopened.locator("#start-tab").click();
	await reopened.locator("#recovery-open").click();
	await expect(reopened.locator("#recovery-status")).toContainText(
		"Ingen sparad match",
	);
	await reopened.locator("#recovery-enable").click();
	expect(
		await reopened.evaluate(() =>
			Object.keys(sessionStorage).some((key) =>
				key.includes("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
			),
		),
	).toBe(true);
	await reopened.locator("#recovery-discard").click();
	expect(
		await reopened.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":recovery:")),
		),
	).toEqual([firstPreview[0]]);
	expect(
		await reopened.evaluate(
			([key]) => sessionStorage.getItem(key),
			firstPreview,
		),
	).toBe(firstPreview[1]);
	expect(
		await reopened.evaluate(([key]) => localStorage.getItem(key), saved),
	).toBe(saved[1]);
	await reopened.close();
});

test("legacy snapshots remain legacy when recaptured, with unknown plan history", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page }) => {
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	const entry = await page.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!entry) throw new Error("Missing recovery snapshot");
	const [key, raw] = entry;
	const snapshot = confirmedSnapshot(raw);
	await page.locator("#recovery-close").click();
	const { identity: _, tacticalHistory: _audit, ...legacy } = snapshot;
	const legacyRaw = JSON.stringify({ ...legacy, version: 1 });
	await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [
		key,
		legacyRaw,
	] as const);
	await page.reload();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-resume").click();
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		legacyRaw,
	);
	await page.locator("#report-tab").click();
	await expect(page.locator("#tactical-coverage")).toContainText(
		"Tidigare planändringar är okända",
	);
});

test("secure UUID unavailability is recorded explicitly without blocking a new roster", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(Crypto.prototype, "randomUUID", {
			configurable: true,
			value: undefined,
		});
	});
	await page.goto("./");
	await page.locator("#match-profile").selectOption({ label: "U11" });
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	await expect(page.locator("#recovery-status")).toHaveText(
		"Match sparad på enheten.",
	);
	const raw = await page.evaluate(() => {
		const entry = Object.entries(sessionStorage).find(([key]) =>
			key.includes(":recovery:"),
		);
		return entry ? entry[1] : null;
	});
	expect(confirmedSnapshot(raw).identity).toEqual({
		version: 2,
		matchId: null,
	});
});

async function savedReadyTactics(page: Page) {
	await page.goto("./");
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#match-profile").selectOption({ label: "U11" });
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", {
				name: `Spelare ${id} Okänd utanför plan`,
				exact: true,
			})
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#attack-toggle").click();
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-enable").click();
	const entry = await page.evaluate(() =>
		Object.entries(sessionStorage).find(([key]) => key.includes(":recovery:")),
	);
	if (!entry) throw new Error("Missing recovery snapshot");
	return entry;
}

test("unacknowledged availability write pauses saving but not actual match timing", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#411 acknowledged recovery",
	},
}, async ({ page }) => {
	const [key, prior] = await savedReadyTactics(page);
	await page.locator("#match-tab").click();
	await page.getByLabel("Spelare för tillgänglighet").selectOption("8");
	await page.evaluate((key) => {
		const native = Storage.prototype.getItem;
		Storage.prototype.getItem = function (name) {
			if (name === key) {
				Storage.prototype.getItem = native;
				throw new Error("Synthetic readback unavailable");
			}
			return native.call(this, name);
		};
	}, key);
	await page.getByRole("button", { name: "Tillgänglig", exact: true }).click();
	await expect(page.locator("#error")).toContainText(
		"Status kunde inte sparas",
	);
	await expect(page.locator("#availability-current")).toContainText("Okänd");
	await expect(page.locator("#recovery-match-status")).toContainText(
		"sparning är pausad",
	);
	const uncertain = await page.evaluate(
		(key) => sessionStorage.getItem(key),
		key,
	);
	expect(uncertain).not.toBe(prior);
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await expect(page.locator("#elapsed")).toHaveText("00:30");
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		uncertain,
	);
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"En sparad match finns",
	);
});

test("ignored recovery deletion cannot recreate the record on further match actions", {
	tag: ["@business", "@critical"],
	annotation: { type: "requirement", description: "#411 acknowledged discard" },
}, async ({ page }) => {
	const [key, raw] = await savedReadyTactics(page);
	await page.evaluate((key) => {
		const native = Storage.prototype.removeItem;
		Storage.prototype.removeItem = function (name) {
			if (name === key) {
				Storage.prototype.removeItem = native;
				return;
			}
			native.call(this, name);
		};
	}, key);
	await page.locator("#recovery-discard").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"Kunde inte radera",
	);
	await expect(page.locator("#recovery-open")).toBeVisible();
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		raw,
	);
	await page.locator("#match-tab").click();
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await expect(page.locator("#elapsed")).toHaveText("00:30");
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		raw,
	);
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-discard").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"Sparad match raderad",
	);
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), key),
	).toBeNull();
});

test("full and damaged plan audit preserve ordinary facts and require explicit recovery decisions", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#426 H1 capacity and damaged audit recovery",
	},
}, async ({ page }) => {
	const entry = await savedReadyTactics(page);
	const [key, raw] = entry;
	const snapshot = confirmedSnapshot(raw);
	await test.step("a full local plan history rejects new edits without corrupting actual time", async () => {
		const before = snapshot.attackPlan.placements;
		const after = { ...before, V6: 3, M6: 2 };
		const full = {
			coverage: "complete",
			revisions: Array.from({ length: 64 }, (_, i) => ({
				sequence: i + 1,
				prior: i,
				actionIndex: snapshot.journal.actions.length,
				provenance: "planned",
				before: i % 2 === 0 ? before : after,
				after: i % 2 === 0 ? after : before,
			})),
		};
		await page.locator("#recovery-close").click();
		await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [
			key,
			JSON.stringify({ ...snapshot, tacticalHistory: full }),
		] as const);
		await page.reload();
		await page.locator("#recovery-open").click();
		await page.locator("#recovery-resume").click();
		await page
			.getByRole("button", { name: "Spelare 2 V6 på plan", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Spelare 3 M6 på plan", exact: true })
			.click();
		await expect(page.locator("#attack-message")).toContainText(
			"Planhistoriken är full",
		);
		await expect(page.locator("#court-role-V6")).toContainText("Spelare 2");
		page.once("dialog", (dialog) => dialog.accept());
		await page.locator("#start").click();
		await page.locator("#official-time").fill("00:30");
		await page.locator("#observe").click();
		expect(
			confirmedSnapshot(
				await page.evaluate((key) => sessionStorage.getItem(key), key),
			).tacticalHistory,
		).toEqual(full);
		await page.locator("#report-tab").click();
		await expect(page.locator("#tactical-count")).toHaveText("64");
		await expect(page.locator("#measured")).toHaveText("00:30");
		await page.locator("#start-tab").click();
	});
	const damage = { coverage: "complete", revisions: [{ sequence: 99 }] };
	await page.locator("#recovery-close").click();
	await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [
		key,
		JSON.stringify({ ...confirmedSnapshot(raw), tacticalHistory: damage }),
	] as const);
	await page.reload();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-resume").click();
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	expect(
		confirmedSnapshot(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		).tacticalHistory,
	).toEqual(damage);
	await page.locator("#report-tab").click();
	await expect(page.locator("#measured")).toHaveText("00:30");
	await expect(page.locator("#tactical-count")).toHaveText("—");
	await page.locator("#match-tab").click();
	await expect(page.locator("#attack-suggest")).toBeDisabled();
	await page.locator("#tactical-restart").click();
	expect(
		confirmedSnapshot(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		).tacticalHistory,
	).toEqual({ coverage: "unknown-prefix", revisions: [] });
	await page.locator("#report-tab").click();
	await expect(page.locator("#tactical-count")).toHaveText("0");
	await page.locator("#start-tab").click();
	await page.locator("#recovery-discard").click();
	expect(
		await page.evaluate((key) => sessionStorage.getItem(key), key),
	).toBeNull();
});

test("near-cap damaged audit blocks autosave visibly but permits actual time and explicit restart", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#426 H1 damaged audit capacity",
	},
}, async ({ page }) => {
	const [key, raw] = await savedReadyTactics(page);
	const snapshot = confirmedSnapshot(raw);
	const candidate = { ...snapshot, tacticalHistory: "" };
	const damage = "x".repeat(
		MAX_HANDBALL_SNAPSHOT_BYTES - JSON.stringify(candidate).length,
	);
	const nearCap = JSON.stringify({ ...candidate, tacticalHistory: damage });
	expect(nearCap.length).toBe(MAX_HANDBALL_SNAPSHOT_BYTES);
	await page.locator("#recovery-close").click();
	await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [
		key,
		nearCap,
	] as const);
	await page.reload();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-resume").click();
	const persisted = await page.evaluate(
		(key) => sessionStorage.getItem(key),
		key,
	);
	expect(persisted).toBe(nearCap);
	await page.getByLabel("Spelare för tillgänglighet").selectOption("8");
	await page.getByRole("button", { name: "Tillgänglig", exact: true }).click();
	await expect(page.locator("#error")).toContainText(
		"Status kunde inte sparas",
	);
	await expect(page.locator("#availability-current")).toContainText("Okänd");
	await expect(page.locator("#elapsed")).toHaveText("00:00");
	await expect(page.locator("#court-role-V6")).toContainText("Spelare 2");
	await page.locator("#report-tab").click();
	await expect(page.locator("#measured")).toHaveText("00:00");
	await expect(page.locator("#tactical-count")).toHaveText("—");
	await page.locator("#match-tab").click();
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		persisted,
	);
	page.once("dialog", (dialog) => dialog.accept());
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
	await expect(page.locator("#recovery-match-status")).toContainText(
		"Planhistoriken är skadad och spargränsen är nådd",
	);
	expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBe(
		persisted,
	);
	await page.locator("#report-tab").click();
	await expect(page.locator("#measured")).toHaveText("00:30");
	await expect(page.locator("#tactical-count")).toHaveText("—");
	await page.locator("#match-tab").click();
	await page.locator("#tactical-restart").click();
	await expect(page.locator("#recovery-match-status")).toContainText(
		"Match sparad på enheten",
	);
	const latest = await page.evaluate((key) => sessionStorage.getItem(key), key);
	expect(confirmedSnapshot(latest).tacticalHistory).toEqual({
		coverage: "unknown-prefix",
		revisions: [],
	});
	const decoded = readHandballSnapshot(latest ?? "");
	expect(decoded).toMatchObject({
		status: "valid",
		session: { measuredSeconds: 30, elapsedSeconds: 30 },
	});
});
