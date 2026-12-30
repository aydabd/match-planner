import type { Locator } from "@playwright/test";
import { expect, test } from "../fixtures.js";

/** Enough players for any team size, 11v11 included. */
const BIG_SQUAD = [
	"A\u030Asa",
	"Émile",
	"𐐀ri",
	...Array.from({ length: 9 }, (_, i) => `Spelare ${i + 1}`),
];
const EXPECTED_INITIALS = ["Å", "É", "𐐀", ...Array(9).fill("S")];

/** Every player chip sits fully inside the pitch, side by side. */
async function expectAllInside(players: Locator, pitch: Locator) {
	const area = await pitch.boundingBox();
	if (!area) throw new Error("pitch is not visible");
	for (const player of await players.all()) {
		const box = await player.boundingBox();
		expect(box).not.toBeNull();
		if (!box) continue;
		expect(box.x).toBeGreaterThanOrEqual(area.x);
		expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
	}
}

test.describe("Choosing team size and formation", () => {
	test.beforeEach(async ({ setup }) => {
		await setup.open();
	});

	test("each team size offers its own quick-pick formations", async ({
		setup,
	}) => {
		await setup.chooseTeamSize("9v9");
		await expect(setup.formations).toMatchAriaSnapshot(`
			- radio "3-3-2" [checked]
			- radio "3-2-3"
			- radio "3-4-1"
			- radio "Egen"
		`);

		await setup.chooseTeamSize("5v5");
		await expect(setup.formations).toMatchAriaSnapshot(`
			- radio "1-2-1" [checked]
			- radio "2-1-1"
			- radio "2-2"
			- radio "Egen"
		`);
	});

	test("a quick pick sets the pitch lines and how many players are needed", async ({
		setup,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.chooseFormation("4-3-3");
		await expect(setup.squadCount).toHaveText("0 av minst 10");

		await setup.addPlayers(BIG_SQUAD);
		await setup.startMatch();

		await expect(match.formatLabel).toHaveText(
			"11v11 (4-3-3), byte var 10 min",
		);
		await expect(match.zoneLabels).toHaveText([
			"Anfall",
			"Mittfält",
			"Back",
			"Målvakt",
		]);
		await expect(match.pitchPlayers).toHaveCount(10);
		await expect(match.benchPlayers).toHaveCount(2);
	});

	test("a custom formation gets its own lines, attack at the top", async ({
		setup,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.enterCustomFormation("4-2-1-2-1");
		await expect(setup.customFormationMessage).toHaveText("4-2-1-2-1: 5 led.");

		await setup.addPlayers(BIG_SQUAD);
		await setup.startMatch();

		await expect(match.formatLabel).toHaveText(
			"11v11 (4-2-1-2-1), byte var 10 min",
		);
		await expect(match.zoneLabels).toHaveText([
			"Anfall",
			"Offensivt mittfält",
			"Mittfält",
			"Defensivt mittfält",
			"Back",
			"Målvakt",
		]);
		await expect(match.pitchPlayers).toHaveCount(10);
	});

	test("an invalid custom formation explains why and blocks the start", async ({
		setup,
	}) => {
		await setup.addPlayers(BIG_SQUAD);

		await setup.enterCustomFormation("2-3-2");

		await expect(setup.customFormationMessage).toHaveText(
			"Formationen har 7 utespelare, men 7v7 behöver 6.",
		);
		await expect(setup.startButton).toBeDisabled();
		await expect(setup.startButton).toHaveText(
			"Välj en giltig formation för att starta",
		);

		await setup.customFormation.fill("2-2-2");
		await expect(setup.startButton).toBeEnabled();
	});

	test("the chosen team size and custom formation are kept after a reload", async ({
		setup,
		page,
	}) => {
		await setup.chooseTeamSize("9v9");
		await setup.enterCustomFormation("2-2-2-2");
		await expect(setup.customFormationMessage).toHaveText("2-2-2-2: 4 led.");

		await page.reload();

		await expect(
			setup.teamSizes.getByRole("radio", { name: "9v9" }),
		).toBeChecked();
		await expect(
			setup.formations.getByRole("radio", { name: "Egen" }),
		).toBeChecked();
		await expect(setup.customFormation).toHaveValue("2-2-2-2");
	});

	test("a line of five players fits across the pitch", async ({
		setup,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.enterCustomFormation("5-3-2");
		await setup.addPlayers(BIG_SQUAD);
		await setup.startMatch();

		await expect(match.pitchPlayers).toHaveCount(10);
		await expectAllInside(match.pitchPlayers, match.pitchArea);
	});
});

for (const { size, count, marks } of [
	{ size: "5v5", count: 5, marks: [] },
	{ size: "7v7", count: 7, marks: ["7v7"] },
	{ size: "9v9", count: 9, marks: ["9v9"] },
	{ size: "11v11", count: 11, marks: ["11v11"] },
] as const) {
	test(`${size} shows its schematic markings behind the actual player controls`, async ({
		setup,
		match,
	}) => {
		await setup.open();
		await setup.chooseTeamSize(size);
		if (size === "11v11") await setup.elevenDuration.selectOption("15");
		await setup.addPlayers(BIG_SQUAD);
		await setup.markGoalkeeper(BIG_SQUAD[11] as string);
		await setup.startMatch();
		await expect(match.pitchArea).toHaveAttribute("data-format", size);
		const markings = match.pitchArea.locator(".pitch-markings");
		await expect(markings).toBeVisible();
		await expect(markings).toHaveAttribute("aria-hidden", "true");
		await expect(markings).toHaveCSS("pointer-events", "none");
		expect(
			await markings
				.locator("[data-pitch-format]:visible")
				.evaluateAll((groups) =>
					groups.map((group) => group.getAttribute("data-pitch-format")),
				),
		).toEqual(marks);
		await expect(markings.locator(".pitch-spot:visible")).toHaveCount(
			size === "5v5" ? 0 : 2,
		);
		await expect(
			markings.locator("circle:not(.pitch-spot):visible"),
		).toHaveCount(size === "11v11" ? 1 : 0);
		await expect(
			markings.locator("path[stroke-dasharray]:visible"),
		).toHaveCount(size === "7v7" ? 1 : 0);
		const players = match.pitchArea.getByRole("button");
		await expect(players).toHaveCount(count);
		for (const player of await players.all()) {
			const name = await player.locator(".player-name").innerText();
			const initial = EXPECTED_INITIALS[BIG_SQUAD.indexOf(name)];
			expect(initial).toBeDefined();
			await expect(player).toHaveAccessibleName(name);
			const symbol = player.locator(".player-symbol");
			await expect(symbol).toHaveAttribute("aria-hidden", "true");
			await expect(symbol).toHaveAttribute("data-initial", initial as string);
			expect(
				await symbol.evaluate(
					(element) => getComputedStyle(element, "::after").content,
				),
			).toBe(JSON.stringify(initial));
			const jersey = player.locator("svg.player-jersey");
			await expect(jersey).toBeVisible();
			await expect(jersey).toHaveAttribute("aria-hidden", "true");
			await expect(jersey).toHaveAttribute("focusable", "false");
			const zone = player.locator("xpath=../..");
			await expect(player).toHaveAccessibleDescription(
				await zone.locator(".zone-label").innerText(),
			);
		}
		await expect(match.keeper).toHaveAccessibleDescription("Målvakt");
		await expect(
			match.root.locator("#benchList svg.player-jersey"),
		).toHaveCount(0);
		await expect(match.keeper).toHaveText(BIG_SQUAD[11] as string);
		await expect(match.zoneLabels.first()).toHaveText("Anfall");
		await expect(match.zoneLabels.last()).toHaveText("Målvakt");
		expect(
			[
				...(await match.pitchArea.getByRole("button").allTextContents()),
				...(await match.benchPlayers.allTextContents()),
			].sort(),
		).toEqual([...BIG_SQUAD].sort());
		const first = match.pitchPlayers.first();
		await expect(first).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expect(match.keeper).toHaveCSS(
			"background-color",
			"rgba(0, 0, 0, 0)",
		);
		await expect(first.locator(".player-jersey")).toHaveCSS(
			"fill",
			"rgb(255, 255, 255)",
		);
		await expect(match.keeper.locator(".player-jersey")).not.toHaveCSS(
			"fill",
			"rgb(255, 255, 255)",
		);
		await first.click();
		await expect(first).toHaveAttribute("aria-pressed", "true");
		await expect(first).toHaveCSS("border-top-style", "double");
		await first.focus();
		await first.press("Enter");
		await expect(first).toHaveAttribute("aria-pressed", "false");
		await expect(first).toBeFocused();
		await expect(first).toHaveCSS("outline-style", "solid");
	});
}
