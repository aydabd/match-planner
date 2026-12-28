import { setTimeout as injectDelay } from "node:timers/promises";
import { expect, test } from "../fixtures.js";
import { MINIMUM_SQUAD, SQUAD } from "../support/squads.js";

test.describe("Setting up a match", () => {
	test.beforeEach(async ({ setup }) => {
		await setup.open();
	});

	test("a new coach sees the two setup steps and cannot start yet", async ({
		setup,
	}) => {
		await expect(setup.root).toMatchAriaSnapshot(`
			- heading "Ny match" [level=1]
			- list:
			  - listitem:
			    - heading "Matchinställningar" [level=2]
			    - group "Lagstorlek":
			      - radio "5v5"
			      - radio "7v7" [checked]
			      - radio "9v9"
			      - radio "11v11"
			    - group "Formation":
			      - radio "2-3-1" [checked]
			      - radio "3-2-1"
			      - radio "2-1-2-1"
			      - radio "Egen"
			    - spinbutton "Minuter mellan byten"
			  - listitem:
			    - heading "Dagens trupp" [level=2]
			    - textbox "Spelarens namn"
			    - button "Lägg till"
			    - paragraph: Inga spelare än. Lägg till dem som är med idag.
			    - button "Börja om med tom trupp"
			- region "Trupp":
			  - heading "Trupp" [level=2]
			  - button "Spara trupp"
			  - button "Hämta trupp"
			- button "Lägg till 6 spelare till för att starta" [disabled]
			- group: Om appen och sparad data
		`);
	});

	test("the start button counts down until the squad is big enough", async ({
		setup,
	}) => {
		await setup.addPlayers(MINIMUM_SQUAD.slice(0, 5));
		await expect(setup.squadCount).toHaveText("5 av minst 6");
		await expect(setup.startButton).toHaveText(
			"Lägg till 1 spelare till för att starta",
		);

		await setup.addPlayers(MINIMUM_SQUAD.slice(5));
		await expect(setup.startButton).toBeEnabled();
		await expect(setup.startButton).toHaveText("Starta match med 6 spelare");
	});

	test("players can be renamed and removed", async ({ setup }) => {
		await setup.addPlayers(["Alva", "Bo", "Cleo"]);

		await setup.renamePlayer(2, "Bosse");
		await setup.removePlayer("Alva");

		await expect(setup.players).toHaveInputValues(["Bosse", "Cleo"]);
	});

	test("the squad stops at 30 players, so it can always be shared", async ({
		setup,
	}) => {
		const thirty = Array.from({ length: 30 }, (_, i) => `Spelare ${i + 1}`);

		await setup.addPlayers(thirty);

		await expect(setup.players).toHaveCount(30);
		await expect(setup.squadFullMessage).toHaveText(
			"Truppen är full (högst 30 spelare).",
		);
		await expect(setup.newPlayerName).toBeDisabled();

		await setup.removePlayer("Spelare 30");
		await expect(setup.newPlayerName).toBeEnabled();
		await expect(setup.squadFullMessage).toBeHidden();
	});

	test("minutes between swaps stay within 1 to 30", async ({ setup }) => {
		await setup.setMinutesBetweenSwaps(45);
		await expect(setup.minutesBetweenSwaps).toHaveValue("30");

		await setup.setMinutesBetweenSwaps(0);
		await expect(setup.minutesBetweenSwaps).toHaveValue("1");
	});

	test("minutes between swaps accepts a half minute", async ({
		setup,
		page,
	}) => {
		await setup.setMinutesBetweenSwaps(7.5);
		await expect(setup.minutesBetweenSwaps).toHaveValue("7.5");

		// A reload keeps the half-minute value exactly, not rounded away.
		await page.reload();
		await expect(setup.minutesBetweenSwaps).toHaveValue("7.5");
	});

	test("the team size sets the match length, and the coach can change it", async ({
		setup,
		match,
	}) => {
		await expect(setup.periods).toHaveValue("3");
		await expect(setup.periodMinutes).toHaveValue("20");

		await setup.chooseTeamSize("11v11");
		await expect(setup.periods).toHaveValue("2");
		await expect(setup.periodMinutes).toHaveValue("40");

		await setup.chooseTeamSize("7v7");
		await setup.setMatchLength(2, 25);
		await setup.addPlayers(SQUAD);
		await setup.startMatch();

		await expect(match.periodAndSwap).toHaveText("Period 1 av 2, byte 1");
		await expect(match.periodTimeLeft).toHaveText("25:00 kvar av perioden");
	});

	test("the squad and settings are kept after a reload", async ({
		setup,
		page,
	}) => {
		await setup.setMinutesBetweenSwaps(8);
		await setup.addPlayers(SQUAD);

		await page.reload();

		await expect(setup.minutesBetweenSwaps).toHaveValue("8");
		await expect(setup.players).toHaveInputValues(SQUAD);
	});

	test("defaults to the national region, and remembers a chosen one", async ({
		setup,
		page,
	}) => {
		await expect(setup.region).toHaveValue("national");

		await setup.region.selectOption({ label: "Skåne (Skånebollen)" });
		await page.reload();

		await expect(setup.region).toHaveValue("skane");
	});

	test("points out a match length that differs from the region's policy", async ({
		setup,
	}) => {
		await expect(setup.regionOverrideNote).toBeHidden();

		await setup.periodMinutes.fill("18");
		await setup.periodMinutes.blur();

		await expect(setup.regionOverrideNote).toBeVisible();
		await expect(setup.regionOverrideNote).toHaveText(
			"Avviker från distriktets rekommenderade policy (perioder eller minuter per period).",
		);

		await setup.periodMinutes.fill("20");
		await setup.periodMinutes.blur();
		await expect(setup.regionOverrideNote).toBeHidden();
	});

	test("starting the match shows the format and swap interval", {
		tag: ["@smoke", "@business"],
		annotation: {
			type: "requirement",
			description: "https://github.com/aydabd/match-planner/issues/305 (AC 1)",
		},
	}, async ({ setup, match }) => {
		await setup.setMinutesBetweenSwaps(8);
		await setup.addPlayers(SQUAD);

		await setup.startMatch();

		await expect(setup.root).toBeHidden();
		await expect(match.formatLabel).toHaveText("7v7 (2-3-1), byte var 8 min");
		await expect(match.timeLeft).toHaveText("08:00 kvar till nästa byte");
	});
});

// Exercise the real page transition with deliberately delayed initialization.
// This models a slow module response without delaying the helper itself.
test.describe("Match initialization", () => {
	test.use({ serviceWorkers: "block" });

	test("starting a match waits for the kickoff control", async ({
		setup,
		match,
		page,
	}) => {
		await setup.open();
		await setup.addPlayers(SQUAD);
		const matchModule = /\/assets\/match-[^/]+\.js$/;
		await page.route(matchModule, async (route) => {
			await injectDelay(1_000);
			await route.continue();
		});
		const requested = page.waitForRequest(matchModule);
		await setup.startMatch();
		await requested;
		// An immediate check is intentional: the helper must return only once
		// the next action can proceed, not rely on assertion auto-retrying.
		expect(await match.startClockButton.isVisible()).toBe(true);
	});

	test("limited rules finish asynchronous initialization before kickoff", async ({
		setup,
		match,
		page,
	}) => {
		await setup.open();
		await setup.addPlayers(SQUAD);
		await setup.chooseTeamRules("Ersättare");
		await expect(setup.proposal).toBeVisible();
		let digestDelayed = false;
		await page.exposeFunction("delayMatchDigest", async () => {
			digestDelayed = true;
			await injectDelay(1_000);
		});
		await page.addInitScript(() => {
			if (!location.pathname.endsWith("/match/")) return;
			const digest = crypto.subtle.digest.bind(crypto.subtle);
			const delay = (
				globalThis as typeof globalThis & {
					delayMatchDigest(): Promise<void>;
				}
			).delayMatchDigest;
			let first = true;
			crypto.subtle.digest = async (algorithm, data) => {
				if (first) {
					first = false;
					await delay();
				}
				return digest(algorithm, data);
			};
		});
		await setup.startMatch();
		expect(digestDelayed).toBe(true);
		expect(await match.formatLabel.textContent()).toContain("begränsade byten");
		await match.startClock();
		await match.play(1);
		await expect(match.time).toHaveText("01:00");
	});
});
