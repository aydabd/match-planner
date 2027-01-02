import { expect, type Page } from "@playwright/test";

export async function selectRosterPlayer(page: Page, id: number) {
	const player = page.locator(`.lineup-panel button[data-player-id="${id}"]`);
	const selected = page.locator(
		'.lineup-panel button[data-player-id][aria-pressed="true"]',
	);
	if (
		(await selected.count()) &&
		(await selected.getAttribute("data-player-id")) !== String(id)
	)
		await selected.click();
	if ((await player.getAttribute("aria-pressed")) !== "true")
		await player.click();
}

export async function observeReadyAvailability(
	page: Page,
	id: number,
	status: "available" | "expected" | "unavailable",
) {
	await selectRosterPlayer(page, id);
	await page.locator(`#availability-${status}`).click();
}

export async function planCurrentRoster(
	page: Page,
	options: {
		lineup?: readonly number[];
		keeper?: number | "empty";
		actual?: "all-unknown" | "none";
		suggest?: boolean;
	} = {},
) {
	const {
		lineup = [1, 2, 3, 4, 5, 6, 7],
		keeper = 1,
		actual = "all-unknown",
		suggest = false,
	} = options;
	await expect(page.locator("#planning-board-slot #on-court")).toBeVisible();
	await page.locator("#plan-bulk").click();
	if (actual === "all-unknown")
		await page.locator("#availability-bulk").click();
	if (keeper === "empty") await page.locator("#plan-empty-keeper").click();
	else if (suggest) {
		await selectRosterPlayer(page, keeper);
		await page.locator("#plan-keeper").click();
	}
	if (suggest) await page.locator("#plan-suggest").click();
	else {
		for (const id of lineup) {
			await selectRosterPlayer(page, id);
			await page.locator("#plan-move").click();
		}
		if (keeper !== "empty") {
			await selectRosterPlayer(page, keeper);
			await page.locator("#plan-keeper").click();
		}
	}
	await page.locator("#plan-apply").click();
	await expect(page.locator("#planning-status")).toContainText(
		"Tillämpad plan",
	);
	const selected = page.locator(
		'.lineup-panel button[data-player-id][aria-pressed="true"]',
	);
	if (await selected.count()) await selected.click();
}
