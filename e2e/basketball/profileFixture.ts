import type { Page } from "@playwright/test";
import { EASY_BASKET_ORANGE_U11 } from "../../src/sports/basketball/policy.js";

export async function selectOrangeU11(page: Page) {
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption(EASY_BASKET_ORANGE_U11.id);
}
