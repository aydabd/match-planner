import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

import { readHandballSnapshot } from "../../src/sports/handball/recoverySnapshot.js";

function confirmedSnapshot(raw: string | null) {
	if (raw === null) throw new Error("Missing recovery snapshot");
	const decoded = readHandballSnapshot(raw);
	if (decoded.status !== "valid" || decoded.snapshot.version !== 2)
		throw new Error("Expected a valid version 2 recovery snapshot");
	return decoded.snapshot;
}

function confirmedMatchId(raw: string | null): string {
	const { matchId } = confirmedSnapshot(raw);
	if (matchId === null) throw new Error("Missing match identity");
	return matchId;
}

test("explicit numeric recovery resumes official observations without inventing playtime", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page }) => {
	await page.goto("./");
	if (new URL(page.url()).pathname !== "/") {
		await page.locator("#recovery-open").click();
		await expect(page.locator("#recovery-status")).toContainText("denied");
		return;
	}
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", { name: `Spelare ${id} på bänk`, exact: true })
			.click();
	await page.locator("#keeper").selectOption("1");
	await page.locator("#start").click();
	await page.locator("#official-time").fill("00:30");
	await page.locator("#observe").click();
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
	await page.reload();
	await page.locator("#recovery-open").click();
	await expect(page.locator("#recovery-status")).toContainText(
		"ersätts matchen",
	);
	await page.locator("#recovery-resume").click();
	await expect(page.locator("#recovery-sync")).toBeVisible();
	await expect(page.locator("#elapsed")).toHaveText("00:30");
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
	expect(
		confirmedMatchId(
			await page.evaluate((key) => sessionStorage.getItem(key), key),
		),
	).toBe(matchId);
	await expect(page.locator("#status")).toBeFocused();
	await page.locator("#report-tab").click();
	const row = page.getByRole("row").filter({
		has: page.getByRole("rowheader", { name: "Spelare 1", exact: true }),
	});
	await expect(row.getByRole("cell").first()).toHaveText("00:30");
	await expect(page.locator("#measured")).toHaveText("00:30");
	await expect(page.locator("#quality")).toHaveText("Delvis mätt");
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
	await page.locator("#recovery-discard").click();
	await expect(page.locator("#recovery-status")).toBeFocused();
	expect(
		await page.evaluate(() =>
			Object.keys(sessionStorage).filter((key) => key.includes(":recovery:")),
		),
	).toEqual([]);
});

test("recovery omits display names and declines an existing invalid record or competing lease", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page, context }) => {
	await page.goto("./");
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
		{ raw: JSON.stringify({ ...snapshot, version: 3 }), status: "unsupported" },
		{
			raw: JSON.stringify({ ...snapshot, matchId: "invalid" }),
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
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", { name: `Spelare ${id} på bänk`, exact: true })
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
	test.skip(
		new URL(page.url()).pathname !== "/",
		"Local nested paths intentionally deny recovery.",
	);
	await page.locator("#count").fill("8");
	await page.locator("#confirm-roster").click();
	for (let id = 1; id <= 7; id++)
		await page
			.getByRole("button", { name: `Spelare ${id} på bänk`, exact: true })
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
		description: "#417 recovery identity acceptance",
	},
}, async ({ page }) => {
	await page.goto("./");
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
	await page.locator("#start-tab").click();
	await page.locator("#recovery-open").click();
	await page.locator("#recovery-discard").click();
	await page.locator("#recovery-enable").click();
	const replacement = await page.evaluate(
		([key]) => sessionStorage.getItem(key),
		saved,
	);
	expect(confirmedMatchId(replacement)).not.toBe(oldId);
	expect(replacement).toContain('"roster":[1,2,3,4,5,6,7,8,9]');
});

test("canonical production persists after closing the page and preview commits cannot replace its record", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page, context }) => {
	const origin = "https://aydabd.github.io";
	const production = "/match-planner/handball/";
	const previewA =
		"/match-planner/pulls/2147483647/commits/sha-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/handball/";
	const previewB =
		"/match-planner/pulls/2147483647/commits/sha-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/handball/";
	// Route these synthetic URLs only to the actual verified local Vite build.
	// Every other HTTP request is aborted; this test never contacts production.
	const directory = resolve("dist-handball");
	const files = new Map<string, { body: Buffer; contentType: string }>();
	files.set("index.html", {
		body: await readFile(resolve(directory, "index.html")),
		contentType: "text/html; charset=utf-8",
	});
	for (const asset of await readdir(resolve(directory, "assets"))) {
		const contentType = asset.endsWith(".js")
			? "text/javascript"
			: asset.endsWith(".css")
				? "text/css"
				: /^header-shot-[A-Za-z0-9_-]{8}\.webp$/.test(asset)
					? "image/webp"
					: undefined;
		if (!contentType)
			throw new Error(`Unexpected type of handball build asset: ${asset}`);
		files.set(`assets/${asset}`, {
			body: await readFile(resolve(directory, "assets", asset)),
			contentType,
		});
	}
	await context.route("**/*", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const mount = [production, previewA, previewB].find((value) =>
			url.pathname.startsWith(value),
		);
		const relativePath = mount ? url.pathname.slice(mount.length) : undefined;
		const file =
			relativePath === undefined
				? undefined
				: files.get(relativePath === "" ? "index.html" : relativePath);
		if (
			request.method() !== "GET" ||
			url.origin !== origin ||
			url.search ||
			url.hash ||
			!file
		) {
			await route.abort();
			return;
		}
		await route.fulfill({ status: 200, ...file });
	});
	await page.goto(origin + production);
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

test("legacy snapshots remain legacy when recaptured", {
	tag: ["@critical", "@business"],
	annotation: {
		type: "requirement",
		description: "#417 recovery identity acceptance",
	},
}, async ({ page }) => {
	await page.goto("./");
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
	const { matchId: _, ...legacy } = snapshot;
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
	expect(confirmedSnapshot(raw).matchId).toBeNull();
});
