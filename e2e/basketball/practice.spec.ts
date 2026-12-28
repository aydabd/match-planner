import { readdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
	encodeBasketballSnapshot,
	parseBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import { canonicalBasketballFixture } from "./canonicalFixture.js";

const requirements = {
	tag: ["@business", "@critical"],
	annotation: [
		{ type: "requirement", description: "#305" },
		{ type: "requirement", description: "#416" },
	],
};
async function show(page: Page, name: string) {
	await page.getByRole("tab", { name, exact: true }).click();
}
async function seedRecovery(page: Page) {
	await page
		.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
		.click();
	await show(page, "Start");
	await page.getByRole("button", { name: "Spara match lokalt" }).click();
	await expect(page.locator("#recovery-status")).toContainText("sparad lokalt");
}
async function seedHistory(page: Page) {
	await show(page, "Data");
	await page.getByRole("button", { name: "Öppna lokal historik" }).click();
	await page.getByRole("button", { name: "Skapa lag" }).click();
	await expect(page.getByRole("option", { name: "Lag 1" })).toBeAttached();
}
const stored = (page: Page) =>
	page.evaluate(() => ({
		local: Object.entries(localStorage).sort(),
		session: Object.entries(sessionStorage).sort(),
	}));

test(
	"exact preview offers isolated fictional practice and real period transitions",
	requirements,
	async ({ page, context }) => {
		await page.goto("./");
		const practice = page.getByRole("button", { name: "Starta fiktiv övning" });
		if (new URL(page.url()).pathname === "/") {
			await expect(practice).toHaveCount(0);
			for (const name of readdirSync("dist-basketball/assets").filter(
				(name) => name.endsWith(".js") || name.endsWith(".css"),
			)) {
				expect(
					readFileSync(`dist-basketball/assets/${name}`, "utf8"),
				).not.toMatch(
					/Starta fiktiv övning|Ladda fiktiva exempelmatcher|Till periodslut|Fiktiva exempelmatcher|Avsluta övning/,
				);
			}
			expect(readFileSync("dist-basketball/index.html", "utf8")).not.toContain(
				"Starta fiktiv övning",
			);
			return;
		}
		const actualMount = new URL(page.url()).pathname;
		const { origin, production, preview } = await canonicalBasketballFixture(
			context,
			actualMount,
		);
		await page.goto(origin + production);
		await seedRecovery(page);
		await seedHistory(page);
		await page.goto(origin + preview);
		await expect(practice).toBeVisible();
		await seedHistory(page);
		await show(page, "Start");
		await expect(practice).toBeDisabled();
		await page.reload();
		await seedRecovery(page);
		await expect(practice).toBeDisabled();
		const seeded = await stored(page);
		const prefix = "matchplanner:";
		for (const purpose of ["history", "recovery"]) {
			const key = `${prefix}${purpose}:v1:${origin}:/match-planner:basketball`;
			expect(
				seeded.local.find(([name]) => name === `${key}:production`)?.[1],
			).toBeTruthy();
			const [, pr, commit] =
				preview.match(/pulls\/(\d+)\/commits\/sha-([a-f0-9]{40})/) ?? [];
			expect(
				seeded.session.find(
					([name]) => name === `${key}:preview:${pr}:${commit}`,
				)?.[1],
			).toBeTruthy();
		}
		const recovery = seeded.session.find(([key]) =>
			key.startsWith(
				`${prefix}recovery:v1:${origin}:/match-planner:basketball:preview:`,
			),
		);
		if (!recovery) throw new Error("Missing seeded preview recovery");
		const parsed = parseBasketballSnapshot(recovery[1]);
		if (parsed.kind !== "valid")
			throw new Error("Invalid seeded preview recovery");
		const savedWallMs = parsed.snapshot.checkpoint.savedWallMs + 1000;
		await page.clock.setFixedTime(new Date(savedWallMs));
		const recaptured = {
			local: seeded.local,
			session: seeded.session.map(([key, raw]) => [
				key,
				key === recovery[0]
					? encodeBasketballSnapshot({
							...parsed.snapshot,
							checkpoint: { ...parsed.snapshot.checkpoint, savedWallMs },
						})
					: raw,
			]),
		};
		await page.reload();
		expect(await stored(page)).toEqual(recaptured);
		await page.getByRole("button", { name: "Spara match lokalt" }).click();
		await expect(page.locator("#recovery-status")).toContainText(
			"En sparad match finns",
		);
		// Returning to Start after ordinary recovery has opened must not allow switching modes.
		await show(page, "Start");
		await expect(practice).toBeDisabled();
		await page.reload();
		const baseline = await stored(page);
		expect(baseline).toEqual(recaptured);
		await page.clock.setFixedTime(new Date(savedWallMs + 1000));
		await practice.focus();
		await page.keyboard.press("Enter");
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Bekräfta trupp och fortsätt" })
			.click();
		const advance = page.getByRole("button", { name: "Spola fram 30 s" });
		const boundary = page.getByRole("button", { name: "Till periodslut" });
		await expect(advance).toBeDisabled();
		await page.locator("#start").click();
		await advance.click();
		await expect(page.getByTestId("elapsed")).toHaveText("00:30");
		await page.getByRole("button", { name: "Spelare 1 på plan" }).click();
		await page.getByRole("button", { name: "Spelare 5 på bänk" }).click();
		await expect(page.locator("#last-event")).toContainText("00:30");
		await expect(page.locator("#last-event")).toContainText("Avvikelse");
		await page.locator("#stop").click();
		await expect(boundary).toBeDisabled();
		await page.locator("#resume").click();
		await boundary.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("elapsed")).toHaveText("04:00");
		await expect(page.locator("#end")).toBeFocused();
		await expect(boundary).toBeDisabled();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await page.locator("#end").click();
		await page.getByRole("button", { name: "Spelare 2 på plan" }).click();
		await page.getByRole("button", { name: "Spelare 6 på bänk" }).click();
		await expect(page.locator("#last-event")).toContainText("04:00");
		await expect(page.locator("#last-event")).toHaveAttribute(
			"data-assessment",
			"rule-matched",
		);
		await page.locator("#start").click();
		await advance.click();
		await expect(page.getByTestId("elapsed")).toHaveText("04:30");
		await boundary.click();
		await page.locator("#end").click();
		for (let period = 3; period <= 8; period++) {
			await page.locator("#start").click();
			await boundary.click();
			await page.locator("#end").click();
		}
		await expect(page.getByTestId("elapsed")).toHaveText("32:00");
		await show(page, "Matchrapport");
		await expect(page.locator("#report-matched")).toHaveText("1");
		await expect(page.locator("#report-deviation")).toHaveText("1");
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeVisible();
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		await page
			.getByRole("button", { name: "Ladda fiktiva exempelmatcher" })
			.focus();
		await page.keyboard.press("Enter");
		await expect(page.locator("#history-status")).toBeFocused();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(page.getByText("2 av 3 matcher med mätdata")).toBeVisible();
		await expect(
			page.getByText("1 matcher med ofullständig observation"),
		).toBeVisible();
		await page.getByLabel("Från (valfritt)").fill("2026-09-03");
		await expect(page.getByText("Inga uppmätta värden.")).toBeVisible();
		await page.getByLabel("Från (valfritt)").fill("");
		await page.getByRole("tab", { name: "Data", exact: true }).click();
		await page.getByLabel("Matchdatum").fill("2026-09-04");
		await page.getByLabel("Mätdata").selectOption("observed");
		await page.getByRole("button", { name: "Spara avslutad match" }).click();
		await page.getByRole("tab", { name: "Statistik", exact: true }).click();
		await expect(page.getByText("3 av 4 matcher med mätdata")).toBeVisible();
		await expect(
			page.getByText("Byten i periodpaus: 8", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("Avvikelser: 2", { exact: true }),
		).toBeVisible();
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		expect(await stored(page)).toEqual(baseline);
		await page.clock.setFixedTime(new Date(savedWallMs + 2000));
		await page.getByRole("button", { name: "Avsluta övning" }).click();
		await expect(practice).toBeVisible();
		expect(await stored(page)).toEqual(baseline);
		await practice.click();
		await page.clock.setFixedTime(new Date(savedWallMs + 3000));
		await page.reload();
		await expect(practice).toBeVisible();
		await expect(
			page.getByText("Fiktiv övning · inga data sparas på enheten"),
		).toBeHidden();
		expect(await stored(page)).toEqual(baseline);
	},
);

test(
	"preview bundle cannot activate from another mount or a query flag",
	requirements,
	async ({ page, context }) => {
		await page.goto("./");
		const { origin, production, otherPreview } =
			await canonicalBasketballFixture(context);
		for (const mount of [production, otherPreview]) {
			await page.goto(`${origin}${mount}?practice=1`);
			await expect(
				page.getByRole("tab", { name: "Start", exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Starta fiktiv övning" }),
			).toHaveCount(0);
		}
	},
);
