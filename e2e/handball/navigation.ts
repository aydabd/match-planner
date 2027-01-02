import type { Page } from "@playwright/test";

/** Destinations that the bottom bar keeps behind its "Mer" button. */
const SECONDARY = new Set(["Statistik", "Data", "Regler och råd", "Om"]);

/** Open a destination the way a coach does, through "Mer" when needed. */
export async function openView(page: Page, name: string): Promise<void> {
	if (SECONDARY.has(name))
		await page.getByRole("button", { name: "Mer", exact: true }).click();
	await page.getByRole("tab", { name, exact: true }).click();
}
