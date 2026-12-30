import { setTimeout as injectDelay } from "node:timers/promises";
import { newRoster, rosterToJson } from "../../src/core/storage.js";
import { STORAGE_KEYS } from "../../src/sports/football/appStorage.js";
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
		await expect(setup.elevenDuration).toBeHidden();

		await setup.chooseTeamSize("11v11");
		const age = setup.elevenDuration;
		await expect(age).toHaveValue("");
		await expect(setup.periodMinutes).toHaveValue("20");
		await age.selectOption("15");
		await expect(setup.periods).toHaveValue("2");
		await expect(setup.periodMinutes).toHaveValue("40");
		await age.selectOption("16-19");
		await expect(setup.periodMinutes).toHaveValue("45");
		await expect(setup.regionOverrideNote).toBeHidden();

		await setup.chooseTeamSize("7v7");
		await expect(age).toBeHidden();
		await expect(setup.periodMinutes).toHaveValue("20");
		await setup.setMatchLength(2, 25);
		await setup.addPlayers(SQUAD);
		await setup.startMatch();

		await expect(match.periodAndSwap).toHaveText("Period 1 av 2, byte 1");
		await expect(match.periodTimeLeft).toHaveText("25:00 kvar av perioden");
	});

	test("11v11 requires a duration choice and retains custom settings after reload", async ({
		setup,
		page,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		const age = setup.elevenDuration;
		await expect(setup.startButton).toBeDisabled();
		await age.selectOption("16-19");
		await expect(setup.startButton).toBeEnabled();
		await age.selectOption("");
		await expect(setup.startButton).toBeDisabled();
		await age.selectOption("manual");
		await setup.setMatchLength(2, 12);
		await expect(setup.regionOverrideNote).toContainText("inte bedömd");
		await page.reload();
		await expect(age).toHaveValue("");
		await expect(setup.periodMinutes).toHaveValue("12");
		await expect(setup.startButton).toBeDisabled();
		await age.selectOption("manual");
		await expect(setup.periodMinutes).toHaveValue("12");
		await setup.startMatch();
		await expect(match.periodTimeLeft).toHaveText("12:00 kvar av perioden");
	});

	test("an unconfirmed 11v11 draft cannot start from a stale kickoff link", async ({
		setup,
		page,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		for (const stale of ["1", "confirmed"]) {
			await page.goto(`./match/?start=${stale}`);
			await expect(
				page.getByRole("link", { name: "Till start" }),
			).toBeVisible();
			await expect(match.root).toBeHidden();
		}
	});

	test("a previous 11v11 kickoff link cannot start a changed, unconfirmed squad", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/316 (explicit duration)",
		},
	}, async ({ setup, page, match }) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("16-19");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		const kickoff = page.waitForRequest(
			(request) =>
				request.isNavigationRequest() &&
				new URL(request.url()).searchParams.has("start"),
		);
		await setup.startMatch();
		const oldLink = (await kickoff).url();
		await expect(match.periodTimeLeft).toHaveText("45:00 kvar av perioden");
		await match.editSquad();
		await expect(setup.elevenDuration).toHaveValue("");
		await setup.renamePlayer(2, "Ny spelare");
		await expect(setup.startButton).toBeDisabled();
		await page.goto(oldLink);
		await expect(page.getByRole("link", { name: "Till start" })).toBeVisible();
		await expect(match.root).toBeHidden();
	});

	test("a previous 11v11 kickoff link cannot start an imported, unconfirmed squad", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/316 (explicit duration)",
		},
	}, async ({ setup, page, match }) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		const kickoff = page.waitForRequest(
			(request) =>
				request.isNavigationRequest() &&
				new URL(request.url()).searchParams.has("start"),
		);
		await setup.startMatch();
		const oldLink = (await kickoff).url();
		await match.editSquad();
		await expect(setup.elevenDuration).toHaveValue("");
		const roster = newRoster({
			formatId: "11v11:4-4-2",
			periods: 2,
			periodSeconds: 12 * 60,
			players: Array.from({ length: 11 }, (_, i) => ({
				id: `new-${i}`,
				name: `Fiktiv ${i + 1}`,
			})),
		});
		await setup.loadSquadFromFile({
			name: "squad.json",
			contents: rosterToJson(roster),
		});
		await expect(setup.players).toHaveInputValues(
			roster.players.map((player) => player.name),
		);
		await expect(setup.periodMinutes).toHaveValue("12");
		await expect(setup.startButton).toBeDisabled();
		await page.goto(oldLink);
		await expect(page.getByRole("link", { name: "Till start" })).toBeVisible();
		await expect(match.root).toBeHidden();
	});

	test("11v11 stays on setup when the one-shot handoff cannot be saved", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/316 (explicit duration)",
		},
	}, async ({ setup, page, match }) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		await page.evaluate(() => {
			const setItem = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key, value) {
				if (key.includes(":matchStartIntent:"))
					throw new DOMException("Storage blocked", "QuotaExceededError");
				setItem.call(this, key, value);
			};
		});
		await setup.startButton.click();
		await expect(
			setup.root.getByText(
				"Matchstarten kunde inte bekräftas. Kontrollera webbläsarens lagring, ladda om Start och försök igen.",
			),
		).toBeVisible();
		await expect(match.root).toBeHidden();
	});

	test("11v11 refuses a different stored duration written during the kickoff navigation", {
		tag: ["@business", "@critical"],
		annotation: {
			type: "requirement",
			description:
				"https://github.com/aydabd/match-planner/issues/316 (explicit duration)",
		},
	}, async ({ setup, page, match }) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("15");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		await page.addInitScript(
			({ teams, draft }) => {
				if (
					!location.pathname.endsWith("/match/") ||
					!new URLSearchParams(location.search).has("start")
				)
					return;
				const rawTeams = localStorage.getItem(teams);
				if (rawTeams === null) throw new Error("Missing test team");
				const key = `${draft}:${JSON.parse(rawTeams).activeTeamId}`;
				const rawDraft = localStorage.getItem(key);
				if (rawDraft === null) throw new Error("Missing test draft");
				localStorage.setItem(
					key,
					JSON.stringify({ ...JSON.parse(rawDraft), periodSeconds: 12 * 60 }),
				);
			},
			{ teams: STORAGE_KEYS.teams, draft: STORAGE_KEYS.draft },
		);
		await setup.startButton.click();
		await page.waitForURL(/\/match\//);
		expect(
			await page.evaluate(
				({ teams, draft }) => {
					const team = JSON.parse(
						localStorage.getItem(teams) ?? "{}",
					).activeTeamId;
					return JSON.parse(localStorage.getItem(`${draft}:${team}`) ?? "{}")
						.periodSeconds;
				},
				{ teams: STORAGE_KEYS.teams, draft: STORAGE_KEYS.draft },
			),
		).toBe(12 * 60);
		await expect(page.getByRole("link", { name: "Till start" })).toBeVisible();
		await expect(match.root).toBeHidden();
	});

	test("the selected older 11v11 default remains correct in a resumed match", async ({
		setup,
		page,
		match,
	}) => {
		await setup.chooseTeamSize("11v11");
		await setup.elevenDuration.selectOption("16-19");
		await setup.addPlayers([...SQUAD, "Ines", "Jonas", "Klara"]);
		await setup.startMatch();
		await expect(match.periodTimeLeft).toHaveText("45:00 kvar av perioden");
		await match.startClock();
		await match.play(1);
		await page.reload();
		await expect(match.time).toHaveText("01:00");
		await expect(match.periodTimeLeft).toHaveText("44:00 kvar av perioden");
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

	test("7v7 starts with team rules after recovering malformed saved match choices", async ({
		setup,
		page,
		match,
	}) => {
		await setup.addPlayers(SQUAD);
		await page.evaluate(
			({ teams, matchSetup }) => {
				const rawTeams = localStorage.getItem(teams);
				if (rawTeams === null) throw new Error("Missing test team");
				const team = JSON.parse(rawTeams).activeTeamId;
				localStorage.setItem(`${matchSetup}:${team}`, "{");
			},
			{ teams: STORAGE_KEYS.teams, matchSetup: STORAGE_KEYS.matchSetup },
		);
		await page.reload();
		await expect(setup.startButton).toBeEnabled();
		await setup.startButton.click();
		await expect(match.root).toBeVisible();
		await expect(match.periodTimeLeft).toHaveText("20:00 kvar av perioden");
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
