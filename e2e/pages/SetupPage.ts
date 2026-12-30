import type { Download, Locator, Page } from "@playwright/test";

/** The "Ny match" screen: match settings, today's squad and squad files. */
export class SetupPage {
	readonly root: Locator;
	readonly teamSizes: Locator;
	readonly formations: Locator;
	readonly customFormation: Locator;
	readonly customFormationMessage: Locator;
	readonly region: Locator;
	readonly regionOverrideNote: Locator;
	readonly elevenDuration: Locator;
	readonly minutesBetweenSwaps: Locator;
	readonly periods: Locator;
	readonly periodMinutes: Locator;
	readonly opponent: Locator;
	readonly venue: Locator;
	readonly matchDate: Locator;
	readonly coachName: Locator;
	readonly squadCount: Locator;
	readonly players: Locator;
	readonly newPlayerName: Locator;
	readonly squadFullMessage: Locator;
	readonly startOverButton: Locator;
	readonly startingKeeper: Locator;
	readonly clearAllButton: Locator;
	readonly emptySquadMessage: Locator;
	readonly startButton: Locator;
	readonly squadFileMessage: Locator;
	readonly squadPasswordField: Locator;
	readonly squadPasswordInput: Locator;
	readonly saveSquadButton: Locator;
	/** The team's substitution rules (#171). */
	readonly teamRules: Locator;
	readonly fairness: Locator;
	readonly matchRulesToggle: Locator;
	readonly matchRules: Locator;
	/** With limited swaps: lineup, who sits out and the planned swaps. */
	readonly proposal: Locator;

	constructor(private readonly page: Page) {
		this.root = page.locator("#setupView");
		this.teamSizes = this.root.getByRole("group", { name: "Lagstorlek" });
		this.formations = this.root.getByRole("group", { name: "Formation" });
		this.customFormation = this.root.getByLabel(
			"Egen formation, från back till anfall",
		);
		this.customFormationMessage = this.root.locator("#customFormationMessage");
		this.region = this.root.getByLabel("Distrikt");
		this.regionOverrideNote = this.root.locator("#regionOverrideNote");
		this.elevenDuration = this.root.getByLabel(
			"Åldersgrupp eller egen speltid",
		);
		this.minutesBetweenSwaps = this.root.getByLabel("Minuter mellan byten");
		this.periods = this.root.getByLabel("Perioder");
		this.periodMinutes = this.root.getByLabel("Minuter per period");
		this.opponent = this.root.getByLabel("Motståndare");
		this.venue = this.root.getByLabel("Plats");
		this.matchDate = this.root.getByLabel("Datum och avspark");
		this.coachName = this.root.getByLabel("Ditt namn (tränare)");
		this.squadCount = this.root.locator("#squadCount");
		this.players = this.root.getByRole("textbox", { name: /^Namn, spelare/ });
		this.emptySquadMessage = this.root.getByText("Inga spelare än");
		this.startButton = this.root.locator("#startMatchBtn");
		this.squadFileMessage = this.root.locator("#importError");
		this.newPlayerName = this.root.getByLabel("Spelarens namn");
		this.squadFullMessage = this.root.locator("#squadFullMessage");
		this.startOverButton = this.root.locator("#startOverBtn");
		this.startingKeeper = this.root.getByLabel("Startande målvakt");
		this.clearAllButton = this.root.locator("#clearAllDataBtn");
		this.squadPasswordField = this.root.locator("#squadPasswordField");
		this.squadPasswordInput = this.root.locator("#squadPasswordInput");
		this.saveSquadButton = this.root.getByRole("button", {
			name: "Spara trupp",
			exact: true,
		});
		this.teamRules = this.root.getByRole("group", {
			name: "Lagets bytesregler",
		});
		this.fairness = this.root.getByRole("group", {
			name: "Rättvis speltid över",
		});
		this.matchRulesToggle = this.root.getByRole("checkbox", {
			name: "Andra bytesregler i den här matchen, till exempel en cup",
		});
		this.matchRules = this.root.getByRole("group", {
			name: "Bytesregler i den här matchen",
		});
		this.proposal = this.root.locator("#matchProposal");
	}

	/** Choose the team's rules by the start of the option's text. */
	async chooseTeamRules(
		preset: "Fria byten" | "Ersättare" | "Egna regler",
	): Promise<void> {
		const select = this.teamRules.getByLabel("Regler");
		const label = await select
			.locator("option", { hasText: preset })
			.first()
			.textContent();
		await select.selectOption({ label: label ?? preset });
	}

	/** The proposal's role for a player: Startar, Byts in or Sitter över. */
	playerRole(name: string): Locator {
		return this.proposal.getByLabel(`Roll i matchen för ${name}`);
	}

	async open(): Promise<void> {
		// Relative, so it also works when the app is served under a base path.
		await this.page.goto("./");
	}

	async addPlayers(names: readonly string[]): Promise<void> {
		for (const name of names) {
			await this.newPlayerName.fill(name);
			await this.newPlayerName.press("Enter");
		}
	}

	/** The name field of the player at a 1-based position in the list. */
	player(position: number): Locator {
		return this.root.getByRole("textbox", {
			name: `Namn, spelare ${position}`,
		});
	}

	async renamePlayer(position: number, newName: string): Promise<void> {
		await this.player(position).fill(newName);
		await this.player(position).blur();
	}

	async markGoalkeeper(name: string): Promise<void> {
		await this.root
			.getByRole("checkbox", { name: `Målvakt: ${name}`, exact: true })
			.check();
	}

	async removePlayer(name: string): Promise<void> {
		await this.root.getByRole("button", { name: `Ta bort ${name}` }).click();
	}

	async chooseTeamSize(size: "5v5" | "7v7" | "9v9" | "11v11"): Promise<void> {
		await this.teamSizes.getByRole("radio", { name: size }).check();
	}

	/** Pick one of the quick-pick formations shown for the team size. */
	async chooseFormation(formation: string): Promise<void> {
		await this.formations.getByRole("radio", { name: formation }).check();
	}

	/** Opt in to a custom formation and type it. */
	async enterCustomFormation(formation: string): Promise<void> {
		await this.formations.getByRole("radio", { name: "Egen" }).check();
		await this.customFormation.fill(formation);
	}

	async setMatchLength(
		periods: number,
		minutesPerPeriod: number,
	): Promise<void> {
		await this.periods.fill(String(periods));
		await this.periods.blur();
		await this.periodMinutes.fill(String(minutesPerPeriod));
		await this.periodMinutes.blur();
	}

	/** Fill the optional match details (the section opens if needed). */
	async setMatchDetails(details: {
		opponent: string;
		venue: string;
		date: string;
		coach: string;
	}): Promise<void> {
		const section = this.root.getByRole("group").filter({
			hasText: "Matchuppgifter (valfritt)",
		});
		if ((await section.getAttribute("open")) === null) {
			await section.locator("summary").click();
		}
		for (const [input, value] of [
			[this.opponent, details.opponent],
			[this.venue, details.venue],
			[this.matchDate, details.date],
			[this.coachName, details.coach],
		] as const) {
			await input.fill(value);
			await input.blur();
		}
	}

	async setMinutesBetweenSwaps(minutes: number): Promise<void> {
		await this.minutesBetweenSwaps.fill(String(minutes));
		await this.minutesBetweenSwaps.blur();
	}

	/** Empty the squad: two taps, like every destructive action. */
	async startOver(): Promise<void> {
		await this.startOverButton.click();
		await this.startOverButton.click();
	}

	/** Remove everything the app saved; the page reloads afterwards. */
	async clearAllSavedData(): Promise<void> {
		const section = this.root.getByRole("group").filter({
			hasText: "Om appen och sparad data",
		});
		if ((await section.getAttribute("open")) === null) {
			await section.locator("summary").click();
		}
		await this.clearAllButton.click();
		const reloaded = this.page.waitForEvent("load");
		await this.clearAllButton.click();
		await reloaded;
	}

	async startMatch(): Promise<void> {
		await this.startButton.click();
		// Navigation can commit before initialization, including async limited rules.
		const matchView = this.page.locator("#matchView");
		await matchView
			.locator("#formatLabel:not(:empty)")
			.waitFor({ state: "visible" });
		await matchView
			.getByRole("button", { name: "Starta matchen", exact: true })
			.waitFor({ state: "visible" });
	}

	async saveSquadToFile(): Promise<Download> {
		const download = this.page.waitForEvent("download");
		await this.saveSquadButton.click();
		return download;
	}

	async loadSquadFromFile(file: {
		name: string;
		contents: string;
	}): Promise<void> {
		await this.root.locator("#importInput").setInputFiles({
			name: file.name,
			mimeType: "application/json",
			buffer: Buffer.from(file.contents),
		});
	}

	/** Type the password for an encrypted file chosen in "Hämta trupp" and unlock it. */
	async unlockSquadFile(password: string): Promise<void> {
		await this.squadPasswordInput.fill(password);
		await this.root.getByRole("button", { name: "Lås upp" }).click();
	}
}
