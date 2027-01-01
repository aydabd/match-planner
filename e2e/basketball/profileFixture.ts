import type { Page } from "@playwright/test";
import { EASY_BASKET_ORANGE_U11 } from "../../src/sports/basketball/policy.js";

export async function selectOrangeU11(page: Page) {
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption(EASY_BASKET_ORANGE_U11.id);
}

export async function confirmEasyAvailability(page: Page) {
	await page.getByRole("button", { name: "Alla valda på plats" }).click();
	await page.getByRole("button", { name: "Bekräfta tillgänglighet" }).click();
}

export async function confirmEasyRoster(page: Page) {
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await confirmEasyAvailability(page);
}
