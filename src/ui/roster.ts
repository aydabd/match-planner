import type { TeamRecords } from "../application/ports/teamRecords.js";
import { outfieldCount } from "../core/format.js";
import type { PackageFile } from "../core/importUnlock.js";
import { LIMITS, numberWithin, rotationSecondsFrom } from "../core/limits.js";
import { readSquadFile, squadFromPackage } from "../core/squadImport.js";
import {
	newRoster,
	policyOverrides,
	type RosterFile,
	squadFile,
} from "../core/storage.js";
import type { Player } from "../core/types.js";
import { getFormat, teamSizeOf } from "../sports/football/formations.js";
import {
	ELEVEN_MATCH_LENGTHS,
	type ElevenMatchAge,
	REGIONS,
	type RegionId,
} from "../sports/football/policy.js";
import { rosterLabels } from "../sports/football/rosterLabels.js";
import { loadCoachName, saveCoachName } from "./coachName.js";
import { confirmWithSecondTap } from "./confirmButton.js";
import { emptyDraft, loadDraft, saveDraft } from "./draftStorage.js";
import { initFormationPicker } from "./formationPicker.js";
import type { MatchSetupChoices } from "./matchSetupStorage.js";
import { nextPracticeName, practiceActive } from "./practice.js";
import { clearAllSavedData } from "./resetData.js";
import { clearSession } from "./sessionStorage.js";
import { createSubstitutionSetup } from "./substitutionSetup.js";
import { TEXT } from "./text.js";

export interface RosterViewCallbacks {
	onStartMatch: (
		roster: RosterFile,
		setup: MatchSetupChoices,
	) => Promise<boolean>;
}

/**
 * The setup screen. The squad being set up lives in this closure and is
 * loaded when the view is created, not when the module is imported.
 */
export function createRosterView(
	teamId: string,
	callbacks: RosterViewCallbacks,
	records: TeamRecords,
): void {
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceActive();
	let draft: RosterFile = loadDraft();
	let nextIdCounter = 1;

	function freshId(): string {
		// Stable, human-inspectable ids (not shown to users) - avoids depending
		// on crypto.randomUUID, which is fine to have but not worth requiring.
		while (draft.players.some((p) => p.id === `p${nextIdCounter}`))
			nextIdCounter++;
		return `p${nextIdCounter++}`;
	}

	const rotationInput = document.getElementById(
		"rotationMinutesInput",
	) as HTMLInputElement;
	const playerList = document.getElementById("playerList") as HTMLDivElement;
	const squadCount = document.getElementById("squadCount") as HTMLSpanElement;
	const addForm = document.getElementById("addPlayerForm") as HTMLFormElement;
	const nameInput = document.getElementById(
		"newPlayerName",
	) as HTMLInputElement;
	const addPlayerBtn = document.getElementById(
		"addPlayerBtn",
	) as HTMLButtonElement;
	const squadFullMessage = document.getElementById(
		"squadFullMessage",
	) as HTMLElement;

	const byId = <T extends HTMLElement>(id: string) =>
		document.getElementById(id) as T;
	const regionSelect = byId<HTMLSelectElement>("regionSelect");
	const regionOverrideNote = byId<HTMLElement>("regionOverrideNote");
	const elevenDurationField = byId<HTMLElement>("elevenDurationField");
	const elevenDurationSelect = byId<HTMLSelectElement>("elevenDurationSelect");
	let elevenDuration: ElevenMatchAge | "manual" | "" = "";
	elevenDurationSelect.replaceChildren(
		...TEXT.setup.elevenDurationChoices.map(
			([value, label]) => new Option(label, value),
		),
	);
	const periodsInput = byId<HTMLInputElement>("periodsInput");
	const periodMinutesInput = byId<HTMLInputElement>("periodMinutesInput");
	const opponentInput = byId<HTMLInputElement>("opponentInput");
	const venueInput = byId<HTMLInputElement>("venueInput");
	const matchDateInput = byId<HTMLInputElement>("matchDateInput");
	const coachNameInput = byId<HTMLInputElement>("coachNameInput");
	const startingKeeperField = byId<HTMLElement>("startingKeeperField");
	const startingKeeperSelect = byId<HTMLSelectElement>("startingKeeperSelect");
	const startMatchError = byId<HTMLElement>("startMatchError");

	// The region list comes from sports/football/policy.ts, never written in the HTML.
	regionSelect.replaceChildren(
		...Object.entries(REGIONS).map(([id, region]) => {
			const option = document.createElement("option");
			option.value = id;
			option.textContent = region.label;
			return option;
		}),
	);

	// Limits come from core/limits.ts, never from numbers written in the HTML.
	rotationInput.min = String(LIMITS.rotationMinutes.min);
	rotationInput.max = String(LIMITS.rotationMinutes.max);
	rotationInput.step = "0.5";
	periodsInput.min = String(LIMITS.periods.min);
	periodsInput.max = String(LIMITS.periods.max);
	periodMinutesInput.min = String(LIMITS.periodMinutes.min);
	periodMinutesInput.max = String(LIMITS.periodMinutes.max);
	nameInput.maxLength = LIMITS.playerNameLength;
	for (const input of [opponentInput, venueInput]) {
		input.maxLength = LIMITS.matchDetailLength;
	}
	coachNameInput.maxLength = LIMITS.coachNameLength;
	coachNameInput.value = loadCoachName();
	const exportBtn = document.getElementById("exportBtn") as HTMLButtonElement;
	const importInput = document.getElementById(
		"importInput",
	) as HTMLInputElement;
	if (practicing) {
		for (const el of [
			opponentInput,
			venueInput,
			coachNameInput,
			exportBtn,
			importInput,
			byId<HTMLButtonElement>("clearAllDataBtn"),
		])
			el.disabled = true;
	}
	const importError = document.getElementById(
		"importError",
	) as HTMLParagraphElement;
	const squadPasswordField = document.getElementById(
		"squadPasswordField",
	) as HTMLDivElement;
	const squadPasswordInput = document.getElementById(
		"squadPasswordInput",
	) as HTMLInputElement;
	const squadUnlockBtn = document.getElementById(
		"squadUnlockBtn",
	) as HTMLButtonElement;
	/** An encrypted file chosen in "Hämta trupp", waiting for its password. */
	let pendingPackage: PackageFile | null = null;
	const startBtn = document.getElementById(
		"startMatchBtn",
	) as HTMLButtonElement;

	/** False while the coach is typing a custom formation that isn't valid yet. */
	let formationValid = true;
	let starting = false;
	const formationPicker = initFormationPicker({
		onChange: (formatId) => {
			formationValid = formatId !== null;
			if (formatId !== null && formatId !== draft.formatId) {
				const newSize = teamSizeOf(formatId);
				if (newSize !== teamSizeOf(draft.formatId)) {
					elevenDuration = "";
					if (newSize !== "11v11") {
						const defaults = newRoster({ formatId });
						draft = {
							...draft,
							periods: defaults.periods,
							periodSeconds: defaults.periodSeconds,
						};
					}
				}
				draft = { ...draft, formatId };
				persist();
			} else {
				render();
			}
		},
	});

	const substitutionSetup = createSubstitutionSetup(
		byId("substitutionSetup"),
		(change) => {
			draft = { ...draft, ...change };
			persist();
		},
		records,
	);

	function render(): void {
		startMatchError.hidden = true;
		formationPicker.render(draft.formatId);
		substitutionSetup.render(draft);
		regionSelect.value = draft.region;
		const eleven = teamSizeOf(draft.formatId) === "11v11";
		elevenDurationField.hidden = !eleven;
		elevenDurationSelect.value = elevenDuration;
		const age =
			elevenDuration === "manual" || elevenDuration === ""
				? undefined
				: elevenDuration;
		const overrides = policyOverrides(draft, age);
		const unassessed = overrides === null;
		const overridden = overrides !== null && overrides.length > 0;
		regionOverrideNote.hidden = !overridden && !unassessed;
		regionOverrideNote.textContent = unassessed
			? TEXT.setup.elevenUnassessed
			: overridden
				? eleven
					? TEXT.setup.elevenOverride
					: TEXT.setup.policyOverride
				: "";
		rotationInput.value = String(draft.rotationSeconds / 60);
		periodsInput.value = String(draft.periods);
		periodMinutesInput.value = String(Math.round(draft.periodSeconds / 60));
		opponentInput.value = draft.match.opponent;
		venueInput.value = draft.match.venue;
		matchDateInput.value = draft.match.date;

		playerList.innerHTML = "";
		if (draft.players.length === 0) {
			const empty = document.createElement("p");
			empty.className = "empty-state";
			empty.textContent = TEXT.setup.emptySquad;
			playerList.appendChild(empty);
		}
		const labels = rosterLabels(draft.players);
		draft.players.forEach((player, idx) => {
			const label = labels.get(player.id) ?? player.name;
			const row = document.createElement("div");
			row.className = "player-row";

			const input = document.createElement("input");
			input.type = "text";
			input.value = player.name;
			input.readOnly = practicing;
			input.maxLength = LIMITS.playerNameLength;
			input.setAttribute("aria-label", TEXT.setup.playerNameLabel(idx + 1));
			input.addEventListener("change", () => {
				if (practicing) return;
				const trimmed = input.value.trim();
				if (trimmed) updatePlayer(player.id, trimmed);
				else input.value = player.name;
			});

			const removeBtn = document.createElement("button");
			removeBtn.type = "button";
			removeBtn.className = "remove-btn";
			removeBtn.textContent = "✕";
			removeBtn.setAttribute("aria-label", TEXT.setup.removePlayer(label));
			removeBtn.addEventListener("click", () => removePlayer(player.id));

			const keeperToggle = document.createElement("label");
			keeperToggle.className = "keeper-toggle";
			const keeperBox = document.createElement("input");
			keeperBox.type = "checkbox";
			keeperBox.className = "keeper-toggle-box";
			keeperBox.checked = player.goalkeeper;
			keeperBox.setAttribute("aria-label", TEXT.setup.keeperToggleLabel(label));
			keeperBox.addEventListener("change", () =>
				setGoalkeeper(player.id, keeperBox.checked),
			);
			const keeperText = document.createElement("span");
			keeperText.textContent = TEXT.setup.keeperToggle;
			keeperText.setAttribute("aria-hidden", "true");
			keeperToggle.append(keeperBox, keeperText);

			row.appendChild(input);
			row.appendChild(keeperToggle);
			row.appendChild(removeBtn);
			playerList.appendChild(row);
		});

		const format = getFormat(draft.formatId);
		// A tracked keeper plays in goal, so the outfield needs one more player.
		const needed = outfieldCount(format) + (draft.startingKeeperId ? 1 : 0);
		squadCount.textContent = TEXT.setup.squadCount(
			draft.players.length,
			needed,
		);

		const squadFull = draft.players.length >= LIMITS.squadSize;
		nameInput.disabled = squadFull;
		if (practicing) {
			nameInput.readOnly = true;
			nameInput.value = nextPracticeName(draft.players.map((p) => p.name));
		}
		addPlayerBtn.disabled = squadFull;
		squadFullMessage.textContent = squadFull
			? TEXT.setup.squadFull(LIMITS.squadSize)
			: "";

		const missing = needed - draft.players.length;

		const keepers = draft.players.filter((p) => p.goalkeeper);
		startingKeeperField.hidden = keepers.length === 0;
		startingKeeperSelect.replaceChildren(
			...keepers.map((p) => {
				const option = document.createElement("option");
				option.value = p.id;
				option.textContent = labels.get(p.id) ?? p.name;
				option.selected = p.id === draft.startingKeeperId;
				return option;
			}),
		);
		const needsDuration = eleven && elevenDuration === "";
		startBtn.disabled =
			starting || !formationValid || needsDuration || missing > 0;
		startBtn.textContent = !formationValid
			? TEXT.setup.startNeedsFormation
			: needsDuration
				? TEXT.setup.startNeedsDuration
				: missing > 0
					? TEXT.setup.startNeedsPlayers(missing)
					: TEXT.setup.start(draft.players.length);
	}

	function clearImportError(): void {
		importError.textContent = "";
		importError.classList.remove("error");
	}

	function persist(): void {
		saveDraft(draft);
		render();
	}

	function updatePlayer(id: string, name: string): void {
		draft = {
			...draft,
			players: draft.players.map((p) => (p.id === id ? { ...p, name } : p)),
		};
		persist();
	}

	/**
	 * The starting keeper must be a marked goalkeeper: keep the current one if
	 * still marked, otherwise the first marked goalkeeper, or nobody.
	 */
	function withValidStartingKeeper(next: RosterFile): RosterFile {
		const keepers = next.players.filter((p) => p.goalkeeper);
		const stillKeeper = keepers.some((p) => p.id === next.startingKeeperId);
		return {
			...next,
			startingKeeperId: stillKeeper
				? next.startingKeeperId
				: (keepers[0]?.id ?? null),
		};
	}

	function setGoalkeeper(id: string, goalkeeper: boolean): void {
		draft = withValidStartingKeeper({
			...draft,
			players: draft.players.map((p) =>
				p.id === id ? { ...p, goalkeeper } : p,
			),
		});
		persist();
	}

	function removePlayer(id: string): void {
		draft = withValidStartingKeeper({
			...draft,
			players: draft.players.filter((p) => p.id !== id),
		});
		persist();
	}

	function addPlayer(name: string): void {
		const player: Player = { id: freshId(), name, goalkeeper: false };
		draft = { ...draft, players: [...draft.players, player] };
		persist();
	}

	regionSelect.addEventListener("change", () => {
		if (!(regionSelect.value in REGIONS)) return;
		draft = { ...draft, region: regionSelect.value as RegionId };
		persist();
	});

	elevenDurationSelect.addEventListener("change", () => {
		if (teamSizeOf(draft.formatId) !== "11v11") return;
		const value = elevenDurationSelect.value;
		if (value === "15" || value === "16-19") {
			elevenDuration = value;
			const plan = ELEVEN_MATCH_LENGTHS[elevenDuration];
			draft = {
				...draft,
				periods: plan.periods,
				periodSeconds: plan.periodMinutes * 60,
			};
		} else {
			elevenDuration = value === "manual" ? "manual" : "";
		}
		persist();
	});

	periodsInput.addEventListener("change", () => {
		draft = {
			...draft,
			periods: numberWithin(periodsInput.value, LIMITS.periods, draft.periods),
		};
		persist();
	});

	periodMinutesInput.addEventListener("change", () => {
		const minutes = numberWithin(
			periodMinutesInput.value,
			LIMITS.periodMinutes,
			Math.round(draft.periodSeconds / 60),
		);
		draft = { ...draft, periodSeconds: minutes * 60 };
		persist();
	});

	for (const [input, field] of [
		[opponentInput, "opponent"],
		[venueInput, "venue"],
		[matchDateInput, "date"],
	] as const) {
		input.addEventListener("change", () => {
			if (practicing && input !== matchDateInput) return;
			draft = {
				...draft,
				match: { ...draft.match, [field]: input.value.trim() },
			};
			persist();
		});
	}

	startingKeeperSelect.addEventListener("change", () => {
		draft = { ...draft, startingKeeperId: startingKeeperSelect.value || null };
		persist();
	});

	coachNameInput.addEventListener("change", () => {
		if (practicing) return;
		coachNameInput.value = coachNameInput.value.trim();
		saveCoachName(coachNameInput.value);
	});

	rotationInput.addEventListener("change", () => {
		const rotationSeconds = rotationSecondsFrom(
			rotationInput.value,
			draft.rotationSeconds,
		);
		draft = { ...draft, rotationSeconds };
		persist();
	});

	addForm.addEventListener("submit", (e) => {
		e.preventDefault();
		const name = practicing
			? nextPracticeName(draft.players.map((p) => p.name))
			: nameInput.value.trim();
		if (!name || draft.players.length >= LIMITS.squadSize) return;
		addPlayer(name);
		if (!practicing) nameInput.value = "";
		nameInput.focus();
	});

	exportBtn.addEventListener("click", () => {
		if (practicing) return;
		const { fileName, json } = squadFile(draft, {
			createdAt: new Date().toISOString(),
			createdBy: loadCoachName(),
			appVersion: __APP_VERSION__,
		});
		const blob = new Blob([json], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = fileName;
		a.click();
		URL.revokeObjectURL(url);
	});

	/** Take `roster` as the squad being set up. */
	function takeSquad(roster: RosterFile): void {
		elevenDuration = "";
		draft = roster;
		formationValid = true;
		formationPicker.reset(draft.formatId);
		hideSquadPassword();
		clearImportError();
		persist();
	}

	function showImportMessage(message: string, error: boolean): void {
		importError.textContent = message;
		importError.classList.toggle("error", error);
	}

	function hideSquadPassword(): void {
		pendingPackage = null;
		squadPasswordInput.value = "";
		squadPasswordField.hidden = true;
	}

	/** Hämta trupp: the same content-based importer as the Data page, asked for a squad. */
	importInput.addEventListener("change", async () => {
		if (practicing) return;
		const file = importInput.files?.[0];
		importInput.value = "";
		if (!file) return;
		hideSquadPassword();
		if (file.size > LIMITS.importFileBytes) {
			showImportMessage(TEXT.squadFile.tooLarge, true);
			return;
		}
		let text: string;
		try {
			text = await file.text();
		} catch {
			showImportMessage(TEXT.squadFile.unreadable, true);
			return;
		}
		const result = readSquadFile({ path: file.name, text });
		switch (result.kind) {
			case "squad":
				takeSquad(result.roster);
				return;
			case "needsPassword":
				pendingPackage = { path: file.name, text, teamIdHint: null };
				squadPasswordField.hidden = false;
				showImportMessage(TEXT.squadFile.needPassword, false);
				squadPasswordInput.focus();
				return;
			case "noSquad":
				showImportMessage(TEXT.squadFile.noSquad, true);
				return;
			case "refused":
				showImportMessage(
					result.problem === "unreadable"
						? TEXT.squadFile.unreadable
						: result.problem === "tooLarge"
							? TEXT.squadFile.tooLarge
							: TEXT.squadFile.problem(result.problem),
					true,
				);
		}
	});

	squadUnlockBtn.addEventListener("click", async () => {
		const file = pendingPackage;
		if (file === null) return;
		const password = squadPasswordInput.value;
		if (password === "") {
			showImportMessage(TEXT.squadFile.needPasswordFirst, true);
			return;
		}
		squadUnlockBtn.disabled = true;
		try {
			const result = await squadFromPackage(file, password);
			if (result.kind === "squad") takeSquad(result.roster);
			else if (result.kind === "locked") {
				showImportMessage(TEXT.squadFile.wrongPassword, true);
			} else {
				hideSquadPassword();
				showImportMessage(
					result.kind === "noSquad"
						? TEXT.squadFile.noSquad
						: TEXT.squadFile.unreadable,
					true,
				);
			}
		} finally {
			// The password is only used to unlock; it is not kept.
			squadPasswordInput.value = "";
			squadUnlockBtn.disabled = false;
		}
	});

	confirmWithSecondTap(
		document.getElementById("startOverBtn") as HTMLButtonElement,
		{
			confirmLabel: TEXT.setup.confirmStartOver,
			onConfirm: () => {
				if (!clearSession({ teamId, raw: null })) {
					startMatchError.textContent = TEXT.sessionStorageUnavailable;
					startMatchError.hidden = false;
					return;
				}
				draft = emptyDraft();
				elevenDuration = "";
				formationValid = true;
				formationPicker.reset(draft.formatId);
				hideSquadPassword();
				clearImportError();
				persist();
			},
		},
	);

	confirmWithSecondTap(
		document.getElementById("clearAllDataBtn") as HTMLButtonElement,
		{
			confirmLabel: TEXT.setup.confirmClearAll,
			onConfirm: () => {
				const appUrl = new URL(import.meta.env.BASE_URL, window.location.href);
				if (practicing) return;
				void clearAllSavedData(appUrl).finally(() => window.location.reload());
			},
		},
	);

	startBtn.addEventListener("click", async () => {
		if (startBtn.disabled) return;
		starting = true;
		startBtn.disabled = true;
		if (await callbacks.onStartMatch(draft, substitutionSetup.read())) return;
		starting = false;
		render();
		startMatchError.textContent = TEXT.setup.startConfirmationUnavailable;
		startMatchError.hidden = false;
	});

	render();
}
