import {
	type BrowserRecoveryConfig,
	openBrowserHistory,
	openBrowserRecovery,
} from "../../shared/browserRecovery.js";
import type { RecoveryLease } from "../../shared/recoveryStorage.js";
import {
	ATTACK_ROLES,
	type AttackPlan,
	type AttackRole,
	assignRole,
	clearRole,
	createPlan,
	eligiblePlayers,
	exchangePlayers,
	isAttackRole,
	reconcilePlan,
	startingAttackPlan,
	suggestRoles,
	swapRoles,
} from "./attackingPlan.js";
import {
	AVAILABILITY_LABELS,
	AVAILABILITY_TEXT,
	ELIGIBILITY_LABELS,
} from "./availabilityMessages.js";
import { courtCoordinate, courtDisplay } from "./courtLayout.js";
import { MAX_HANDBALL_HISTORY_CHARACTERS } from "./handballStatistics.js";
import { createHandballHistoryFlow } from "./historyFlow.js";
import { summarizeHandballHistory } from "./historyView.js";
import {
	type HandballMatchIdentity,
	isHandballIdentity,
} from "./matchIdentity.js";
import {
	applyMatchPlan,
	createMatchPlanHistory,
	editMatchPlanDraft,
	type MatchPlanDraft,
	type MatchPlanHistory,
	plannedForLineup,
	restoreMatchPlanDraft,
} from "./matchPlan.js";
import {
	type Availability,
	applyHandballAction,
	assessAvailability,
	availabilityObservation,
	createHandballSession,
	type HandballAction,
	type HandballSession,
	markHandballSessionRecovered,
} from "./matchSession.js";
import {
	coachClock,
	duration,
	handballView,
	olderSubstitutionScope,
	parseOfficialTime,
	profileRuleSummary,
	teamTimeoutNote,
} from "./matchView.js";
import { createPlanningRecovery } from "./planningRecovery.js";
import {
	getHandballProfile,
	HANDBALL_PROFILES,
	type HandballProfile,
	type HandballProfileId,
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27,
	hasObservedStartingKeeper,
} from "./policy.js";
import { handballPolicyGuidance, profileAgeLabel } from "./policyGuidance.js";
import { HANDBALL_POLICY_SOURCES } from "./policySources.js";
import {
	createPracticeHistory,
	loadPracticeExamples,
	practiceTime,
} from "./practice.js";
import {
	appendHandballJournal,
	beginHandballJournal,
	type HandballJournal,
	MAX_HANDBALL_JOURNAL_ACTIONS,
} from "./recoveryJournal.js";
import {
	encodeHandballSnapshot,
	type HandballRecoverySnapshot,
	type HandballReviewSettings,
	handballSnapshotFits,
	handballSnapshotIdentity,
	MAX_HANDBALL_SNAPSHOT_BYTES,
	readHandballSnapshot,
	readPlanningHandballSnapshot,
	sameHandballRecoveryIdentity,
} from "./recoverySnapshot.js";
import {
	createReviewSchedule,
	estimateReviewCountdown,
	ignoreReview,
	type ReviewReminder,
	type ReviewSchedule,
	reviewReminder,
} from "./reviewReminder.js";
import { appendRosterName, rosterNames } from "./rosterLabels.js";

import { TACTICAL_TEXT, tacticalReport } from "./tacticalMessages.js";
import {
	commitTacticalRevision,
	newTacticalHistory,
	reverseTacticalRevision,
	type TacticalHistory,
} from "./tacticalRevisions.js";

function attackingPlanControls(
	element: <T extends HTMLElement>(id: string) => T,
	getState: () => HandballSession,
	canEdit: () => boolean,
	label: (id: number) => string,
	placementsChanged: () => void,
	getActionIndex: () => number | undefined,
	fits: (plan: AttackPlan, history: TacticalHistory) => boolean,
	transaction: (
		operation: Parameters<
			ReturnType<typeof createPlanningRecovery>["stageTactical"]
		>[0],
		target?: AttackPlan,
	) => boolean,
) {
	let plan = createPlan(false);
	let history: TacticalHistory | undefined = newTacticalHistory("complete");
	let legacy = false;
	let damagedField: { tacticalHistory?: unknown } = {};
	const reverse = element<HTMLButtonElement>("tactical-reverse");
	const restart = element<HTMLButtonElement>("tactical-restart");
	reverse.textContent = TACTICAL_TEXT.reverse;
	restart.textContent = TACTICAL_TEXT.restart;
	const title = document.createElement("h3");
	title.id = "tactical-title";
	title.textContent = TACTICAL_TEXT.title;
	element("tactical-title").replaceWith(title);
	element("tactical-count-label").textContent = TACTICAL_TEXT.count;
	element("tactical-explanation").textContent = TACTICAL_TEXT.explanation;
	function canRecord() {
		return canEdit() && history !== undefined && getActionIndex() !== undefined;
	}
	function accept(next: AttackPlan, success: string): boolean {
		if (transaction("tactical-edit", next)) return true;
		const actionIndex = getActionIndex();
		if (!history || actionIndex === undefined || !canEdit()) return false;
		const result = commitTacticalRevision(
			history,
			plan,
			getState(),
			actionIndex,
			{ base: plan, prior: history.revisions.length, actionIndex, next },
		);
		if (result.kind === "accepted" && !fits(result.plan, result.history)) {
			message.textContent = TACTICAL_TEXT.storageFull;
			return false;
		}
		if (result.kind === "accepted") {
			history = result.history;
			plan = result.plan;
			legacy = false;
		}
		message.textContent =
			result.kind === "full"
				? TACTICAL_TEXT.full
				: result.kind === "rejected"
					? TACTICAL_TEXT.rejected
					: success;
		return result.kind === "accepted";
	}
	function reversal() {
		const actionIndex = getActionIndex();
		return history && actionIndex !== undefined && canEdit()
			? reverseTacticalRevision(history, plan, getState(), actionIndex)
			: undefined;
	}
	function renderHistory() {
		const report = tacticalReport(history, label);
		element("tactical-count").textContent = report.count;
		element("tactical-coverage").textContent = report.coverage;
		element("tactical-revisions").replaceChildren(
			...report.revisions.map((text) => {
				const li = document.createElement("li");
				li.textContent = text;
				return li;
			}),
		);
		restart.hidden = history !== undefined;
		restart.disabled = getActionIndex() === undefined;
		reverse.disabled = reversal()?.kind !== "accepted";
	}
	restart.addEventListener("click", () => {
		if (restart.disabled || history || getActionIndex() === undefined) return;
		if (transaction("tactical-restart")) return;
		const next = newTacticalHistory("unknown-prefix");
		if (!fits(plan, next)) {
			message.textContent = TACTICAL_TEXT.storageFull;
			return;
		}
		history = next;
		damagedField = {};
		legacy = false;
		message.textContent = TACTICAL_TEXT.unknown;
		placementsChanged();
	});
	reverse.addEventListener("click", () => {
		if (transaction("tactical-reverse")) return;
		const result = reversal();
		if (result?.kind !== "accepted") return;
		if (!fits(result.plan, result.history)) {
			message.textContent = TACTICAL_TEXT.storageFull;
			return;
		}
		plan = result.plan;
		history = result.history;
		legacy = false;
		message.textContent = TACTICAL_TEXT.reversed;
		placementsChanged();
	});
	let signature = "";
	const toggle = element<HTMLButtonElement>("attack-toggle");
	const panel = element("attack-plan");
	const source = document.createElement("a");
	source.id = "attack-source";
	source.href = HANDBALL_POLICY_SOURCES.attackingBackground.url;
	source.target = "_blank";
	source.rel = "noopener noreferrer";
	source.textContent = "Bakgrund till anfallsroller (IHF, ny flik)";
	element("attack-source-mount").append(source);
	const player = element<HTMLSelectElement>("attack-player");
	const role = element<HTMLSelectElement>("attack-role");
	const assign = element<HTMLButtonElement>("attack-apply");
	const clear = element<HTMLButtonElement>("attack-clear");
	const suggest = element<HTMLButtonElement>("attack-suggest");
	const swap = element<HTMLButtonElement>("attack-swap");
	const message = element("attack-message");
	const roles = Object.keys(ATTACK_ROLES).filter(isAttackRole);
	role.replaceChildren(
		new Option("Välj roll", ""),
		...roles.map((id) => new Option(ATTACK_ROLES[id].label, id)),
	);
	function allowKnownEmpty() {
		return (
			getHandballProfile(getState().profileId).kickoffGoalkeeper ===
			"explicit-empty-allowed"
		);
	}
	function render() {
		const state = getState();
		const editable = canEdit();
		const tacticalEditable = canRecord();
		const eligible = eligiblePlayers(state);
		const nextSignature = JSON.stringify([
			state.lineup,
			state.goalkeeper,
			eligible.map(label),
		]);
		if (signature !== nextSignature) {
			signature = nextSignature;
			player.replaceChildren(
				new Option("Välj spelare", ""),
				...eligible.map((id) => new Option(label(id), String(id))),
			);
			role.value = "";
			message.textContent = plan.enabled ? "Laguppställningen ändrades." : "";
		}
		toggle.textContent = plan.enabled
			? "Avaktivera och rensa anfallsplan"
			: "Aktivera anfallsplan";
		toggle.setAttribute("aria-expanded", String(plan.enabled));
		panel.hidden = !plan.enabled;
		toggle.disabled = !editable;
		player.disabled = role.disabled = !tacticalEditable;
		assign.disabled =
			!tacticalEditable || player.value === "" || role.value === "";
		clear.disabled = !tacticalEditable || player.value === "";
		const assigned = new Set(Object.values(plan.placements));
		suggest.hidden = !plan.enabled;
		suggest.disabled =
			!tacticalEditable ||
			!plan.enabled ||
			!hasObservedStartingKeeper(
				getHandballProfile(state.profileId),
				state.goalkeeper,
			) ||
			assigned.size >= roles.length ||
			eligible.every((id) => assigned.has(id));
		swap.disabled =
			!tacticalEditable ||
			!assigned.has(Number(player.value)) ||
			!isAttackRole(role.value) ||
			plan.placements[role.value] === undefined ||
			plan.placements[role.value] === Number(player.value);
		element("attack-legend").hidden = !plan.enabled;
		element("attack-roles").replaceChildren(
			...roles.map((id) => {
				const li = document.createElement("li");
				const placement = plan.placements[id];
				li.id = `court-role-${id}`;
				li.textContent = `${ATTACK_ROLES[id].label}: ${placement === undefined ? TACTICAL_TEXT.unassigned : label(placement)}`;
				return li;
			}),
		);
		const unassigned = eligible.filter((id) => !assigned.has(id));
		element("attack-unassigned").hidden = unassigned.length === 0;
		element("attack-unassigned").textContent =
			`Utan tilldelad position: ${unassigned.map(label).join(", ")}`;
		renderHistory();
		const editStatus = element("tactical-edit-status");
		editStatus.textContent =
			history === undefined
				? TACTICAL_TEXT.damaged
				: getActionIndex() === undefined && plan.enabled
					? TACTICAL_TEXT.noAnchor
					: "";
		editStatus.hidden = editStatus.textContent === "";
	}
	toggle.addEventListener("click", () => {
		if (!canEdit()) return;
		if (transaction("tactical-toggle")) return;
		plan = createPlan(!plan.enabled);
		if (
			plan.enabled &&
			hasObservedStartingKeeper(
				getHandballProfile(getState().profileId),
				getState().goalkeeper,
			)
		) {
			plan = suggestRoles(plan, getState(), allowKnownEmpty());
		}
		player.value = role.value = "";
		message.textContent = "";
		placementsChanged();
	});
	player.addEventListener("change", () => {
		message.textContent = "";
		render();
	});
	role.addEventListener("change", () => {
		message.textContent = "";
		render();
	});
	assign.addEventListener("click", () => {
		if (
			!canRecord() ||
			!plan.enabled ||
			!isAttackRole(role.value) ||
			!player.value
		)
			return;
		try {
			accept(
				assignRole(plan, getState(), Number(player.value), role.value),
				"Anfallsrollen tilldelad.",
			);
		} catch {
			message.textContent =
				"Rollen är upptagen eller spelaren är inte tillgänglig. Rensa en upptagen roll först.";
		}
		placementsChanged();
	});
	suggest.addEventListener("click", () => {
		if (!canRecord() || !plan.enabled || suggest.disabled) return;
		accept(
			suggestRoles(plan, getState(), allowKnownEmpty()),
			"Föreslagna anfallsroller. Ändra dem vid behov.",
		);
		placementsChanged();
	});
	swap.addEventListener("click", () => {
		if (!canRecord() || swap.disabled || !isAttackRole(role.value)) return;
		accept(
			swapRoles(plan, getState(), Number(player.value), role.value),
			"Anfallsrollerna byttes.",
		);
		placementsChanged();
	});
	clear.addEventListener("click", () => {
		if (!canRecord() || !plan.enabled || !player.value) return;
		accept(
			clearRole(plan, Number(player.value)),
			"Spelarens anfallsroll rensad.",
		);
		placementsChanged();
	});
	return {
		getPlan: () => plan,
		projectDraft(value: AttackPlan) {
			plan = value;
		},
		restore(
			value: typeof plan,
			restored: TacticalHistory | undefined,
			field?: { tacticalHistory?: unknown },
			resetContext = true,
		) {
			plan = value;
			history = restored;
			legacy = field === undefined;
			damagedField = field ?? {};
			if (resetContext) signature = "";
		},
		auditDamaged: () => history === undefined,
		recoveryAudit(): { tacticalHistory?: unknown } | undefined {
			return legacy
				? undefined
				: history
					? { tacticalHistory: history }
					: damagedField;
		},
		discardHistory() {
			history = newTacticalHistory("unknown-prefix");
			legacy = false;
			damagedField = {};
		},
		render,
		layout() {
			return courtDisplay(getState(), plan);
		},
		reconcile(previous?: HandballSession) {
			plan = reconcilePlan(plan, getState(), previous, allowKnownEmpty());
		},
		handleExchange(first: number, second: number): boolean {
			if (!canRecord()) return false;
			const next = exchangePlayers(plan, getState(), first, second);
			if (next === plan) return false;
			accept(next, "Anfallsrollerna byttes.");
			return true;
		},
		canMove(playerId: number) {
			return (
				canRecord() &&
				plan.enabled &&
				eligiblePlayers(getState()).includes(playerId)
			);
		},
		move(playerId: number, target: AttackRole) {
			if (
				!canRecord() ||
				!plan.enabled ||
				!eligiblePlayers(getState()).includes(playerId) ||
				plan.placements[target] !== undefined
			)
				return false;
			return accept(
				assignRole(plan, getState(), playerId, target),
				"Anfallsrollen tilldelad.",
			);
		},
		reset() {
			plan = createPlan(false);
			history = newTacticalHistory("complete");
			legacy = false;
			damagedField = {};
			signature = "";
			player.value = role.value = "";
			message.textContent = "";
		},
	};
}

declare const __HANDBALL_PREVIEW_MOUNT__: string;
declare const __HANDBALL_VERSION__: string;
type Practice = {
	active: boolean;
	history: ReturnType<typeof createPracticeHistory>;
};

function mountHandballHistory(
	config: Omit<BrowserRecoveryConfig, "maxCharacters">,
	practice: Practice | null,
	current: () => {
		session: HandballSession;
		identity: HandballMatchIdentity;
	} | null,
	openData: () => void,
) {
	const flow = createHandballHistoryFlow({
		open: () =>
			__HANDBALL_PREVIEW_MOUNT__ && practice?.active
				? practice.history.open()
				: openBrowserHistory(
						{ ...config, maxCharacters: MAX_HANDBALL_HISTORY_CHARACTERS },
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
	let profileId: HandballProfileId | undefined;
	let notice = "";
	let draftIdentity: HandballMatchIdentity | undefined;
	const title = (id: HandballProfileId) => {
		const { district, ageClass, season } = getHandballProfile(id).applicability;
		return `${district} ${ageClass} · ${season}`;
	};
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
			"Öppna historik och välj lag, säsong och profil under Data.";
		element("stat-controls").hidden = !scope;
		const summary = element("summary");
		summary.replaceChildren();
		if (!scope) return;
		const records = flow.records(scope, {
			from: from.value,
			to: to.value,
		});
		const line = (value: string) => {
			const p = document.createElement("p");
			p.textContent = value;
			summary.append(p);
		};
		if (!records) {
			line("Kontrollera datumintervallet.");
			return;
		}
		if (records.length === 0) {
			line("Inga matcher i valt datumintervall.");
			return;
		}
		const { observed, partial, unmeasured } = summarizeHandballHistory(records);
		const profile = getHandballProfile(scope.profileId);
		const senior = profile.substitutions === "exit-order";
		line(`${observed?.matches ?? 0} matcher helt observerade`);
		line(`${partial?.matches ?? 0} matcher med delvis observerad speltid`);
		line(`${unmeasured} matcher utan uppmätt speltid`);
		const section = (label: string, value: NonNullable<typeof observed>) => {
			const heading = document.createElement("h3");
			heading.textContent = label;
			summary.append(heading);
			line(`Registrerad matchtid: ${duration(value.measuredSeconds)}`);
			line(
				`Speltillfällen: ${value.appearancesWithPlayingTime} av ${value.rosterAppearances} uttagningar (inte unika spelare)`,
			);
			line(
				`Speltid: ${duration(value.playedSeconds)} · ${AVAILABILITY_TEXT.nonplaying}: ${duration(value.restSeconds)} (tillgänglighet ej bedömd)`,
			);
			line(
				`Målvaktstid: ${duration(value.goalkeeperSeconds)} · Okänd målvaktstid: ${duration(value.unknownGoalkeeperSeconds)}`,
			);
			line(
				senior
					? `Observerad utträdesordning stämmer: ${value.matched}`
					: `Byten enligt regel: ${value.matched} · Officiella undantag: ${value.exceptions}`,
			);
			line(
				`${senior ? "Avvikelser (utträdesordning)" : "Avvikelser"}: ${value.deviations} · Ej bedömda byten: ${value.unassessed}`,
			);
			if (profile.educationTimeout !== "none") {
				line(
					`Registrerade utbildningstimeouter: ${value.educationTimeouts} · Observerade avsteg: ${value.educationDepartures}`,
				);
			}
		};
		if (observed) section("Helt observerade matcher", observed);
		if (partial)
			section("Ofullständiga observationer – endast registrerad tid", partial);
		if (!observed && !partial) line("Inga uppmätta värden.");
		if (profile.teamTimeout !== null) line(teamTimeoutNote(profile));
	}
	function paintSave() {
		const { scope } = selected();
		const match = current();
		if (draftIdentity !== match?.identity) {
			draftIdentity = match?.identity;
			date.value = "";
			coverage.value = "";
		}
		const observedAllowed =
			match?.session.phase === "complete" &&
			match.session.participationQuality === "measured";
		const observedOption = coverage.querySelector<HTMLOptionElement>(
			'option[value="observed"]',
		);
		if (observedOption) observedOption.disabled = !observedAllowed;
		if (!observedAllowed && coverage.value === "observed") coverage.value = "";
		const eligible = Boolean(
			scope &&
				match &&
				(match.session.phase === "complete" ||
					match.session.phase === "incomplete") &&
				match.session.profileId === scope.profileId &&
				match.identity.version === 2 &&
				isHandballIdentity(match.identity.matchId),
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
		const available = HANDBALL_PROFILES.filter(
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
			for (const [position, match] of activeProfile.records.entries()) {
				const row = document.createElement("li");
				row.textContent = `Match ${position + 1} · ${match.playedOn} · ${match.coverage === "observed" ? "Med mätdata" : "Ofullständig"}`;
				const remove = document.createElement("button");
				remove.type = "button";
				remove.textContent = `Radera match ${position + 1}`;
				remove.addEventListener("click", () => {
					if (window.confirm(`Radera match ${position + 1} från historiken?`)) {
						report(
							flow.edit({
								kind: "delete-match",
								scope,
								matchId: match.facts.matchId,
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
		const next = HANDBALL_PROFILES.filter(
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
					match.session,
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
	if (__HANDBALL_PREVIEW_MOUNT__ && practice) {
		function exampleButton() {
			const control = document.createElement("button");
			control.type = "button";
			control.textContent = "Ladda fiktiva exempelmatcher";
			return control;
		}
		const examples = exampleButton();
		examples.hidden = true;
		const coverageNote = document.createElement("p");
		coverageNote.textContent = `${title(HF_SYD_U11_2026_27.id)}: 3 fiktiva matcher: 2 helt observerade och 1 ofullständig.`;
		coverageNote.hidden = true;
		button("open").before(coverageNote, examples);
		const statsExamples = exampleButton();
		const statsNote = document.createElement("p");
		statsNote.textContent = coverageNote.textContent;
		const statsActions = document.createElement("div");
		statsActions.hidden = true;
		const data = document.createElement("button");
		data.type = "button";
		data.textContent = "Öppna Data";
		data.addEventListener("click", openData);
		const statsStatus = document.createElement("p");
		statsStatus.setAttribute("role", "status");
		statsStatus.tabIndex = -1;
		statsStatus.hidden = true;
		const statContext = element("stat-context");
		statContext.tabIndex = -1;
		const controls = document.createElement("div");
		controls.className = "actions";
		controls.append(statsExamples, data);
		statsActions.append(statsNote, controls, statsStatus);
		statContext.after(statsActions);
		async function loadExamples(target: HTMLButtonElement) {
			if (!practice?.active || examples.disabled) return;
			examples.disabled = statsExamples.disabled = true;
			await flow.open();
			const scope = loadPracticeExamples(flow, () => crypto.randomUUID());
			if (scope) {
				({ teamId, seasonId, profileId } = scope);
				from.value = to.value = "";
				statsExamples.hidden = statsNote.hidden = true;
				notice = "Fiktiva exempelmatcher har laddats.";
			} else
				notice = "Exemplen kunde inte laddas. Ladda om sidan för nytt försök.";
			refresh();
			if (target === statsExamples) {
				if (scope) statContext.focus();
				else {
					statsStatus.hidden = false;
					statsStatus.textContent = notice;
					statsStatus.focus();
				}
			} else status.focus();
		}
		examples.addEventListener("click", () => void loadExamples(examples));
		statsExamples.addEventListener(
			"click",
			() => void loadExamples(statsExamples),
		);
		return {
			refresh,
			enablePractice: () => {
				examples.hidden = false;
				coverageNote.hidden = false;
				statsActions.hidden = false;
				button("open").textContent = "Öppna fiktiv historik";
			},
		};
	}
	return { refresh, enablePractice: undefined };
}

function mount() {
	const practice: Practice | null =
		__HANDBALL_PREVIEW_MOUNT__ &&
		(window.location.origin === "https://aydabd.github.io" ||
			window.location.origin === "http://localhost:4175") &&
		(window.location.pathname === __HANDBALL_PREVIEW_MOUNT__ ||
			window.location.pathname === `${__HANDBALL_PREVIEW_MOUNT__}index.html`)
			? { active: false, history: createPracticeHistory() }
			: null;
	let practiceNotice: HTMLElement | undefined;
	let paintPractice = () => {};

	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing handball element: ${id}`);
		return node;
	}
	const tabs = [
		"start",
		"report",
		"statistics",
		"data",
		"rules",
		"about",
	] as const;
	function clearEventAnnouncement() {
		const announcement = element("last-event-announcement");
		if (announcement.textContent) announcement.textContent = "";
	}
	function focusVisible(target: HTMLElement) {
		const rect = target.getBoundingClientRect();
		const visible =
			rect.top >= 0 &&
			rect.left >= 0 &&
			rect.bottom <= window.innerHeight &&
			rect.right <= window.innerWidth &&
			target.contains(
				document.elementFromPoint(
					rect.x + rect.width / 2,
					rect.y + rect.height / 2,
				),
			);
		if (!visible) target.scrollIntoView({ block: "center", inline: "nearest" });
		target.focus({ preventScroll: true });
	}
	function selectView(
		view: (typeof tabs)[number] | "match",
		focus: "tab" | "heading" = "tab",
	) {
		const workspace = element("coach-workspace");
		const coachView = view === "start" || view === "match";
		const wasVisible = !workspace.hidden;
		const selectedView = coachView ? "start" : view;
		workspace.hidden = !coachView;
		for (const name of tabs) {
			const selected = name === selectedView;
			const tab = element<HTMLButtonElement>(`${name}-tab`);
			tab.setAttribute("aria-selected", String(selected));
			tab.tabIndex = selected ? 0 : -1;
			if (name !== "start") element(`${name}-panel`).hidden = !selected;
		}
		if (__HANDBALL_PREVIEW_MOUNT__ && practice?.active && practiceNotice)
			(coachView ? workspace : element(`${view}-panel`)).prepend(
				practiceNotice,
			);
		if (!coachView) {
			clearEventAnnouncement();
			estimateSyncedAt = undefined;
			clearReviewPulse();
		}
		renderEstimate();
		if (view === "statistics" || view === "data") history.refresh();
		refreshWorkspace();
		if (coachView && confirmed && focus === "heading") {
			if (!wasVisible || state.phase === "ready")
				workspace.scrollIntoView({ block: "start" });
			const target = element(
				state.recoveryPending ? "recovery-half" : "lineup-title",
			);
			focusVisible(target);
			return;
		}
		if (!coachView || !wasVisible) window.scrollTo(0, 0);
		const heading = view === "report" ? "report-view-title" : `${view}-title`;
		element(focus === "tab" ? `${selectedView}-tab` : heading).focus({
			preventScroll: true,
		});
	}

	for (const [index, name] of tabs.entries()) {
		const tab = element<HTMLButtonElement>(`${name}-tab`);
		tab.addEventListener("click", () => selectView(name));
		tab.addEventListener("keydown", (event) => {
			const next =
				event.key === "Home"
					? tabs[0]
					: event.key === "End"
						? tabs[tabs.length - 1]
						: event.key === "ArrowLeft"
							? tabs[(index + tabs.length - 1) % tabs.length]
							: event.key === "ArrowRight"
								? tabs[(index + 1) % tabs.length]
								: undefined;
			if (next === undefined) return;
			event.preventDefault();
			selectView(next);
		});
	}
	const count = element<HTMLInputElement>("count");
	const rosterMode = element<HTMLSelectElement>("roster-mode");
	const nameFieldset = element<HTMLFieldSetElement>("roster-names");
	const newName = element<HTMLInputElement>("new-name");
	const addName = element<HTMLButtonElement>("add-name");
	const nameFields = element("name-fields");
	const confirm = element<HTMLButtonElement>("confirm-roster");
	const minus = element<HTMLButtonElement>("count-minus");
	const plus = element<HTMLButtonElement>("count-plus");
	let names: readonly string[] = [];
	let draft: string[] = [];
	let confirmed = false;
	const nameById = new Map<number, string>();
	const label = (id: number) => {
		const name = nameById.get(id);
		return name === undefined ? `Spelare ${id}` : `Spelare ${id} · ${name}`;
	};
	const named = () => rosterMode.value === "named";
	const rosterSize = () => (named() ? draft.length : count.valueAsNumber);
	function showRosterError(message = "") {
		const error = element("roster-error");
		error.textContent = message;
		error.hidden = !message;
		if (message) error.focus();
	}
	function renderNameFields() {
		nameFields.replaceChildren(
			...draft.map((name, index) => {
				const row = document.createElement("div");
				row.className = "name-row";
				const caption = document.createElement("label");
				const input = document.createElement("input");
				input.id = `roster-name-${index + 1}`;
				caption.htmlFor = input.id;
				caption.textContent = String(index + 1);
				input.setAttribute("aria-label", `Namn för spelare ${index + 1}`);
				input.type = "text";
				input.autocomplete = "off";
				input.spellcheck = false;
				input.setAttribute("autocorrect", "off");
				input.autocapitalize = "none";
				input.required = true;
				input.maxLength = 40;
				input.value = name;
				input.addEventListener("input", () => {
					draft[index] = input.value;
					showRosterError();
					render();
				});
				const remove = document.createElement("button");
				remove.type = "button";
				remove.className = "remove-player";
				remove.textContent = "×";
				remove.setAttribute("aria-label", `Ta bort spelare ${index + 1}`);
				remove.addEventListener("click", () => {
					if (state.phase !== "ready" || !named()) return;
					draft.splice(index, 1);
					renderNameFields();
					showRosterError();
					render();
					if (index < draft.length) element(`roster-name-${index + 1}`).focus();
					else newName.focus();
				});
				row.append(caption, input, remove);
				return row;
			}),
		);
	}
	function proposedNames() {
		if (__HANDBALL_PREVIEW_MOUNT__ && practice?.active) return [];
		return rosterNames(rosterMode.value, rosterSize(), draft);
	}
	function namesPending() {
		try {
			return (
				(named() && newName.value !== "") ||
				JSON.stringify(proposedNames()) !== JSON.stringify(names)
			);
		} catch {
			return true;
		}
	}
	const profileChoice = element<HTMLSelectElement>("match-profile");
	const official = element<HTMLInputElement>("official-time");
	const keeper = element<HTMLSelectElement>("keeper");
	const possession = element<HTMLSelectElement>("possession");
	const exitOrder = element<HTMLSelectElement>("exit-order");
	const exception = element<HTMLSelectElement>("exception");
	const setup = element<HTMLFieldSetElement>("setup");
	const error = element("error");
	const start = element<HTMLButtonElement>("start");
	const clockReport = element<HTMLButtonElement>("clock-report");
	const remove = element<HTMLButtonElement>("remove");
	const cancelSelection = element<HTMLButtonElement>("cancel-selection");
	const controls = {
		observe: element<HTMLButtonElement>("observe"),
		stop: element<HTMLButtonElement>("stop"),
		resume: element<HTMLButtonElement>("resume"),
		education: element<HTMLButtonElement>("education"),
		correct: element<HTMLButtonElement>("correct"),
		end: element<HTMLButtonElement>("end"),
		abandon: element<HTMLButtonElement>("abandon"),
	};
	const noProfile = new Option("Välj matchprofil", "");
	noProfile.disabled = true;
	profileChoice.replaceChildren(
		noProfile,
		...HANDBALL_PROFILES.map(
			(profile) => new Option(profileAgeLabel(profile), profile.id),
		),
	);
	profileChoice.value = "";
	function setRosterBounds(profile: HandballProfile) {
		count.min = String(profile.minStartingPlayers);
		count.max = String(profile.maxRoster);
	}

	function newSession(size: number, profileId: HandballProfileId) {
		const profile = getHandballProfile(profileId);
		if (
			!Number.isInteger(size) ||
			size < profile.minStartingPlayers ||
			size > profile.maxRoster
		)
			throw new Error("Invalid roster size");
		return createHandballSession(
			Array.from({ length: size }, (_, i) => i + 1),
			[],
			"unknown",
			profileId,
		);
	}
	let state = newSession(HF_SYD_U11_2026_27.onCourt * 2, HF_SYD_U11_2026_27.id);
	function sourceLink(url: string, label: string) {
		const link = document.createElement("a");
		link.href = url;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		link.textContent = `${label} (ny flik)`;
		return link;
	}
	function paragraph(text: string) {
		const node = document.createElement("p");
		node.textContent = text;
		return node;
	}
	function heading(text: string) {
		const node = document.createElement("h4");
		node.textContent = text;
		return node;
	}
	let renderedGuidance: string | undefined;
	function renderPolicyGuidance() {
		const selected = profileChoice.value || undefined;
		const active = confirmed ? state.profileId : undefined;
		const key = `${selected ?? ""}|${active ?? ""}`;
		if (renderedGuidance === key) return;
		const guidance = handballPolicyGuidance(selected, active);
		renderedGuidance = key;
		const profiles = guidance.profiles;
		element("profile-guidance").hidden = profiles.length === 0;
		for (const id of ["start-guidance", "rules-profiles"]) {
			const target = element(id);
			target.replaceChildren();
			if (profiles.length === 0) {
				target.append(
					paragraph(
						"Välj matchprofil under Planera för att se regler och rekommendationer.",
					),
				);
			}
			for (const { title, rules, recommendation, sources } of profiles) {
				const section = document.createElement("section");
				const list = document.createElement("ul");
				for (const rule of rules) {
					const item = document.createElement("li");
					item.textContent = rule.text;
					list.append(item);
				}
				const citations = document.createElement("p");
				citations.className = "source-links";
				for (const source of sources)
					citations.append(
						sourceLink(
							source.url,
							`${source.publisher} · ${source.title} · ${source.section} · Kontrollerad ${source.checkedAt}`,
						),
					);
				section.append(
					heading(title),
					paragraph("Tävlingsregler"),
					list,
					paragraph(`Rekommendation för åldersgruppen: ${recommendation.text}`),
					citations,
				);
				target.append(section);
			}
		}
	}
	const generalGuidance = handballPolicyGuidance(undefined, undefined);
	element("rules-purpose").textContent = generalGuidance.purpose;
	element("rules-measurement").replaceChildren(
		...generalGuidance.measurement.map(paragraph),
	);
	for (const {
		source,
		kind,
		title,
		summary,
		limitations,
		scope,
		section,
		editionLabel,
	} of generalGuidance.general) {
		element("rules-general").append(
			heading(title),
			paragraph(
				`${scope} · ${kind === "recommendation" ? "Rekommendation" : kind === "research" ? "Forskning (kvalitativ studie)" : "Bakgrund"}`,
			),
			paragraph(`${summary} ${limitations}`),
			sourceLink(
				source.url,
				`${source.publisher}${section ? ` · ${section}` : ""} · ${editionLabel} · Kontrollerad ${source.checkedAt}`,
			),
		);
	}
	const supported = HANDBALL_PROFILES.map(
		({ applicability }) => applicability.ageClass,
	).join(", ");
	element("product-support").textContent =
		`Stöder ${supported} i HF Syds seriespel på fullstor plan. Andra tävlingar och åldrar stöds inte.`;
	element("product-version").textContent = `Version ${__HANDBALL_VERSION__}`;
	let journal: HandballJournal | undefined;
	let identity: HandballMatchIdentity = { version: 1 };
	const storageConfig = {
		productionOrigin: "https://aydabd.github.io",
		mount: "/match-planner",
		sport: "handball" as const,
		development: { origin: "http://localhost:4175", mount: "/" },
	};
	const history = mountHandballHistory(
		storageConfig,
		practice,
		() => (confirmed ? { session: state, identity } : null),
		() => selectView("data", "heading"),
	);
	let lease: RecoveryLease | undefined;
	let saving = false;
	let opening = false;
	let generation = 0;
	let recoveryInterruption: string | undefined;
	let savedOnPageHide: { failure: string | undefined } | undefined;
	let recovered: ReturnType<typeof readHandballSnapshot> | undefined;
	let recoveredRaw: string | undefined;
	let recoveredPlanning: PlanningRecord | undefined;
	let lastSavedRaw: string | undefined;
	type PlanningRecovery = ReturnType<typeof createPlanningRecovery>;
	type PlanningRecord = Extract<
		ReturnType<typeof readPlanningHandballSnapshot>,
		{ currentAttack: unknown }
	>;
	let planningRecovery: PlanningRecovery | undefined;
	let planningRecord: PlanningRecord | undefined;
	let legacyPlanning:
		| { history: MatchPlanHistory; attack: AttackPlan }
		| undefined;
	let matchDraft: MatchPlanDraft | undefined;
	let matchDraftIntent:
		| ReturnType<PlanningRecovery["captureIntent"]>
		| undefined;
	let draftAttack: AttackPlan = createPlan(false);
	let planningPending = false;
	const recoveryLocation = {
		...storageConfig,
		origin: window.location.origin,
		pathname: window.location.pathname,
	};
	function planningReady() {
		return state.phase === "ready" && matchDraft !== undefined;
	}
	function currentPlanHistory() {
		return planningRecord?.planning.status === "valid"
			? planningRecord.planning.history
			: legacyPlanning?.history;
	}
	function restorePlanningDraft() {
		const history = currentPlanHistory();
		matchDraft =
			history && state.phase === "ready"
				? restoreMatchPlanDraft(history)
				: undefined;
		matchDraftIntent = matchDraft && planningRecovery?.captureIntent();
		draftAttack =
			planningRecord?.currentAttack.status === "valid"
				? planningRecord.currentAttack.plan
				: legacyPlanning && matchDraft
					? reconcilePlan(legacyPlanning.attack, matchDraft, state)
					: createPlan(false);
	}
	function draftIsDirty() {
		const history = currentPlanHistory();
		if (!matchDraft || !history) return false;
		const baseline =
			planningRecord?.currentAttack.status === "valid"
				? planningRecord.currentAttack.plan
				: reconcilePlan(
						legacyPlanning?.attack ?? createPlan(false),
						restoreMatchPlanDraft(history),
						state,
					);
		return (
			JSON.stringify(matchDraft) !==
				JSON.stringify(restoreMatchPlanDraft(history)) ||
			JSON.stringify(draftAttack) !== JSON.stringify(baseline)
		);
	}
	function allowDraftReset() {
		return (
			!draftIsDirty() ||
			window.confirm(
				"Avbryt ej tillämpade planändringar innan sparningen ändras?",
			)
		);
	}
	function isPlanApplied() {
		if (
			!matchDraft ||
			planningRecord?.planning.status !== "valid" ||
			planningRecord.currentAttack.status !== "valid"
		)
			return false;
		const revisions = planningRecord.planning.history.revisions;
		const last = revisions[revisions.length - 1];
		return (
			last !== undefined &&
			last.scope.rosterRevision === matchDraft.scope.rosterRevision &&
			applyMatchPlan(
				planningRecord.planning.history,
				matchDraft.scope.matchId,
				state,
				matchDraft,
			).kind === "unchanged" &&
			JSON.stringify(draftAttack) ===
				JSON.stringify(planningRecord.currentAttack.plan)
		);
	}
	function publishPlanning(record: PlanningRecord) {
		const newMatch =
			planningRecord?.snapshot.journal.matchId !==
			record.snapshot.journal.matchId;
		planningRecord = record;
		legacyPlanning = undefined;
		state = record.session;
		identity = { version: 2, matchId: record.snapshot.journal.matchId };
		journal = undefined;
		attack.restore(
			record.currentAttack.status === "valid"
				? record.currentAttack.plan
				: createPlan(false),
			record.tactical.status === "valid" ? record.tactical.history : undefined,
			{},
			newMatch,
		);
	}
	async function commitPlanning(
		result: ReturnType<PlanningRecovery["stagePlan"]>,
	): Promise<boolean> {
		const owner = planningRecovery;
		if (!owner || planningPending) return false;
		if (result.kind === "unchanged") return true;
		planningPending = true;
		const currentGeneration = generation;
		try {
			const committed =
				result.kind === "staged" ? await owner.commit(result.stage) : result;
			if (owner !== planningRecovery || currentGeneration !== generation)
				return false;
			if (
				(committed.kind === "written" || committed.kind === "local-only") &&
				committed.recovery.status === "valid" &&
				"currentAttack" in committed.recovery &&
				committed.recovery.snapshot.version === 5
			) {
				publishPlanning(committed.recovery);
				if (committed.kind === "written") {
					lastSavedRaw = committed.raw;
					recoveryMessage("Match sparad på enheten.");
				}
				return true;
			}
			if (committed.kind === "actual-incomplete") {
				const previous = state;
				state = committed.session;
				attack.reconcile(previous);
				if (
					committed.reason === "unavailable" ||
					committed.reason === "released"
				)
					releaseRecovery();
				recoveryInterruption = `Matchdata är ofullständig (${committed.reason}). Tidigare sparad data kan vara inaktuell.${saving ? "" : " Lokal sparning är pausad."}`;
				recoveryMessage(recoveryInterruption);
				return true;
			}
			if (
				saving &&
				(committed.kind === "unavailable" || committed.kind === "released")
			) {
				releaseRecovery();
				recoveryInterruption = `Sparning är pausad (${committed.kind}). Tidigare sparad data kan vara inaktuell.`;
				recoveryMessage(recoveryInterruption);
			}
			showError(`Ändringen kunde inte tillämpas (${committed.kind}).`);
			return false;
		} finally {
			if (owner === planningRecovery) planningPending = false;
		}
	}
	async function seedPlanning(next: HandballSession, matchId: string) {
		const owner = createPlanningRecovery(
			{ matchId, profileId: next.profileId },
			{ kind: "disabled", raw: null, location: recoveryLocation },
		);
		const staged = owner.stageSeed(next);
		if (staged.kind !== "staged") return undefined;
		const result = await owner.commit(staged.stage);
		return result.kind === "local-only" &&
			result.recovery.status === "valid" &&
			"currentAttack" in result.recovery &&
			result.recovery.snapshot.version === 5
			? { owner, record: result.recovery }
			: undefined;
	}
	function recordAction(action: Parameters<typeof appendHandballJournal>[1]) {
		if (!journal) return;
		if (journal.actions.length >= MAX_HANDBALL_JOURNAL_ACTIONS)
			journal = undefined;
		else journal = appendHandballJournal(journal, action);
	}
	function recoveryMessage(message: string, focus = false) {
		const status = element("recovery-status");
		status.textContent =
			!saving && recoveryInterruption && message !== recoveryInterruption
				? `${message} ${recoveryInterruption}`
				: message;
		element("recovery-match-status").textContent = saving
			? message
			: (recoveryInterruption ?? "");
		if (focus && !element("start-panel").hidden) status.focus();
	}
	function recoveryButtons() {
		const open = element<HTMLButtonElement>("recovery-open");
		open.hidden = lease !== undefined;
		open.disabled = opening;
		element<HTMLButtonElement>("recovery-enable").hidden =
			!lease ||
			saving ||
			recovered !== undefined ||
			recoveredPlanning !== undefined;
		element<HTMLButtonElement>("recovery-enable").disabled =
			!confirmed || (!journal && !planningRecord) || planningPending;
		element<HTMLButtonElement>("recovery-resume").hidden =
			(recovered?.status !== "valid" && !recoveredPlanning) ||
			saving ||
			planningPending;
		element<HTMLButtonElement>("recovery-discard").hidden =
			!lease ||
			(!saving && recovered === undefined && recoveredPlanning === undefined) ||
			planningPending;
		element<HTMLButtonElement>("recovery-close").hidden = !lease;
		element<HTMLButtonElement>("recovery-close").disabled = planningPending;
	}
	function recoverySnapshot(
		plan: AttackPlan,
		audit: { tacticalHistory?: unknown } | undefined,
		candidateJournal = journal,
	): HandballRecoverySnapshot {
		if (!candidateJournal || !confirmed) throw new Error("Unrecorded session");
		return {
			...(audit === undefined ? identity : { version: 3 as const, identity }),
			confirmed: true,
			journal: candidateJournal,
			attackPlan: plan,
			review: {
				enabled: reviewEnabled,
				intervalMinutes: reviewSchedule
					? reviewSchedule.intervalSeconds / 60
					: null,
				estimateEnabled,
			},
			...audit,
		};
	}
	function saveRecovery(focus = false) {
		if (planningRecovery || !saving || !lease) return;
		try {
			const snapshot = recoverySnapshot(
				attack.getPlan(),
				attack.recoveryAudit(),
			);
			if (
				attack.auditDamaged() &&
				!handballSnapshotFits(JSON.stringify(snapshot))
			) {
				const failure = TACTICAL_TEXT.auditCapacityBlocked;
				recoveryMessage(failure, focus);
				return failure;
			}
			const raw = encodeHandballSnapshot(snapshot, state);
			const result = lease.write(raw);
			if (result.kind === "written") {
				lastSavedRaw = raw;
				recoveryMessage("Match sparad på enheten.", focus);
				return undefined;
			}
			const failure = `Matchen kunde inte sparas (${result.kind}). Tidigare data kan vara inaktuell.`;
			if (result.kind === "unavailable") pauseRecovery(failure, focus);
			else recoveryMessage(failure, focus);
			return failure;
		} catch {
			const failure =
				"Matchen kunde inte sparas. Tidigare data kan vara inaktuell.";
			recoveryMessage(failure, focus);
			return failure;
		}
	}
	function pauseRecovery(failure: string, focus = false) {
		releaseRecovery();
		recoveryInterruption = `${failure} Lokal sparning är pausad. Öppna sparningen på nytt under Planera.`;
		recoveryMessage(recoveryInterruption, focus);
	}
	function releaseRecovery() {
		generation++;
		opening = false;
		const previous = lease;
		lease = undefined;
		saving = false;
		recovered = undefined;
		recoveredPlanning = undefined;
		recoveredRaw = undefined;
		if (previous) void previous.release();
		recoveryButtons();
	}
	element("recovery-open").addEventListener("click", async () => {
		if (
			(__HANDBALL_PREVIEW_MOUNT__ && practice?.active) ||
			opening ||
			lease ||
			planningPending
		)
			return;
		opening = true;
		const token = ++generation;
		recoveryButtons();
		const opened = await openBrowserRecovery(
			{
				...storageConfig,
				maxCharacters: MAX_HANDBALL_SNAPSHOT_BYTES,
			},
			window,
		);
		if (token !== generation) {
			if (opened.kind === "ready") void opened.release();
			return;
		}
		opening = false;
		if (opened.kind !== "ready") {
			recoveryMessage(
				`Lokal sparning är inte tillgänglig (${opened.kind}).`,
				true,
			);
			recoveryButtons();
			return;
		}
		lease = opened;
		const record = lease.read();
		if (record.kind === "record") {
			const decoded = readPlanningHandballSnapshot(record.raw);
			if (
				decoded.status === "valid" &&
				"currentAttack" in decoded &&
				decoded.snapshot.version === 5
			) {
				recoveredPlanning = decoded;
				recovered = undefined;
			} else {
				const legacy = readHandballSnapshot(record.raw);
				recovered =
					legacy.status === "unsupported" && decoded.status === "invalid"
						? decoded
						: legacy;
			}
			recoveredRaw =
				recoveredPlanning || recovered?.status === "valid"
					? record.raw
					: undefined;
			recoveryMessage(
				recoveredPlanning || recovered?.status === "valid"
					? "En sparad match finns. Om du återupptar den ersätts matchen som visas nu. Återuppta eller radera den sparade matchen."
					: `Sparad match kan inte läsas (${recovered?.status ?? "invalid"}). Radera den för att börja om.`,
				true,
			);
		} else if (record.kind === "empty")
			recoveryMessage(
				"Ingen sparad match. Aktivera sparning efter att laget skapats.",
				true,
			);
		else if (record.kind === "oversized") {
			recovered = { status: "invalid" };
			recoveryMessage(
				"Sparad match är för stor. Radera den för att börja om.",
				true,
			);
		} else {
			recoveryMessage("Lokal sparning kunde inte läsas.", true);
			releaseRecovery();
		}
		recoveryButtons();
	});
	element("recovery-enable").addEventListener("click", async () => {
		if (
			!lease ||
			saving ||
			recovered ||
			recoveredPlanning ||
			!confirmed ||
			planningPending
		)
			return;
		if (planningRecovery) {
			if (!allowDraftReset() || legacyPlanning) return;
			const owner = planningRecovery;
			planningPending = true;
			const currentGeneration = generation;
			try {
				const result = await owner.enableSaving(lease, recoveryLocation);
				if (owner !== planningRecovery || generation !== currentGeneration)
					return;
				if (result.kind === "written") {
					lastSavedRaw = result.raw;
					saving = true;
					recoveryInterruption = undefined;
					restorePlanningDraft();
					outgoing = availabilitySelected = undefined;
					clearObservationInputs();
					recoveryMessage("Match sparad på enheten.", true);
				} else {
					releaseRecovery();
					recoveryMessage(`Matchen kunde inte sparas (${result.kind}).`, true);
				}
			} finally {
				planningPending = false;
				render();
			}
			return;
		}
		if (!journal) return;
		saving = true;
		recoveryInterruption = undefined;
		saveRecovery(true);
		recoveryButtons();
	});
	element("recovery-discard").addEventListener("click", async () => {
		if (!lease || planningPending) return;
		if (planningRecovery && saving) {
			const owner = planningRecovery;
			const staged = owner.stageDelete();
			if (staged.kind !== "staged") {
				recoveryMessage("Kunde inte radera sparad match.", true);
				return;
			}
			planningPending = true;
			try {
				const result = await owner.commit(staged.stage);
				if (owner !== planningRecovery) return;
				if (result.kind !== "deleted") {
					if (result.kind === "unavailable" || result.kind === "released") {
						releaseRecovery();
						recoveryInterruption =
							"Lokal sparning är pausad. Öppna sparningen på nytt.";
					}
					recoveryMessage(
						`Kunde inte radera sparad match (${result.kind}).`,
						true,
					);
					return;
				}
				lastSavedRaw = undefined;
				await owner.disableSaving();
				attack.discardHistory();
				planningRecord = undefined;
				legacyPlanning = undefined;
				matchDraft = undefined;
				if (state.phase === "ready") {
					planningRecovery = undefined;
					confirmed = false;
					journal = undefined;
				}
				recoveryInterruption =
					"Sparad match raderad. Skapa ett nytt lag för fortsatt planering.";
				releaseRecovery();
				recoveryMessage(recoveryInterruption, true);
			} finally {
				planningPending = false;
				render();
			}
			return;
		}
		if (recoveredPlanning && recoveredRaw) {
			const sameMatch =
				identity.version === 2 &&
				identity.matchId === recoveredPlanning.snapshot.journal.matchId;
			const scoped = createPlanningRecovery(
				{
					matchId: recoveredPlanning.snapshot.journal.matchId,
					profileId: recoveredPlanning.session.profileId,
				},
				{
					kind: "leased",
					lease,
					location: recoveryLocation,
					raw: recoveredRaw,
				},
			);
			const staged = scoped.stageDelete();
			if (staged.kind !== "staged") {
				recoveryMessage("Kunde inte radera sparad match.", true);
				return;
			}
			planningPending = true;
			try {
				const result = await scoped.commit(staged.stage);
				if (result.kind !== "deleted") {
					recoveryMessage(
						`Kunde inte radera sparad match (${result.kind}).`,
						true,
					);
					return;
				}
				if (sameMatch && planningRecovery) {
					const local = planningRecovery.stageDelete();
					if (local.kind === "staged")
						await planningRecovery.commit(local.stage);
					attack.discardHistory();
					planningRecord = undefined;
					legacyPlanning = undefined;
					matchDraft = undefined;
					lastSavedRaw = undefined;
					if (state.phase === "ready") {
						planningRecovery = undefined;
						confirmed = false;
						journal = undefined;
					}
				}
				recoveredPlanning = undefined;
				recoveredRaw = undefined;
				recoveryMessage(
					"Sparad match raderad. Lokal sparning är avstängd.",
					true,
				);
			} finally {
				planningPending = false;
				render();
			}
			return;
		}
		const result = lease.remove();
		if (result.kind !== "deleted") {
			const failure = `Kunde inte radera sparad match (${result.kind}).`;
			if (result.kind === "unavailable") pauseRecovery(failure, true);
			else recoveryMessage(failure, true);
			return;
		}
		if (
			saving ||
			(confirmed &&
				recovered?.status === "valid" &&
				(sameHandballRecoveryIdentity(identity, recovered.snapshot) ||
					(recoveredRaw !== undefined && recoveredRaw === lastSavedRaw)))
		) {
			attack.discardHistory();
			lastSavedRaw = undefined;
		}
		saving = false;
		recovered = undefined;
		recoveredRaw = undefined;
		recoveryInterruption = undefined;
		render();
		recoveryMessage("Sparad match raderad. Lokal sparning är avstängd.", true);
		recoveryButtons();
	});
	element("recovery-close").addEventListener("click", async () => {
		if (planningPending) return;
		if (planningRecovery && saving) {
			if (!allowDraftReset()) return;
			planningPending = true;
			try {
				const result = await planningRecovery.disableSaving();
				if (result.kind !== "disabled") {
					recoveryMessage("Sparning kunde inte stängas av.", true);
					return;
				}
				restorePlanningDraft();
				outgoing = availabilitySelected = undefined;
				clearObservationInputs();
			} finally {
				planningPending = false;
			}
		}
		releaseRecovery();
		recoveryInterruption = undefined;
		render();
		recoveryMessage(
			"Lokal sparning avstängd. En tidigare sparad match kan finnas kvar.",
			true,
		);
	});
	element("recovery-resume").addEventListener("click", async () => {
		if (!lease || saving || planningPending || !recoveredRaw) return;
		const observed = lease.read();
		if (observed.kind !== "record" || observed.raw !== recoveredRaw) {
			releaseRecovery();
			recoveryMessage(
				"Sparad match har ändrats eller kunde inte läsas. Öppna sparningen på nytt.",
				true,
			);
			return;
		}
		if (recoveredPlanning) {
			const record = recoveredPlanning;
			planningRecovery = createPlanningRecovery(
				{
					matchId: record.snapshot.journal.matchId,
					profileId: record.session.profileId,
				},
				{
					kind: "leased",
					lease,
					location: recoveryLocation,
					raw: recoveredRaw,
				},
			);
			publishPlanning(record);
			lastSavedRaw = recoveredRaw;
			saving = true;
			recoveryInterruption = undefined;
			let recoveryMarkerFailed = false;
			if (markHandballSessionRecovered(state) !== state)
				recoveryMarkerFailed = !(await commitPlanning(
					planningRecovery.stageObserved(
						{ type: "mark-recovered" },
						planningRecovery.captureIntent(),
					),
				));
			if (recoveryMarkerFailed) {
				state = markHandballSessionRecovered(state);
				releaseRecovery();
				recoveryInterruption =
					"Kunde inte bekräfta återupptagning. Anslut sparningen på nytt.";
			}
			restorePlanningDraft();
			finishResume(
				record.snapshot.review,
				!recoveryInterruption && !recoveryMarkerFailed,
			);
			return;
		}
		if (recovered?.status !== "valid") return;
		planningRecovery = undefined;
		planningRecord = undefined;
		legacyPlanning = undefined;
		matchDraft = undefined;
		const { snapshot, session } = recovered;
		state = markHandballSessionRecovered(session);
		journal = snapshot.journal;
		identity = handballSnapshotIdentity(snapshot);
		lastSavedRaw = recoveredRaw;
		recoveredRaw = undefined;
		if (state !== session) recordAction({ type: "mark-recovered" });
		if ("tactical" in recovered) {
			attack.restore(
				snapshot.attackPlan,
				recovered.tactical.status === "valid"
					? recovered.tactical.history
					: undefined,
				snapshot.version === 3 && "tacticalHistory" in snapshot
					? { tacticalHistory: snapshot.tacticalHistory }
					: {},
			);
		} else
			attack.restore(snapshot.attackPlan, newTacticalHistory("unknown-prefix"));
		if (
			session.phase === "ready" &&
			identity.version === 2 &&
			identity.matchId &&
			lastSavedRaw &&
			(!("tactical" in recovered) || recovered.tactical.status === "valid")
		) {
			planningRecovery = createPlanningRecovery(
				{ matchId: identity.matchId, profileId: session.profileId },
				{
					kind: "leased",
					lease,
					location: recoveryLocation,
					raw: lastSavedRaw,
				},
			);
			legacyPlanning = {
				history: createMatchPlanHistory(identity.matchId, session),
				attack: snapshot.attackPlan,
			};
			restorePlanningDraft();
		}
		finishResume(snapshot.review);
	});
	function finishResume(review: HandballReviewSettings, complete = true) {
		profileChoice.value = state.profileId;
		setRosterBounds(getHandballProfile(state.profileId));
		count.value = String(state.players.length);
		confirmed = true;
		rosterMode.value = "numbered";
		names = [];
		nameById.clear();
		draft = [];
		newName.value = "";
		renderNameFields();

		availabilitySelected = undefined;

		outgoing = undefined;
		coachSyncedAt = estimateSyncedAt = undefined;
		official.value = duration(state.elapsedSeconds);
		reviewProfile = undefined;
		renderReview(currentView());
		reviewEnabled = review.enabled;
		reviewSchedule =
			review.intervalMinutes === null
				? undefined
				: createReviewSchedule(state, review.intervalMinutes);
		reviewInterval.value =
			review.intervalMinutes === null ? "" : String(review.intervalMinutes);
		estimateEnabled = review.estimateEnabled;
		recovered = undefined;
		recoveredPlanning = undefined;
		recoveredRaw = undefined;
		saving = lease !== undefined;
		if (complete) recoveryInterruption = undefined;
		render();
		if (!complete && recoveryInterruption)
			recoveryMessage(recoveryInterruption);
		saveRecovery();
		selectView(state.phase === "ready" ? "start" : "match", "heading");
	}
	let pageHideDetach: ReturnType<PlanningRecovery["disableSaving"]> | undefined;
	window.addEventListener("pagehide", () => {
		clearEventAnnouncement();
		savedOnPageHide =
			saving && lease
				? { failure: planningRecovery ? recoveryInterruption : saveRecovery() }
				: undefined;
		if (planningRecovery && saving) {
			generation++;
			pageHideDetach = planningRecovery.disableSaving();
			lease = undefined;
			saving = false;
		} else releaseRecovery();
	});
	window.addEventListener("pageshow", async (event) => {
		if (!event.persisted) return;
		const detached = await pageHideDetach;
		pageHideDetach = undefined;
		if (detached && detached.kind !== "disabled") {
			recoveryInterruption =
				"Sparningen kunde inte stängas. Öppna sparningen på nytt.";
			if (state.phase !== "ready") state = markHandballSessionRecovered(state);
			recoveryMessage(recoveryInterruption);
			render();
			return;
		}
		if (detached && matchDraft) {
			if (draftIsDirty()) matchDraftIntent = undefined;
			else restorePlanningDraft();
		}
		coachSyncedAt = estimateSyncedAt = undefined;
		if (savedOnPageHide) {
			const next = markHandballSessionRecovered(state);
			if (next !== state) {
				if (planningRecovery)
					await commitPlanning(
						planningRecovery.stageObserved(
							{ type: "mark-recovered" },
							planningRecovery.captureIntent(),
						),
					);
				else {
					state = next;
					recordAction({ type: "mark-recovered" });
				}
			}
			const status =
				"Lokal sparning är pausad efter återgång. Anslut sparning på nytt under Planera.";
			recoveryInterruption = savedOnPageHide.failure
				? `${savedOnPageHide.failure} ${status}`
				: status;
			savedOnPageHide = undefined;
			recoveryMessage(recoveryInterruption);
		}
		render();
	});
	function currentView() {
		const view = handballView(
			state,
			!confirmed || namesPending() ? Number.NaN : rosterSize(),
			profileChoice.value,
		);
		if (
			planningPending ||
			(confirmed && state.phase === "ready" && !planningReady())
		)
			return { ...view, canEdit: false, canStart: false };
		return view;
	}

	const attack = attackingPlanControls(
		element,
		() =>
			planningReady() && matchDraft
				? {
						...state,
						lineup: matchDraft.lineup,
						goalkeeper: matchDraft.goalkeeper,
					}
				: state,
		() => !planningPending && currentView().canEdit,
		label,
		() => {
			render();
			saveRecovery();
		},
		() =>
			planningRecord
				? planningRecord.snapshot.journal.legacy.actions.length +
					planningRecord.snapshot.journal.actions.length
				: journal?.actions.length,
		(plan, history) =>
			journal !== undefined &&
			confirmed &&
			handballSnapshotFits(
				JSON.stringify(recoverySnapshot(plan, { tacticalHistory: history })),
			),
		(operation, target) => {
			if (!planningRecovery) return false;
			if (planningPending) return true;
			if (planningReady() && matchDraft) {
				if (operation === "tactical-edit" && target) {
					element("attack-message").textContent =
						JSON.stringify(target) === JSON.stringify(draftAttack)
							? "Positionen är oförändrad."
							: "Planändring väntar på tillämpning.";
					draftAttack = target;
				} else if (operation === "tactical-toggle") {
					draftAttack = createPlan(!draftAttack.enabled);
					if (draftAttack.enabled)
						draftAttack = suggestRoles(
							draftAttack,
							matchDraft,
							getHandballProfile(state.profileId).kickoffGoalkeeper ===
								"explicit-empty-allowed",
						);
				} else if (operation === "tactical-reverse" && !isPlanApplied()) {
					showError("Tillämpa eller avbryt ändringar först.");
					return true;
				} else {
					void commitPlanning(
						planningRecovery.stageTactical(
							operation,
							target,
							planningRecovery.captureIntent(),
						),
					).then((ok) => {
						if (ok) restorePlanningDraft();
						render();
					});
					return true;
				}
				render();
				return true;
			}
			const stage = planningRecovery.stageTactical(
				operation,
				target,
				planningRecovery.captureIntent(),
			);
			if (operation === "tactical-edit")
				element("attack-message").textContent = "";
			void commitPlanning(stage).then((ok) => {
				render();
				if (ok && operation === "tactical-edit")
					element("attack-message").textContent =
						stage.kind === "unchanged"
							? "Positionen är oförändrad."
							: "Positionsvalet är registrerat.";
			});
			return true;
		},
	);

	let coachSyncedAt: number | undefined;
	let coachTimer: number | undefined;
	function renderCoachClock() {
		const estimate = coachClock(state, coachSyncedAt, performance.now());
		const clock = element("coach-elapsed");
		if (clock.textContent !== estimate.elapsed)
			clock.textContent = estimate.elapsed;
		const note = element("coach-clock-note");
		const message =
			estimate.status === "sync"
				? "Synka med tidtagaren."
				: estimate.status === "boundary"
					? "Kontrollera slutsignalen."
					: "";
		if (note.textContent !== message) note.textContent = message;
		note.hidden = message === "";
		if (estimate.status === "running" && !document.hidden) {
			if (coachTimer === undefined)
				coachTimer = window.setInterval(renderCoachClock, 1000);
		} else {
			if (coachTimer !== undefined) window.clearInterval(coachTimer);
			coachTimer = undefined;
		}
	}
	const reviewCard = element("review-reminder");
	const reviewMotion = window.matchMedia(
		"(prefers-reduced-motion: no-preference)",
	);
	function clearReviewPulse() {
		delete reviewCard.dataset.reviewPulse;
	}
	reviewCard.addEventListener("animationend", (event) => {
		if (
			event.target === reviewCard &&
			event.animationName === reviewCard.dataset.reviewPulse
		)
			clearReviewPulse();
	});
	reviewMotion.addEventListener("change", () => {
		if (!reviewMotion.matches) clearReviewPulse();
	});
	const reviewToggle = element<HTMLButtonElement>("review-toggle");
	const reviewInterval = element<HTMLSelectElement>("review-interval");
	const reviewApply = element<HTMLButtonElement>("review-apply");
	const reviewIgnore = element<HTMLButtonElement>("review-ignore");
	const estimateToggle = element<HTMLButtonElement>("review-estimate-toggle");
	const estimateClock = element("estimate-clock");
	const estimateWarning = element("estimate-warning");
	let estimateEnabled = false;
	let estimateSyncedAt: number | undefined;
	let estimateTimer: number | undefined;
	let estimateDecision: ReviewReminder = { status: "off" };
	function stopEstimateTimer() {
		if (estimateTimer !== undefined) window.clearInterval(estimateTimer);
		estimateTimer = undefined;
	}
	function renderEstimate() {
		estimateToggle.setAttribute("aria-pressed", String(estimateEnabled));
		element("review-estimate-panel").hidden = !estimateEnabled;
		if (
			!estimateEnabled ||
			document.hidden ||
			element("coach-workspace").hidden
		) {
			estimateSyncedAt = undefined;
			stopEstimateTimer();
			return;
		}
		const estimate = estimateReviewCountdown(
			estimateDecision,
			reviewSchedule,
			estimateSyncedAt,
			performance.now(),
		);
		estimateWarning.hidden = estimate.status !== "check-official";
		estimateClock.dataset.estimateState = estimate.status;
		estimateClock.hidden = estimate.status === "check-official";
		if (estimate.status === "countdown") {
			const message = `≈ ${duration(estimate.remainingSeconds)} till kontroll (uppskattat)`;
			if (estimateClock.textContent !== message)
				estimateClock.textContent = message;
			if (estimateTimer === undefined)
				estimateTimer = window.setInterval(renderEstimate, 1000);
			return;
		}
		stopEstimateTimer();
		if (estimate.status === "inactive") {
			estimateSyncedAt = undefined;
			estimateClock.textContent = "Uppskattningen är pausad.";
		} else if (estimate.status === "resync") {
			estimateSyncedAt = undefined;
			estimateClock.textContent =
				"Registrera officiell tid för uppskattad nedräkning.";
		}
	}
	let reviewEnabled = false;
	let reviewSchedule: ReviewSchedule | undefined;
	let reviewProfile: HandballProfileId | undefined;
	function reviewTimeMatches() {
		return (
			parseOfficialTime(official.value, state.profileId) ===
			state.elapsedSeconds
		);
	}
	function renderReview(view: ReturnType<typeof handballView>) {
		if (reviewProfile !== state.profileId) {
			reviewProfile = state.profileId;
			const minutes = getHandballProfile(state.profileId).periodSeconds / 60;
			reviewInterval.replaceChildren(
				new Option("Välj intervall", ""),
				...Array.from({ length: minutes }, (_, index) => {
					const value = String(index + 1);
					return new Option(value, value);
				}),
			);
			reviewSchedule = undefined;
			reviewEnabled = false;
			estimateEnabled = false;
			estimateSyncedAt = undefined;
		}
		reviewToggle.disabled = !view.canEdit;
		reviewToggle.textContent = reviewEnabled
			? "Avaktivera bytespåminnelser"
			: "Aktivera bytespåminnelser";
		reviewToggle.setAttribute("aria-expanded", String(reviewEnabled));
		element("review-panel").hidden = !reviewEnabled;
		reviewInterval.disabled = !view.canEdit;
		const decision = reviewReminder(state, reviewSchedule);
		estimateDecision = decision;
		estimateToggle.hidden = reviewSchedule === undefined;
		estimateToggle.disabled = !view.canEdit || reviewSchedule === undefined;
		renderEstimate();
		const active = decision.status === "soon" || decision.status === "due";
		if (reviewCard.dataset.reviewState !== decision.status) {
			reviewCard.dataset.reviewState = decision.status;
			clearReviewPulse();
			if (
				active &&
				reviewMotion.matches &&
				!document.hidden &&
				!element("coach-workspace").hidden
			)
				reviewCard.dataset.reviewPulse =
					decision.status === "soon"
						? "review-prepare-pulse"
						: "review-due-pulse";
		}
		const countdown = element("review-countdown");
		const remaining =
			decision.status === "waiting" || active
				? duration(decision.remainingSeconds)
				: "";
		countdown.hidden = remaining === "";
		const timer = element("review-time");
		if (timer.textContent !== remaining) timer.textContent = remaining;
		element("review-proposal").hidden = !active;
		reviewApply.disabled = reviewIgnore.disabled =
			!active || !view.canEdit || !reviewTimeMatches();
		let message: string;
		if (decision.status === "waiting") {
			message = "Nästa byteskontroll";
		} else if (active) {
			message =
				decision.status === "due"
					? "Dags att kontrollera byte"
					: "Förbered byte";
			const outgoingName = label(decision.outgoing);
			const incomingName = label(decision.incoming);
			const outgoingNode = element("review-outgoing");
			const incomingNode = element("review-incoming");
			if (outgoingNode.textContent !== outgoingName)
				outgoingNode.textContent = outgoingName;
			if (incomingNode.textContent !== incomingName)
				incomingNode.textContent = incomingName;
		} else {
			const messages = {
				off: "Välj kontrollintervall.",
				inactive: "Ingen aktiv halvlek.",
				partial: "Ingen rekommendation: delvis mätt tid.",
				paused: "Påminnelsen pausad under stopp.",
				"no-keeper":
					getHandballProfile(state.profileId).substitutions === "exit-order"
						? "Ingen rekommendation: bekräfta målvakt eller tomt mål."
						: "Ingen rekommendation: välj målvakt.",
				"no-bench": "Ingen rekommendation: inga spelare utanför plan.",
				"no-eligible-bench": AVAILABILITY_TEXT.noEligible,
				"lineup-conflict": AVAILABILITY_TEXT.conflictLineup,
				"lineup-unknown": AVAILABILITY_TEXT.unknownLineup,
				"lineup-reduced": AVAILABILITY_TEXT.reducedLineup,
				"no-outfield": "Ingen rekommendation: inga utespelare på plan.",
				"no-time": "Ingen ny kontroll före halvlekens slut.",
			};
			message = messages[decision.status];
		}
		const status = element("review-message");
		const visibleMessage =
			active && !reviewTimeMatches()
				? `${message}. Registrera aktuell officiell tid före val.`
				: message;
		if (status.textContent !== visibleMessage)
			status.textContent = visibleMessage;
		const announcement = element("review-announcement");
		const announced = !reviewEnabled
			? ""
			: active
				? `${message}. Ut: ${label(decision.outgoing)}. In: ${label(decision.incoming)}.`
				: decision.status === "waiting"
					? "Bytespåminnelse aktiverad."
					: message;
		if (announcement.textContent !== announced)
			announcement.textContent = announced;
		if (__HANDBALL_PREVIEW_MOUNT__) paintPractice();
	}
	const availabilityButtons = {
		available: element<HTMLButtonElement>("availability-available"),
		expected: element<HTMLButtonElement>("availability-expected"),
		unavailable: element<HTMLButtonElement>("availability-unavailable"),
	};
	for (const to of ["available", "expected", "unavailable"] as const)
		availabilityButtons[to].textContent = AVAILABILITY_LABELS[to];
	element("availability-nonplaying-label").textContent =
		AVAILABILITY_TEXT.nonplaying;
	const availabilityBulk = element<HTMLButtonElement>("availability-bulk");
	const availabilityShortcut = element<HTMLButtonElement>(
		"availability-shortcut",
	);
	const availabilityPanel = element("availability-panel");
	const availabilityEntry = element<HTMLButtonElement>("availability-entry");
	let availabilitySelected: number | undefined;
	function selectedEntry() {
		if (state.phase === "ready" || !currentView().canEdit) return;
		const participant = state.players.find(
			(p) => p.id === availabilitySelected,
		);
		if (!participant || state.lineup.includes(participant.id)) return;
		if (outgoing !== undefined && !state.lineup.includes(outgoing)) return;
		if (
			outgoing === undefined &&
			state.lineup.length >= getHandballProfile(state.profileId).onCourt
		)
			return;
		return participant;
	}
	function renderAvailability(view: ReturnType<typeof handballView>) {
		const ready = state.phase === "ready";
		availabilityPanel.hidden =
			!confirmed || !view.canEdit || availabilitySelected === undefined;
		element("context-placeholder").hidden = !availabilityPanel.hidden;
		element("availability-ready-title").hidden = !ready;
		element("availability-live-title").hidden = ready;
		const entrant = selectedEntry();
		availabilityEntry.hidden = entrant === undefined;
		availabilityEntry.disabled = availabilityEntry.hidden;
		availabilityEntry.textContent =
			entrant?.availability === "available"
				? AVAILABILITY_TEXT.entry
				: AVAILABILITY_TEXT.deviationEntry;
		availabilityShortcut.hidden =
			!confirmed ||
			!view.canEdit ||
			(state.phase !== "active-half" && state.phase !== "half-pause");
		availabilityShortcut.disabled = availabilityShortcut.hidden;
		const oncourt = state.players
			.filter(
				(p) =>
					state.lineup.includes(p.id) &&
					(p.availability !== "available" || state.recoveryPending),
			)
			.map(
				(p) =>
					`${label(p.id)}: ${AVAILABILITY_LABELS[state.recoveryPending ? "unknown" : p.availability]}`,
			)
			.join(" · ");
		const oncourtStatus = element("availability-oncourt");
		if (oncourtStatus.textContent !== oncourt)
			oncourtStatus.textContent = oncourt;
		const player = state.players.find((p) => p.id === availabilitySelected);
		for (const to of ["available", "expected", "unavailable"] as const) {
			const button = availabilityButtons[to];
			button.hidden = to === "expected" && state.phase !== "ready";
			button.disabled =
				planningPending ||
				!view.canEdit ||
				!confirmed ||
				player === undefined ||
				player.availability === to;
		}
		availabilityBulk.hidden = state.phase !== "ready";
		availabilityBulk.disabled =
			!view.canEdit ||
			!confirmed ||
			!state.players.some((p) => p.availability === "unknown");
		const availabilityCurrent = element("availability-current");
		const message = player
			? `${label(player.id)}: ${AVAILABILITY_LABELS[state.recoveryPending ? "unknown" : player.availability]}`
			: "";
		if (availabilityCurrent.textContent !== message)
			availabilityCurrent.textContent = message;
	}
	function focusFirstAvailabilityAction() {
		const target = availabilityPanel.querySelector<HTMLButtonElement>(
			".actions button:not(:disabled):not([hidden])",
		);
		if (target) focusVisible(target);
	}
	function registerAvailability(
		ids: readonly number[],
		from: Availability,
		to: Exclude<Availability, "unknown">,
	) {
		if (
			!currentView().canEdit ||
			!ids.length ||
			from === to ||
			(to === "expected" && state.phase !== "ready")
		)
			return;
		if (
			ids.some(
				(id) =>
					!state.players.some((p) => p.id === id && p.availability === from),
			)
		)
			return;
		const elapsedSeconds = observedTime();
		if (elapsedSeconds === undefined) return;
		const remove =
			to !== "available" && ids.some((id) => state.lineup.includes(id));
		const running = state.phase === "active-half" && state.clock === "running";
		if (
			(running || remove) &&
			!window.confirm(
				[
					running
						? `${AVAILABILITY_TEXT.confirmTime}: ${duration(elapsedSeconds)}?`
						: "",
					remove ? AVAILABILITY_TEXT.removal : "",
				]
					.filter(Boolean)
					.join(" "),
			)
		)
			return;
		apply(
			availabilityObservation(state, ids, from, to, elapsedSeconds, remove),
			(state.phase !== "ready" || planningReady()) && ids.length === 1
				? ids[0]
				: undefined,
		);
	}
	availabilityShortcut.addEventListener("click", () => {
		if (!currentView().canEdit) return;
		if (outgoing !== undefined || availabilitySelected !== undefined) {
			outgoing = undefined;
			availabilitySelected = undefined;
			clearObservationInputs();
			render();
		}
		const target =
			document.querySelector<HTMLButtonElement>(
				"#bench button:not(:disabled)",
			) ??
			document.querySelector<HTMLButtonElement>(
				"#waiting button:not(:disabled)",
			) ??
			document.querySelector<HTMLButtonElement>(
				"#on-court button[data-player-id]:not(:disabled)",
			);
		target?.focus();
	});
	availabilityEntry.addEventListener("click", () => {
		const entrant = selectedEntry();
		if (!entrant) return;
		updateLineup(
			[...state.lineup.filter((id) => id !== outgoing), entrant.id],
			state.goalkeeper,
			entrant.id,
		);
	});
	for (const to of ["available", "expected", "unavailable"] as const)
		availabilityButtons[to].addEventListener("click", () => {
			const player = state.players.find((p) => p.id === availabilitySelected);
			if (player) registerAvailability([player.id], player.availability, to);
		});
	availabilityBulk.addEventListener("click", () => {
		if (state.phase !== "ready") return;
		registerAvailability(
			state.players
				.filter((p) => p.availability === "unknown")
				.map((p) => p.id),
			"unknown",
			"available",
		);
	});
	let outgoing: number | undefined;
	function clearObservationInputs() {
		for (const select of [possession, exitOrder, exception])
			select.value = "unknown";
	}
	function showError(message = "", invalidOfficialTime = false) {
		if (invalidOfficialTime) official.setAttribute("aria-invalid", "true");
		else official.removeAttribute("aria-invalid");
		official.setAttribute(
			"aria-describedby",
			invalidOfficialTime ? "clock-note error" : "clock-note",
		);
		error.textContent = message;
		error.hidden = !message;
		if (message) error.focus();
	}
	function renderControls(
		view: ReturnType<typeof handballView>,
		profile: HandballProfile,
	) {
		start.textContent = view.startLabel;
		start.disabled = !view.canStart;
		start.hidden = view.primaryClockAction !== "start";
		clockReport.hidden = view.primaryClockAction !== "report";
		clockReport.disabled = clockReport.hidden;
		element("official-controls").hidden = !view.canObserve;
		setup.disabled = !view.canSetup;
		official.disabled = !view.canObserve;
		controls.observe.disabled = !view.canStop;
		controls.stop.disabled = !view.canStop;
		controls.resume.disabled = !view.canResume;
		controls.education.disabled = !view.canEducation;
		controls.education.hidden = profile.educationTimeout === "none";
		controls.correct.disabled = !view.canObserve;
		controls.end.disabled = !view.canObserve;
		controls.abandon.disabled = !view.canAbandon;
		for (const control of [
			controls.observe,
			controls.stop,
			controls.resume,
			controls.end,
		]) {
			control.hidden = control.disabled;
		}
		element("clock-options").hidden = !view.canAbandon;
		remove.disabled =
			!view.canEdit ||
			outgoing === undefined ||
			outgoing !== availabilitySelected;
		cancelSelection.disabled =
			!view.canEdit ||
			(outgoing === undefined && availabilitySelected === undefined);
		cancelSelection.hidden = cancelSelection.disabled;
		const liveContext = availabilitySelected !== undefined;
		if (
			liveContext &&
			cancelSelection.parentElement !== availabilityEntry.parentElement
		)
			availabilityEntry.after(cancelSelection);
		else if (
			!liveContext &&
			cancelSelection.parentElement === availabilityEntry.parentElement
		)
			element("board-selection-actions").append(cancelSelection);
		keeper.disabled = !view.canEdit;
		const senior = profile.substitutions === "exit-order";
		exitOrder.disabled = !view.canObserve;
		for (const select of [possession, exception]) {
			select.disabled = !view.canObserve || senior;
			if (senior) select.value = "unknown";
			element(`${select.id}-field`).hidden = senior;
		}
		element("roster-notice").textContent = view.rosterPending
			? "Bekräfta matchprofil och antal spelare med Skapa lag under Planera."
			: view.canSetup && !view.canStart
				? `${AVAILABILITY_TEXT.prepareLineup} Välj minst ${profile.minStartingPlayers} spelare och ${profile.kickoffGoalkeeper === "explicit-empty-allowed" ? "en målvakt eller tomt mål" : "en målvakt"} för matchstart.`
				: "";
	}
	function renderSetup(view: ReturnType<typeof handballView>) {
		const chosen = profileChoice.value !== "";
		const profile = chosen
			? getHandballProfile(profileChoice.value)
			: getHandballProfile(state.profileId);
		const size = rosterSize();
		const validSize =
			Number.isInteger(size) &&
			size >= profile.minStartingPlayers &&
			size <= profile.maxRoster;
		element("draft-format").textContent = chosen
			? `${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter`
			: "";
		element("draft-guidance").textContent = chosen
			? profileRuleSummary(profile)
			: "Välj matchprofil innan du skapar ett lag.";
		element("roster-count").textContent = chosen
			? `${Number.isInteger(size) ? size : "—"} / ${profile.maxRoster}`
			: "—";
		element("numbered-roster").hidden = named();
		count.disabled = !chosen || named() || !view.canSetup;
		rosterMode.disabled =
			!chosen || !view.canSetup || Boolean(practice?.active);
		confirm.disabled = !chosen;
		nameFieldset.hidden = !named();
		nameFieldset.disabled = !chosen || !named();
		element("empty-roster").hidden = draft.length > 0;
		addName.disabled =
			!chosen || !view.canSetup || draft.length >= profile.maxRoster;
		minus.disabled =
			!chosen ||
			!view.canSetup ||
			!count.checkValidity() ||
			size <= profile.minStartingPlayers;
		plus.disabled =
			!chosen ||
			!view.canSetup ||
			!count.checkValidity() ||
			size >= profile.maxRoster;
		confirm.textContent = view.rosterPending ? "Skapa lag" : "Till match";
		element("setup-message").textContent = !chosen
			? "Välj matchprofil."
			: !view.canSetup
				? "Truppen är låst efter matchstart."
				: !validSize
					? `Välj ${profile.minStartingPlayers}–${profile.maxRoster} spelare.`
					: confirmed && view.rosterPending
						? "Skapa lag nollställer den tidigare laguppställningen och anfallsplanen."
						: "";
	}
	function renderLineupTime() {
		const elapsed =
			state.phase === "active-half"
				? parseOfficialTime(official.value, state.profileId)
				: state.elapsedSeconds;
		element("lineup-time").textContent =
			state.phase === "active-half"
				? elapsed === undefined
					? "Ange giltig officiell tid före lagändring."
					: `Tid för lagändring: ${duration(elapsed)}`
				: "";
	}
	function renderLastEvent(
		view: ReturnType<typeof handballView>,
		announce: boolean,
	) {
		const actual = view.latestSubstitution;
		const last = view.events.slice(-1)[0] ?? "";
		const timestamp = actual
			? `Halvlek ${actual.half} · ${actual.elapsed}`
			: "";
		const recorded = actual ? `Senaste enskilda byte · ${timestamp}` : last;
		const outgoingName = actual ? label(actual.outgoing) : "";
		const incomingName = actual ? label(actual.incoming) : "";
		const event = element("last-event");
		event.hidden = recorded === "";
		event.dataset.deviation = String(actual?.deviation === true);
		element("last-event-pair").hidden = actual === undefined;
		for (const [id, value] of [
			["last-event-summary", recorded],
			["last-event-outgoing", outgoingName],
			["last-event-incoming", incomingName],
			["last-event-assessment", actual?.assessment ?? ""],
			["last-event-eligibility", actual?.eligibility ?? ""],
		] as const) {
			const node = element(id);
			if (node.textContent !== value) node.textContent = value;
		}
		if (
			announce &&
			(!actual ||
				state.events[state.events.length - 1]?.type === "lineup" ||
				state.events[state.events.length - 1]?.type === "substitution") &&
			!document.hidden &&
			!element("coach-workspace").hidden
		) {
			element("last-event-announcement").textContent =
				actual && state.events[state.events.length - 1]?.type === "substitution"
					? `Registrerat byte. ${timestamp}. Ut: ${outgoingName}. In: ${incomingName}. ${actual.assessment}. ${actual.eligibility}.`
					: last;
		}
	}
	const plannedLabels = {
		unknown: "Okänd",
		available: "Tillgänglig",
		uncertain: "Osäker",
		"expected-later": "Kommer senare",
		"leaving-early": "Går tidigare",
		unavailable: "Ej tillgänglig",
	} as const;
	const planParticipation = element<HTMLSelectElement>("plan-participation");
	planParticipation.replaceChildren(
		...Object.entries(plannedLabels).map(
			([id, value]) => new Option(value, id),
		),
	);
	const planSelected = () => availabilitySelected;
	function editDraft(
		edit: Parameters<typeof editMatchPlanDraft>[1],
		focusId?: number,
	) {
		if (
			!matchDraft ||
			!planningReady() ||
			planningPending ||
			!currentView().canEdit
		)
			return;
		try {
			const previous = matchDraft;
			matchDraft = editMatchPlanDraft(previous, edit);
			draftAttack = reconcilePlan(
				draftAttack,
				matchDraft,
				previous,
				getHandballProfile(state.profileId).kickoffGoalkeeper ===
					"explicit-empty-allowed",
			);
			if (edit.type === "suggest") draftAttack = startingAttackPlan(matchDraft);
			showError();
			render(focusId);
		} catch {
			showError("Kontrollera planerad tillgänglighet och lediga platser.");
		}
	}
	function refreshWorkspace() {
		const board = element("lineup-title").closest<HTMLElement>(".lineup-panel");
		if (!board) throw new Error("Missing court board");
		const live = confirmed && state.phase !== "ready";
		const tab = element("start-tab");
		tab.textContent = live ? "Match" : "Planera";
		board.hidden = !confirmed;
		element("board-clock").hidden = !confirmed;
		element("match-panel").hidden = !confirmed;
		element("match-title").hidden = true;
		element("start-title").hidden = confirmed;
		element("board-review").hidden = !confirmed;
		element("coach-workspace").toggleAttribute("data-confirmed", confirmed);
		element("coach-workspace").toggleAttribute("data-live", live);
	}

	function renderPlanning() {
		const ready = state.phase === "ready" && confirmed;
		refreshWorkspace();
		element("observation-options").hidden = ready;
		element("remove").hidden =
			ready || outgoing === undefined || outgoing !== availabilitySelected;
		for (const id of ["planning-actions", "planning-confirm"])
			element(id).hidden = !ready;
		element("plan-player-context").hidden =
			!ready || planSelected() === undefined;
		if (!ready || !matchDraft) {
			const field = keeper.closest<HTMLElement>(".field");
			if (field) field.hidden = ready;
			if (ready) {
				for (const id of [
					"plan-bulk",
					"plan-suggest",
					"plan-empty-keeper",
					"plan-apply",
					"plan-cancel",
				])
					element<HTMLButtonElement>(id).disabled = true;
				start.disabled = true;
				element("planning-status").textContent =
					"Planering är inte tillgänglig för denna sparade match. Skapa ett nytt lag.";
			}
			return;
		}
		const selected = planSelected();
		if (selected !== undefined) {
			element("plan-player-name").textContent = label(selected);
			const participation = matchDraft.participation[selected];
			if (participation === undefined)
				throw new Error("Missing planned participant");
			planParticipation.value = participation;
			element<HTMLButtonElement>("plan-keeper").disabled =
				planningPending ||
				!plannedForLineup(matchDraft.participation[selected]);
			const move = element<HTMLButtonElement>("plan-move");
			move.textContent = matchDraft.lineup.includes(selected)
				? "Flytta till bänken"
				: "Placera på plan";
			move.disabled =
				planningPending ||
				!plannedForLineup(matchDraft.participation[selected]);
		}
		const applied = isPlanApplied();
		const history = currentPlanHistory();
		const valid =
			history !== undefined &&
			["accepted", "unchanged"].includes(
				applyMatchPlan(history, matchDraft.scope.matchId, state, matchDraft)
					.kind,
			);
		element("planning-status").textContent = applied
			? "Tillämpad plan"
			: "Planerad uppställning · Ej tillämpad";
		const apply = element<HTMLButtonElement>("plan-apply");
		apply.disabled =
			planningPending ||
			applied ||
			!valid ||
			!matchDraftIntent ||
			!currentView().canEdit;
		apply.textContent =
			matchDraft.prior === 0 ? "Tillämpa plan" : "Tillämpa ändringar";
		element<HTMLButtonElement>("plan-cancel").disabled =
			applied || planningPending;
		element<HTMLButtonElement>("plan-bulk").disabled =
			planningPending ||
			!matchDraft.scope.roster.some(
				(id) => matchDraft?.participation[id] === "unknown",
			);
		element<HTMLButtonElement>("plan-suggest").disabled =
			planningPending ||
			!hasObservedStartingKeeper(
				getHandballProfile(state.profileId),
				matchDraft.goalkeeper,
			);
		start.disabled = planningPending || !applied || !currentView().canEdit;
		start.hidden = false;
		if (currentView().canEdit) element("roster-notice").textContent = "";

		element("availability-ready-title").textContent =
			"Observerad tillgänglighet";

		const field = keeper.closest<HTMLElement>(".field");
		if (field) field.hidden = true;
		element<HTMLButtonElement>("plan-empty-keeper").hidden =
			getHandballProfile(state.profileId).kickoffGoalkeeper !==
			"explicit-empty-allowed";
		element<HTMLButtonElement>("plan-empty-keeper").disabled = planningPending;
		const status = element("planning-status");
		status.textContent = `${applied ? "Tillämpad plan" : "Planerad uppställning · Ej tillämpad"} · ${matchDraft.lineup.length}/${getHandballProfile(state.profileId).onCourt}`;
		const replace = element<HTMLButtonElement>("plan-replace-member");
		replace.disabled =
			planningPending || !isPlanApplied() || selected === undefined;
		element("plan-replacement-name-field").hidden = !named();
		if (legacyPlanning) {
			element<HTMLButtonElement>("availability-bulk").disabled = true;
			for (const button of Object.values(availabilityButtons))
				button.disabled = true;
			status.textContent +=
				" · Tillämpa plan innan du registrerar ny tillgänglighet";
		}
	}
	element("plan-bulk").addEventListener("click", () => {
		if (!matchDraft || planningPending || !currentView().canEdit) return;
		for (const id of matchDraft.scope.roster)
			if (matchDraft.participation[id] === "unknown")
				matchDraft = editMatchPlanDraft(matchDraft, {
					type: "participation",
					player: id,
					status: "available",
				});
		render();
	});
	planParticipation.addEventListener("change", () => {
		const player = planSelected();
		if (
			player === undefined ||
			!Object.keys(plannedLabels).includes(planParticipation.value)
		)
			return;
		editDraft(
			{
				type: "participation",
				player,
				status: planParticipation.value as keyof typeof plannedLabels,
			},
			player,
		);
	});
	element("plan-keeper").addEventListener("click", () => {
		const player = planSelected();
		if (player !== undefined) editDraft({ type: "keeper", player }, player);
	});
	element("plan-move").addEventListener("click", () => {
		const player = planSelected();
		if (player !== undefined && matchDraft)
			editDraft(
				matchDraft.lineup.includes(player)
					? { type: "lineup", outgoing: player }
					: { type: "lineup", incoming: player },
				player,
			);
	});
	element("plan-empty-keeper").addEventListener("click", () =>
		editDraft({ type: "keeper", player: "empty" }),
	);
	element("plan-suggest").addEventListener("click", () =>
		editDraft({ type: "suggest" }),
	);
	element("plan-cancel").addEventListener("click", () => {
		if (!planningPending) {
			restorePlanningDraft();
			render();
		}
	});
	element("plan-replace-member").addEventListener("click", async () => {
		const selected = planSelected();
		if (
			selected === undefined ||
			!planningRecovery ||
			planningRecord?.planning.status !== "valid" ||
			planningPending ||
			!isPlanApplied()
		)
			return;
		const history = planningRecord.planning.history;
		const incoming =
			Math.max(
				...history.initialRoster,
				...history.amendments.map((fact) => fact.incoming),
			) + 1;
		const nameField = element<HTMLInputElement>("plan-replacement-name");
		const name = nameField.value.trim();
		if (named() && (name.length === 0 || name.length > 40)) {
			showError("Ange ett namn för ersättaren (1–40 tecken).");
			return;
		}
		const token = planningRecovery.captureIntent();
		if (
			!window.confirm(
				`Ersätt ${label(selected)} med spelare ${incoming}? Planen måste tillämpas igen.`,
			)
		)
			return;
		if (
			await commitPlanning(
				planningRecovery.stageAmend(selected, incoming, token),
			)
		) {
			if (named()) {
				nameById.set(incoming, name);
				names = state.players.map(({ id }) => {
					const current = nameById.get(id);
					if (current === undefined) throw new Error("Missing name");
					return current;
				});
				draft = [...names];
				renderNameFields();
			}
			nameField.value = "";
			availabilitySelected = incoming;
			restorePlanningDraft();
			render(incoming);
		}
	});
	element("plan-apply").addEventListener("click", async () => {
		if (
			!planningRecovery ||
			!matchDraft ||
			!matchDraftIntent ||
			planningPending ||
			!currentView().canEdit
		)
			return;
		if (
			await commitPlanning(
				planningRecovery.stagePlan(matchDraft, draftAttack, matchDraftIntent),
			)
		)
			restorePlanningDraft();
		render();
	});
	function render(focusId?: number, announceEvent = false) {
		recoveryButtons();
		renderRecoverySync();
		const focused = document.activeElement;
		const view = currentView();
		const profile = getHandballProfile(state.profileId);
		const displayProfile = confirmed
			? profile
			: profileChoice.value
				? getHandballProfile(profileChoice.value)
				: undefined;
		for (const panel of ["match", "report"]) {
			element(`${panel}-panel`).toggleAttribute(
				"data-unselected",
				displayProfile === undefined,
			);
			element(`${panel}-setup-required`).hidden = displayProfile !== undefined;
		}
		element("profile-summary").hidden = displayProfile === undefined;
		if (displayProfile) {
			const { district, season, court, competition } =
				displayProfile.applicability;
			element("profile-status-label").textContent = confirmed
				? "Bekräftad matchprofil:"
				: "Vald matchprofil (ej bekräftad):";
			const courtLabels = { full: "Fullstor plan" } as const;
			const competitionLabels = { "series-play": "Seriespel" } as const;
			element("profile-title").textContent =
				`${district} ${profileAgeLabel(displayProfile)}`;
			element("profile-scope").textContent =
				`${competitionLabels[competition]} · ${courtLabels[court]} · ${season}`;
			element("format").textContent =
				`${displayProfile.onCourt} mot ${displayProfile.onCourt} · ${displayProfile.periods} × ${displayProfile.periodSeconds / 60} minuter`;
		}
		element("half").textContent = view.half;
		element("elapsed").textContent = view.elapsed;
		renderCoachClock();
		element("remaining").textContent = view.remaining;
		const progress = element<HTMLProgressElement>("clock-progress");
		progress.max = view.clockProgress.max;
		progress.value = view.clockProgress.value;
		element("status").textContent = view.status;
		element("education-tip").hidden = !view.educationDue;
		const senior = profile.substitutions === "exit-order";
		for (const id of [
			"exception-result",
			"education-result",
			"education-departure-result",
		])
			element(id).hidden = senior;
		for (const id of ["team-timeout-note", "report-team-timeout"]) {
			const note = element(id);
			note.hidden = profile.teamTimeout === null;
			note.textContent = teamTimeoutNote(profile);
		}
		element("substitution-scope").textContent = senior
			? olderSubstitutionScope
			: "Bedömningen avser observerad utträdesordning och bollinnehav, inte hela regelverket.";
		element("rule-matched-label").textContent = senior
			? "Utträdesordning stämmer"
			: "Ordning och bollinnehav stämmer";
		element("deviation-label").textContent = senior
			? "Avvikelse (utträdesordning)"
			: "Avvikelse";
		element("accepted-plan-count").textContent =
			planningRecord?.planning.status === "valid"
				? String(planningRecord.planning.history.revisions.length)
				: "—";
		element("measured").textContent = view.measured;
		element("unknown-keeper").textContent = view.unknownGoalkeeper;
		element("quality").textContent = view.reportQuality;
		element("report-phase").textContent = view.reportPhase;
		element("nominal-time").textContent = view.nominalTime;
		element("players-with-time").textContent = view.playersWithTime;
		element("spread").textContent = view.spread;
		element("substitution-count").textContent = String(view.substitutionCount);
		element("rule-matched-count").textContent = String(
			view.substitutionAssessments["rule-matched"],
		);
		element("exception-count").textContent = String(
			view.substitutionAssessments["official-exception"],
		);
		element("deviation-count").textContent = String(
			view.substitutionAssessments.deviation,
		);
		element("unassessed-count").textContent = String(
			view.substitutionAssessments.unassessed,
		);
		element("other-lineup-count").textContent = String(view.otherLineupChanges);
		element("education-count").textContent = String(view.educationTimeouts);
		element("education-departure-count").textContent = String(
			view.educationDepartureEvents,
		);
		renderLastEvent(view, announceEvent);
		const selection = element("selection");
		const selected =
			outgoing === undefined
				? ""
				: attack.canMove(outgoing)
					? `Vald: ${label(outgoing)}. Välj position på plan eller spelare utanför plan.`
					: `Ut: ${label(outgoing)}. Välj spelaren som går in.`;
		if (selection.textContent !== selected) selection.textContent = selected;
		keeper.replaceChildren(
			new Option("Okänd", "unknown"),
			new Option("Tomt mål", "empty"),
			...state.lineup.map((id) => new Option(label(id), String(id))),
		);
		keeper.value = String(state.goalkeeper);
		element("keeper-status").textContent =
			`Målvakt: ${view.goalkeeperLabel}${typeof state.goalkeeper === "number" && nameById.has(state.goalkeeper) ? ` · ${nameById.get(state.goalkeeper)}` : ""}`;
		const planned = planningReady() ? matchDraft : undefined;
		if (planned) attack.projectDraft(draftAttack);
		const displayedLineup = planned?.lineup ?? state.lineup;
		const boardLocation = planned ? "planerad uppställning" : "på plan";
		element("on-court-title").textContent = planned
			? "Planerad uppställning"
			: "På plan";
		element("keeper-status").hidden = planned !== undefined;
		element("bench-title").textContent = planned
			? "Planerad bänk"
			: "Tillgänglig bänk";
		const board = element("on-court");
		board.toggleAttribute("data-planned", planned !== undefined);
		element("participation-key").hidden = planned === undefined;
		const bench = element("bench");
		const waiting = element("waiting");
		function playerButton(id: number, onCourt: boolean) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = label(id);
			button.dataset.playerId = String(id);
			const player = state.players.find((p) => p.id === id);
			if (player) {
				const plannedStatus = matchDraft?.participation[id];
				const availability =
					planningReady() && plannedStatus !== undefined
						? plannedLabels[plannedStatus]
						: AVAILABILITY_LABELS[
								state.recoveryPending ? "unknown" : player.availability
							];
				if (onCourt) button.setAttribute("aria-description", availability);
				else {
					const badge = document.createElement("small");
					badge.textContent = availability;
					badge.className = "availability-badge";
					button.append(" ", badge);
				}
			}

			if (planned && player) {
				const plannedStatus = planned.participation[id];
				const observedStatus = state.recoveryPending
					? "unknown"
					: player.availability;
				const observedLabel = AVAILABILITY_LABELS[observedStatus];
				const plannedLabel =
					plannedStatus === undefined
						? plannedLabels.unknown
						: plannedLabels[plannedStatus];
				button.setAttribute(
					"aria-description",
					`Planerat: ${plannedLabel}. Observerat: ${observedLabel}`,
				);
				button.title = `Planerat: ${plannedLabel}. Observerat: ${observedLabel}`;
				if (onCourt) {
					const symbol = {
						unknown: "?",
						available: "✓",
						uncertain: "~",
						"expected-later": "+",
						"leaving-early": "−",
						unavailable: "×",
						expected: "+",
					} as const;
					button.dataset.participation = `P:${symbol[plannedStatus ?? "unknown"]} O:${symbol[observedStatus]}`;
				} else {
					const observed = document.createElement("small");
					observed.className = "availability-badge";
					observed.textContent = `Observerat: ${observedLabel}`;
					button.append(" ", observed);
				}
			}

			button.setAttribute(
				"aria-label",
				`${button.textContent} ${onCourt ? boardLocation : planningReady() && plannedForLineup(matchDraft?.participation[id]) ? "planerad bänk" : planned && player?.availability === "available" ? "föreslagen bänk" : "utanför plan"}`,
			);
			const ready = state.phase === "ready";
			const eligible =
				!state.recoveryPending && player?.availability === "available";
			if (onCourt)
				button.setAttribute(
					"aria-pressed",
					String(outgoing === id || availabilitySelected === id),
				);
			else {
				if (!ready || planningReady())
					button.setAttribute(
						"aria-pressed",
						String(availabilitySelected === id),
					);
				if (outgoing !== undefined && (ready || eligible))
					button.dataset.incomingChoice = "true";
			}
			button.disabled =
				planningPending ||
				!view.canEdit ||
				(!planningReady() &&
					(planned !== undefined ||
						(ready &&
							!onCourt &&
							outgoing === undefined &&
							state.lineup.length >= profile.onCourt)));
			button.addEventListener("click", (event) => {
				if (
					planningReady() &&
					matchDraft &&
					!planningPending &&
					button.isConnected
				) {
					const selected = planSelected();
					if (
						selected !== undefined &&
						selected !== id &&
						matchDraft.lineup.includes(selected) &&
						!onCourt &&
						plannedForLineup(matchDraft.participation[id])
					) {
						availabilitySelected = id;
						editDraft({ type: "lineup", outgoing: selected, incoming: id }, id);
					} else if (
						selected !== undefined &&
						selected !== id &&
						onCourt &&
						matchDraft.lineup.includes(selected)
					) {
						draftAttack = exchangePlayers(
							draftAttack,
							matchDraft,
							selected,
							id,
						);
						availabilitySelected = undefined;
						render(id);
					} else {
						availabilitySelected = selected === id ? undefined : id;
						render(id);
						if (availabilitySelected !== undefined && event.detail === 0)
							focusVisible(element("plan-participation"));
					}
					return;
				}
				if (
					!button.isConnected ||
					!currentView().canEdit ||
					state.lineup.includes(id) !== onCourt
				)
					return;
				const currentPlayer = state.players.find((p) => p.id === id);
				if (!currentPlayer) return;
				if (onCourt) {
					if (outgoing !== undefined && attack.handleExchange(outgoing, id)) {
						outgoing = undefined;
						availabilitySelected = undefined;
						render(id);
						saveRecovery();
						return;
					}
					outgoing = outgoing === id ? undefined : id;
					availabilitySelected = state.phase === "ready" ? undefined : outgoing;
					render(id);
				} else if (
					state.phase !== "ready" &&
					(outgoing === undefined || currentPlayer.availability !== "available")
				) {
					availabilitySelected = availabilitySelected === id ? undefined : id;
					render(id);
					if (availabilitySelected !== undefined && event.detail === 0)
						focusFirstAvailabilityAction();
				} else {
					const lineup = state.lineup.filter((player) => player !== outgoing);
					updateLineup([...lineup, id], state.goalkeeper, id);
				}
			});
			return button;
		}
		const layout = planned
			? courtDisplay(planned, draftAttack)
			: attack.layout();
		function place(
			marker: HTMLElement,
			position: Parameters<typeof courtCoordinate>[0],
		) {
			const { x, y } = courtCoordinate(position);
			marker.dataset.position = position;
			marker.style.setProperty("--court-x", `${x}%`);
			marker.style.setProperty("--court-y", `${y}%`);
			return marker;
		}
		element("court-players").replaceChildren(
			...layout.positioned.map(({ id, position, role }) => {
				const button = playerButton(id, true);
				if (!planned)
					button.setAttribute(
						"aria-describedby",
						position === "keeper" ? "keeper-status" : `court-role-${position}`,
					);
				const number = document.createElement("span");
				number.className = "marker-number";
				number.textContent = String(id);
				const roleBadge = document.createElement("span");
				roleBadge.className = "marker-role";
				roleBadge.textContent = role;
				// Keep text tokens separated for accessible label matching, even in a grid.
				button.replaceChildren(number, " ", roleBadge);
				const name = nameById.get(id);
				button.setAttribute(
					"aria-label",
					`Spelare ${id} ${role}${name === undefined ? "" : ` ${name}`} ${boardLocation}`,
				);
				if (name !== undefined) {
					const nameBadge = document.createElement("span");
					nameBadge.className = "marker-name";
					nameBadge.textContent = name;
					button.classList.add("named-marker");
					button.append(" ", nameBadge);
				}
				return place(button, position);
			}),
			...layout.emptyRoles.map((position) => {
				const selectedPlayer = planningReady() ? planSelected() : outgoing;
				const editable =
					(planned === undefined || planningReady()) &&
					selectedPlayer !== undefined &&
					attack.canMove(selectedPlayer);
				const marker = document.createElement(editable ? "button" : "span");
				marker.className = "empty-role";
				marker.textContent = position;
				if (marker instanceof HTMLButtonElement) {
					marker.type = "button";
					marker.setAttribute(
						"aria-label",
						`Ledig position: ${ATTACK_ROLES[position].label}`,
					);
					marker.addEventListener("click", () => {
						if (
							selectedPlayer === undefined ||
							(planningReady() ? planSelected() : outgoing) !==
								selectedPlayer ||
							!attack.move(selectedPlayer, position)
						)
							return;
						outgoing = undefined;
						availabilitySelected = undefined;
						render(selectedPlayer);
						saveRecovery();
					});
				} else marker.setAttribute("aria-hidden", "true");
				return place(marker, position);
			}),
		);
		element("unassigned-players").replaceChildren(
			...layout.unassigned.map((id) => {
				const button = playerButton(id, true);
				button.textContent = String(id);
				return button;
			}),
		);
		element("unassigned-zone").hidden = layout.unassigned.length === 0;

		const outside = (confirmed ? state.players : []).filter(
			({ id }) => !displayedLineup.includes(id),
		);
		const eligible = outside.filter((p) =>
			planningReady() && matchDraft
				? plannedForLineup(matchDraft.participation[p.id])
				: !state.recoveryPending && p.availability === "available",
		);
		const notEligible = outside.filter((p) => !eligible.includes(p));
		bench.replaceChildren(...eligible.map(({ id }) => playerButton(id, false)));
		waiting.replaceChildren(
			...notEligible.map(({ id }) => playerButton(id, false)),
		);
		element("waiting-zone").hidden = notEligible.length === 0;
		element("eligibility-assessments").textContent = Object.entries(
			view.eligibilityAssessments,
		)
			.map(
				([key, count]) =>
					`${ELIGIBILITY_LABELS[key as keyof typeof ELIGIBILITY_LABELS]}: ${count}`,
			)
			.join(" · ");
		element("participation").replaceChildren(
			...view.players.map((player) => {
				const row = document.createElement("tr");
				const name = document.createElement("th");
				name.scope = "row";
				name.textContent = label(player.id);
				row.append(
					name,
					...[
						player.played,
						`${AVAILABILITY_TEXT.bench}: ${player.eligibleBench}
${AVAILABILITY_TEXT.expected}: ${player.expected}
${AVAILABILITY_TEXT.unavailableTime}: ${player.unavailable}
${AVAILABILITY_TEXT.unknownTime}: ${player.unknownAvailability}`,
						player.goalkeeper,
					].map((text, index) => {
						const cell = document.createElement("td");
						cell.textContent = text;
						if (index === 1) cell.classList.add("availability-breakdown");
						return cell;
					}),
				);
				return row;
			}),
		);
		element("events").replaceChildren(
			...view.events.map((text) => {
				const li = document.createElement("li");
				li.textContent = text;
				return li;
			}),
		);
		renderControls(view, profile);
		renderSetup(view);
		renderPolicyGuidance();
		renderAvailability(view);
		renderReview(view);
		attack.render();
		element("attack-message").hidden = false;
		element("attack-toggle").hidden = false;
		renderLineupTime();
		renderPlanning();
		if (focusId !== undefined) {
			const button = [
				...board.querySelectorAll("button"),
				...bench.querySelectorAll("button"),
				...waiting.querySelectorAll("button"),
			].find((node) => node.dataset.playerId === String(focusId));
			if (button && !button.disabled)
				button.focus({
					preventScroll:
						focused instanceof HTMLButtonElement &&
						focused.dataset.playerId === String(focusId),
				});
			else if (!keeper.disabled) keeper.focus();
		} else if (focused instanceof HTMLButtonElement && focused.disabled) {
			if (
				focused.closest("#availability-panel") &&
				!cancelSelection.disabled &&
				!cancelSelection.hidden
			)
				cancelSelection.focus({ preventScroll: true });
			else if (focused.closest(".lineup-panel")) {
				const target = !start.disabled
					? start
					: element("coach-workspace").querySelector<HTMLButtonElement>(
							"button[data-player-id]:not(:disabled)",
						);
				target?.focus({ preventScroll: true });
			} else if (focused.closest("#start-panel")) {
				if (named() && !newName.disabled) newName.focus();
				else if (!count.disabled) count.focus();
				else element("start-tab").focus();
			} else if (focused === controls.stop || focused === controls.education) {
				if (!controls.resume.disabled) controls.resume.focus();
				else element("status").focus();
			} else if (!start.disabled) start.focus();
			else if (!clockReport.disabled) clockReport.focus();
			else if (!official.disabled) official.focus();
			else element("status").focus();
		}
	}
	function observedTime(): number | undefined {
		if (state.phase !== "active-half") return state.elapsedSeconds;
		const elapsed = parseOfficialTime(official.value, state.profileId);
		if (elapsed === undefined)
			showError(
				"Ange en giltig officiell tid inom halvleken. Vid tid utanför halvleken, avsluta ofullständig vid senast registrerad tid.",
				true,
			);
		return elapsed;
	}
	async function apply(
		action: HandballAction,
		focusId?: number,
		kickoff?: "kickoff" | "observed-kickoff",
	) {
		if (
			planningPending ||
			(state.phase === "ready" && (!planningReady() || legacyPlanning))
		)
			return;
		const previous = state;
		const previousElapsed = state.elapsedSeconds;
		let savedAvailability = false;
		if (planningRecovery) {
			const intent = planningRecovery.captureIntent();
			const result = kickoff
				? planningRecovery.stageKickoff(kickoff, intent)
				: planningRecovery.stageObserved(action, intent);
			if (!(await commitPlanning(result))) {
				if (action.type === "observe-availability")
					showError(AVAILABILITY_TEXT.storageFailure);
				render();
				return;
			}
			if (kickoff) {
				matchDraft = undefined;
				matchDraftIntent = undefined;
				selectView("match", "heading");
			}
		} else
			try {
				const next = applyHandballAction(state, action);
				const changedLineup =
					next.goalkeeper !== state.goalkeeper ||
					next.lineup.length !== state.lineup.length ||
					next.lineup.some((id, i) => id !== state.lineup[i]);
				if (action.type === "observe-availability" && saving) {
					try {
						if (!journal || !lease) throw new Error("Missing journal");
						const prospectiveJournal = appendHandballJournal(journal, action);
						const plan = changedLineup
							? reconcilePlan(
									attack.getPlan(),
									next,
									previous,
									getHandballProfile(state.profileId).kickoffGoalkeeper ===
										"explicit-empty-allowed",
								)
							: attack.getPlan();
						const raw = encodeHandballSnapshot(
							recoverySnapshot(
								plan,
								attack.recoveryAudit(),
								prospectiveJournal,
							),
							next,
						);
						const result = lease.write(raw);
						if (result.kind !== "written") {
							if (result.kind === "unavailable")
								pauseRecovery(AVAILABILITY_TEXT.storageFailure);
							showError(AVAILABILITY_TEXT.storageFailure);
							return;
						}
						savedAvailability = true;
						lastSavedRaw = raw;
					} catch {
						showError(AVAILABILITY_TEXT.capacity);
						return;
					}
				}
				state = next;
				recordAction(action);
				if (action.type !== "observe-availability" || changedLineup)
					attack.reconcile(
						action.type === "set-lineup" ||
							action.type === "observe-availability"
							? previous
							: undefined,
					);
			} catch {
				showError(
					action.type === "observe-availability"
						? AVAILABILITY_TEXT.unavailable
						: "Händelsen kunde inte registreras. Kontrollera aktuell tid, laguppställning och klockstatus. Använd Korrigera klockan vid en avvikande tid.",
				);
				keeper.value = String(state.goalkeeper);
				return;
			}
		if (
			action.type !== "observe-availability" ||
			action.remove ||
			state.phase !== "ready"
		) {
			outgoing = undefined;
			clearObservationInputs();
		}
		const keepContext =
			action.type === "observe-availability" && focusId !== undefined;
		availabilitySelected = keepContext ? focusId : undefined;
		if (
			state.phase !== "active-half" ||
			state.clock !== "running" ||
			document.hidden
		) {
			coachSyncedAt = undefined;
		} else if (
			action.type === "recover-sync" ||
			action.type === "start-half" ||
			action.type === "resume-clock" ||
			action.type === "advance-clock" ||
			action.type === "correct-clock" ||
			((action.type === "set-lineup" ||
				action.type === "observe-availability") &&
				coachSyncedAt !== undefined &&
				previousElapsed !== state.elapsedSeconds)
		) {
			coachSyncedAt = performance.now();
		}
		if (
			action.type !== "observe-availability" ||
			previousElapsed !== state.elapsedSeconds
		)
			estimateSyncedAt =
				estimateEnabled &&
				state.phase === "active-half" &&
				state.clock === "running" &&
				!document.hidden &&
				!element("coach-workspace").hidden
					? performance.now()
					: undefined;
		showError();
		if (action.type === "observe-availability") clearEventAnnouncement();
		official.value = duration(state.elapsedSeconds);
		render(
			keepContext ? undefined : focusId,
			action.type !== "recover-sync" &&
				action.type !== "observe-availability" &&
				state.events.length > previous.events.length,
		);
		if (keepContext && !cancelSelection.disabled)
			cancelSelection.focus({ preventScroll: true });
		if (action.type === "start-half") official.focus({ preventScroll: true });
		if (savedAvailability) recoveryMessage("Match sparad på enheten.");
		else saveRecovery();
	}
	let displayedSync: HandballSession | undefined;
	function renderRecoverySync() {
		element("recovery-sync").hidden = !state.recoveryPending;
		if (!state.recoveryPending) {
			displayedSync = undefined;
			return;
		}
		if (displayedSync === state) return;
		displayedSync = state;
		element<HTMLSelectElement>("recovery-half").replaceChildren(
			new Option("Välj halvlek", ""),
			...Array.from(
				{
					length: getHandballProfile(state.profileId).periods - state.half + 1,
				},
				(_, i) => new Option(String(state.half + i), String(state.half + i)),
			),
		);
		element<HTMLSelectElement>("recovery-phase").value = "";
		const recoveryClock = element<HTMLSelectElement>("recovery-clock");
		recoveryClock.replaceChildren(
			new Option("Välj", ""),
			new Option("Pågår", "running"),
			new Option("Stoppad", "stopped"),
			...(getHandballProfile(state.profileId).educationTimeout !== "none"
				? [new Option("Utbildningstimeout", "education-timeout")]
				: []),
		);
		recoveryClock.value = "";
		element<HTMLInputElement>("recovery-time").value = "";
		element<HTMLInputElement>("recovery-confirm-lineup").checked = false;
		element<HTMLSelectElement>("recovery-keeper").replaceChildren(
			new Option("Välj målvakt", ""),
			new Option("Tomt mål", "empty"),
			new Option("Okänd", "unknown"),
			...state.players.map(({ id }) => new Option(label(id), String(id))),
		);
		element("recovery-lineup").replaceChildren(
			...state.players.map(({ id }) => {
				const row = document.createElement("label");
				const checkbox = document.createElement("input");
				checkbox.type = "checkbox";
				checkbox.value = String(id);
				row.append(checkbox, label(id));
				return row;
			}),
		);
	}
	element("recovery-sync-apply").addEventListener("click", async () => {
		if (!state.recoveryPending) return;
		const elapsedSeconds = parseOfficialTime(
			element<HTMLInputElement>("recovery-time").value,
			state.profileId,
		);
		const phase = element<HTMLSelectElement>("recovery-phase").value;
		const clock = element<HTMLSelectElement>("recovery-clock").value;
		const keeper = element<HTMLSelectElement>("recovery-keeper").value;
		const half = Number(element<HTMLSelectElement>("recovery-half").value);
		const lineup = Array.from(
			element("recovery-lineup").querySelectorAll<HTMLInputElement>(
				"input:checked",
			),
			(node) => Number(node.value),
		);
		if (
			elapsedSeconds === undefined ||
			!keeper ||
			!half ||
			!element<HTMLInputElement>("recovery-confirm-lineup").checked ||
			(phase !== "half-pause" && phase !== "active-half") ||
			(clock !== "running" &&
				clock !== "stopped" &&
				clock !== "education-timeout")
		) {
			showError(
				"Bekräfta samtliga officiella uppgifter och välj spelare på planen.",
			);
			return;
		}
		await apply({
			type: "recover-sync",
			elapsedSeconds,
			half,
			phase,
			clock,
			lineup,
			goalkeeper:
				keeper === "unknown" || keeper === "empty" ? keeper : Number(keeper),
		});
		if (!state.recoveryPending) {
			if (reviewSchedule) {
				reviewSchedule = createReviewSchedule(
					state,
					reviewSchedule.intervalSeconds / 60,
				);
				renderReview(currentView());
			}
			element("status").focus();
		}
	});
	function triState(value: string): boolean | "unknown" {
		return value === "true" ? true : value === "false" ? false : "unknown";
	}
	function updateLineup(
		lineup: readonly number[],
		requestedKeeper: HandballSession["goalkeeper"],
		focusId?: number,
	) {
		if (planningPending || planningReady() || !currentView().canEdit) return;
		const elapsedSeconds = observedTime();
		if (elapsedSeconds === undefined) {
			keeper.value = String(state.goalkeeper);
			return;
		}
		const goalkeeper =
			typeof requestedKeeper === "number" && !lineup.includes(requestedKeeper)
				? "unknown"
				: requestedKeeper;
		const entrants = lineup.filter((id) => !state.lineup.includes(id));
		if (
			typeof goalkeeper === "number" &&
			goalkeeper !== state.goalkeeper &&
			!entrants.includes(goalkeeper)
		)
			entrants.push(goalkeeper);
		if (
			state.phase !== "ready" &&
			entrants.some((id) =>
				state.players.some(
					(p) => p.id === id && p.availability !== "available",
				),
			) &&
			!window.confirm(AVAILABILITY_TEXT.deviation)
		) {
			keeper.value = String(state.goalkeeper);
			return;
		}
		const observation: HandballSubstitutionObservation = {
			possession:
				possession.value === "own" || possession.value === "opponent"
					? possession.value
					: "unknown",
			replacedPlayerExited: triState(exitOrder.value),
			officialException: triState(exception.value),
		};
		apply(
			{ type: "set-lineup", lineup, goalkeeper, elapsedSeconds, observation },
			focusId,
		);
	}
	async function changeReview(settings: HandballReviewSettings) {
		if (planningPending) return;
		outgoing = availabilitySelected = undefined;
		clearObservationInputs();
		if (
			planningRecovery &&
			!(await commitPlanning(
				planningRecovery.stageReview(
					settings,
					planningRecovery.captureIntent(),
				),
			))
		) {
			render();
			return;
		}
		reviewEnabled = settings.enabled;
		reviewSchedule =
			settings.intervalMinutes === null
				? undefined
				: createReviewSchedule(state, settings.intervalMinutes);
		reviewInterval.value =
			settings.intervalMinutes === null ? "" : String(settings.intervalMinutes);
		estimateEnabled = settings.estimateEnabled;
		estimateSyncedAt = undefined;
		render();
		saveRecovery();
	}
	reviewToggle.addEventListener("click", async () => {
		if (reviewToggle.disabled) return;
		await changeReview({
			enabled: !reviewEnabled,
			intervalMinutes: null,
			estimateEnabled: false,
		});
		if (reviewEnabled) reviewInterval.focus();
	});
	reviewInterval.addEventListener("change", () => {
		if (!reviewEnabled || reviewInterval.disabled) return;
		const intervalMinutes =
			reviewInterval.value === "" ? null : Number(reviewInterval.value);
		void changeReview({
			enabled: true,
			intervalMinutes,
			estimateEnabled: intervalMinutes !== null && estimateEnabled,
		});
	});
	estimateToggle.addEventListener("click", () => {
		if (estimateToggle.disabled || !reviewSchedule) return;
		void changeReview({
			enabled: reviewEnabled,
			intervalMinutes: reviewSchedule.intervalSeconds / 60,
			estimateEnabled: !estimateEnabled,
		});
	});
	document.addEventListener("visibilitychange", () => {
		clearEventAnnouncement();
		clearReviewPulse();
		coachSyncedAt = undefined;
		renderCoachClock();
		estimateSyncedAt = undefined;
		renderEstimate();
	});
	reviewApply.addEventListener("click", () => {
		const decision = reviewReminder(state, reviewSchedule);
		if (
			!reviewEnabled ||
			reviewApply.disabled ||
			!reviewTimeMatches() ||
			(decision.status !== "soon" && decision.status !== "due")
		)
			return;
		updateLineup(
			state.lineup.map((id) =>
				id === decision.outgoing ? decision.incoming : id,
			),
			state.goalkeeper,
			decision.incoming,
		);
	});
	reviewIgnore.addEventListener("click", () => {
		if (
			!reviewEnabled ||
			reviewIgnore.disabled ||
			!reviewTimeMatches() ||
			reviewSchedule === undefined
		)
			return;
		reviewSchedule = ignoreReview(state, reviewSchedule);
		estimateSyncedAt = undefined;
		renderReview(currentView());
		reviewInterval.focus();
	});
	official.addEventListener("input", () => {
		if (official.hasAttribute("aria-invalid")) showError();
		renderLineupTime();
		renderReview(currentView());
	});
	count.addEventListener("input", () => {
		showRosterError();
		render();
	});
	for (const [button, step] of [
		[minus, -1],
		[plus, 1],
	] as const) {
		button.addEventListener("click", () => {
			if (
				state.phase !== "ready" ||
				named() ||
				!count.checkValidity() ||
				!profileChoice.checkValidity()
			)
				return;
			const next = count.valueAsNumber + step;
			if (next < Number(count.min) || next > Number(count.max)) return;
			count.value = String(next);
			showRosterError();
			render();
		});
	}
	function appendName() {
		if (state.phase !== "ready" || !named() || !profileChoice.checkValidity())
			return;
		try {
			draft = appendRosterName(
				draft,
				newName.value,
				getHandballProfile(profileChoice.value).maxRoster,
			);
			newName.value = "";
			showRosterError();
			renderNameFields();
			render();
			newName.focus();
		} catch {
			showRosterError(
				"Ange ett namn (1–40 tecken) och kontrollera att truppen har plats.",
			);
		}
	}
	addName.addEventListener("click", appendName);
	newName.addEventListener("input", () => {
		showRosterError();
		render();
	});
	newName.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			appendName();
		}
	});
	rosterMode.addEventListener("change", () => {
		showRosterError();
		render();
	});
	profileChoice.addEventListener("change", () => {
		if (state.phase !== "ready") {
			profileChoice.value = state.profileId;
			return;
		}
		try {
			if (profileChoice.value !== "") {
				const profile = getHandballProfile(profileChoice.value);
				setRosterBounds(profile);
				if (!confirmed) {
					if (count.value === "") count.value = String(profile.onCourt * 2);
					state = newSession(profile.onCourt * 2, profile.id);
				}
			}
			showRosterError();
		} catch {
			profileChoice.value = confirmed ? state.profileId : "";
			showRosterError("Välj en giltig matchprofil.");
		}
		render();
	});
	element<HTMLFormElement>("roster").addEventListener(
		"submit",
		async (event) => {
			event.preventDefault();
			if (
				planningPending ||
				state.phase !== "ready" ||
				!profileChoice.checkValidity()
			)
				return;
			if (named() && newName.value !== "") {
				showRosterError(
					"Lägg till spelaren eller töm namnfältet innan du skapar laget.",
				);
				return;
			}
			if (!currentView().rosterPending) {
				selectView(planningReady() ? "start" : "match", "heading");
				return;
			}
			if (saving) {
				showRosterError(
					"Pausa sparning eller radera den sparade matchen innan du skapar ett nytt lag.",
				);
				return;
			}
			try {
				const profile = getHandballProfile(profileChoice.value);
				const nextNames = proposedNames();
				const next = newSession(rosterSize(), profile.id);
				let matchId: string | null = null;
				try {
					const candidate = globalThis.crypto?.randomUUID?.();
					if (isHandballIdentity(candidate)) matchId = candidate;
				} catch {
					// Secure identity is optional; do not fabricate one.
				}
				let seeded: Awaited<ReturnType<typeof seedPlanning>>;
				if (matchId) {
					planningPending = true;
					try {
						seeded = await seedPlanning(next, matchId);
					} finally {
						planningPending = false;
					}
					if (!seeded) {
						showRosterError(
							"Kunde inte skapa en verifierad matchplan. Försök igen.",
						);
						return;
					}
				}
				state = next;
				lastSavedRaw = undefined;
				journal = beginHandballJournal(next);
				planningRecovery = seeded?.owner;
				planningRecord = undefined;
				legacyPlanning = undefined;
				matchDraft = undefined;
				identity = { version: 2, matchId };
				names = nextNames;
				nameById.clear();
				state.players.forEach(({ id }, index) => {
					const name = nextNames[index];
					if (name !== undefined) nameById.set(id, name);
				});
				confirmed = true;
				element<HTMLDetailsElement>("setup-disclosure").open = false;
				draft = [...names];
				newName.value = "";
				renderNameFields();
				attack.reset();

				availabilitySelected = undefined;

				reviewProfile = undefined;
				if (seeded) {
					publishPlanning(seeded.record);
					restorePlanningDraft();
				}
			} catch {
				showRosterError(
					"Välj en giltig matchprofil, antal spelare och giltiga namn (1–40 tecken).",
				);
				return;
			}
			outgoing = undefined;
			showError();
			showRosterError();
			render();
			saveRecovery();
			selectView("start", "heading");
		},
	);
	clockReport.addEventListener("click", () => selectView("report", "heading"));
	start.addEventListener("click", () => {
		if (planningReady() && matchDraft) {
			if (planningPending || !isPlanApplied() || !currentView().canEdit) return;
			const assessment = assessAvailability(state, matchDraft.lineup);
			if (
				assessment !== "confirmed-at-time" &&
				!window.confirm(
					`${ELIGIBILITY_LABELS[assessment]}. ${AVAILABILITY_TEXT.kickoff}`,
				)
			)
				return;
			void apply(
				{ type: "start-half", elapsedSeconds: 0 },
				undefined,
				assessment === "confirmed-at-time" ? "kickoff" : "observed-kickoff",
			);
			return;
		}
		if (state.phase === "ready" || !currentView().canStart) return;
		const assessment = assessAvailability(state, state.lineup);
		if (
			assessment !== "confirmed-at-time" &&
			!window.confirm(
				`${ELIGIBILITY_LABELS[assessment]}. ${AVAILABILITY_TEXT.kickoff}`,
			)
		)
			return;
		apply({ type: "start-half", elapsedSeconds: 0 });
	});
	function clockAction(
		type:
			| "advance-clock"
			| "resume-clock"
			| "end-half"
			| "correct-clock"
			| "stop-clock",
		reason: "other" | "education" = "other",
	) {
		const elapsedSeconds = observedTime();
		if (elapsedSeconds === undefined) return;
		return apply(
			type === "stop-clock"
				? { type, reason, elapsedSeconds }
				: { type, elapsedSeconds },
		);
	}
	controls.observe.addEventListener("click", () =>
		clockAction("advance-clock"),
	);
	controls.stop.addEventListener("click", () => clockAction("stop-clock"));
	controls.resume.addEventListener("click", () => clockAction("resume-clock"));
	controls.education.addEventListener("click", () =>
		clockAction("stop-clock", "education"),
	);
	controls.correct.addEventListener("click", () =>
		clockAction("correct-clock"),
	);
	controls.end.addEventListener("click", () => clockAction("end-half"));
	controls.abandon.addEventListener("click", () =>
		apply({ type: "abandon", elapsedSeconds: state.elapsedSeconds }),
	);
	cancelSelection.addEventListener("click", () => {
		if (!currentView().canEdit) return;
		const previous = availabilitySelected ?? outgoing;
		if (previous === undefined) return;
		outgoing = undefined;
		availabilitySelected = undefined;
		render(previous);
	});
	remove.addEventListener("click", () => {
		if (outgoing !== undefined && outgoing === availabilitySelected)
			updateLineup(
				state.lineup.filter((id) => id !== outgoing),
				state.goalkeeper,
				outgoing,
			);
	});
	keeper.addEventListener("change", () =>
		updateLineup(
			state.lineup,
			keeper.value === "empty" || keeper.value === "unknown"
				? keeper.value
				: Number(keeper.value),
		),
	);

	if (__HANDBALL_PREVIEW_MOUNT__ && practice) {
		const enter = document.createElement("button");
		enter.type = "button";
		enter.textContent = "Starta fiktiv övning";
		element("start-title").after(enter);
		const marker = document.createElement("p");
		marker.textContent = "Fiktiv övning · inga data sparas på enheten";
		const scenario = document.createElement("p");
		const steps = document.createElement("p");
		steps.textContent =
			"Du styr alla steg själv: skapa lag, starta, spola fram, byt spelare och avsluta. Aktivera bytespåminnelser och välj intervall för nästa kontroll. Matchrapporten visar observerad speltid, vilotid och avvikelser.";
		const exit = document.createElement("button");
		exit.type = "button";
		exit.textContent = "Avsluta övning";
		exit.addEventListener("click", () => window.location.reload());
		practiceNotice = document.createElement("section");
		practiceNotice.setAttribute("aria-label", "Fiktiv övning");
		practiceNotice.hidden = true;
		practiceNotice.className = "practice-notice";
		const details = document.createElement("details");
		const summary = document.createElement("summary");
		summary.textContent = "Om övningen";
		details.append(summary, steps);
		details.open = true;
		const practiceStatus = document.createElement("div");
		practiceStatus.append(marker, scenario);
		practiceNotice.append(practiceStatus, exit, details);
		element("coach-workspace").prepend(practiceNotice);
		const buttons = document.createElement("div");
		buttons.className = "practice-controls";
		buttons.hidden = true;
		const advance = document.createElement("button");
		advance.type = "button";
		advance.textContent = "Spola fram 30 s";
		const checkpoint = document.createElement("button");
		checkpoint.type = "button";
		checkpoint.textContent = "Till nästa byteskontroll";
		const boundary = document.createElement("button");
		boundary.type = "button";
		boundary.textContent = "Till halvleksslut";
		buttons.append(advance, checkpoint, boundary);
		element("lineup-space").after(buttons);
		let ordinaryAccessed = false;
		let practiceRosterConfirmed = false;
		const validCount = () =>
			Number.isInteger(count.valueAsNumber) &&
			count.valueAsNumber >= Number(count.min) &&
			count.valueAsNumber <= Number(count.max);
		const nextReviewTime = () => {
			if (!reviewEnabled || !reviewTimeMatches()) return undefined;
			const limit = practiceTime(state, "boundary");
			if (limit === undefined) return undefined;
			const decision = reviewReminder(state, reviewSchedule);
			if (decision.status !== "waiting" && decision.status !== "soon")
				return undefined;
			const elapsed = state.elapsedSeconds + decision.remainingSeconds;
			return elapsed > state.elapsedSeconds && elapsed < limit
				? elapsed
				: undefined;
		};
		paintPractice = () => {
			if (!practice.active) {
				enter.disabled =
					ordinaryAccessed ||
					confirmed ||
					named() ||
					draft.length > 0 ||
					newName.value !== "" ||
					!validCount() ||
					!profileChoice.checkValidity();
				return;
			}
			if (confirmed && !practiceRosterConfirmed) {
				practiceRosterConfirmed = true;
				details.open = false;
			}
			if (!profileChoice.value) {
				scenario.textContent = "Välj matchprofil.";
				return;
			}
			const { ageClass } = getHandballProfile(
				profileChoice.value,
			).applicability;
			scenario.textContent = `Övningsscenario: ${ageClass} · ${validCount() ? count.valueAsNumber : "—"} spelare`;
			buttons.hidden = !currentView().canObserve;
			advance.disabled = boundary.disabled =
				practiceTime(state, 30) === undefined;
			checkpoint.disabled = nextReviewTime() === undefined;
		};
		const skip = async (elapsed: number | undefined) => {
			if (!practice.active || elapsed === undefined) return;
			official.value = duration(elapsed);
			await clockAction("advance-clock");
			if (advance.disabled) controls.end.focus();
		};
		advance.addEventListener("click", () => skip(practiceTime(state, 30)));
		checkpoint.addEventListener("click", async () => {
			await skip(nextReviewTime());
			if (checkpoint.disabled && !reviewApply.disabled) reviewApply.focus();
		});
		boundary.addEventListener("click", () =>
			skip(practiceTime(state, "boundary")),
		);
		document.addEventListener(
			"click",
			(event) => {
				if (
					!practice.active &&
					event.target instanceof Element &&
					event.target.closest(
						"#recovery-controls button, #history-open, #history-delete-all",
					)
				) {
					ordinaryAccessed = true;
					paintPractice();
				}
			},
			true,
		);
		element<HTMLFormElement>("roster").addEventListener("submit", () => {
			if (!practice.active) {
				ordinaryAccessed = true;
				paintPractice();
			}
		});
		enter.addEventListener("click", () => {
			paintPractice();
			if (enter.disabled || confirmed || lease || opening) return;
			practice.active = true;
			enter.hidden = true;
			if (practiceNotice) practiceNotice.hidden = false;
			rosterMode.disabled = true;
			element("recovery-controls").hidden = true;
			history.enablePractice?.();
			render();
			element("start-title").focus();
		});
	}
	render();
}
mount();
