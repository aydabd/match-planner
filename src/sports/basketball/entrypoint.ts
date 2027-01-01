import {
	type BrowserRecoveryConfig,
	openBrowserHistory,
	openBrowserRecovery,
} from "../../shared/browserRecovery.js";
import {
	createBasketballController,
	createEasyBasketballController,
	type EasyCoachAction,
} from "./clockController.js";
import type {
	AvailabilityProjection,
	EasyAvailabilityBaseline,
	ObservedEligibility,
} from "./easyAvailability.js";
import { MAX_BASKETBALL_HISTORY_CHARACTERS } from "./historyEnvelope.js";
import {
	type BasketballHistorySource,
	createBasketballHistoryFlow,
} from "./historyFlow.js";
import { isBasketballIdentity } from "./matchIdentity.js";
import {
	type BasketballSession,
	MAX_EASY_ROSTER_SIZE,
} from "./matchSession.js";
import { parseBasketballHistory } from "./matchStatistics.js";
import {
	basketballView,
	duration,
	easyBasketballView,
	easyRotationListView,
	rotationAnnouncementView,
	rotationListView,
} from "./matchView.js";
import {
	BASKETBALL_PROFILES,
	type BasketballProfile,
	type BasketballProfileId,
	basketballProfile,
	EASY_BASKET_ORANGE_U11,
	STANDARD_BASKETBALL_PROFILES,
	standardBasketballProfile,
} from "./policy.js";
import {
	type BasketballGuidanceEntry,
	type BasketballProfileGuidance,
	basketballPolicyGuidance,
	basketballProfileView,
} from "./policyGuidance.js";
import {
	createPracticeClock,
	createPracticeHistory,
	loadPracticeExamples,
	PRACTICE_EXAMPLE_PROFILE,
} from "./practice.js";
import {
	createBasketballRecoveryFlow,
	type RecoveryStatus,
} from "./recoveryFlow.js";
import {
	BasketballAuditHeadroomError,
	type BasketballSnapshotIdentity,
	encodeBasketballSnapshot,
	encodeDamagedBasketballSnapshot,
	encodeDamagedSeniorBasketballSnapshot,
	encodeEasyBasketballSnapshot,
	encodeSeniorBasketballSnapshot,
	MAX_BASKETBALL_SNAPSHOT_LENGTH,
	readBasketballTacticalAudit,
	readStandardBasketballTacticalAudit,
	sameBasketballRecoveryRecord,
	sameSeniorRecoveryRecord,
} from "./recoverySnapshot.js";
import {
	appendRosterName,
	type EasyRosterSelection,
	playerLabel,
	prepareEasyAvailability,
	projectEasyRosterSelection,
	projectRosterSelection,
	type RosterDraftRow,
	rosterLabels,
	rosterSelectionMessages,
	sameEasyRosterMembership,
	sameRosterMembership,
} from "./rosterLabels.js";
import {
	confirmEasyRotation,
	confirmRotation,
	currentEasyRotationProposal,
	type EasyRotationProposal,
	previewLeadSeconds,
	projectEasyRotation,
	projectRotation,
	type RotationProposal,
	suggestEasyRotation,
	suggestRotation,
} from "./rotationSuggestion.js";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	reconcileSchematicPlan,
	type SchematicPlan,
	schematicSpots,
	suggestSchematicDraft,
	swapSchematicSpots,
} from "./schematicPlan.js";
import {
	createStandardMatch,
	restoreStandardMatch,
	type StandardMatch,
} from "./standardMatch.js";
import {
	createStandardCoachEstimate,
	standardDuration,
	standardMatchView,
} from "./standardMatchView.js";
import {
	type StandardBasketballAction,
	standardQuarterTicks,
} from "./standardSession.js";
import {
	advanceSeniorTacticalGeneration,
	commitSeniorTacticalDraft,
	commitTacticalDraft,
	emptySeniorTacticalHistory,
	emptyTacticalHistory,
	MAX_TACTICAL_REVISIONS,
	reverseSeniorTacticalRevision,
	reverseTacticalRevision,
	reversibleSeniorTacticalRevision,
	reversibleTacticalRevision,
	type SeniorTacticalHistory,
	type TacticalHistory,
} from "./tacticalHistory.js";
import { tacticalMessages } from "./tacticalMessages.js";

declare const __BASKETBALL_PREVIEW_MOUNT__: string;
declare const __BASKETBALL_VERSION__: string;

function mountBasketballHistory(
	config: Omit<BrowserRecoveryConfig, "maxCharacters">,
	current: () => {
		source: BasketballHistorySource;
		identity: BasketballSnapshotIdentity;
	} | null,
	practice: {
		active: boolean;
		history: ReturnType<typeof createPracticeHistory>;
	} | null,
	seniorMode: () => boolean,
) {
	const flow = createBasketballHistoryFlow({
		open: () =>
			practice?.active
				? practice.history.open()
				: openBrowserHistory(
						{ ...config, maxCharacters: MAX_BASKETBALL_HISTORY_CHARACTERS },
						window,
					),
		uuid: () =>
			typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null,
	});
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#history-${id}`);
		if (!node) throw new Error(`Missing history control: ${id}`);
		return node;
	}
	const button = (id: string) => element<HTMLButtonElement>(id);
	const select = (id: string) => element<HTMLSelectElement>(id);
	const team = select("team");
	const season = select("season");
	const profile = select("profile");
	const newProfile = select("new-profile");
	const coverage = select("coverage");
	const date = element<HTMLInputElement>("date");
	const from = element<HTMLInputElement>("from");
	const to = element<HTMLInputElement>("to");
	const status = element("status");
	let teamId: string | undefined;
	let seasonId: string | undefined;
	let profileId: BasketballProfileId | undefined;
	let notice = "";
	let draftIdentity: BasketballSnapshotIdentity | undefined;
	const title = (id: BasketballProfileId) =>
		basketballProfileView(basketballProfile(id)).title;
	function selected() {
		const archive = flow.view().archive;
		const activeTeam = archive?.teams.find((item) => item.teamId === teamId);
		const activeSeason = activeTeam?.seasons.find(
			(item) => item.seasonId === seasonId,
		);
		const activeProfile = activeSeason?.profiles.find(
			(item) => item.profileId === profileId,
		);
		const scope =
			activeTeam && activeSeason && activeProfile
				? {
						teamId: activeTeam.teamId,
						seasonId: activeSeason.seasonId,
						profileId: activeProfile.profileId,
					}
				: null;
		return { archive, activeTeam, activeSeason, activeProfile, scope };
	}
	function options(
		control: HTMLSelectElement,
		items: readonly string[],
		index: number,
	) {
		control.replaceChildren(
			new Option("Välj", ""),
			...items.map((label, offset) => new Option(label, String(offset))),
		);
		control.value = index < 0 ? "" : String(index);
	}
	function index(control: HTMLSelectElement) {
		return control.value === "" ? -1 : Number(control.value);
	}
	function report(result: string) {
		notice =
			(
				{
					written: "Historiken sparades.",
					unchanged: "Matchen finns redan med samma uppgifter.",
					deleted: "Historiken raderades.",
					conflict: "Matchen finns redan med andra uppgifter. Inget ändrades.",
					invalid: "Uppgifterna kunde inte sparas. Inget ändrades.",
					quota: "Sparutrymmet är fullt. Inget ändrades.",
					oversized: "Historiken är för stor. Inget ändrades.",
					released: "Historiken har stängts. Inget ändrades.",
					unavailable:
						"Historiken är inte tillgänglig. Resultatet kunde inte bekräftas. Öppna historiken på nytt.",
				} as Record<string, string>
			)[flow.view().status === "unavailable" ? "unavailable" : result] ??
			"Åtgärden kunde inte genomföras.";
		refresh();
	}
	function contextLabel() {
		const { activeTeam, activeSeason, scope } = selected();
		return scope && activeTeam && activeSeason
			? `Lag ${activeTeam.number} · Säsong ${activeSeason.number} · ${title(scope.profileId)}`
			: "";
	}
	function paintStatistics() {
		const { scope } = selected();
		element("stat-context").textContent =
			contextLabel() ||
			(__BASKETBALL_PREVIEW_MOUNT__ && practice?.active
				? "Ingen arkivprofil vald. Välj lag, säsong och profil under Data."
				: "Öppna historik och välj lag, säsong och profil under Data.");
		element("stat-controls").hidden = !scope;
		const summary = element("summary");
		summary.replaceChildren();
		if (!scope) return;
		const statistics = flow.statistics(scope, {
			from: from.value,
			to: to.value,
		});
		const line = (value: string) => {
			const p = document.createElement("p");
			p.textContent = value;
			summary.append(p);
		};
		if (!statistics) {
			line("Kontrollera datumintervallet.");
			return;
		}
		line(
			`${statistics.completedMatches} av ${statistics.completedMatches + statistics.incompleteMatches} matcher med mätdata`,
		);
		line(
			`${statistics.incompleteMatches} matcher med ofullständig observation`,
		);
		const m = statistics.measured;
		if (!m) {
			line("Inga uppmätta värden.");
			return;
		}
		line(
			`Speltillfällen: ${m.playedOpportunities} av ${m.selectedOpportunities} uttagningar (inte unika spelare)`,
		);
		line(
			`Största skillnad i speltid inom en match: ${m.maximumMatchSpreadSeconds} sekunder`,
		);
		line(`Byten i periodpaus: ${m.substitutions.matched}`);
		line(`Avvikelser: ${m.substitutions.deviation}`);
		line(`Ej bedömda byten: ${m.substitutions.unassessed}`);
	}
	function paintSave() {
		const { scope } = selected();
		const match = current();
		if (draftIdentity !== match?.identity) {
			draftIdentity = match?.identity;
			date.value = "";
			coverage.value = "";
		}
		const session =
			match?.source.kind === "availability"
				? match.source.projection.session
				: match?.source.session;
		const eligible = Boolean(
			scope &&
				match &&
				session?.phase === "complete" &&
				session.profileId === scope.profileId &&
				match.identity.schemaVersion === 2 &&
				isBasketballIdentity(match.identity.matchId),
		);
		element("match-status").textContent = eligible
			? "Avslutad match kan sparas i vald profil."
			: "Välj en arkivprofil som motsvarar en avslutad match med giltig identitet.";
		button("save").disabled =
			!eligible ||
			!date.value ||
			!date.validity.valid ||
			(coverage.value !== "observed" && coverage.value !== "incomplete");
	}
	function refresh() {
		const { status: state } = flow.view();
		const { archive, activeTeam, activeSeason, activeProfile, scope } =
			selected();
		const ready = state === "ready";
		if (!activeTeam) teamId = seasonId = profileId = undefined;
		else if (!activeSeason) seasonId = profileId = undefined;
		else if (!activeProfile) profileId = undefined;
		status.textContent =
			notice ||
			{
				off: "Historiken är stängd.",
				opening: "Kontrollerar lokal historik …",
				ready: "Lokal historik är öppen.",
				invalid: "Historiken är ogiltig. Inget skrivs över.",
				oversized: "Historiken är för stor. Inget skrivs över.",
				denied: "Historik är inte tillåten på denna adress.",
				contended: "En annan flik använder historiken.",
				unavailable: "Historiken är inte tillgänglig.",
				released: "Historiken har stängts.",
			}[state];
		button("open").hidden =
			ready ||
			state === "opening" ||
			state === "invalid" ||
			state === "oversized";
		button("close").hidden = state === "off";
		button("delete-all").hidden =
			!ready && state !== "invalid" && state !== "oversized";
		element("controls").hidden = !ready;
		const teams = archive?.teams ?? [];
		const seasons = activeTeam?.seasons ?? [];
		const profiles = activeSeason?.profiles ?? [];
		options(
			team,
			teams.map((item) => `Lag ${item.number}`),
			teams.findIndex((item) => item.teamId === teamId),
		);
		options(
			season,
			seasons.map((item) => `Säsong ${item.number}`),
			seasons.findIndex((item) => item.seasonId === seasonId),
		);
		options(
			profile,
			profiles.map((item) => title(item.profileId)),
			profiles.findIndex((item) => item.profileId === profileId),
		);
		const available = BASKETBALL_PROFILES.filter(
			(item) => !profiles.some((p) => p.profileId === item.id),
		);
		options(
			newProfile,
			available.map((item) => title(item.id)),
			-1,
		);
		season.disabled = !activeTeam;
		profile.disabled = !activeSeason;
		newProfile.disabled = !activeSeason;
		button("create-season").disabled = !activeTeam;
		button("delete-team").disabled = !activeTeam;
		button("delete-season").disabled = !activeSeason;
		button("create-profile").disabled = true;
		button("delete-profile").disabled = !scope;
		const records = element("records");
		records.replaceChildren();
		if (scope && activeProfile) {
			for (const [position, match] of parseBasketballHistory(
				activeProfile.history,
				scope,
			).entries()) {
				const row = document.createElement("li");
				row.textContent = `Match ${position + 1} · ${match.playedOn} · ${match.status === "complete" ? "Med mätdata" : "Ofullständig"}`;
				const remove = document.createElement("button");
				remove.type = "button";
				remove.textContent = `Radera match ${position + 1}`;
				remove.addEventListener("click", () => {
					if (window.confirm(`Radera match ${position + 1} från historiken?`)) {
						report(
							flow.edit({
								kind: "delete-match",
								scope,
								matchId: match.matchId,
							}),
						);
						element("status").focus();
					}
				});
				row.append(remove);
				records.append(row);
			}
		}
		paintSave();
		paintStatistics();
	}
	function reset() {
		teamId = seasonId = profileId = undefined;
		date.value = coverage.value = from.value = to.value = "";
	}
	button("open").addEventListener("click", async () => {
		notice = "";
		const pending = flow.open();
		refresh();
		await pending;
		refresh();
		if (document.activeElement === document.body && !button("close").hidden)
			button("close").focus();
	});
	function close() {
		reset();
		notice = "";
		void flow.close();
		refresh();
	}
	button("close").addEventListener("click", () => {
		close();
		button("open").focus();
	});
	window.addEventListener("pagehide", close);
	team.addEventListener("change", () => {
		teamId = selected().archive?.teams[index(team)]?.teamId;
		seasonId = profileId = undefined;
		notice = "";
		refresh();
	});
	season.addEventListener("change", () => {
		seasonId = selected().activeTeam?.seasons[index(season)]?.seasonId;
		profileId = undefined;
		notice = "";
		refresh();
	});
	profile.addEventListener("change", () => {
		profileId = selected().activeSeason?.profiles[index(profile)]?.profileId;
		notice = "";
		refresh();
	});
	newProfile.addEventListener("change", () => {
		button("create-profile").disabled = index(newProfile) < 0;
	});
	button("create-team").addEventListener("click", () =>
		report(flow.createTeam() ? "written" : "invalid"),
	);
	button("create-season").addEventListener("click", () =>
		report(teamId && flow.createSeason(teamId) ? "written" : "invalid"),
	);
	button("create-profile").addEventListener("click", () => {
		const { activeSeason } = selected();
		const next = BASKETBALL_PROFILES.filter(
			(item) => !activeSeason?.profiles.some((p) => p.profileId === item.id),
		)[index(newProfile)];
		if (teamId && seasonId && next)
			report(
				flow.edit({
					kind: "create-profile",
					scope: { teamId, seasonId, profileId: next.id },
				}),
			);
	});
	button("delete-team").addEventListener("click", () => {
		if (teamId && window.confirm("Radera valt lag och all dess historik?")) {
			report(flow.edit({ kind: "delete-team", teamId }));
			team.focus();
		}
	});
	button("delete-season").addEventListener("click", () => {
		if (
			teamId &&
			seasonId &&
			window.confirm("Radera vald säsong och all dess historik?")
		) {
			report(flow.edit({ kind: "delete-season", teamId, seasonId }));
			season.focus();
		}
	});
	button("delete-profile").addEventListener("click", () => {
		const { scope } = selected();
		if (scope && window.confirm("Radera vald profil och all dess historik?")) {
			report(flow.edit({ kind: "delete-profile", scope }));
			profile.focus();
		}
	});
	button("delete-all").addEventListener("click", () => {
		if (window.confirm("Radera all lokal historik permanent?")) {
			const result = flow.deleteAll();
			if (result === "deleted") reset();
			report(result);
		}
	});
	button("save").addEventListener("click", () => {
		const match = current();
		const { scope } = selected();
		if (
			match &&
			scope &&
			(coverage.value === "observed" || coverage.value === "incomplete")
		)
			report(
				flow.save(
					scope,
					match.source,
					match.identity,
					date.value,
					coverage.value,
				),
			);
	});
	for (const control of [date, coverage])
		control.addEventListener("input", paintSave);
	for (const control of [from, to])
		control.addEventListener("input", paintStatistics);
	refresh();
	if (__BASKETBALL_PREVIEW_MOUNT__ && practice) {
		const examples = document.createElement("button");
		examples.type = "button";
		examples.textContent = "Ladda fiktiva exempelmatcher";
		examples.hidden = true;
		const exampleDescription = document.createElement("p");
		exampleDescription.textContent = `Fiktiva exempel i separat arkivprofil (${title(PRACTICE_EXAMPLE_PROFILE.id)}): periodpausbyten, avvikelse och ofullständig mätdata.`;
		exampleDescription.hidden = true;
		button("open").before(exampleDescription, examples);
		examples.addEventListener("click", async () => {
			if (!practice.active || seniorMode() || examples.disabled) return;
			examples.disabled = true;
			await flow.open();
			const scope = loadPracticeExamples(flow);
			if (scope) {
				({ teamId, seasonId, profileId } = scope);
				const hadFilter = from.value !== "" || to.value !== "";
				from.value = to.value = "";
				notice = hadFilter
					? "Fiktiva exempelmatcher har laddats. Datumfilter rensade."
					: "Fiktiva exempelmatcher har laddats.";
			} else {
				notice = "Exemplen kunde inte laddas. Ladda om sidan för nytt försök.";
			}
			refresh();
			status.focus();
		});
		return {
			refresh,
			placePracticeExamples: (statistics: boolean) => {
				if (!practice.active) return;
				examples.hidden = exampleDescription.hidden = seniorMode();
				if (statistics)
					element("stat-context").after(status, exampleDescription, examples);
				else {
					const open = button("open");
					open.parentElement?.before(status);
					open.before(exampleDescription, examples);
				}
			},
			enablePractice: () => {
				examples.hidden = seniorMode();
				exampleDescription.hidden = seniorMode();
				button("open").textContent = "Öppna fiktiv historik";
			},
		};
	}
	return { refresh, enablePractice: undefined };
}

function mount() {
	const practice =
		__BASKETBALL_PREVIEW_MOUNT__ &&
		(window.location.origin === "https://aydabd.github.io" ||
			window.location.origin === "http://localhost:4174") &&
		(window.location.pathname === __BASKETBALL_PREVIEW_MOUNT__ ||
			window.location.pathname === `${__BASKETBALL_PREVIEW_MOUNT__}index.html`)
			? {
					active: false,
					clock: createPracticeClock(previewLeadSeconds, () =>
						performance.now(),
					),
					history: createPracticeHistory(),
				}
			: null;

	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing basketball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
	const labelMode = element<HTMLSelectElement>("roster-label-mode");
	const nameFields = element("roster-names");
	const newName = element<HTMLInputElement>("new-name");
	const namedSetup = element("named-setup");
	const numberedSetup = element("numbered-setup");
	const rosterSelection = element("roster-selection");
	const selectionRows = element("roster-selection-rows");
	const selectionCount = element("roster-selection-count");
	setText(element("roster-selection-title"), rosterSelectionMessages.title);
	const minus = element<HTMLButtonElement>("count-minus");
	const plus = element<HTMLButtonElement>("count-plus");
	function page(id: string) {
		return {
			tab: element<HTMLButtonElement>(`tab-${id}`),
			panel: element(`panel-${id}`),
		};
	}
	const pages = {
		start: page("start"),
		match: page("match"),
		report: page("report"),
		statistics: page("statistics"),
		data: page("data"),
		rules: page("rules"),
		about: page("about"),
	};
	const tabs = Object.values(pages);
	let practiceNotice: HTMLElement | undefined;
	const recoveryStatus = element("recovery-status");
	const recoveryActions = element("recovery-actions");
	let recoveryStatusKind: RecoveryStatus = "off";
	function placeRecoveryStatus() {
		const focused = document.activeElement === recoveryStatus;
		if (!pages.start.panel.hidden) {
			if (recoveryStatus.nextElementSibling !== recoveryActions)
				recoveryActions.before(recoveryStatus);
		} else if (
			!pages.match.panel.hidden &&
			!standard &&
			availability() &&
			(recoveryStatusKind === "off" || recoveryStatusKind === "saved")
		) {
			if (recoveryStatus.previousElementSibling !== pages.match.panel)
				pages.match.panel.after(recoveryStatus);
		} else if (recoveryStatus.nextElementSibling !== pages.start.panel) {
			pages.start.panel.before(recoveryStatus);
		}
		if (focused && document.activeElement !== recoveryStatus)
			recoveryStatus.focus();
	}
	function showTab(selectedPage: ReturnType<typeof page>) {
		if (selectedPage !== pages.match) {
			setText(rotationAnnouncement, "");
			delete rotationReminder.dataset.arrival;
		}
		for (const { tab, panel } of tabs) {
			const selected = tab === selectedPage.tab;
			panel.hidden = !selected;
			tab.tabIndex = selected ? 0 : -1;
			tab.setAttribute("aria-selected", String(selected));
		}
		if (practiceNotice) selectedPage.panel.prepend(practiceNotice);
		placeRecoveryStatus();
		if (selectedPage === pages.start && !pendingEasySelection) paintSelection();
		if (selectedPage === pages.data || selectedPage === pages.statistics) {
			if (__BASKETBALL_PREVIEW_MOUNT__)
				history.placePracticeExamples?.(selectedPage === pages.statistics);
			history.refresh();
		}
		selectedPage.tab.focus({ preventScroll: true });
		window.scrollTo(0, 0);
	}
	for (const [index, target] of tabs.entries()) {
		target.tab.addEventListener("click", () => showTab(target));
		target.tab.addEventListener("keydown", (event) => {
			const next =
				event.key === "ArrowRight"
					? (index + 1) % tabs.length
					: event.key === "ArrowLeft"
						? (index + tabs.length - 1) % tabs.length
						: event.key === "Home"
							? 0
							: event.key === "End"
								? tabs.length - 1
								: undefined;
			const nextPage = next === undefined ? undefined : tabs[next];
			if (!nextPage) return;
			event.preventDefault();
			showTab(nextPage);
		});
	}
	labelMode.value = "numbered";
	const profileChoice = element<HTMLSelectElement>("profile");
	const profileTitle = element("profile-title");
	const profileFormat = element("format");
	const profileScope = element("profile-scope");
	const profileProposal = element("profile-proposal");
	for (const profile of BASKETBALL_PROFILES) {
		profileChoice.add(
			new Option(basketballProfileView(profile).title, profile.id),
		);
	}
	for (const profile of STANDARD_BASKETBALL_PROFILES)
		profileChoice.add(new Option(profile.title, profile.id));
	profileChoice.value = "";
	count.max = String(MAX_EASY_ROSTER_SIZE);
	count.value = "8";
	const form = element<HTMLFormElement>("roster");
	const setup = element<HTMLFieldSetElement>("setup");
	const confirmRoster = element<HTMLButtonElement>("confirm-roster");
	const rosterNotice = element("roster-notice");
	const elapsed = element("elapsed");
	const clockCard = element("clock-card");
	const periodProgress = element<HTMLProgressElement>("period-progress");
	const remaining = element("remaining");
	const period = element("period");
	const status = element("status");
	const selection = element("selection");
	const cancelSelection = element<HTMLButtonElement>("cancel-selection");
	const lastEvent = element("last-event");
	const unassignedPlayers = element("unassigned-players");
	const unassignedPanel = element("unassigned-panel");
	const courtEnclosure = element("court-enclosure");
	const courtMarkings = element("court-markings");
	const attackDirection = element("attack-direction");
	const courtFormat = element("court-format");
	const bench = element("bench");
	const courtPurpose = element("court-purpose");
	const planToggle = element<HTMLButtonElement>("plan-toggle");
	const planRuleSource = element("plan-rule-source");
	const planDetails = element("plan-details");
	const planMarkers = element("plan-markers");
	const planList = element("plan-list");
	const planForm = element<HTMLFormElement>("plan-form");
	const planDraft = element<HTMLFieldSetElement>("plan-draft");
	const planApply = element<HTMLButtonElement>("plan-apply");
	const planSuggest = element<HTMLButtonElement>("plan-suggest");
	const planStatus = element("plan-status");
	const tacticalReverse = element<HTMLButtonElement>("tactical-reverse");
	const tacticalRestart = element<HTMLButtonElement>("tactical-restart");
	const tacticalNotice = element("tactical-notice");
	const tacticalCoverage = element("tactical-coverage");
	const tacticalEmpty = element("tactical-empty");
	const tacticalRevisions = element("tactical-revisions");
	tacticalReverse.textContent = tacticalMessages.reverse;
	tacticalRestart.textContent = tacticalMessages.restart;
	const tacticalTitle = document.createElement("h3");
	tacticalTitle.id = "tactical-report-title";
	tacticalTitle.textContent = tacticalMessages.title;
	element("tactical-report").prepend(tacticalTitle);
	element("standard-plan-note").textContent = tacticalMessages.senior;
	tacticalEmpty.textContent = tacticalMessages.empty;
	const participation = element("participation");
	const reportStatus = element("report-status");
	const reportNoTime = element("report-no-time");
	const reportParticipation = element("report-participation");
	const reportPlayed = element("report-played");
	const reportSpread = element("report-spread");
	const reportSubstitutions = element("report-substitutions");
	const reportMatched = element("report-matched");
	const reportDeviation = element("report-deviation");
	const reportUnassessed = element("report-unassessed");
	const substitutions = element("substitutions");
	const rotationToggle = element<HTMLButtonElement>("rotation-toggle");
	const rotationDetails = element("rotation-details");
	const rotationStatus = element("rotation-status");
	const rotationAnnouncement = element("rotation-announcement");
	const rotationReminder = element("rotation-reminder");
	const rotationReminderMessage = element("rotation-reminder-message");
	const rotationReminderTime = element("rotation-reminder-time");
	const reminderMotion = window.matchMedia(
		"(prefers-reduced-motion: no-preference)",
	);
	rotationReminder.addEventListener("animationend", (event) => {
		if (
			event.target === rotationReminder &&
			event.animationName === getComputedStyle(rotationReminder).animationName
		)
			delete rotationReminder.dataset.arrival;
	});
	reminderMotion.addEventListener("change", (event) => {
		if (!event.matches) delete rotationReminder.dataset.arrival;
	});
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) delete rotationReminder.dataset.arrival;
	});
	const rotationLists = element("rotation-lists");
	const rotationOut = element("rotation-out");
	const rotationIn = element("rotation-in");
	const rotationRefresh = element<HTMLButtonElement>("rotation-refresh");
	const rotationApply = element<HTMLButtonElement>("rotation-apply");
	const start = element<HTMLButtonElement>("start");
	const stop = element<HTMLButtonElement>("stop");
	const resume = element<HTMLButtonElement>("resume");
	const end = element<HTMLButtonElement>("end");
	const reportAction = element<HTMLButtonElement>("report-action");
	const clockButtons = [start, stop, resume, end, reportAction];

	function newController(size: number, profile: BasketballProfile) {
		const roster = Array.from({ length: size }, (_, i) => i + 1);
		return createBasketballController(
			roster,
			roster.slice(0, profile.onCourt),
			practice?.active ? practice.clock.now : () => performance.now(),
			profile.id,
		);
	}
	type EasyController =
		| { kind: "legacy"; actual: ReturnType<typeof createBasketballController> }
		| {
				kind: "availability";
				actual: ReturnType<typeof createEasyBasketballController>;
		  };
	let controller: EasyController = {
		kind: "legacy",
		actual: newController(count.valueAsNumber, EASY_BASKET_ORANGE_U11),
	};
	function availability(): AvailabilityProjection | undefined {
		return controller.kind === "availability"
			? controller.actual.read()
			: undefined;
	}
	function easySession(): BasketballSession {
		return controller.kind === "availability"
			? controller.actual.read().session
			: controller.actual.read();
	}
	function easyView(
		state: BasketballSession,
		next: ReturnType<typeof proposal> | null,
		eventPlayer: (id: number) => string = String,
	) {
		const actual = availability();
		return actual
			? easyBasketballView(actual, next, eventPlayer)
			: basketballView(state, next, eventPlayer);
	}
	let standard: StandardMatch | undefined;
	let standardDraft: readonly number[] | undefined;
	const standardEstimate = createStandardCoachEstimate(() => performance.now());
	const estimateToggle = element<HTMLInputElement>("standard-estimate-toggle");
	const estimateDisplay = element("standard-estimate-display");
	estimateToggle.checked = false;
	function paintStandardEstimate() {
		estimateDisplay.hidden = !standard || !estimateToggle.checked;
		if (estimateDisplay.hidden || !standard) return;
		const ticks = standardEstimate.remaining(
			standard.read().session,
			standard.needsSync(),
		);
		setText(
			element("standard-estimate"),
			ticks === undefined ? "—" : standardDuration(Math.ceil(ticks / 10) * 10),
		);
	}
	function invalidateStandardEstimate() {
		standardEstimate.invalidate();
		paintStandardEstimate();
	}
	function resetStandardEstimate() {
		estimateToggle.checked = false;
		invalidateStandardEstimate();
	}
	estimateToggle.addEventListener("change", invalidateStandardEstimate);
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) invalidateStandardEstimate();
	});
	window.addEventListener("pagehide", invalidateStandardEstimate);
	let recoveryModeLocked = false;
	let updatePracticeControls: (() => void) | undefined;
	const selectedStandard = () =>
		STANDARD_BASKETBALL_PROFILES.find(
			(profile) => profile.id === profileChoice.value,
		);
	const isSeniorSelected = () => selectedStandard() !== undefined;
	const confirmedStandard = () =>
		standard && standardBasketballProfile(standard.read().session.profileId);
	const maxRoster = () => selectedStandard()?.maxRoster ?? MAX_EASY_ROSTER_SIZE;
	const standardRemaining = element<HTMLInputElement>(
		"standard-clock-remaining",
	);
	const standardClock = element<HTMLSelectElement>("standard-clock-state");
	const standardCoverage = element<HTMLSelectElement>("standard-coverage");
	const standardOpportunity = element<HTMLSelectElement>(
		"standard-opportunity",
	);
	const standardTimeConfirmed = element<HTMLInputElement>(
		"standard-time-confirmed",
	);
	const standardSyncPeriod = element<HTMLInputElement>("standard-sync-period");
	const standardSyncUnchanged = element<HTMLInputElement>(
		"standard-sync-unchanged",
	);
	const standardSyncLineup = element<HTMLFieldSetElement>(
		"standard-sync-lineup",
	);
	const standardButton = (id: string) =>
		element<HTMLButtonElement>(`standard-${id}`);

	let outgoing: number | undefined;
	let plan: SchematicPlan = disabledSchematicPlan;
	let tacticalHistory: TacticalHistory | undefined =
		emptyTacticalHistory("complete");
	let seniorHistory: SeniorTacticalHistory | undefined;
	let seniorDamagedRaw: string | undefined;
	let draftGeneration: number | undefined;
	let selectionGeneration: number | undefined;
	let damagedAudit: string | undefined;
	let lastAssociatedRaw: string | undefined;
	let recoveryAuditBlock: "audit-headroom" | "audit-conflict" | undefined;
	let rotationEnabled = false;
	let rotationProposal: RotationProposal | EasyRotationProposal | undefined;
	let rotationNoChange = false;
	let draftBase: SchematicPlan = plan;
	let draftControls: readonly { player: number; select: HTMLSelectElement }[] =
		[];
	let planLocked = false;
	let lastElapsed = "";
	let confirmedLabels: ReadonlyMap<number, string> = new Map();
	let confirmed = false;
	let identity: BasketballSnapshotIdentity = { schemaVersion: 1 };
	let namedDraft: readonly RosterDraftRow[] = [];
	let nextNamedId = 1;
	let excludedNumbers = new Set<number>();
	let confirmedSelection: ReturnType<typeof projectRosterSelection>;
	let confirmedEasySelection: EasyRosterSelection | undefined;
	let recoveredRows: readonly RosterDraftRow[] | undefined;
	let pendingEasySelection: EasyRosterSelection | undefined;
	let preparedEasy: EasyAvailabilityBaseline | undefined;
	const expectedLater = new Set<number>();
	const availabilityText = {
		stableIds: "Spelarna behåller sina nummer.",
		recoveryConflict:
			"Avsluta lokal sparning och hantera den sparade matchen före en ny trupp.",
		lineup: "Uppställning",
		allPresent: "Alla valda på plats",
		bulkNote:
			"Fyller bara i obesvarade uttagna spelare. Individuella val och väntade spelare ändras inte.",
		confirm: "Bekräfta tillgänglighet",
		choose: "Välj status",
		planned: "Planerat deltagande",
		actual: "Faktisk närvaro",
		membership: {
			selected: "Uttagen",
			excluded: "Inte uttagen",
			expectedLater: "Väntas senare",
		},
		excluded: "Ingår inte i matchen",
		statusAction: "Ändra status",
		cover: "Fyll plats",
		enter: "Byt in",
		withdraw: "Ta ur spel",
		arrive: "Bekräfta på plats",
		rotationOut: "Ut (förslag)",
		rotationIn: "In (förslag)",
		selectedOut: "Ut (vald)",
		vacancy: "Välj en avbytare för en ledig plats.",
		player: (name: string) => `${name} tillgänglighet`,
		status: {
			unknown: "Okänd",
			notArrived: "Inte på plats",
			available: "På plats",
			unavailable: "Ej tillgänglig",
		},
	} as const;
	setText(element("roster-selection-note"), availabilityText.stableIds);
	const preparation = element("easy-availability-setup");
	const availabilityConfirm = element<HTMLButtonElement>(
		"easy-availability-confirm",
	);
	const availabilityAll = element<HTMLButtonElement>("easy-availability-all");
	availabilityConfirm.textContent = availabilityText.confirm;
	availabilityAll.textContent = availabilityText.allPresent;
	setText(element("easy-availability-bulk-note"), availabilityText.bulkNote);
	const availabilityInputs = new Map<number, HTMLSelectElement>();
	const availabilityTouched = new Set<number>();
	const waitingPanel = element("waiting-panel");
	const waitingPlayers = element("waiting-players");
	const availabilityContext = element("availability-context");
	const availabilityAction = element<HTMLButtonElement>(
		"availability-context-action",
	);
	let availabilityPlayer: number | undefined;
	function clearBoardSelection() {
		outgoing = undefined;
		availabilityPlayer = undefined;
		selectionGeneration = undefined;
	}
	function selectAvailability(id: number) {
		const selected =
			availabilityPlayer === id && outgoing === undefined ? undefined : id;
		clearBoardSelection();
		availabilityPlayer = selected;
		paintLineup(selected === undefined ? id : undefined);
		if (selected !== undefined) availabilityAction.focus();
	}
	availabilityAction.addEventListener("click", () => {
		const actual = !standard && confirmed ? availability() : undefined;
		const id = availabilityPlayer;
		if (!actual || actual.session.phase === "complete" || id === undefined)
			return;
		const status = actual.observed[id];
		if (!status) return;
		dispatch(
			{
				type: "observe",
				id,
				status: status === "available" ? "unavailable" : "available",
			},
			id,
		);
	});
	function paintAvailabilityContext(
		actual: AvailabilityProjection | undefined,
	) {
		const id = availabilityPlayer;
		const status = id === undefined ? undefined : actual?.observed[id];
		availabilityContext.hidden =
			!status || actual?.session.phase === "complete";
		if (!status || id === undefined || availabilityContext.hidden) return;
		const action =
			status === "available"
				? availabilityText.withdraw
				: availabilityText.arrive;
		setText(
			element("availability-context-status"),
			`${label(id)}: ${availabilityText.status[status]}`,
		);
		setText(availabilityAction, action);
		availabilityAction.setAttribute("aria-label", `${action}: ${label(id)}`);
	}

	function clearPreparation() {
		const hadPreparation = pendingEasySelection !== undefined;
		pendingEasySelection = undefined;
		preparedEasy = undefined;
		preparation.hidden = true;
		confirmRoster.hidden = false;
		availabilityConfirm.hidden = true;
		availabilityConfirm.disabled = true;
		availabilityInputs.clear();
		availabilityTouched.clear();
		if (hadPreparation) paintSelection();
	}
	function easySelection() {
		const profile = proposedProfile();
		return (
			profile &&
			projectEasyRosterSelection(
				labelMode.value,
				draftRows(),
				[...expectedLater].filter((id) =>
					draftRows().some((row) => row.id === id && !row.selected),
				),
				profile.id,
			)
		);
	}
	function readPreparation() {
		const current = easySelection();
		if (
			!pendingEasySelection ||
			!current ||
			!sameEasyRosterMembership(pendingEasySelection, current) ||
			[...current.labels].some(
				([id, name]) => pendingEasySelection?.labels.get(id) !== name,
			)
		)
			return undefined;
		const observed: Record<number, ObservedEligibility> = {};
		for (const [id, input] of availabilityInputs) {
			if (
				!Object.getOwnPropertyDescriptor(availabilityText.status, input.value)
			)
				return undefined;
			observed[id] = input.value as ObservedEligibility;
		}
		const baseline = prepareEasyAvailability(current, observed);
		return baseline &&
			baseline.lineup.length === basketballProfile(baseline.profileId).onCourt
			? baseline
			: undefined;
	}
	function refreshPreparation() {
		availabilityConfirm.disabled = !readPreparation();
	}
	function showPreparation(selection: EasyRosterSelection) {
		clearPreparation();
		pendingEasySelection = selection;
		preparation.hidden = false;
		confirmRoster.hidden = true;
		availabilityConfirm.hidden = false;
		paintSelection();
		refreshPreparation();
		element("easy-availability-title").focus();
	}
	availabilityAll.addEventListener("click", () => {
		if (!pendingEasySelection) return;
		for (const [id, input] of availabilityInputs)
			if (
				!input.value &&
				!availabilityTouched.has(id) &&
				pendingEasySelection.selected.includes(id)
			)
				input.value = "available";
		refreshPreparation();
	});
	availabilityConfirm.addEventListener("click", () => {
		preparedEasy = readPreparation();
		if (preparedEasy) form.requestSubmit();
	});

	const recoveryEnable = element<HTMLButtonElement>("recovery-enable");
	const recoveryResume = element<HTMLButtonElement>("recovery-resume");
	const recoveryConfirm = element<HTMLButtonElement>("recovery-confirm");
	const recoveryConfirmLegacy = recoveryConfirm.textContent ?? "";
	const easyRecoveryContinuity = {
		status:
			"Klockan var igång. Bekräfta att klockan gick hela tiden med oförändrad uppställning och tillgänglighet.",
		button: "Bekräfta klocka, uppställning och tillgänglighet",
	} as const;
	const recoveryCancel = element<HTMLButtonElement>("recovery-cancel");
	const recoveryDiscard = element<HTMLButtonElement>("recovery-discard");
	const recoveryMessages: Record<RecoveryStatus, string> = {
		off: "Lokal sparning är avstängd. Osparade ändringar försvinner vid omladdning. En tidigare sparad match kan finnas kvar.",
		opening: "Kontrollerar lokal sparning …",
		"waiting-roster":
			"Sparning aktiverad. Inget sparas utan ett bekräftat lag.",
		saved: "Matchen sparad lokalt. Spelarnamn sparas inte.",
		existing:
			"En sparad match finns. Återuppta den eller radera den uttryckligen. En återställning ersätter aktuell osparad match.",
		empty: "Ingen sparad match hittades.",
		"standard-sync":
			"Sparad seniormatch väntar på bekräftade matchobservationer. Inget skrivs över före synkronisering.",
		"needs-sync":
			"Klockan var igång. Återuppta bara om den gick hela tiden med oförändrad uppställning. Annars behåll den sparade matchen; tiden kan inte bekräftas här.",
		invalid:
			"Sparad match eller aktuell matchdata är ogiltig. Inget skrivs över.",
		unsupported:
			"Sparad match har en version som inte stöds. Inget skrivs över.",
		expired:
			"Sparad match är för gammal för säker återställning. Inget skrivs över.",
		"clock-rollback":
			"Enhetens tid har gått bakåt. Matchen kan inte återställas säkert.",
		oversized:
			"Sparad match eller aktuell matchdata är för stor. Inget skrivs över.",
		"audit-headroom": tacticalMessages.recoveryHeadroom,
		"audit-conflict": tacticalMessages.recoveryConflict,
		quota: "Enhetens sparutrymme är fullt. Senaste ändringar sparades inte.",
		denied: "Lokal sparning är inte tillåten på den här adressen.",
		contended: "En annan flik använder matchens sparning. Inget skrivs över.",
		unavailable:
			"Lokal sparning är inte tillgänglig. Senaste ändringar kan saknas.",
		released: "Lokal sparning har avslutats. Senaste ändringar kan saknas.",
		deleted: "Den sparade matchen har raderats. Lokal sparning är avstängd.",
	};
	const storageConfig = {
		productionOrigin: "https://aydabd.github.io",
		mount: "/match-planner",
		sport: "basketball" as const,
		development: { origin: "http://localhost:4174", mount: "/" },
	};
	const history = mountBasketballHistory(
		storageConfig,
		() => {
			if (!confirmed || standard) return null;
			return {
				source:
					controller.kind === "availability"
						? { kind: "availability", projection: controller.actual.read() }
						: { kind: "legacy", session: controller.actual.read() },
				identity,
			};
		},
		practice,
		() => Boolean(standard) || isSeniorSelected(),
	);
	const recovery = createBasketballRecoveryFlow({
		open: () =>
			practice?.active
				? Promise.resolve({ kind: "denied" })
				: openBrowserRecovery(
						{
							...storageConfig,
							maxCharacters: MAX_BASKETBALL_SNAPSHOT_LENGTH,
						},
						window,
					),
		snapshot: () => {
			if (standard) {
				if (standard.needsSync()) return undefined;
				if (seniorHistory)
					return encodeSeniorBasketballSnapshot(
						standard.read(),
						Date.now(),
						identity,
						plan,
						seniorHistory,
					);
				if (seniorDamagedRaw !== undefined)
					return encodeDamagedSeniorBasketballSnapshot(
						standard.read(),
						Date.now(),
						identity,
						seniorDamagedRaw,
					);
				throw new BasketballAuditHeadroomError();
			}
			if (!confirmed) return undefined;
			if (controller.kind === "availability") {
				if (!tacticalHistory) throw new BasketballAuditHeadroomError();
				return encodeEasyBasketballSnapshot({
					schemaVersion: 6,
					identity,
					confirmed: true,
					checkpoint: controller.actual.checkpoint(Date.now()),
					plan,
					rotationEnabled,
					tacticalHistory,
				});
			}
			const core = {
				schemaVersion: 4,
				identity,
				confirmed: true,
				checkpoint: controller.actual.checkpoint(Date.now()),
				plan,
				rotationEnabled,
			};
			return tacticalHistory
				? encodeBasketballSnapshot({ ...core, tacticalHistory })
				: encodeDamagedBasketballSnapshot(core, damagedAudit);
		},
		now: () => performance.now(),
		wall: () => Date.now(),
		restore: ({ controller: restored, snapshot, tacticalRaw }) => {
			standard = undefined;
			seniorHistory = undefined;
			seniorDamagedRaw = undefined;
			resetStandardEstimate();
			standardDraft = undefined;
			setText(
				element("report-time-explanation"),
				"Spelad tid och vila räknas från registrerad matchtid, inte pauser mellan perioder.",
			);
			element("report-matched").closest("dl")?.removeAttribute("hidden");
			controller = { kind: "legacy", actual: restored };
			confirmedEasySelection = undefined;
			recoveredRows = undefined;
			clearPreparation();
			expectedLater.clear();
			identity =
				snapshot.schemaVersion === 4
					? snapshot.identity
					: snapshot.schemaVersion === 2
						? { schemaVersion: 2, matchId: snapshot.matchId }
						: { schemaVersion: 1 };
			confirmed = true;
			confirmedLabels = new Map();
			namedDraft = [];
			excludedNumbers = new Set();
			newName.value = "";
			labelMode.value = "numbered";
			const state = easySession();
			count.value = String(state.players.length);
			profileChoice.value = state.profileId;
			confirmedSelection = draftSelection();
			plan = snapshot.plan;
			const audit = readBasketballTacticalAudit(snapshot, tacticalRaw);
			tacticalHistory = audit.kind === "available" ? audit.history : undefined;
			damagedAudit = audit.kind === "damaged" ? audit.stored.raw : undefined;
			rotationEnabled = snapshot.rotationEnabled;
			clearBoardSelection();
			clearRotation();
			refreshRotation();
			paintRotation(state, false);
			setText(planStatus, "");
			element("match-unconfirmed").hidden = true;
			element("report-unconfirmed").hidden = true;
			element("match-content").hidden = false;
			element("report-content").hidden = false;
			paintNameInputs();
			paintSetup();
			paintPlan();
			paintLineup();
			showTab(pages.match);
		},
		restoreEasy: ({ controller: restored, snapshot }) => {
			const state = restored.read().session;
			const {
				selected,
				expectedLater: expected,
				profileId,
			} = snapshot.checkpoint.baseline;
			const selection: EasyRosterSelection = {
				mode: "numbered",
				profileId,
				selected,
				expectedLater: expected,
				labels: new Map(),
			};
			return () => {
				standard = undefined;
				standardDraft = undefined;
				seniorHistory = undefined;
				seniorDamagedRaw = undefined;
				resetStandardEstimate();
				controller = { kind: "availability", actual: restored };
				identity = snapshot.identity;
				confirmed = true;
				confirmedLabels = new Map();
				namedDraft = [];
				excludedNumbers = new Set();
				expectedLater.clear();
				for (const id of expected) expectedLater.add(id);
				recoveredRows = [...selected, ...expected].map((id) => ({
					id,
					name: "",
					selected: selected.includes(id),
				}));
				newName.value = "";
				labelMode.value = "numbered";
				count.value = String(state.players.length);
				profileChoice.value = profileId;
				confirmedSelection = undefined;
				confirmedEasySelection = selection;
				clearPreparation();
				plan = snapshot.plan;
				tacticalHistory = snapshot.tacticalHistory;
				damagedAudit = undefined;
				rotationEnabled = snapshot.rotationEnabled;
				clearBoardSelection();
				clearRotation();
				refreshRotation();
				paintRotation(state, false);
				for (const id of ["match-unconfirmed", "report-unconfirmed"])
					element(id).hidden = true;
				for (const id of ["match-content", "report-content"])
					element(id).hidden = false;
				paintNameInputs();
				paintSetup();
				paintPlan();
				paintLineup();
				showTab(pages.match);
			};
		},
		standardNeedsSync: () => standard?.needsSync() ?? false,
		seniorSelected: () => Boolean(standard) || isSeniorSelected(),
		restoreStandard: (stored) => {
			const snapshot = stored.schemaVersion === 5 ? stored.actual : stored;
			lastAssociatedRaw = undefined;
			standard = restoreStandardMatch(snapshot.recording, snapshot.profileId);
			resetStandardEstimate();
			confirmed = true;
			confirmedLabels = new Map();
			namedDraft = [];
			excludedNumbers = new Set();
			newName.value = "";
			labelMode.value = "numbered";
			count.value = String(snapshot.recording.session.players.length);
			profileChoice.value = snapshot.profileId;
			confirmedSelection = undefined;
			identity =
				stored.schemaVersion === 5 ? stored.identity : { schemaVersion: 1 };
			const audit = readStandardBasketballTacticalAudit(stored);
			plan = audit.kind === "available" ? audit.plan : disabledSchematicPlan;
			seniorHistory = audit.kind === "available" ? audit.history : undefined;
			seniorDamagedRaw = undefined;
			tacticalHistory = undefined;
			damagedAudit = undefined;
			setText(
				planStatus,
				audit.kind === "damaged" ? tacticalMessages.damaged : "",
			);
			rotationEnabled = false;
			clearRotation();
			clearBoardSelection();
			standardDraft = undefined;
			for (const id of ["match-unconfirmed", "report-unconfirmed"])
				element(id).hidden = true;
			for (const id of ["match-content", "report-content"])
				element(id).hidden = false;
			paintNameInputs();
			paintSetup();
			resetStandardInputs();
			paintPlan();
			paintLineup();
			showTab(pages.match);
		},
		associate: (raw) => {
			if (confirmed) {
				lastAssociatedRaw = raw;
				if (standard && !seniorHistory) seniorDamagedRaw = raw;
			}
		},
		discarded: (raw) => {
			if (confirmed && standard) {
				if (
					!sameSeniorRecoveryRecord(
						standard.read(),
						identity,
						raw,
						lastAssociatedRaw,
					)
				)
					return;
				seniorHistory = emptySeniorTacticalHistory(
					"unknown-prefix",
					standard.read(),
				);
				seniorDamagedRaw = undefined;
				lastAssociatedRaw = undefined;
				paintPlan();
				return;
			}
			if (
				!confirmed ||
				standard ||
				!(controller.kind === "availability"
					? raw === lastAssociatedRaw
					: sameBasketballRecoveryRecord(identity, raw, lastAssociatedRaw))
			)
				return;
			tacticalHistory = emptyTacticalHistory("unknown-prefix");
			damagedAudit = undefined;
			lastAssociatedRaw = undefined;
			paintPlan();
		},
		update: (view) => {
			recoveryStatusKind = view.status;
			placeRecoveryStatus();
			const nextBlock =
				view.status === "audit-headroom" || view.status === "audit-conflict"
					? view.status
					: undefined;
			recoveryModeLocked =
				view.active &&
				(Boolean(standard) ||
					view.canDiscard ||
					view.status === "saved" ||
					view.status === "standard-sync" ||
					nextBlock !== undefined);
			if (recoveryAuditBlock !== nextBlock) {
				recoveryAuditBlock = nextBlock;
				paintTacticalHistory();
			}
			const focused = document.activeElement;
			setText(
				recoveryStatus,
				view.easyContinuity
					? easyRecoveryContinuity.status
					: recoveryMessages[view.status],
			);
			setText(
				recoveryConfirm,
				view.easyContinuity
					? easyRecoveryContinuity.button
					: recoveryConfirmLegacy,
			);
			recoveryEnable.hidden = view.canCancel;
			recoveryResume.hidden = view.canCancel && !view.canResume;
			recoveryConfirm.hidden = !view.canConfirmContinuity;
			recoveryCancel.hidden = !view.canCancel;
			recoveryDiscard.hidden = !view.canDiscard;
			recoveryCancel.disabled = view.busy;
			if (
				[
					recoveryEnable,
					recoveryResume,
					recoveryConfirm,
					recoveryCancel,
					recoveryDiscard,
				].some(
					(button) => button === focused && (button.hidden || button.disabled),
				)
			) {
				recoveryStatus.focus();
			}
		},
	});
	recoveryEnable.addEventListener("click", () => {
		void recovery.enable();
	});
	recoveryResume.addEventListener("click", () => {
		void recovery.resume();
	});
	recoveryConfirm.addEventListener("click", () => recovery.confirmContinuity());
	recoveryCancel.addEventListener("click", () => {
		void recovery.cancel();
	});
	recoveryDiscard.addEventListener("click", () => {
		void recovery.discard();
	});
	window.addEventListener("pagehide", () => recovery.pagehide());

	function label(id: number) {
		return playerLabel(confirmedLabels, id);
	}
	function eventLabel(id: number) {
		return confirmedLabels.size === 0 ? String(id) : label(id);
	}
	function numberedRows(): readonly RosterDraftRow[] {
		if (recoveredRows) return recoveredRows;
		const size = count.valueAsNumber;
		if (!Number.isInteger(size) || size < 1 || size > maxRoster()) return [];
		return Array.from({ length: size }, (_, i) => ({
			id: i + 1,
			name: "",
			selected: !excludedNumbers.has(i + 1),
		}));
	}
	function draftRows() {
		return labelMode.value === "named" ? namedDraft : numberedRows();
	}
	function draftSelection() {
		const profile = proposedProfile();
		return (
			profile &&
			projectRosterSelection(
				labelMode.value,
				draftRows(),
				profile.onCourt,
				maxRoster(),
			)
		);
	}
	function draftLabels() {
		if (proposedProfile())
			return confirmed &&
				controller.kind === "legacy" &&
				sameRosterMembership(confirmedSelection, draftSelection())
				? draftSelection()?.labels
				: easySelection()?.labels;
		return rosterLabels(
			labelMode.value,
			rosterSize(),
			namedDraft.map((row) => row.name),
		);
	}
	function membershipPending() {
		return (
			confirmed &&
			!standard &&
			Boolean(proposedProfile()) &&
			(controller.kind === "availability"
				? !sameEasyRosterMembership(confirmedEasySelection, easySelection())
				: !sameRosterMembership(confirmedSelection, draftSelection()))
		);
	}
	function labelsPending(next = draftLabels()) {
		if ((standard?.read().session.phase ?? easySession().phase) !== "ready")
			return false;
		return (
			membershipPending() ||
			!next ||
			next.size !== confirmedLabels.size ||
			[...next].some(([id, name]) => confirmedLabels.get(id) !== name)
		);
	}
	function rosterSize() {
		if (proposedProfile())
			return draftRows().filter(
				(row) => row.selected || expectedLater.has(row.id),
			).length;
		return labelMode.value === "named"
			? namedDraft.length
			: count.valueAsNumber;
	}
	function paintSelectionCount() {
		const rows = draftRows();
		setText(
			selectionCount,
			rosterSelectionMessages.count(
				rows.filter((row) => row.selected).length,
				rows.length,
			),
		);
	}
	function paintSelection(focusId?: number) {
		rosterSelection.hidden = !proposedProfile();
		selectionRows.replaceChildren();
		availabilityInputs.clear();
		if (rosterSelection.hidden) return;
		const named = labelMode.value === "named";
		const confirmedMembership =
			!pendingEasySelection &&
			sameEasyRosterMembership(confirmedEasySelection, easySelection());
		for (const row of draftRows()) {
			const tile = document.createElement("div");
			tile.dataset.playerCard = String(row.id);
			tile.className = "availability-player";
			const identity = document.createElement("label");
			const badge = document.createElement("span");
			badge.className = "player-badge";
			badge.setAttribute("aria-hidden", "true");
			badge.textContent = String(row.id);
			const heading = document.createElement("strong");
			heading.textContent = row.name.trim() || playerLabel(new Map(), row.id);
			identity.append(badge, heading);
			const input = document.createElement("select");
			input.id = `roster-membership-${row.id}`;
			identity.htmlFor = input.id;
			input.setAttribute(
				"aria-label",
				rosterSelectionMessages.selection(row.id, row.name),
			);
			for (const [value, text] of Object.entries(availabilityText.membership))
				input.add(new Option(text, value));
			input.value = row.selected
				? "selected"
				: expectedLater.has(row.id)
					? "expectedLater"
					: "excluded";
			input.addEventListener("change", () => {
				if (setup.disabled || !proposedProfile()) return;
				const selected = input.value === "selected";
				if (named)
					namedDraft = namedDraft.map((candidate) =>
						candidate.id === row.id ? { ...candidate, selected } : candidate,
					);
				else if (recoveredRows)
					recoveredRows = recoveredRows.map((candidate) =>
						candidate.id === row.id ? { ...candidate, selected } : candidate,
					);
				else if (selected) excludedNumbers.delete(row.id);
				else excludedNumbers.add(row.id);
				if (input.value === "expectedLater") expectedLater.add(row.id);
				else expectedLater.delete(row.id);
				clearPreparation();
				paintSelection(row.id);
				paintClock();
			});
			const planned = document.createElement("span");
			planned.id = `roster-planned-label-${row.id}`;
			planned.textContent = availabilityText.planned;
			input.setAttribute("aria-describedby", planned.id);
			tile.append(identity, planned, input);
			const observed = document.createElement("span");
			observed.id = `roster-actual-label-${row.id}`;
			observed.textContent = availabilityText.actual;
			if (input.value !== "excluded") {
				const actual = document.createElement("select");
				actual.id = `roster-actual-${row.id}`;
				actual.setAttribute("aria-describedby", observed.id);
				actual.setAttribute(
					"aria-label",
					availabilityText.player(
						row.name.trim()
							? `${row.name.trim()} (${row.id})`
							: playerLabel(new Map(), row.id),
					),
				);
				actual.add(new Option(availabilityText.choose, ""));
				for (const [key, name] of Object.entries(availabilityText.status))
					actual.add(new Option(name, key));
				actual.disabled = !pendingEasySelection;
				if (pendingEasySelection) {
					availabilityInputs.set(row.id, actual);
					actual.addEventListener("change", () => {
						availabilityTouched.add(row.id);
						refreshPreparation();
					});
				} else if (confirmedMembership) {
					actual.value = availability()?.observed[row.id] ?? "";
				}
				tile.append(observed, actual);
			} else {
				const excluded = document.createElement("span");
				excluded.textContent = availabilityText.excluded;
				tile.append(observed, excluded);
			}
			selectionRows.append(tile);
			if (row.id === focusId) input.focus();
		}
		paintSelectionCount();
	}
	function paintNameInputs() {
		const named = labelMode.value === "named";
		namedSetup.hidden = !named;
		numberedSetup.hidden = named;
		count.disabled = named;
		setText(element("roster-count"), `${namedDraft.length} spelare`);
		nameFields.replaceChildren();
		if (!named) {
			paintSelection();
			return;
		}
		for (const [index, row] of namedDraft.entries()) {
			const id = proposedProfile() ? row.id : index + 1;
			const field = document.createElement("div");
			const label = document.createElement("label");
			const input = document.createElement("input");
			input.type = "text";
			input.id = `roster-name-${id}`;
			input.value = row.name;
			input.required = !proposedProfile();
			input.maxLength = 40;
			input.autocomplete = "off";
			input.spellcheck = false;
			input.setAttribute("autocorrect", "off");
			input.setAttribute("autocapitalize", "none");
			label.htmlFor = input.id;
			label.textContent = `Namn för spelare ${id}`;
			input.addEventListener("input", () => {
				if (setup.disabled) return;
				namedDraft = namedDraft.map((candidate) =>
					candidate.id === row.id
						? { ...candidate, name: input.value }
						: candidate,
				);
				clearPreparation();
				paintSelection();
				paintClock();
			});
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.setAttribute("aria-label", `Ta bort spelare ${id}`);
			remove.addEventListener("click", () => {
				if (setup.disabled) return;
				namedDraft = namedDraft.filter((candidate) => candidate.id !== row.id);
				expectedLater.delete(row.id);
				clearPreparation();
				paintNameInputs();
				paintClock();
				newName.focus();
			});
			field.append(label, input, remove);
			nameFields.append(field);
		}
		paintSelection();
	}
	function addName() {
		if (setup.disabled || labelMode.value !== "named") return;
		const next = appendRosterName(
			namedDraft.map((row) => row.name),
			newName.value,
			maxRoster(),
		);
		const name = next?.[next.length - 1];
		if (name === undefined) {
			setText(
				rosterNotice,
				`Ange ett namn med 1–40 tecken, högst ${maxRoster()} spelare.`,
			);
			return;
		}
		namedDraft = [...namedDraft, { id: nextNamedId++, name, selected: true }];
		clearPreparation();
		newName.value = "";
		paintNameInputs();
		paintClock();
		newName.focus();
	}
	element("add-name").addEventListener("click", addName);
	newName.addEventListener("keydown", (event) => {
		if (event.key !== "Enter") return;
		event.preventDefault();
		addName();
	});
	newName.addEventListener("input", () => paintClock());
	for (const [button, step] of [
		[minus, -1],
		[plus, 1],
	] as const) {
		button.addEventListener("click", () => {
			if (!count.validity.valid || setup.disabled) return;
			count.value = String(
				Math.max(
					Number(count.min),
					Math.min(maxRoster(), count.valueAsNumber + step),
				),
			);
			count.dispatchEvent(new Event("input", { bubbles: true }));
		});
	}

	function setText(node: HTMLElement, value: string) {
		if (node.textContent !== value) node.textContent = value;
	}
	function proposal() {
		return { rosterSize: rosterSize(), profileId: profileChoice.value };
	}
	function proposedProfile() {
		try {
			return basketballProfile(profileChoice.value);
		} catch {
			return undefined;
		}
	}
	function evidenceLink(title: string, url: string) {
		const link = document.createElement("a");
		link.textContent = title;
		link.href = url;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		return link;
	}
	function sourceItem(entry: BasketballGuidanceEntry) {
		const item = document.createElement("li");
		const category = {
			rule: "Regel",
			recommendation: "Rekommendation",
			research: "Forskning",
			background: "Erfarenhet",
			description: "Information",
		}[entry.kind];
		item.append(evidenceLink(entry.title, entry.source.url));
		const detail = document.createElement("p");
		detail.textContent = `${category} · ${entry.scope}. ${entry.summary}`;
		const reference = document.createElement("p");
		reference.textContent = [
			entry.section,
			entry.source.edition.label ?? "Utgåva ej angiven",
			`Kontrollerad ${entry.source.checkedAt}`,
		]
			.filter(Boolean)
			.join(" · ");
		item.append(detail, reference);
		return item;
	}
	function profileGuidanceSection(guidance: BasketballProfileGuidance) {
		const section = document.createElement("section");
		const label = document.createElement("h4");
		label.textContent = `${guidance.label}: ${guidance.title}`;
		const format = document.createElement("p");
		format.textContent = `${guidance.format}. ${guidance.scope}`;
		const mechanics = document.createElement("p");
		mechanics.textContent = guidance.mechanics;
		const rules = document.createElement("ul");
		rules.append(...guidance.entries.map(sourceItem));
		const limitation = document.createElement("p");
		limitation.textContent = guidance.limitation;
		section.append(label, format, mechanics, rules, limitation);
		return section;
	}
	const general = basketballPolicyGuidance({});
	setText(element("rules-purpose"), general.generalPurpose);
	setText(element("rules-limitation"), general.observationLimitation);
	for (const entry of general.general) {
		element(`rules-${entry.group}`).append(sourceItem(entry));
	}
	setText(element("product-version"), __BASKETBALL_VERSION__);

	function paintGuidance() {
		const confirmedId = confirmed
			? standard
				? standard.read().session.profileId
				: easySession().profileId
			: undefined;
		const selectedId = (selectedStandard() ?? proposedProfile())?.id;
		const guidance = basketballPolicyGuidance({ confirmedId, selectedId });
		const profiles = [guidance.confirmed, guidance.selected].filter(
			(profile) => profile !== undefined,
		);
		element("rules-no-profile").hidden = profiles.length > 0;
		element("setup-guidance").hidden = profiles.length === 0;
		for (const id of ["rules-profile-content", "setup-guidance-content"]) {
			element(id).replaceChildren(...profiles.map(profileGuidanceSection));
		}
		return guidance;
	}
	function paintSetup() {
		const guidance = paintGuidance();
		const selected = selectedStandard() ?? proposedProfile();
		confirmRoster.disabled = selected === undefined;
		const summary = element("profile-summary");
		summary.hidden = !confirmed && selected === undefined;
		setText(
			element("profile-status"),
			confirmed
				? "Bekräftad matchprofil:"
				: selected
					? "Vald matchprofil (inte bekräftad):"
					: "",
		);
		count.max = String(maxRoster());
		count.min = String(selected?.onCourt ?? 1);
		for (const id of [
			"standard-statistics-note",
			"standard-data-note",
			"standard-clock-controls",
			"standard-report-facts",
		])
			element(id).hidden = !standard;
		rotationToggle
			.closest("section")
			?.toggleAttribute("hidden", Boolean(standard));
		planRuleSource.hidden = Boolean(standard);
		if (standard) planRuleSource.replaceChildren();
		element("standard-plan-note").hidden = !standard;
		if (!confirmed) {
			const display = guidance.selected;
			setText(profileTitle, display?.title ?? "");
			setText(profileFormat, display?.format ?? "");
			setText(profileScope, display?.scope ?? "");
			setText(profileProposal, selected ? "" : "Välj matchprofil.");
			return;
		}
		if (standard) {
			const display = guidance.confirmed;
			if (!display) throw new Error("Missing confirmed profile");
			setText(profileTitle, display.title);
			setText(profileFormat, display.format);
			setText(profileScope, display.scope);
			courtMarkings.dataset.format = "full";
			setText(courtFormat, "Fullstor plan.");
			const proposal = guidance.selected;
			setText(
				profileProposal,
				proposal
					? `Förslag: ${proposal.title} · ${proposal.format}. ${proposal.scope}`
					: selected
						? ""
						: "Välj en stödd matchprofil.",
			);
			return;
		}
		const profile = basketballProfile(easySession().profileId);
		const display = basketballProfileView(profile);
		setText(profileTitle, display.title);
		setText(profileFormat, display.format);
		setText(profileScope, display.scope);
		courtMarkings.dataset.format = display.courtFormat;
		setText(courtFormat, display.courtLabel);
		const rules = profile.sources.easyBasketRules;
		const ruleLink = document.createElement("a");
		ruleLink.href = rules.url;
		ruleLink.target = "_blank";
		ruleLink.rel = "noopener noreferrer";
		ruleLink.textContent = `SBBF:s Easy Basket-regler: ${rules.defenceQuotation}`;
		planRuleSource.replaceChildren(ruleLink);
		const proposed = guidance.selected;
		setText(
			profileProposal,
			proposed
				? `Förslag: ${proposed.title} · ${proposed.format}. ${proposed.scope}`
				: selected
					? ""
					: "Välj matchprofil.",
		);
	}
	function paintParticipationRows(
		players: readonly {
			id: number;
			played: string;
			rest: string;
			notArrived?: string;
			unavailable?: string;
			unknown?: string;
		}[],
	) {
		const actual = !standard && availability() !== undefined;
		for (const header of document.querySelectorAll<HTMLElement>(
			"[data-easy-availability-column]",
		))
			header.hidden = !actual;
		participation.replaceChildren(
			...players.map((player) => {
				const row = document.createElement("tr"),
					name = document.createElement("th"),
					played = document.createElement("td"),
					rest = document.createElement("td");
				name.scope = "row";
				name.textContent = label(player.id);
				played.textContent = player.played;
				rest.textContent = player.rest;
				row.append(name, played, rest);
				if (actual)
					for (const value of [
						player.notArrived,
						player.unavailable,
						player.unknown,
					]) {
						const cell = document.createElement("td");
						if (value === undefined)
							throw new Error("Missing actual time bucket");
						cell.textContent = value;
						row.append(cell);
					}
				return row;
			}),
		);
	}

	function resetStandardInputs() {
		if (!standard) return;
		const state = standard.read().session;
		const max = standardQuarterTicks(
			Math.max(1, state.period),
			state.profileId,
		);
		standardRemaining.max = String(max / 10);
		standardRemaining.value = String((max - state.periodElapsedTicks) / 10);
		standardClock.value = state.clock;
		standardCoverage.value = "unknown";
		standardOpportunity.value = "unknown";
		standardTimeConfirmed.checked = false;
		standardSyncPeriod.value = "";
		standardSyncUnchanged.checked = false;
		for (const node of [...standardSyncLineup.querySelectorAll("label")])
			node.remove();
		for (const player of state.players) {
			const labelNode = document.createElement("label");
			const check = document.createElement("input");
			check.type = "checkbox";
			check.value = String(player.id);
			check.checked = state.lineup.includes(player.id);
			labelNode.append(check, label(player.id));
			standardSyncLineup.append(labelNode);
		}
	}
	function paintStandard() {
		if (!standard) return;
		const state = standard.read().session;
		const sync = standard.needsSync();
		const view = standardMatchView(state, sync, eventLabel);
		setText(elapsed, view.elapsed);
		setText(element("elapsed-label"), "Bekräftad mätt speltid");
		setText(
			element("remaining-label"),
			"Senast registrerat på officiell klocka",
		);
		paintStandardEstimate();
		setText(
			remaining,
			state.clockObserved ? standardDuration(view.remaining) : "—",
		);
		setText(period, view.period);
		setText(status, view.status);
		setText(
			start,
			view.ready ? "Starta matchen" : `Starta period ${state.period + 1}`,
		);
		const changed =
			view.ready &&
			(selectedStandard()?.id !== state.profileId ||
				rosterSize() !== state.players.length ||
				labelsPending() ||
				newName.value.trim() !== "");
		start.disabled = !view.canStart || changed;
		start.hidden = !view.canStart;
		stop.hidden = resume.hidden = true;
		end.disabled = !view.canEnd;
		end.hidden = !view.canEnd;
		reportAction.disabled = !view.terminal;
		reportAction.hidden = !view.terminal;
		setup.disabled = !view.ready;
		minus.disabled =
			!count.validity.valid || count.valueAsNumber <= Number(count.min);
		plus.disabled = !count.validity.valid || count.valueAsNumber >= maxRoster();
		setText(
			rosterNotice,
			recoveryModeLocked && selectedStandard()?.id !== state.profileId
				? "Avsluta lokal sparning före byte av matchformat."
				: changed
					? "Bekräfta trupp och profil på Start före matchstart."
					: "",
		);
		setText(
			element("match-notice"),
			changed ? "Bekräfta trupp och profil på Start före matchstart." : "",
		);
		periodProgress.max = view.max;
		periodProgress.value = state.periodElapsedTicks;
		clockCard.dataset.cue = view.canEnd ? "boundary" : "neutral";
		setText(rotationAnnouncement, "");
		delete rotationReminder.dataset.arrival;
		paintReminder(
			sync
				? ""
				: state.phase === "interval" ||
						(view.active && state.clockObserved && state.clock === "stopped")
					? "Kontrollera bytesmöjlighet"
					: view.active
						? "Registrera officiell klocka"
						: "",
		);
		standardRemaining.disabled = !view.active;
		standardClock.disabled = !view.active;
		standardCoverage.disabled = !view.active || sync;
		standardButton("observe").hidden = !view.active || sync;
		standardButton("correct").hidden =
			sync ||
			(!view.active &&
				state.phase !== "interval" &&
				state.phase !== "awaiting-end");
		if (
			!sync &&
			(state.phase === "interval" || state.phase === "awaiting-end")
		) {
			standardRemaining.disabled = false;
			standardClock.disabled = false;
		}
		standardButton("overtime").hidden = !view.canDecideEnd;
		standardButton("finish").hidden = !view.canDecideEnd;
		standardButton("incomplete").hidden = view.terminal || view.ready;
		element("standard-sync").hidden = !sync;
		standardSyncLineup.hidden = !view.active;
		element("standard-sync-boundary").hidden = view.active;
		const edit = view.canEdit && !view.ready;
		element("standard-substitution").hidden = !edit;
		standardButton("remove").disabled =
			outgoing === undefined || standardDraft !== undefined;
		standardButton("apply-lineup").disabled = standardDraft === undefined;
		if (standardDraft) {
			setText(
				element("standard-substitution-selection"),
				`Ny uppställning: ${standardDraft.map(label).join(", ")}`,
			);
		} else
			setText(
				element("standard-substitution-selection"),
				"Välj ändring på planen.",
			);
		standardTimeConfirmed.disabled = !state.clockObserved;
		if (!state.clockObserved) standardTimeConfirmed.checked = false;
		setText(reportStatus, `${view.status} · ${view.quality}`);
		setText(element("standard-measured"), view.elapsed);
		setText(element("standard-unmeasured"), view.unmeasured);
		for (const [id, value] of [
			["corrections", view.corrections],
			["gaps", view.gaps],
			["matched", view.matched],
			["denied", view.denied],
			["unassessed", view.unknown],
		] as const)
			setText(element(`standard-${id}`), String(value));
		reportNoTime.hidden = state.measuredTicks > 0;
		reportParticipation.hidden = state.measuredTicks === 0;
		reportSubstitutions.hidden = state.substitutions.length === 0;
		element("report-matched").closest("dl")?.setAttribute("hidden", "");
		setText(
			element("report-time-explanation"),
			"Speltid och vila avser endast bekräftade mätintervall; okänd tid och korrigeringar tilldelas inte spelare.",
		);
		setText(
			reportPlayed,
			`${state.players.filter((player) => player.playedTicks > 0).length} av ${state.players.length}`,
		);
		const ticks = state.players.map((player) => player.playedTicks);
		setText(
			reportSpread,
			standardDuration(Math.max(...ticks) - Math.min(...ticks)),
		);
		paintParticipationRows(view.measured);
	}
	function dispatchStandard(action: StandardBasketballAction) {
		if (!standard) return;
		try {
			const previous = standard.read();
			standard.dispatch(action);
			const next = standard.read();
			seniorHistory = advanceSeniorTacticalGeneration(
				seniorHistory,
				previous,
				next,
			);
			if (
				estimateToggle.checked &&
				!document.hidden &&
				(action.type === "observe-clock" ||
					action.type === "correct-clock" ||
					action.type === "resynchronize")
			)
				standardEstimate.observe(standard.read().session);
			else if (action.type !== "record-lineup" || action.at === null)
				standardEstimate.invalidate();
			if (
				(action.type === "record-lineup" && previous !== next) ||
				action.type === "resynchronize"
			) {
				const outgoing = previous.session.lineup.filter(
					(id) => !next.session.lineup.includes(id),
				);
				const incoming = next.session.lineup.filter(
					(id) => !previous.session.lineup.includes(id),
				);
				const knownPair =
					action.type === "record-lineup" &&
					action.at !== null &&
					action.opportunity === "confirmed" &&
					previous.session.lineup.length === confirmedStandard()?.onCourt &&
					next.session.lineup.length === confirmedStandard()?.onCourt &&
					outgoing.length === 1 &&
					incoming.length === 1;
				updateSeniorPlanLineup(next.session.lineup, knownPair);
			}
			paintPlan();
			standardDraft = undefined;
			clearBoardSelection();
			resetStandardInputs();
			paintLineup();
			recovery.capture();
			status.focus();
			updatePracticeControls?.();
		} catch {
			invalidateStandardEstimate();
			setText(
				status,
				"Observationen kunde inte registreras. Kontrollera tid och aktuellt matchläge.",
			);
		}
	}
	function startStandard() {
		if (!standard || start.disabled) return;
		dispatchStandard({ type: "start-period" });
	}
	function currentStandardObservation() {
		if (!standard) return undefined;
		if (!standardRemaining.reportValidity()) {
			invalidateStandardEstimate();
			return undefined;
		}
		const state = standard.read().session,
			elapsedTicks =
				standardQuarterTicks(state.period, state.profileId) -
				Math.round(standardRemaining.valueAsNumber * 10);
		if (!Number.isSafeInteger(elapsedTicks)) return undefined;
		const clock = standardClock.value;
		if (clock !== "running" && clock !== "stopped" && clock !== "unknown")
			return undefined;
		return { elapsedTicks, clock } as const;
	}
	standardButton("observe").addEventListener("click", () => {
		if (!standard || standard.needsSync()) return;
		const observation = currentStandardObservation(),
			coverage = standardCoverage.value;
		if (
			observation &&
			(coverage === "unknown" || coverage === "confirmed-lineup")
		)
			dispatchStandard({ type: "observe-clock", ...observation, coverage });
	});
	standardButton("correct").addEventListener("click", () => {
		if (!standard || standard.needsSync()) return;
		const observation = currentStandardObservation();
		if (observation)
			dispatchStandard({ type: "correct-clock", ...observation });
	});
	standardButton("overtime").addEventListener("click", () =>
		dispatchStandard({ type: "confirm-overtime" }),
	);
	standardButton("finish").addEventListener("click", () =>
		dispatchStandard({ type: "confirm-end" }),
	);
	standardButton("incomplete").addEventListener("click", () =>
		dispatchStandard({ type: "finish-incomplete" }),
	);
	standardButton("sync-confirm").addEventListener("click", () => {
		if (!standard?.needsSync()) return;
		const state = standard.read().session;
		if (
			!standardSyncPeriod.reportValidity() ||
			standardSyncPeriod.valueAsNumber !== state.period
		) {
			setText(
				status,
				"Den aktuella perioden måste motsvara den sparade. Avsluta ofullständigt om perioden har ändrats.",
			);
			return;
		}
		const actualPeriod = standardSyncPeriod.valueAsNumber;
		if (state.phase === "active") {
			const observation = currentStandardObservation();
			if (observation && observation.clock !== "unknown") {
				const lineup = [
					...standardSyncLineup.querySelectorAll<HTMLInputElement>(
						"input:checked",
					),
				].map((check) => Number(check.value));
				dispatchStandard({
					type: "resynchronize",
					period: actualPeriod,
					elapsedTicks: observation.elapsedTicks,
					clock: observation.clock,
					lineup,
				});
			} else
				setText(
					status,
					"Välj om den aktuella officiella klockan går eller är stoppad.",
				);
		} else {
			try {
				const previous = standard.read();
				standard.confirmBoundary(actualPeriod, standardSyncUnchanged.checked);
				const next = standard.read();
				seniorHistory = advanceSeniorTacticalGeneration(
					seniorHistory,
					previous,
					next,
				);
				updateSeniorPlanLineup(next.session.lineup, false);
				clearBoardSelection();
				standardDraft = undefined;
				paintPlan();
				resetStandardInputs();
				paintLineup();
				recovery.capture();
				status.focus();
			} catch {
				setText(
					status,
					"Bekräfta att periodläget och uppställningen är oförändrade, eller avsluta ofullständigt.",
				);
			}
		}
	});
	standardButton("remove").addEventListener("click", () => {
		if (!standard || outgoing === undefined || standard.needsSync()) return;
		standardDraft = standard
			.read()
			.session.lineup.filter((id) => id !== outgoing);
		standardTimeConfirmed.checked = false;
		standardOpportunity.value = "unknown";
		paintStandard();
		standardOpportunity.focus();
	});
	standardButton("apply-lineup").addEventListener("click", () => {
		if (!standard || !standardDraft || standard.needsSync()) return;
		const state = standard.read().session,
			opportunity = standardOpportunity.value;
		if (
			opportunity !== "confirmed" &&
			opportunity !== "denied" &&
			opportunity !== "unknown"
		)
			return;
		if (
			standardTimeConfirmed.checked &&
			state.clockObserved &&
			state.clock === "running" &&
			opportunity === "confirmed"
		) {
			invalidateStandardEstimate();
			setText(
				status,
				"En bekräftad bytesmöjlighet kan inte registreras vid observerad pågående klocka. Registrera aktuell klockobservation eller välj ej bedömd.",
			);
			status.focus();
			return;
		}
		dispatchStandard({
			type: "record-lineup",
			lineup: standardDraft,
			at:
				standardTimeConfirmed.checked && state.clockObserved
					? state.periodElapsedTicks
					: null,
			opportunity,
		});
	});

	function paintClock(force = false) {
		if (standard) {
			paintStandard();
			return;
		}
		const state = easySession();
		setText(element("elapsed-label"), "Spelad tid");
		setText(element("remaining-label"), "Kvar i perioden");
		const view = easyView(state, proposal());
		setText(elapsed, confirmed ? view.elapsed : "—");
		setText(remaining, confirmed ? view.remaining : "—");
		setText(period, confirmed ? view.period : "—");
		setText(status, view.status);
		setText(start, view.clock.startLabel);
		periodProgress.max = view.clock.max;
		periodProgress.value = view.clock.value;
		const focused = document.activeElement;
		const nextLabels = draftLabels();
		const pendingLabels = labelsPending(nextLabels);
		start.disabled =
			!confirmed ||
			!view.canStart ||
			pendingLabels ||
			(labelMode.value === "named" && newName.value.trim() !== "");
		minus.disabled =
			!count.validity.valid || count.valueAsNumber <= Number(count.min);
		plus.disabled = !count.validity.valid || count.valueAsNumber >= maxRoster();
		stop.disabled = !view.canStop;
		resume.disabled = !view.canResume;
		end.disabled = !view.canEnd;
		setup.disabled = !view.canSetup;
		reportAction.disabled = state.phase !== "complete";
		for (const button of clockButtons)
			button.hidden =
				button.disabled && !(button === start && state.phase === "ready");
		if (clockButtons.some((button) => button === focused && button.disabled))
			(clockButtons.find((button) => !button.disabled) ?? status).focus();
		let notice = "";
		if (confirmed && recoveryModeLocked && isSeniorSelected())
			notice = "Avsluta lokal sparning före byte av matchformat.";
		else if (!isSeniorSelected() && !proposedProfile())
			notice = "Välj en stödd matchprofil.";
		else if (
			confirmed &&
			recoveryModeLocked &&
			(view.profilePending || view.rosterPending || pendingLabels)
		)
			notice = availabilityText.recoveryConflict;
		else if (confirmed && view.profilePending)
			notice = "Bekräfta matchprofilen på Start före matchstart.";
		else if (labelMode.value === "numbered" && !count.validity.valid) {
			notice = "Välj ett giltigt antal spelare på Start.";
		} else if (proposedProfile() && rosterSize() < Number(count.min)) {
			notice = rosterSelectionMessages.minimum(Number(count.min));
		} else if (
			labelMode.value === "named" &&
			(!nextLabels || newName.value.trim() !== "")
		) {
			notice = "Ange ett namn med 1–40 tecken för varje spelare.";
		} else if (
			labelMode.value === "named" &&
			rosterSize() < Number(count.min)
		) {
			notice = `Lägg till minst ${count.min} spelare.`;
		} else if (view.rosterPending) {
			notice = "Bekräfta antalet spelare på Start före matchstart.";
		} else if (membershipPending()) {
			notice = rosterSelectionMessages.pending;
		} else if (pendingLabels) {
			notice = "Bekräfta spelarnamnen på Start före matchstart.";
		}
		if (!notice && !confirmed)
			notice = "Bekräfta truppen på Start före matchstart.";
		setText(rosterNotice, notice);
		setText(element("match-notice"), confirmed ? notice : "");
		if (confirmed && (force || view.elapsed !== lastElapsed)) {
			paintRotation(state);
			const report = view.report;
			setText(reportStatus, report.status);
			reportNoTime.hidden = report.participation !== null;
			reportParticipation.hidden = report.participation === null;
			if (report.participation !== null) {
				setText(reportPlayed, report.participation.played);
				setText(reportSpread, report.participation.spread);
			}
			reportSubstitutions.hidden = report.substitutions === null;
			if (report.substitutions !== null) {
				setText(reportMatched, String(report.substitutions.matched));
				setText(reportDeviation, String(report.substitutions.deviation));
				setText(reportUnassessed, String(report.substitutions.unassessed));
			}
			paintParticipationRows(view.players);
			lastElapsed = view.elapsed;
		}
	}
	function canPlan() {
		return (
			confirmed &&
			(standard
				? standardMatchView(
						standard.read().session,
						standard.needsSync(),
						eventLabel,
					).canEdit
				: easySession().phase !== "complete" &&
					(!availability() ||
						easySession().lineup.length ===
							basketballProfile(easySession().profileId).onCourt))
		);
	}
	function canSuggestPlan() {
		return (
			plan.enabled &&
			(!standard || plan.lineup.length === confirmedStandard()?.onCourt)
		);
	}
	function updatePlanLineup(lineup: readonly number[]) {
		const reconciled = reconcileSchematicPlan(plan, lineup);
		if (reconciled !== plan) {
			plan = reconciled;
			setText(
				planStatus,
				"Placeringarna uppdaterades. Eventuella obekräftade ändringar rensades.",
			);
		}
	}
	function updateSeniorPlanLineup(
		lineup: readonly number[],
		transfer: boolean,
	) {
		if (!plan.enabled) return;
		if (transfer) {
			updatePlanLineup(lineup);
			return;
		}
		const base = enableSchematicPlan(lineup);
		plan = applySchematicDraft(
			base,
			base,
			plan.placements.filter(({ player }) => lineup.includes(player)),
		);
	}
	function acceptSeniorOptional(
		nextPlan: SchematicPlan,
		nextHistory: SeniorTacticalHistory,
	) {
		const match = standard;
		if (!match || match.needsSync()) return false;
		if (nextPlan === plan && nextHistory === seniorHistory) return true;
		return recovery.commitOptional(
			() =>
				encodeSeniorBasketballSnapshot(
					match.read(),
					Date.now(),
					identity,
					nextPlan,
					nextHistory,
				),
			() => {
				plan = nextPlan;
				seniorHistory = nextHistory;
				seniorDamagedRaw = undefined;
			},
		);
	}
	function tacticalBlocked() {
		return standard
			? !seniorHistory ||
					seniorHistory.revisions.length >= MAX_TACTICAL_REVISIONS
			: !tacticalHistory ||
					tacticalHistory.revisions.length >= MAX_TACTICAL_REVISIONS;
	}
	function canRestartAudit() {
		return (
			confirmed &&
			(standard
				? !standard.needsSync() &&
					(!seniorHistory || recoveryAuditBlock !== undefined)
				: !tacticalHistory)
		);
	}
	function paintTacticalHistory() {
		const current = standard ? seniorHistory : tacticalHistory;
		const blocked = tacticalBlocked();
		const damaged = recoveryAuditBlock
			? recoveryMessages[recoveryAuditBlock]
			: tacticalMessages.damaged;
		const coverage = !current
			? damaged
			: current.coverage === "complete"
				? tacticalMessages.complete
				: tacticalMessages.unknownPrefix;
		setText(
			tacticalCoverage,
			current
				? tacticalMessages.withCount(coverage, current.revisions.length)
				: coverage,
		);
		tacticalNotice.hidden = !blocked;
		setText(
			tacticalNotice,
			blocked ? (current ? tacticalMessages.full : damaged) : "",
		);
		tacticalRestart.hidden = !canRestartAudit();
		tacticalReverse.hidden = !plan.enabled;
		tacticalReverse.disabled =
			!canPlan() ||
			blocked ||
			!current ||
			!(standard && seniorHistory
				? reversibleSeniorTacticalRevision(
						seniorHistory,
						plan,
						standard.read(),
						standard.needsSync(),
					)
				: tacticalHistory &&
					reversibleTacticalRevision(tacticalHistory, plan, easySession()));
		tacticalEmpty.hidden = current?.revisions.length !== 0;
		tacticalRevisions.hidden = !current || current.revisions.length === 0;
		tacticalRevisions.replaceChildren(
			...(current?.revisions ?? []).map((revision) => {
				const row = document.createElement("li");
				row.textContent =
					"observedElapsedTicks" in revision
						? tacticalMessages.seniorRevision(revision)
						: tacticalMessages.revision(revision);
				return row;
			}),
		);
	}
	function acceptTacticalDraft(
		base: SchematicPlan,
		draft: readonly Readonly<{ player: number; spot: string }>[],
		generation = draftGeneration,
	) {
		if (standard) {
			if (!seniorHistory || generation === undefined)
				throw new Error("Senior audit unavailable");
			const accepted = commitSeniorTacticalDraft(
				seniorHistory,
				plan,
				base,
				draft,
				standard.read(),
				standard.needsSync(),
				generation,
			);
			if (!acceptSeniorOptional(accepted.plan, accepted.history))
				throw new Error("Senior plan not saved");
			return;
		}
		if (!tacticalHistory) throw new Error("Tactical audit unavailable");
		const accepted = commitTacticalDraft(
			tacticalHistory,
			plan,
			base,
			draft,
			easySession(),
		);
		if (controller.kind === "availability") {
			const actual = controller.actual;
			if (
				!recovery.commitOptional(
					() =>
						encodeEasyBasketballSnapshot({
							schemaVersion: 6,
							confirmed: true,
							identity,
							checkpoint: actual.checkpoint(Date.now()),
							plan: accepted.plan,
							rotationEnabled,
							tacticalHistory: accepted.history,
						}),
					() => {
						plan = accepted.plan;
						tacticalHistory = accepted.history;
					},
				)
			)
				throw new Error("Tactical plan not saved");
		} else {
			plan = accepted.plan;
			tacticalHistory = accepted.history;
		}
	}
	function paintPlan() {
		const locked = !canPlan();
		const blocked = tacticalBlocked();
		paintTacticalHistory();
		planDraft.disabled = locked || blocked;
		planApply.disabled = locked || blocked;
		planSuggest.disabled = locked || blocked || !canSuggestPlan();
		planToggle.disabled =
			locked || (Boolean(standard) && blocked && !plan.enabled);
		if (
			draftBase === plan &&
			planLocked === locked &&
			draftGeneration === seniorHistory?.generation
		)
			return;
		planLocked = locked;
		draftBase = plan;
		draftGeneration = seniorHistory?.generation;
		planToggle.setAttribute("aria-pressed", String(plan.enabled));
		planDetails.hidden = !plan.enabled;
		courtEnclosure.dataset.plan = String(plan.enabled);
		attackDirection.hidden = !plan.enabled;
		setText(
			courtPurpose,
			plan.enabled
				? "Anfall mot korgen upptill. Placeringarna är tränarens egen planering, inte faktiska positioner."
				: "Visar vilka som spelar, inte deras positioner. Välj spelare i gruppen på planen.",
		);
		planDraft.replaceChildren();
		draftControls = [];
		if (!plan.enabled) return;
		const placements = plan.placements;
		draftControls = plan.lineup.map((player) => {
			const placement = placements.find((item) => item.player === player);
			const field = document.createElement("div");
			const fieldLabel = document.createElement("label");
			fieldLabel.textContent =
				confirmedLabels.size === 0
					? `Placering för spelare ${player}`
					: `Placering för ${label(player)}`;
			const select = document.createElement("select");
			select.id = `plan-position-${player}`;
			fieldLabel.htmlFor = select.id;
			select.add(new Option("Ej placerad", ""));
			for (const [spot, name] of Object.entries(schematicSpots))
				select.add(new Option(name, spot));
			select.value = placement?.spot ?? "";
			field.append(fieldLabel, select);
			planDraft.append(field);
			return { player, select };
		});
	}
	planToggle.addEventListener("click", () => {
		if (!canPlan()) return;
		const lineup = standard?.read().session.lineup ?? easySession().lineup;
		const nextPlan = plan.enabled
			? disabledSchematicPlan
			: enableSchematicPlan(lineup);
		if (standard) {
			if (!seniorHistory) {
				if (
					!plan.enabled ||
					!recovery.commitOptional(
						() => {
							throw new BasketballAuditHeadroomError();
						},
						() => {
							plan = disabledSchematicPlan;
						},
					)
				) {
					setText(planStatus, tacticalMessages.rejected);
					return;
				}
			} else if (
				(!plan.enabled && tacticalBlocked()) ||
				!acceptSeniorOptional(nextPlan, seniorHistory)
			) {
				setText(planStatus, tacticalMessages.rejected);
				return;
			}
			clearBoardSelection();
			standardDraft = undefined;
			standardTimeConfirmed.checked = false;
			standardOpportunity.value = "unknown";
		} else {
			plan = nextPlan;
			clearBoardSelection();
		}
		setText(
			planStatus,
			plan.enabled ? "Placeringar aktiverade." : tacticalMessages.off,
		);
		paintPlan();
		paintLineup();
		if (!standard) recovery.capture();
	});
	planSuggest.addEventListener("click", () => {
		if (
			!canPlan() ||
			tacticalBlocked() ||
			!canSuggestPlan() ||
			plan !== draftBase
		)
			return;
		const draft = suggestSchematicDraft(plan);
		for (const { player, select } of draftControls) {
			const placement = draft.find((item) => item.player === player);
			if (!placement) throw new Error("Missing suggested placement");
			select.value = placement.spot;
		}
		setText(planStatus, "Granska och ändra förslaget innan du bekräftar.");
	});
	planForm.addEventListener("submit", (event) => {
		event.preventDefault();
		if (!canPlan() || tacticalBlocked()) return;
		try {
			acceptTacticalDraft(
				draftBase,
				draftControls
					.filter(({ select }) => select.value !== "")
					.map(({ player, select }) => ({ player, spot: select.value })),
			);
			if (!standard) clearBoardSelection();
			setText(planStatus, "Placeringar bekräftade.");
			paintPlan();
			paintLineup();
			if (!standard) recovery.capture();
		} catch {
			setText(
				planStatus,
				"Placeringarna kunde inte bekräftas. Välj högst en spelare per plats.",
			);
		}
	});
	tacticalReverse.addEventListener("click", () => {
		if (!canPlan() || tacticalBlocked()) return;
		try {
			if (standard) {
				if (!seniorHistory) return;
				const result = reverseSeniorTacticalRevision(
					seniorHistory,
					plan,
					standard.read(),
					standard.needsSync(),
				);
				if (!acceptSeniorOptional(result.plan, result.history))
					throw new Error("Senior plan not saved");
			} else {
				if (!tacticalHistory) return;
				const result = reverseTacticalRevision(
					tacticalHistory,
					plan,
					easySession(),
				);
				plan = result.plan;
				tacticalHistory = result.history;
			}
			clearBoardSelection();
			setText(planStatus, tacticalMessages.reversed);
			paintPlan();
			paintLineup();
			if (!standard) recovery.capture();
			if (tacticalReverse.disabled) planToggle.focus();
		} catch {
			setText(planStatus, tacticalMessages.rejected);
		}
	});
	tacticalRestart.addEventListener("click", () => {
		if (!canRestartAudit()) return;
		if (standard) {
			if (
				!acceptSeniorOptional(
					plan,
					emptySeniorTacticalHistory("unknown-prefix", standard.read()),
				)
			)
				return;
		} else {
			tacticalHistory = emptyTacticalHistory("unknown-prefix");
			damagedAudit = undefined;
		}
		paintPlan();
		if (!standard) recovery.capture();
		(planToggle.disabled ? reportAction : planToggle).focus();
	});
	function placeRotationCard() {
		const card = element("rotation-card");
		const board = element("lineup-card");
		const focused = document.activeElement === rotationToggle;
		if (!standard && availability() && !rotationEnabled) {
			if (card.previousElementSibling !== board) board.after(card);
		} else if (card.nextElementSibling !== board) board.before(card);
		if (focused && document.activeElement !== rotationToggle)
			rotationToggle.focus();
	}
	function paintLineup(focusId?: number) {
		const state = standard?.read().session ?? easySession();
		const view = standard
			? standardMatchView(
					standard.read().session,
					standard.needsSync(),
					eventLabel,
				)
			: easyView(easySession(), null, eventLabel);
		const current = state.lineup;
		const observed = !standard ? availability() : undefined;
		const vacancy =
			observed !== undefined && current.length < observed.eligibility.required;
		if (vacancy) {
			outgoing = undefined;
			selectionGeneration = undefined;
		}
		if (!observed) availabilityPlayer = undefined;
		else if (
			!view.canEdit ||
			(availabilityPlayer !== undefined &&
				!observed.observed[availabilityPlayer])
		)
			clearBoardSelection();
		element("match-content").dataset.easyBoard = String(Boolean(observed));
		placeRotationCard();
		const planPanel = element("plan-panel");
		const lineupPanels = element("lineup-panels");
		if (observed && planPanel.nextElementSibling === lineupPanels)
			lineupPanels.after(planPanel);
		else if (!observed && lineupPanels.nextElementSibling === planPanel)
			lineupPanels.before(planPanel);

		function playerButton(
			id: number,
			onCourt: boolean,
			waiting?: ObservedEligibility,
		) {
			const button = document.createElement("button");
			button.type = "button";
			button.dataset.player = String(id);
			const name = confirmedLabels.get(id);
			const badge = document.createElement("span");
			badge.className = "player-badge";
			badge.setAttribute("aria-hidden", "true");
			badge.textContent = String(id);
			button.append(badge);
			if (name !== undefined) {
				const caption = document.createElement("span");
				caption.className = "player-name";
				caption.textContent = name;
				// Flex spacing alone does not separate text tokens in the DOM.
				button.append(" ", caption);
			}
			button.setAttribute(
				"aria-label",
				name !== undefined
					? `Spelare ${id}: ${name} på ${onCourt ? "plan" : "bänk"}`
					: `${label(id)} på ${onCourt ? "plan" : "bänk"}`,
			);
			if (waiting) {
				const caption = document.createElement("span");
				caption.className = "player-availability";
				caption.textContent = availabilityText.status[waiting];
				button.append(" ", caption);
				button.setAttribute("aria-label", `Spelare ${button.textContent}`);
			}
			if (observed && !waiting) {
				button.setAttribute("aria-describedby", `player-change-${id}`);
				if (!onCourt && view.canEdit) {
					const action = document.createElement("span");
					action.className = "player-action";
					action.textContent = vacancy
						? availabilityText.cover
						: outgoing === undefined
							? availabilityText.statusAction
							: availabilityText.enter;
					button.append(" ", action);
					button.setAttribute(
						"aria-label",
						`Spelare ${button.textContent} på bänk`,
					);
				}
			}
			if (onCourt || observed)
				button.setAttribute(
					"aria-pressed",
					String(outgoing === id || availabilityPlayer === id),
				);
			button.disabled =
				!confirmed ||
				!view.canEdit ||
				(!observed &&
					!onCourt &&
					outgoing === undefined &&
					!vacancy &&
					!(
						standard &&
						current.length <
							standardBasketballProfile(standard.read().session.profileId)
								.onCourt
					));
			button.addEventListener("click", () => {
				if (
					observed &&
					(waiting ||
						(vacancy && onCourt) ||
						(!onCourt && !vacancy && outgoing === undefined))
				) {
					selectAvailability(id);
					return;
				}
				if (onCourt) {
					if (standard) {
						standardDraft = undefined;
						standardTimeConfirmed.checked = false;
						standardOpportunity.value = "unknown";
					}
					if (outgoing !== undefined && outgoing !== id) {
						const exchanged = swapSchematicSpots(plan, outgoing, id);
						if (exchanged !== plan && exchanged.enabled) {
							if (tacticalBlocked()) {
								setText(
									planStatus,
									(standard ? seniorHistory : tacticalHistory)
										? tacticalMessages.full
										: tacticalMessages.damaged,
								);
								return;
							}
							try {
								acceptTacticalDraft(
									plan,
									exchanged.placements,
									selectionGeneration,
								);
							} catch {
								setText(planStatus, tacticalMessages.rejected);
								return;
							}
							clearBoardSelection();
							setText(
								planStatus,
								"Placeringarna byttes. Eventuella obekräftade ändringar rensades.",
							);
							paintPlan();
							paintLineup(id);
							if (!standard) recovery.capture();
							return;
						}
					}
					outgoing = outgoing === id ? undefined : id;
					if (observed) availabilityPlayer = outgoing;
					selectionGeneration =
						outgoing === undefined ? undefined : seniorHistory?.generation;
					paintLineup(id);
				} else if (
					outgoing !== undefined ||
					vacancy ||
					(standard &&
						current.length <
							standardBasketballProfile(standard.read().session.profileId)
								.onCourt)
				) {
					const lineup =
						outgoing === undefined
							? [...current, id]
							: current.map((player) => (player === outgoing ? id : player));
					if (standard) {
						if (standard.read().session.phase === "ready") {
							const previous = standard.read();
							standard.setStartingLineup(lineup);
							seniorHistory = advanceSeniorTacticalGeneration(
								seniorHistory,
								previous,
								standard.read(),
							);
							const next = standard.read();
							const full =
								previous.session.lineup.length ===
									confirmedStandard()?.onCourt &&
								next.session.lineup.length === confirmedStandard()?.onCourt;
							updateSeniorPlanLineup(next.session.lineup, full);
							paintPlan();
							clearBoardSelection();
							paintLineup(id);
							recovery.capture();
						} else {
							standardDraft = lineup;
							cancelSelection.hidden = false;
							standardTimeConfirmed.checked = false;
							standardOpportunity.value = "unknown";
							paintStandard();
							standardOpportunity.focus();
						}
					} else dispatch({ type: "set-lineup", lineup }, id);
				}
			});
			return [id, button] as const;
		}
		const courtButtons = current.map((id) => playerButton(id, true));
		const benchButtons = state.players
			.filter(
				(p) =>
					!current.includes(p.id) &&
					(!observed || observed.observed[p.id] === "available"),
			)
			.map((p) => playerButton(p.id, false));
		const waitingButtons = observed
			? state.players.flatMap(({ id }) => {
					const status = observed.observed[id];
					return status && status !== "available"
						? [playerButton(id, false, status)]
						: [];
				})
			: [];
		waitingPanel.hidden = waitingButtons.length === 0;
		waitingPlayers.replaceChildren(
			...waitingButtons.map(([, button]) => button),
		);
		paintAvailabilityContext(observed);
		function playerTile(button: HTMLButtonElement) {
			if (!observed) return button;
			const tile = document.createElement("div");
			tile.className = "player-tile";
			const marker = document.createElement("span");
			marker.className = "player-change";
			marker.id = `player-change-${button.dataset.player}`;
			marker.hidden = true;
			tile.append(button, marker);
			return tile;
		}
		const assigned: HTMLButtonElement[] = [];
		const unassigned: HTMLButtonElement[] = [];
		// Render only committed placements for actual on-court identities.
		for (const spot of Object.keys(schematicSpots)) {
			const placement = plan.enabled
				? plan.placements.find((item) => item.spot === spot)
				: undefined;
			const player = courtButtons.find(([id]) => id === placement?.player);
			if (!player || !placement) continue;
			const [id, button] = player;
			button.dataset.spot = placement.spot;
			const location = schematicSpots[placement.spot];
			const name = confirmedLabels.get(id);
			button.setAttribute(
				"aria-label",
				name === undefined
					? `Spelare ${id} ${location} på plan`
					: `Spelare ${id}: ${name} ${location} på plan`,
			);
			const position = document.createElement("span");
			position.className = "player-position";
			// The same full location is included in the accessible name.
			position.setAttribute("aria-hidden", "true");
			position.textContent = location;
			button.append(" ", position);
			assigned.push(button);
		}
		const showLegend = plan.enabled || confirmedLabels.size > 0;
		const legend: HTMLLIElement[] = [];
		for (const [id, button] of courtButtons) {
			if (!button.dataset.spot) {
				unassigned.push(button);
			}
			if (showLegend) {
				const placement = plan.enabled
					? plan.placements.find((item) => item.player === id)
					: undefined;
				const text = document.createElement("li");
				text.id = `plan-entry-${id}`;
				text.textContent = `${label(id)}: ${placement ? schematicSpots[placement.spot] : "Ej placerad"}`;
				button.setAttribute(
					"aria-describedby",
					[text.id, observed ? `player-change-${id}` : ""]
						.filter(Boolean)
						.join(" "),
				);
				legend.push(text);
			}
		}
		planList.hidden = !showLegend;
		planList.setAttribute(
			"aria-label",
			plan.enabled ? "Bekräftade placeringar" : "Spelare på plan",
		);
		planList.replaceChildren(...legend);
		unassignedPanel.hidden = unassigned.length === 0;
		planMarkers.replaceChildren(...assigned.map(playerTile));
		unassignedPlayers.replaceChildren(...unassigned.map(playerTile));
		bench.replaceChildren(
			...benchButtons.map(([id, button]) => {
				const tile = playerTile(button);
				if (!observed || !view.canEdit || (!vacancy && outgoing === undefined))
					return tile;
				const change = document.createElement("button");
				change.type = "button";
				change.className = "bench-status-action";
				change.textContent = availabilityText.statusAction;
				change.setAttribute(
					"aria-label",
					`${availabilityText.statusAction}: ${label(id)}`,
				);
				change.addEventListener("click", () => selectAvailability(id));
				tile.append(change);
				return tile;
			}),
		);
		const canSwap =
			plan.enabled &&
			plan.placements.length > 1 &&
			plan.placements.some(({ player }) => player === outgoing);
		setText(
			selection,
			!view.canEdit
				? "Laguppställningen är låst."
				: vacancy
					? availabilityText.vacancy
					: outgoing === undefined
						? standard &&
							current.length <
								standardBasketballProfile(standard.read().session.profileId)
									.onCourt
							? "Välj en avbytare för en ledig plats eller spelare på plan."
							: "Välj en spelare på plan."
						: `${label(outgoing)} vald. ${canSwap ? "Välj en placerad spelare för att byta plats eller en avbytare." : "Välj en avbytare."}`,
		);
		if (focusId !== undefined)
			[...courtButtons, ...benchButtons, ...waitingButtons]
				.find(([id]) => id === focusId)?.[1]
				.focus();
		cancelSelection.hidden =
			(outgoing === undefined &&
				standardDraft === undefined &&
				availabilityPlayer === undefined) ||
			!view.canEdit;
		lastEvent.dataset.assessment = standard
			? ""
			: (easySession().substitutions[easySession().substitutions.length - 1]
					?.assessment ?? "");
		const actualEvents =
			!standard && controller.kind === "availability"
				? controller.actual.observedActions()
				: undefined;
		const trace = element("easy-observed-trace");
		trace.hidden = !actualEvents;
		trace.replaceChildren(
			...(actualEvents ?? []).map((event) => {
				const item = document.createElement("li");
				item.textContent = `${duration(event.at)} · ${event.type === "observed" ? `${label(event.id)}: ${availabilityText.status[event.status]}` : availabilityText.lineup} · ${event.lineup.map(label).join(", ")}`;
				return item;
			}),
		);
		setText(lastEvent, view.events[view.events.length - 1] ?? "");
		substitutions.replaceChildren(
			...view.events.map((event) => {
				const li = document.createElement("li");
				li.textContent = event;
				return li;
			}),
		);
		paintClock(true);
	}
	cancelSelection.addEventListener("click", () => {
		const selected = availabilityPlayer ?? outgoing;
		if (selected === undefined && standardDraft === undefined) return;
		clearBoardSelection();
		standardDraft = undefined;
		paintLineup(selected);
	});
	function clearRotation() {
		rotationProposal = undefined;
		rotationNoChange = false;
	}
	function refreshRotation() {
		clearRotation();
		if (standard || !rotationEnabled || !confirmed) return;
		const current = availability();
		const suggestion = current
			? suggestEasyRotation(current)
			: suggestRotation(easySession());
		if (suggestion.kind === "proposal") rotationProposal = suggestion;
		else rotationNoChange = suggestion.kind === "no-change";
	}
	function activeRotationMessage(
		state: BasketballSession,
		preview: ReturnType<typeof projectEasyRotation>,
	) {
		const profile = basketballProfile(state.profileId);
		if (state.period === profile.periods)
			return "Sista perioden. Inga fler bytesförslag.";
		if (state.elapsedSeconds === state.period * profile.periodSeconds)
			return "Periodtiden är slut. Bekräfta periodpaus för bytesförslag.";
		if (!state.clockRunning)
			return "Klockan är stoppad. Förhandsvisningen pausas.";
		if (preview.kind === "projection")
			return "Preliminärt förslag inför periodpaus. Bekräfta först i periodpaus.";
		if (preview.kind === "no-change")
			return "Preliminärt förslag inför periodpaus: inget byte föreslås.";
		return "Nästa möjliga byte: periodpaus när periodtiden är slut.";
	}
	function paintReminder(message: string, time?: number) {
		rotationReminder.hidden = !message;
		setText(rotationReminderMessage, message);
		rotationReminderTime.hidden = time === undefined;
		setText(rotationReminderTime, time === undefined ? "" : duration(time));
	}
	function paintRotation(state = easySession(), announce = true) {
		placeRotationCard();
		const available = state.phase === "period-pause";
		rotationToggle.disabled = !confirmed || state.phase === "complete";
		rotationToggle.setAttribute("aria-pressed", String(rotationEnabled));
		rotationDetails.hidden = !rotationEnabled;
		rotationRefresh.hidden = !available;

		const current = availability();
		const legacyPreview =
			rotationEnabled && !current
				? projectRotation(state)
				: ({ kind: "unavailable" } as const);
		const preview =
			current && rotationEnabled ? projectEasyRotation(current) : legacyPreview;
		const list = current
			? easyRotationListView(
					current,
					rotationEnabled,
					rotationProposal && "expectedEligibilityRevision" in rotationProposal
						? rotationProposal
						: undefined,
					label,
				)
			: rotationListView(
					state,
					rotationEnabled,
					legacyPreview,
					rotationProposal && "base" in rotationProposal
						? rotationProposal
						: undefined,
					label,
				);
		const boardProposal =
			current && rotationEnabled
				? preview.kind === "projection"
					? preview
					: currentEasyRotationProposal(
							current,
							rotationProposal &&
								"expectedEligibilityRevision" in rotationProposal
								? rotationProposal
								: undefined,
						)
				: undefined;
		for (const marker of element(
			"lineup-card",
		).querySelectorAll<HTMLSpanElement>(".player-change")) {
			const id = Number(
				marker.previousElementSibling instanceof HTMLButtonElement
					? marker.previousElementSibling.dataset.player
					: undefined,
			);
			const text =
				outgoing === id
					? availabilityText.selectedOut
					: boardProposal?.outgoing.includes(id)
						? availabilityText.rotationOut
						: boardProposal?.incoming.includes(id)
							? availabilityText.rotationIn
							: "";
			setText(marker, text);
			marker.hidden = !text;
		}
		rotationApply.hidden = list?.kind !== "confirmable";
		rotationLists.hidden = list === null;
		const key = JSON.stringify(list);
		if (rotationLists.dataset.key !== key) {
			rotationLists.dataset.key = key;
			for (const [node, names] of [
				[rotationOut, list?.outgoing],
				[rotationIn, list?.incoming],
			] as const) {
				node.replaceChildren(
					...(names ?? []).map((name) => {
						const item = document.createElement("li");
						item.textContent = name;
						return item;
					}),
				);
			}
		}
		const profile = basketballProfile(state.profileId);
		const seconds = state.period * profile.periodSeconds - state.elapsedSeconds;
		let reminder = "";
		let countdown: number | undefined;
		let stage = 0;
		let cue = "neutral";
		if (rotationEnabled && confirmed && state.period < profile.periods) {
			if (state.phase === "active-period") {
				countdown = seconds;
				if (seconds === 0) {
					reminder = "Kontrollera byte – bekräfta periodpaus";
					cue = "boundary";
					stage = 2;
				} else if (!state.clockRunning) {
					reminder = "Pausad byteskontroll";
					if (!announce && seconds <= previewLeadSeconds) stage = 1;
				} else if (preview.kind === "projection") {
					reminder = "Förbered byte";
					cue = "upcoming";
					stage = 1;
				} else if (preview.kind === "no-change") {
					reminder = "Inget byte föreslås";
				} else reminder = "Nästa byteskontroll";
			} else if (state.phase === "period-pause") {
				if (list?.kind === "confirmable")
					reminder = "Kontrollera bytesförslag i periodpaus";
				else if (rotationNoChange) reminder = "Inget byte föreslås";
				if (reminder) stage = 3;
			}
		}
		clockCard.dataset.cue = cue;
		paintReminder(reminder, countdown);
		if (
			rotationAnnouncement.dataset.period !== String(state.period) ||
			state.phase === "ready"
		) {
			rotationAnnouncement.dataset.period = String(state.period);
			rotationAnnouncement.dataset.stage = "0";
			delete rotationAnnouncement.dataset.proposalKey;
			setText(rotationAnnouncement, "");
		}
		const stageAdvanced = stage > Number(rotationAnnouncement.dataset.stage);
		const announcement = rotationAnnouncementView(
			reminder,
			list,
			rotationProposal,
			rotationAnnouncement.dataset.proposalKey,
			stageAdvanced,
		);
		if (
			announcement.proposalKey !== undefined &&
			announcement.proposalKey !== rotationAnnouncement.dataset.proposalKey
		)
			rotationAnnouncement.dataset.proposalKey = announcement.proposalKey;
		const visible = !pages.match.panel.hidden && !document.hidden;
		if (announcement.message !== undefined || !stage || !announce)
			setText(
				rotationAnnouncement,
				announce && visible ? (announcement.message ?? "") : "",
			);
		if (stageAdvanced) {
			rotationAnnouncement.dataset.stage = String(stage);
			if (announce && visible && stage < 3 && reminderMotion.matches)
				rotationReminder.dataset.arrival = cue;
			else delete rotationReminder.dataset.arrival;
		} else if (!stage || !announce) {
			delete rotationReminder.dataset.arrival;
		}
		if (!rotationEnabled) return;
		const message =
			state.phase === "complete"
				? "Matchen är avslutad."
				: state.phase === "active-period"
					? activeRotationMessage(state, preview)
					: state.phase === "ready"
						? "Förslag visas i periodpaus."
						: list?.kind === "confirmable"
							? "Förslag baserat på registrerad speltid. Bekräfta eller välj själv."
							: rotationNoChange
								? "Inget byte föreslås."
								: "Du bestämmer. Begär ett nytt förslag vid behov.";
		setText(rotationStatus, message);
	}
	rotationToggle.addEventListener("click", () => {
		if (!confirmed || standard || easySession().phase === "complete") return;
		rotationEnabled = !rotationEnabled;
		refreshRotation();
		paintRotation();
		recovery.capture();
	});
	rotationRefresh.addEventListener("click", () => {
		refreshRotation();
		paintRotation();
	});
	rotationApply.addEventListener("click", () => {
		if (standard || !rotationEnabled || !rotationProposal) return;
		try {
			const current = availability();
			if (current && "expectedEligibilityRevision" in rotationProposal)
				dispatch(confirmEasyRotation(current, rotationProposal));
			else if (!current && "base" in rotationProposal)
				dispatch(confirmRotation(easySession(), rotationProposal));
		} catch {
			clearRotation();
			paintRotation();
		}
		rotationRefresh.focus();
	});
	function showError() {
		setText(status, "Matchen kunde inte uppdateras. Kontrollera matchtiden.");
	}
	function dispatch(action: EasyCoachAction, focusId?: number) {
		try {
			if (!confirmed || standard) return;
			if (
				action.type === "start-period" &&
				(!easyView(easySession(), proposal()).canStart ||
					labelsPending() ||
					(labelMode.value === "named" && newName.value.trim() !== ""))
			)
				return;
			const next =
				controller.kind === "availability"
					? controller.actual.dispatch(action).session
					: action.type === "observe"
						? undefined
						: controller.actual.dispatch(action);
			if (!next) return;
			if (action.type === "end-period") refreshRotation();
			else if (
				action.type === "start-period" ||
				action.type === "set-lineup" ||
				action.type === "observe"
			)
				clearRotation();
			paintRotation();
			updatePlanLineup(next.lineup);
			paintPlan();
			clearBoardSelection();
			paintLineup(focusId);
			recovery.capture();
		} catch {
			showError();
		}
	}
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const size = rosterSize();
		const profile = selectedStandard() ?? proposedProfile();
		const nextLabels = draftLabels();
		const nextSelection = draftSelection();
		if (
			confirmed &&
			recoveryModeLocked &&
			(standard
				? selectedStandard()?.id !== standard.read().session.profileId
				: isSeniorSelected())
		) {
			setText(rosterNotice, "Avsluta lokal sparning före byte av matchformat.");
			return;
		}
		if (
			(standard
				? standard.read().session.phase !== "ready"
				: !easyView(easySession(), null).canSetup) ||
			!profile ||
			!nextLabels ||
			(labelMode.value === "named" && newName.value.trim() !== "") ||
			!Number.isInteger(size) ||
			size < profile.onCourt ||
			size > maxRoster()
		)
			return;
		const view = easyView(easySession(), proposal());
		if (
			standard &&
			profile.id === standard.read().session.profileId &&
			standard.read().session.players.length === size &&
			!labelsPending(nextLabels)
		) {
			showTab(pages.match);
			return;
		}
		if (
			confirmed &&
			!standard &&
			!("regulationPeriods" in profile) &&
			!view.rosterPending &&
			!view.profilePending &&
			!labelsPending(nextLabels)
		) {
			showTab(pages.match);
			return;
		}
		if (
			confirmed &&
			!preparedEasy &&
			(standard
				? !seniorHistory || seniorHistory.revisions.length > 0
				: !tacticalHistory || tacticalHistory.revisions.length > 0) &&
			!window.confirm(tacticalMessages.newSession)
		)
			return;
		if (confirmed && recoveryModeLocked && !("regulationPeriods" in profile)) {
			setText(rosterNotice, availabilityText.recoveryConflict);
			clearPreparation();
			return;
		}
		if (!("regulationPeriods" in profile) && !preparedEasy) {
			const selection = easySelection();
			if (selection) showPreparation(selection);
			return;
		}
		if (labelMode.value === "numbered") {
			namedDraft = [];
			nextNamedId = 1;
			newName.value = "";
			paintNameInputs();
		}
		resetStandardEstimate();
		if ("regulationPeriods" in profile) {
			const roster = Array.from({ length: size }, (_, i) => i + 1);
			standard = createStandardMatch(
				roster,
				roster.slice(0, profile.onCourt),
				profile.id,
			);
			standardDraft = undefined;
		} else {
			standard = undefined;
			standardDraft = undefined;
			if (!preparedEasy) return;
			controller = {
				kind: "availability",
				actual: createEasyBasketballController(
					preparedEasy,
					practice?.active ? practice.clock.now : () => performance.now(),
				),
			};
			setText(
				element("report-time-explanation"),
				"Spelad tid och vila räknas från registrerad matchtid, inte pauser mellan perioder.",
			);
			element("report-matched").closest("dl")?.removeAttribute("hidden");
		}
		lastAssociatedRaw = undefined;
		identity = {
			schemaVersion: 2,
			matchId:
				typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null,
		};
		confirmed = true;
		element("match-unconfirmed").hidden = true;
		element("report-unconfirmed").hidden = true;
		element("match-content").hidden = false;
		element("report-content").hidden = false;
		if (labelMode.value === "named") {
			count.value = String(size);
			excludedNumbers = new Set();
		}
		confirmedSelection = nextSelection;
		confirmedEasySelection = standard ? undefined : pendingEasySelection;
		clearPreparation();
		clearBoardSelection();

		confirmedLabels = nextLabels;
		if (standard) resetStandardInputs();
		plan = disabledSchematicPlan;
		tacticalHistory = standard ? undefined : emptyTacticalHistory("complete");
		seniorHistory = standard
			? emptySeniorTacticalHistory("complete", standard.read())
			: undefined;
		seniorDamagedRaw = undefined;
		damagedAudit = undefined;
		rotationEnabled = false;
		clearRotation();
		if (!standard) paintRotation();
		setText(planStatus, "");
		paintPlan();
		paintSetup();
		paintLineup();
		recovery.capture();
		recovery.refreshView();
		updatePracticeControls?.();
		showTab(pages.match);
	});
	profileChoice.addEventListener("change", () => {
		clearPreparation();
		recovery.refreshView();
		resetStandardEstimate();
		paintSetup();
		paintNameInputs();
		paintClock();
	});
	count.addEventListener("input", () => {
		recoveredRows = undefined;
		for (const id of expectedLater)
			if (id > count.valueAsNumber) expectedLater.delete(id);
		clearPreparation();
		paintSelection();
		paintClock();
	});
	labelMode.addEventListener("change", () => {
		clearPreparation();
		expectedLater.clear();
		paintNameInputs();
		paintClock();
	});
	start.addEventListener("click", () =>
		standard ? startStandard() : dispatch({ type: "start-period" }),
	);
	stop.addEventListener("click", () => dispatch({ type: "stop-clock" }));
	resume.addEventListener("click", () => dispatch({ type: "resume-clock" }));
	end.addEventListener("click", () =>
		standard
			? dispatchStandard({ type: "end-period" })
			: dispatch({ type: "end-period" }),
	);
	reportAction.addEventListener("click", () => showTab(pages.report));
	if (__BASKETBALL_PREVIEW_MOUNT__ && practice) {
		const enter = document.createElement("button");
		enter.type = "button";
		enter.textContent = "Starta fiktiv övning";
		element("setup-title").after(enter);
		const marker = document.createElement("p");
		marker.textContent = "Fiktiv övning · inga data sparas på enheten";
		marker.className = "notice";
		marker.hidden = true;
		const exit = document.createElement("button");
		exit.type = "button";
		exit.textContent = "Avsluta övning";
		exit.hidden = true;
		exit.addEventListener("click", () => window.location.reload());
		practiceNotice = document.createElement("section");
		practiceNotice.setAttribute("aria-label", "Fiktiv övning");
		practiceNotice.hidden = true;
		const scenario = document.createElement("p");
		const guidance = document.createElement("p");
		const easyGuidance =
			"Bekräfta truppen och starta. Visa bytesförslag för nästa byteskontroll. Prova byten under en period och i periodpaus. Matchrapport visar speltid och avvikelser.";
		const seniorGuidance =
			"Bekräfta truppen, registrera officiell klockstart och spola fram i den fiktiva matchen. Prova observerade byten och bekräfta matchslut eller förlängning.";
		guidance.textContent = easyGuidance;
		practiceNotice.append(marker, scenario, guidance, exit);
		pages.start.panel.prepend(practiceNotice);
		const buttons = document.createElement("div");

		buttons.hidden = true;
		const advance = document.createElement("button");
		advance.type = "button";
		advance.textContent = "Spola fram 30 s";
		const boundary = document.createElement("button");
		boundary.type = "button";
		boundary.textContent = "Till periodslut";
		const checkpoint = document.createElement("button");
		checkpoint.type = "button";
		checkpoint.textContent = "Till nästa byteskontroll";
		buttons.append(advance, checkpoint, boundary);
		start.parentElement?.after(buttons);
		const updatePractice = () => {
			if (!practice.active) return;
			if (standard) {
				const state = standard.read().session;
				advance.disabled = boundary.disabled =
					state.phase !== "active" || state.clock !== "running";
				checkpoint.hidden = true;
				return;
			}
			checkpoint.hidden = false;
			const state = easySession();
			const disabled =
				!confirmed ||
				!state.clockRunning ||
				state.elapsedSeconds >=
					state.period * basketballProfile(state.profileId).periodSeconds;
			const focus = document.activeElement;
			advance.disabled = boundary.disabled = disabled;
			checkpoint.disabled =
				disabled ||
				!rotationEnabled ||
				practice.clock.secondsUntilRotationCheckpoint(state) === undefined;
			if (focus === checkpoint && checkpoint.disabled && !boundary.disabled)
				boundary.focus();
			if (
				disabled &&
				(focus === advance || focus === boundary || focus === checkpoint) &&
				!end.disabled
			)
				end.focus();
		};
		updatePracticeControls = updatePractice;
		advance.addEventListener("click", () => {
			if (practice.active && standard) {
				const state = standard.read().session;
				if (state.phase === "active" && state.clock === "running") {
					const end = standardQuarterTicks(state.period, state.profileId),
						elapsedTicks = Math.min(end, state.periodElapsedTicks + 300);
					dispatchStandard({
						type: "observe-clock",
						elapsedTicks,
						clock: elapsedTicks === end ? "stopped" : "running",
						coverage: "confirmed-lineup",
					});
				}
			} else if (practice.active && practice.clock.advance(easySession(), 30))
				paintClock(true);
			updatePractice();
		});
		boundary.addEventListener("click", () => {
			if (practice.active && standard) {
				const state = standard.read().session;
				if (state.phase === "active" && state.clock === "running")
					dispatchStandard({
						type: "observe-clock",
						elapsedTicks: standardQuarterTicks(state.period, state.profileId),
						clock: "stopped",
						coverage: "confirmed-lineup",
					});
			} else if (
				practice.active &&
				practice.clock.advance(easySession(), "boundary")
			)
				paintClock(true);
			updatePractice();
		});
		checkpoint.addEventListener("click", () => {
			if (
				practice.active &&
				!standard &&
				rotationEnabled &&
				practice.clock.advance(easySession(), "rotation")
			)
				paintClock(true);
			updatePractice();
		});
		rotationToggle.addEventListener("click", updatePractice);
		let ordinaryStorageTouched = false;
		const practiceProfile = () =>
			!confirmed &&
			!ordinaryStorageTouched &&
			labelMode.value === "numbered" &&
			namedDraft.length === 0 &&
			newName.value === "" &&
			!count.disabled &&
			count.validity.valid
				? (selectedStandard() ??
					(draftSelection() ? proposedProfile() : undefined))
				: undefined;
		const updateInvitation = () => {
			enter.disabled = !practiceProfile();
			if (!practice.active) return;
			const profile = selectedStandard() ?? proposedProfile();
			setText(
				guidance,
				profile
					? "regulationPeriods" in profile
						? seniorGuidance
						: easyGuidance
					: "",
			);
			setText(
				scenario,
				profile && count.validity.valid
					? `Övningsscenario: ${"regulationPeriods" in profile ? profile.title : basketballProfileView(profile).title} · ${rosterSize()} spelare`
					: "Välj en stödd profil och ett giltigt antal spelare.",
			);
		};
		document.addEventListener(
			"click",
			(event) => {
				const target = event.target;
				if (
					!practice.active &&
					target instanceof Element &&
					target.closest(
						"#recovery-actions button, #history-open, #history-delete-all",
					)
				) {
					ordinaryStorageTouched = true;
					updateInvitation();
				}
			},
			true,
		);
		form.addEventListener("input", updateInvitation);
		form.addEventListener("change", updateInvitation);
		form.addEventListener("click", updateInvitation);
		form.addEventListener("submit", updateInvitation);
		updateInvitation();
		enter.addEventListener("click", () => {
			const profile = practiceProfile();
			if (!profile || practice.active) return;
			practice.active = true;
			enter.hidden = true;
			marker.hidden = false;
			if (practiceNotice) practiceNotice.hidden = false;
			exit.hidden = false;
			buttons.hidden = false;
			labelMode.disabled = true;
			recoveryStatus.hidden = true;
			recoveryActions.hidden = true;
			recoveryActions.closest("section")?.setAttribute("hidden", "");
			history.enablePractice?.();
			if (!("regulationPeriods" in profile))
				controller = {
					kind: "legacy",
					actual: newController(rosterSize(), profile),
				};
			paintSetup();
			paintClock();
			updatePractice();
			updateInvitation();
			element("setup-title").focus();
		});
		for (const button of clockButtons)
			button.addEventListener("click", updatePractice);
	}

	paintNameInputs();
	paintSetup();
	paintClock();
	window.setInterval(() => {
		try {
			if (standard) paintStandardEstimate();
			else {
				paintClock();
				if (__BASKETBALL_PREVIEW_MOUNT__) updatePracticeControls?.();
			}
		} catch {
			showError();
		}
	}, 250);
}

mount();
