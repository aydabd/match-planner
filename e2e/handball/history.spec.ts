import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { resolveHistoryScope } from "../../src/shared/recoveryScope.js";
import { MAX_HANDBALL_HISTORY_CHARACTERS } from "../../src/sports/handball/handballStatistics.js";
import { parseHandballHistoryEnvelope } from "../../src/sports/handball/historyEnvelope.js";
import { canonicalHandballFixture } from "./canonicalFixture.js";
import { openView } from "./navigation.js";

const click = (page: Page, name: string) =>
	page.getByRole("button", { name, exact: true }).click();
const tab = (page: Page, name: string) => openView(page, name);
const select = (page: Page, name: string, index: number) =>
	page.getByLabel(name, { exact: true }).selectOption({ index });
async function open(page: Page) {
	await tab(page, "Matcharkiv");
	await click(page, "Öppna lokal historik");
	await expect(
		page.getByRole("status").and(page.locator("#history-status")),
	).toHaveText("Lokal historik är öppen.");
}
async function createScope(page: Page) {
	await click(page, "Skapa arkivlag");
	await select(page, "Lag", 1);
	await click(page, "Skapa säsong");
	await select(page, "Säsong", 1);
	await select(page, "Ny arkivprofil", 1);
	await click(page, "Lägg till profil");
	await select(page, "Arkivprofil", 1);
}
function historyKey(page: Page) {
	const { origin, pathname } = new URL(page.url());
	const scope = resolveHistoryScope({
		origin,
		pathname,
		productionOrigin: "https://aydabd.github.io",
		mount: "/match-planner",
		sport: "handball",
	});
	if (scope.kind === "denied")
		throw new Error("Missing canonical history scope");
	return scope.key;
}
async function stored(
	page: Page,
): Promise<readonly [string, string] | undefined> {
	const key = historyKey(page);
	const raw = await page.evaluate((key) => sessionStorage.getItem(key), key);
	return raw === null ? undefined : [key, raw];
}

test("official match history preserves coverage, scoped filters and exact retries", {
	tag: ["@business", "@critical"],
	annotation: {
		type: "requirement",
		description: "#417 local Statistics/Data acceptance",
	},
}, async ({ page, context }) => {
	const { origin, previewA } = await canonicalHandballFixture(context);
	await page.goto(origin + previewA);
	await expect(
		page.getByRole("button", { name: "Mer", exact: true }),
	).toBeVisible();
	await tab(page, "Matcharkiv");
	expect(await stored(page)).toBeUndefined();
	await open(page);
	await createScope(page);
	await tab(page, "Matchplan");
	await page
		.getByLabel("Matchprofil", { exact: true })
		.selectOption({ label: "U11" });
	await page.getByLabel("Antal spelare").fill("8");
	await click(page, "Skapa lag");
	await page.locator("#availability-bulk").click();
	for (let id = 1; id <= 7; id++)
		await click(page, `Spelare ${id} Tillgänglig utanför plan`);
	await page.getByLabel("Målvakt", { exact: true }).selectOption("1");
	await page.locator("#start").click();
	await page.locator("#official-time").fill("20:00");
	await click(page, "Avsluta halvlek");
	await page.locator("#start").click();
	await page.locator("#official-time").fill("20:00");
	await click(page, "Avsluta halvlek");
	await tab(page, "Matcharkiv");
	await page.getByLabel("Matchdatum").fill("2026-12-28");
	await page.getByLabel("Mätdata").selectOption("incomplete");
	await click(page, "Spara avslutad match");
	await expect(
		page.getByText("Historiken sparades.", { exact: true }),
	).toBeVisible();
	const saved = await stored(page);
	if (!saved) throw new Error("Missing actual history");
	expect(
		parseHandballHistoryEnvelope(saved[1]).teams[0]?.seasons[0]?.profiles[0]
			?.records[0]?.coverage,
	).toBe("incomplete");
	await click(page, "Spara avslutad match");
	await expect(
		page.getByText("Matchen finns redan med samma uppgifter."),
	).toBeVisible();
	expect(await stored(page)).toEqual(saved);
	await page.getByLabel("Matchdatum").fill("2026-12-29");
	await click(page, "Spara avslutad match");
	await expect(
		page.getByText("Matchen finns redan med andra uppgifter. Inget ändrades."),
	).toBeVisible();
	expect(await stored(page)).toEqual(saved);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await tab(page, "Statistik");
	await expect(page.getByText("0 matcher helt observerade")).toBeVisible();
	await expect(
		page.getByText("1 matcher med delvis observerad speltid"),
	).toBeVisible();
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await page.getByLabel("Från (valfritt)").fill("2026-12-29");
	await expect(
		page.getByText("Inga matcher i valt datumintervall."),
	).toBeVisible();
	expect(await stored(page)).toEqual(saved);
	await page.reload();
	await open(page);
	await select(page, "Lag", 1);
	await select(page, "Säsong", 1);
	await select(page, "Arkivprofil", 1);
	await expect(
		page.getByText(/Match 1 · 2026-12-28 · Ofullständig/),
	).toBeVisible();
	expect(await stored(page)).toEqual(saved);
	await click(page, "Skapa säsong");
	await select(page, "Säsong", 2);
	await expect(page.getByLabel("Arkivprofil", { exact: true })).toHaveValue("");
	await select(page, "Ny arkivprofil", 1);
	await click(page, "Lägg till profil");
	await select(page, "Arkivprofil", 1);
	await expect(
		page.getByText(/Match 1 · 2026-12-28 · Ofullständig/),
	).toHaveCount(0);
	const twoSeasons = await stored(page);
	if (!twoSeasons) throw new Error("Missing second season");
	await tab(page, "Statistik");
	await expect(
		page.getByText("Inga matcher i valt datumintervall."),
	).toBeVisible();
	await tab(page, "Matcharkiv");
	await select(page, "Säsong", 1);
	await select(page, "Arkivprofil", 1);
	await expect(
		page.getByText(/Match 1 · 2026-12-28 · Ofullständig/),
	).toBeVisible();
	page.once("dialog", (dialog) => dialog.dismiss());
	await click(page, "Radera match 1");
	expect(await stored(page)).toEqual(twoSeasons);
	page.once("dialog", (dialog) => dialog.accept());
	await click(page, "Radera match 1");
	await expect(
		page.getByRole("button", { name: "Radera match 1" }),
	).toHaveCount(0);
	const remaining = await stored(page);
	if (!remaining) throw new Error("Missing remaining archive");
	const expected = parseHandballHistoryEnvelope(twoSeasons[1]);
	const [team, ...otherTeams] = expected.teams;
	const [season, ...otherSeasons] = team?.seasons ?? [];
	const [profile, ...otherProfiles] = season?.profiles ?? [];
	if (!team || !season || !profile) throw new Error("Missing original scope");
	expect(parseHandballHistoryEnvelope(remaining[1])).toEqual({
		...expected,
		teams: [
			{
				...team,
				seasons: [
					{
						...season,
						profiles: [
							{ ...profile, records: profile.records.slice(1) },
							...otherProfiles,
						],
					},
					...otherSeasons,
				],
			},
			...otherTeams,
		],
	});
	await click(page, "Stäng lokal historik");
	expect(await stored(page)).toEqual(remaining);
});

test("canonical history lease and corrupt storage never overwrite another scope", {
	tag: ["@critical"],
	annotation: {
		type: "requirement",
		description: "#417 local history isolation",
	},
}, async ({ page, context }) => {
	const { origin, production, previewA, previewB } =
		await canonicalHandballFixture(context);
	await page.goto(origin + production);
	await open(page);
	await createScope(page);
	const key = historyKey(page);
	const raw = await page.evaluate((key) => localStorage.getItem(key), key);
	if (raw === null) throw new Error("Missing production archive");
	const competing = await context.newPage();
	try {
		await competing.goto(origin + production);
		await tab(competing, "Matcharkiv");
		await click(competing, "Öppna lokal historik");
		await expect(
			competing.getByText("En annan flik använder historiken."),
		).toBeVisible();
		await click(page, "Stäng lokal historik");
		await expect
			.poll(() =>
				page.evaluate(
					async (key) =>
						!(await navigator.locks.query()).held?.some(
							(lock) => lock.name === key,
						),
					key,
				),
			)
			.toBe(true);
		await click(competing, "Öppna lokal historik");
		await expect(competing.getByText("Lokal historik är öppen.")).toBeVisible();
		await click(competing, "Stäng lokal historik");
	} finally {
		await competing.close();
	}
	await page.goto(origin + previewA);
	await open(page);
	await createScope(page);
	const preview = await stored(page);
	if (!preview) throw new Error("Missing preview archive");
	await page.goto(origin + previewB);
	await open(page);
	await expect(
		page.getByLabel("Lag", { exact: true }).locator("option"),
	).toHaveCount(1);
	expect(
		await page.evaluate(({ key, raw }) => localStorage.getItem(key) === raw, {
			key,
			raw,
		}),
	).toBe(true);
	expect(
		await page.evaluate(
			([key, raw]) => sessionStorage.getItem(key) === raw,
			preview,
		),
	).toBe(true);
	await click(page, "Stäng lokal historik");
	await page.goto(origin + production);
	for (const size of [1, MAX_HANDBALL_HISTORY_CHARACTERS + 1]) {
		await page.evaluate(
			({ key, size }) => localStorage.setItem(key, "x".repeat(size)),
			{ key, size },
		);
		await tab(page, "Matcharkiv");
		await click(page, "Öppna lokal historik");
		await expect(
			page.getByText(
				size === 1
					? "Historiken är ogiltig. Inget skrivs över."
					: "Historiken är för stor. Inget skrivs över.",
			),
		).toBeVisible();
		page.once("dialog", (dialog) => dialog.dismiss());
		await click(page, "Radera all historik");
		expect(
			await page.evaluate(
				({ key, size }) => localStorage.getItem(key) === "x".repeat(size),
				{ key, size },
			),
		).toBe(true);
		page.once("dialog", (dialog) => dialog.accept());
		await click(page, "Radera all historik");
		await expect(page.getByText("Historiken raderades.")).toBeVisible();
		expect(
			await page.evaluate((key) => localStorage.getItem(key), key),
		).toBeNull();
		await click(page, "Stäng lokal historik");
	}
});
