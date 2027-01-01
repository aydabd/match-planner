import type { MatchCompletion } from "../application/ports/matchRecords.js";
import type { TeamRecords } from "../application/ports/teamRecords.js";
import {
	everOnPitch,
	type LimitedRules,
	type Occasion,
	type PlannedSwap,
	replan,
} from "../core/limitedPlan.js";
import { LIMITS } from "../core/limits.js";
import {
	actualAssignmentValid,
	actualChainAssignment,
	actualKeeperCandidateAllowed,
	canCompleteActualRotation,
	cloneAssignment,
	exchangeAssignmentPlayers,
	formatTime,
	generateRotationSafe,
	keeperSelectionAllowed,
	lineupChanges,
	prospectiveBreakAssignment,
	prospectiveFreePeriod,
	prospectiveKeeperChange,
	prospectiveMatchReset,
	reconcileTempSwaps,
	swapPitchPositions,
	swapWithBench,
	takeOutForMatch,
	tickTempSwaps,
	undoTempSwaps,
} from "../core/match.js";
import {
	kickoff,
	lineupChanged,
	type MatchClock,
	type MatchPlan,
	matchSecond,
	NEW_CLOCK,
	periodStatus,
	type RotationStatus,
	rotationStatus,
	startNextPeriod,
	swapDueAt,
	tick as tickClock,
} from "../core/matchClock.js";
import { type MatchFile, newMatchFile } from "../core/matchFile.js";
import { randomId } from "../core/randomId.js";
import {
	buildReport,
	type DeviationRule,
	type StoredReport,
	substitutionUsage,
} from "../core/report.js";
import {
	applyElapsed,
	createSchedulerState,
	fairnessSpread,
	generateRotation,
	resetLoadInARow,
	SchedulingError,
	addPlayer as schedulerAddPlayer,
	setUnavailable,
} from "../core/scheduler.js";
import type { FileAudit, MatchDetails, RosterFile } from "../core/storage.js";
import type { SubstitutionRules } from "../core/substitutionRules.js";
import {
	type SubstitutionChain,
	substitutionChains,
} from "../core/substitutions.js";
import {
	commitTacticalPlan,
	invalidateTacticalPlan,
	newTacticalHistory,
	supportsTacticalFormat,
	type TacticalAudit,
	type TacticalPlacement,
} from "../core/tacticalPlan.js";
import {
	type Rest,
	recordLineup,
	restsOf,
	type TimelineEvent,
} from "../core/timeline.js";
import type {
	FormatConfig,
	RotationAssignment,
	SchedulerState,
} from "../core/types.js";
import { teamSizeOf } from "../sports/football/formations.js";
import { applies } from "../sports/football/policy.js";
import { FOOTBALL_PROFILE } from "../sports/football/profile.js";
import { rosterLabels } from "../sports/football/rosterLabels.js";
import { loadCoachName } from "./coachName.js";
import { confirmWithSecondTap } from "./confirmButton.js";
import { aheadOfSquad, proposalFor, rulesForMatch } from "./matchProposal.js";
import type { MatchSetupChoices } from "./matchSetupStorage.js";
import { nextPracticeName, practiceActive, practiceRoute } from "./practice.js";
import {
	clearSessionForMatch,
	isCurrentSavedSession,
	type LimitedSession,
	type MatchSession,
	type MutableAssignment,
	type PendingSwap,
	type SavedSessionSelection,
	saveCompletedSession,
	saveSession,
	type TempSwap,
} from "./sessionStorage.js";
import { tryActiveTeamId } from "./teamStorage.js";
import { TEXT } from "./text.js";

interface Els {
	formatLabel: HTMLElement;
	rotationLabel: HTMLElement;
	fairnessLabel: HTMLElement;
	swapAnnouncer: HTMLElement;
	periodLabel: HTMLElement;
	periodTime: HTMLElement;
	nextPeriodBtn: HTMLButtonElement;
	sparsePeriodBtn: HTMLButtonElement;
	breakKeeperField: HTMLElement;
	breakKeeperSelect: HTMLSelectElement;
	keeperPanel: HTMLElement;
	keeperPanelText: HTMLElement;
	keeperPanelSelect: HTMLSelectElement;
	keeperPanelConfirm: HTMLButtonElement;
	keeperPanelCancel: HTMLButtonElement;
	timerDisplay: HTMLElement;
	timerProgress: HTMLElement;
	timerRemaining: HTMLElement;
	clockCard: HTMLElement;
	matchMenu: HTMLDetailsElement;
	startBtn: HTMLButtonElement;
	pauseBtn: HTMLButtonElement;
	newTeamBtn: HTMLButtonElement;
	pitch: HTMLElement;
	pitchRows: HTMLElement;
	pitchTitle: HTMLElement;
	pitchActionHint: HTMLElement;
	tacticalControls: HTMLElement;
	tacticalToggle: HTMLButtonElement;
	tacticalStatus: HTMLElement;
	tacticalActions: HTMLElement;
	tacticalConfirm: HTMLButtonElement;
	tacticalCancel: HTMLButtonElement;
	tacticalUndo: HTMLButtonElement;
	previewBody: HTMLElement;
	nextTitle: HTMLElement;
	editNextBtn: HTMLButtonElement;
	nextEditor: HTMLElement;
	livePositionHint: HTMLElement;
	benchList: HTMLElement;
	swapPanel: HTMLElement;
	undoBtn: HTMLButtonElement;
	alertBanner: HTMLElement;
	alertList: HTMLElement;
	playtimeList: HTMLElement;
	resetBtn: HTMLButtonElement;
	addLateBtn: HTMLButtonElement;
	lateArrivalPanel: HTMLElement;
	backToSetupBtn: HTMLButtonElement;
	policyLink: HTMLAnchorElement;
	endMatchBtn: HTMLButtonElement;
	clockNotice: HTMLElement;
	reportBtn: HTMLButtonElement;
	limitedStatus: HTMLElement;
	kickoffHint: HTMLElement;
	tempSwapHint: HTMLElement;
}

function getEls(): Els {
	const byId = <T extends HTMLElement>(id: string) =>
		document.getElementById(id) as T;
	return {
		formatLabel: byId("formatLabel"),
		rotationLabel: byId("rotationLabel"),
		fairnessLabel: byId("fairnessLabel"),
		swapAnnouncer: byId("swapAnnouncer"),
		periodLabel: byId("periodLabel"),
		periodTime: byId("periodTime"),
		nextPeriodBtn: byId("nextPeriodBtn"),
		sparsePeriodBtn: byId("sparsePeriodBtn"),
		breakKeeperField: byId("breakKeeperField"),
		breakKeeperSelect: byId("breakKeeperSelect"),
		keeperPanel: byId("keeperPanel"),
		keeperPanelText: byId("keeperPanelText"),
		keeperPanelSelect: byId("keeperPanelSelect"),
		keeperPanelConfirm: byId("keeperPanelConfirm"),
		keeperPanelCancel: byId("keeperPanelCancel"),
		timerDisplay: byId("timerDisplay"),
		timerProgress: byId("timerProgress"),
		timerRemaining: byId("timerRemaining"),
		clockCard: byId("clockCard"),
		matchMenu: byId<HTMLDetailsElement>("matchMenu"),
		startBtn: byId("startBtn"),
		pauseBtn: byId("pauseBtn"),
		newTeamBtn: byId("newTeamBtn"),
		pitch: byId("pitch"),
		pitchRows: byId("pitchRows"),
		pitchTitle: byId("pitchTitle"),
		pitchActionHint: byId("pitchActionHint"),
		tacticalControls: byId("tacticalControls"),
		tacticalToggle: byId("tacticalToggle"),
		tacticalStatus: byId("tacticalStatus"),
		tacticalActions: byId("tacticalActions"),
		tacticalConfirm: byId("tacticalConfirm"),
		tacticalCancel: byId("tacticalCancel"),
		tacticalUndo: byId("tacticalUndo"),
		previewBody: byId("previewBody"),
		nextTitle: byId("nextTitle"),
		editNextBtn: byId("editNextBtn"),
		nextEditor: byId("nextEditor"),
		livePositionHint: byId("livePositionHint"),
		benchList: byId("benchList"),
		swapPanel: byId("swapPanel"),
		undoBtn: byId("undoBtn"),
		alertBanner: byId("alertBanner"),
		alertList: byId("alertList"),
		playtimeList: byId("playtimeList"),
		resetBtn: byId("resetMatchBtn"),
		addLateBtn: byId("addLateBtn"),
		lateArrivalPanel: byId("lateArrivalPanel"),
		backToSetupBtn: byId("backToSetupBtn"),
		policyLink: byId("policyFromMatchBtn"),
		endMatchBtn: byId("endMatchBtn"),
		clockNotice: byId("clockNotice"),
		reportBtn: byId("reportBtn"),
		limitedStatus: byId("limitedStatus"),
		kickoffHint: byId("kickoffHint"),
		tempSwapHint: byId("tempSwapHint"),
	};
}

export interface MatchCallbacks {
	onExitToSetup: () => void;
	/** The match is over (or the coach asks again): show its report. */
	onShowReport: (report: StoredReport) => void;
}

/**
 * A new id for a match or a substitution; unique across devices so match
 * files and the notes that refer to their events never clash.
 */
function newId(): string {
	return randomId();
}

/**
 * Mutable "current match" cell. Event listeners (wired exactly once, see
 * initMatchView) always read/write through this so that starting a second
 * match after returning to setup never re-attaches duplicate handlers.
 */
interface LiveMatch {
	matchId: string;
	completionAudit?: FileAudit;
	schedulerState: SchedulerState;
	playerNames: Map<string, string>;
	format: FormatConfig;
	rotationIndex: number;
	plan: MatchPlan;
	clock: MatchClock;
	match: MatchDetails;
	/** The substitution rules for this match, copied from the team (#171). */
	substitutions: SubstitutionRules;
	/** The plan for what is left, exactly when the swaps are limited. */
	limited: LimitedSession | null;
	/** Players marked as goalkeeper in the squad, offered first as keeper. */
	goalkeepers: string[];
	/** Who is in goal next period, as chosen during a break. */
	nextKeeperId: string | null;
	/** Everything that happened; lineup snapshots give minutes per line. */
	timeline: TimelineEvent[];
	/** The next lineup, fixed when the swap warning starts. */
	pendingSwap: PendingSwap | null;
	/** The interval is ticking (the coach has not paused). */
	running: boolean;
	/** Wall-clock time (ms) up to which the clock has counted. */
	lastTickMs: number;
	timerHandle: ReturnType<typeof setInterval> | null;
	currentAssignment: MutableAssignment;
	tempSwaps: TempSwap[];
	tactics: TacticalAudit | undefined;
	selected: { zoneId: string; idx: number } | null;
	pendingBenchIdx: number | null;
}

export interface MatchView {
	/** Start a new match with this squad. */
	start: (
		roster: RosterFile,
		setup: MatchSetupChoices,
		selection: SavedSessionSelection,
	) => Promise<boolean>;
	/** Resume the saved match, if there is one. Returns false otherwise. */
	resume: (session: MatchSession, selection: SavedSessionSelection) => boolean;
}

/**
 * The live match screen. Looks up its elements and wires every button once;
 * the match in progress lives in this closure, so starting a new match only
 * replaces `live` and never re-attaches handlers.
 */
export function createMatchView(
	callbacks: MatchCallbacks,
	records: TeamRecords,
	completion: MatchCompletion,
): MatchView {
	const els = getEls();
	const actualPitchTitle = els.pitchTitle.textContent;
	const actualPitchHint = els.pitchActionHint.textContent;
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
		practiceRoute === "match" &&
		practiceActive();
	let practiceButtons: HTMLButtonElement[] = [];
	let practiceCheckpointButton: HTMLButtonElement | null = null;
	let live: LiveMatch | null = null;
	let liveTeamId: string | null = null;
	let lastSessionRaw: string | null = null;
	let legacyCompletionId: string | null = null;
	let savedCompletion: StoredReport | null = null;
	let completionSnapshot: {
		teamId: string;
		report: StoredReport;
		file: MatchFile | null;
	} | null = null;
	let caughtUpTimer: ReturnType<typeof setTimeout> | null = null;
	let editing: PendingSwap | null = null;
	let nextEditorRevision = 0;
	let draftSelection: string | null = null;
	let freePreviewKey: string | null = null;
	const previewFocusKeys = new WeakMap<HTMLElement, string>();
	let restCache: { key: string; rests: Record<string, Rest[]> } | null = null;

	let displayLabels: ReadonlyMap<string, string> = new Map();
	let labelRevision = 0;

	function rawNameOf(id: string): string {
		return live?.playerNames.get(id) ?? id;
	}

	function refreshDisplayLabels(): void {
		displayLabels = rosterLabels(
			(live?.schedulerState.order ?? []).map((id) => ({
				id,
				name: rawNameOf(id),
			})),
		);
		labelRevision++;
	}

	function nameOf(id: string): string {
		return displayLabels.get(id) ?? rawNameOf(id);
	}

	// ---------------- limited swaps (#171) ----------------

	/** The match's rules when its swaps are limited, otherwise null. */
	function limitedRules(): LimitedRules | null {
		return live?.limited && live.substitutions.kind === "limited"
			? live.substitutions
			: null;
	}

	function prospectiveLimitedPlan(
		state: SchedulerState,
		assignment: MutableAssignment,
		clock: MatchClock,
		timeline: readonly TimelineEvent[],
	) {
		const rules = limitedRules();
		if (!live?.limited || !rules) return null;
		return replan(
			{
				format: live.format,
				periods: live.plan.periods,
				periodSeconds: live.plan.periodSeconds,
				rules,
			},
			{
				now: matchSecond(clock, live.plan),
				atBreak: clock.phase === "periodBreak",
				zones: assignment.zones,
				keeperId: state.keeperId,
				bench: assignment.bench.filter((id) => !state.players[id]?.unavailable),
				played: Object.fromEntries(
					state.order.map((id) => [id, state.players[id]?.totalSeconds ?? 0]),
				),
				timeline,
				ahead: live.limited.ahead,
			},
		);
	}
	/** Plan what is left of a match with limited swaps, from where it stands now. */
	function replanLimited(): void {
		if (!live?.limited) return;
		const result = prospectiveLimitedPlan(
			live.schedulerState,
			live.currentAssignment,
			live.clock,
			live.timeline,
		);
		if (result) Object.assign(live.limited, result);
	}

	/** The next planned occasion during play, if any. */
	function nextInPlayOccasion(): Occasion | undefined {
		return live?.limited?.occasions.find((o) => !o.atBreak);
	}

	function swapEvent(
		id: string,
		swap: PlannedSwap,
		at: number,
		plannedAt: number,
		period: number,
	): TimelineEvent {
		return {
			type: "substitution",
			id,
			at,
			plannedAt,
			period,
			inId: swap.inId,
			outId: swap.outId,
			zoneId: swap.zoneId,
			moves: [],
		};
	}

	/**
	 * Record one player coming on for another as a substitution; with
	 * limited swaps every player brought on is one. Returns the rules the
	 * swap went past, which the coach is told about.
	 */
	function recordSwap(
		id: string,
		inId: string,
		outId: string,
		zoneId: string,
		plannedAt: number,
	): DeviationRule[] {
		if (!live) return [];
		live.timeline.push(
			swapEvent(
				id,
				{ inId, outId, zoneId },
				now(),
				plannedAt,
				live.clock.period,
			),
		);
		return (
			substitutionUsage(live.timeline, live.substitutions).deviations.find(
				(d) => d.eventId === id,
			)?.rules ?? []
		);
	}

	/** A draft edited now must be usable in the current period. */
	function editableOccasion(): Occasion | undefined {
		if (!live) return undefined;
		const occasion = nextInPlayOccasion();
		return occasion && occasion.at < live.clock.period * live.plan.periodSeconds
			? occasion
			: undefined;
	}

	/** Swap status for the clock: the swap timer, or the next planned occasion. */
	function swapStatus(current: LiveMatch): RotationStatus {
		if (!current.limited) return rotationStatus(current.clock, current.plan);
		const at = current.pendingSwap?.plannedAt ?? nextInPlayOccasion()?.at;
		const progress = Math.min(
			1,
			current.clock.periodElapsed / current.plan.periodSeconds,
		);
		if (at === undefined)
			return { due: false, progress, remainingSeconds: 0, lateSeconds: 0 };
		const t = now();
		return {
			due: t >= at,
			progress,
			remainingSeconds: Math.max(0, at - t),
			lateSeconds: Math.max(0, t - at),
		};
	}

	/** Counters, the coach's warnings and a deviation just made, above the next swap. */
	function renderLimitedStatus(): void {
		const rules = limitedRules();
		els.limitedStatus.hidden = !rules;
		if (!live?.limited || !rules) return;
		const usage = substitutionUsage(live.timeline, rules);
		const lines = [
			TEXT.match.limitsLeft(rules, usage),
			TEXT.match.limitedWarnings(live.limited.warnings),
			live.limited.notice
				? TEXT.match.deviationNotice(live.limited.notice)
				: "",
		].filter(Boolean);
		const text = lines.join(" ");
		if (els.limitedStatus.textContent !== text)
			els.limitedStatus.textContent = text;
		els.limitedStatus.classList.toggle(
			"has-warning",
			live.limited.warnings.length > 0 || live.limited.notice !== null,
		);
	}

	/** With limited swaps and nothing due: what is left and the swaps still planned. */
	function renderLimitedPlan(): void {
		if (!live?.limited) return;
		const nodes: HTMLElement[] = [];
		const title = document.createElement("h3");
		title.textContent = TEXT.match.plannedSwaps;
		nodes.push(title);
		if (live.limited.occasions.length === 0) {
			const none = document.createElement("p");
			none.className = "preview-none";
			none.textContent = TEXT.match.noMoreSwaps;
			nodes.push(none);
		} else {
			const list = document.createElement("ol");
			list.className = "planned-occasions";
			for (const occasion of live.limited.occasions) {
				const item = document.createElement("li");
				item.textContent = TEXT.rules.occasionWhen(
					occasion.at,
					occasion.atBreak,
					live.plan.periodSeconds,
				);
				const swaps = document.createElement("ul");
				for (const swap of occasion.swaps) {
					const li = document.createElement("li");
					li.textContent = TEXT.match.substitution(
						nameOf(swap.inId),
						nameOf(swap.outId),
					);
					swaps.append(li);
				}
				item.append(swaps);
				list.append(item);
			}
			nodes.push(list);
		}
		const key = JSON.stringify([live.limited.occasions, labelRevision]);
		if (els.previewBody.dataset.plan === key) return;
		els.previewBody.dataset.plan = key;
		els.previewBody.replaceChildren(...nodes);
	}

	function showLiveStorageBlocked(): void {
		if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
		caughtUpTimer = null;
		if (els.clockNotice.textContent !== TEXT.match.liveStorageBlocked)
			els.clockNotice.textContent = TEXT.match.liveStorageBlocked;
	}

	function persist(): boolean {
		if (!live || !validActual()) return false;
		if (liveTeamId === null || tryActiveTeamId() !== liveTeamId) {
			showLiveStorageBlocked();
			return false;
		}
		const session: MatchSession = {
			schemaVersion: 2,
			running: live.running,
			lastTickMs: live.lastTickMs,
			matchId: live.matchId,
			formatId: live.format.id,
			plan: live.plan,
			clock: live.clock,
			match: live.match,
			substitutions: live.substitutions,
			limited: live.limited,
			playerNames: Object.fromEntries(live.playerNames.entries()),
			schedulerPlayers: live.schedulerState.players,
			schedulerOrder: live.schedulerState.order,
			keeperId: live.schedulerState.keeperId,
			goalkeepers: live.goalkeepers,
			timeline: live.timeline,
			pendingSwap: live.pendingSwap,
			rotationIndex: live.rotationIndex,
			currentAssignment: live.currentAssignment,
			tempSwaps: live.tempSwaps,
			...(live.tactics === undefined ? {} : { tactics: live.tactics }),
			...(live.completionAudit === undefined
				? {}
				: { completionAudit: live.completionAudit }),
		};
		if (live.clock.phase === "finished") {
			const acknowledged = saveCompletedSession(
				liveTeamId,
				session,
				lastSessionRaw,
			);
			if (acknowledged === null) return false;
			lastSessionRaw = acknowledged;
			return true;
		}
		if (!saveSession(session, { teamId: liveTeamId, raw: lastSessionRaw })) {
			showLiveStorageBlocked();
			return false;
		}
		lastSessionRaw = JSON.stringify(session);
		if (els.clockNotice.textContent === TEXT.match.liveStorageBlocked)
			els.clockNotice.textContent = "";
		return true;
	}

	// ---------------- rendering ----------------

	// Keep interactive controls mounted while clock-only renders update their state.
	type PitchSlot = NonNullable<LiveMatch["selected"]>;
	let tacticalEnabled = false;
	let tacticalMessage = "";
	let tacticalDraft: {
		key: string;
		before: readonly TacticalPlacement[];
		first: PitchSlot;
		after?: readonly TacticalPlacement[];
	} | null = null;
	let pitchKey = "";
	let pitchControls: ({ id: string; button: HTMLButtonElement } & PitchSlot)[] =
		[];
	let keeperControl: { id: string | null; button: HTMLButtonElement } | null =
		null;
	let benchKey = "";
	let benchControls: { id: string; button: HTMLButtonElement }[] = [];
	let swapPanelKey = "";
	let swapPanelSlot: PitchSlot | null = null;

	function setAttribute(
		element: HTMLElement,
		name: string,
		value: string,
	): void {
		if (element.getAttribute(name) !== value) element.setAttribute(name, value);
	}

	function setSelected(button: HTMLButtonElement, selected: boolean): void {
		button.classList.toggle("selected", selected);
		setAttribute(button, "aria-pressed", String(selected));
	}

	function focusPitchSlot(slot: PitchSlot | null): void {
		const target =
			slot === null
				? undefined
				: pitchControls.find(
						(entry) => entry.zoneId === slot.zoneId && entry.idx === slot.idx,
					);
		(
			target?.button ??
			pitchControls[0]?.button ??
			keeperControl?.button
		)?.focus();
	}

	function playerChip(
		id: string,
		descriptionId: string,
		keeper: boolean,
	): HTMLButtonElement {
		const button = document.createElement("button");
		button.type = "button";
		button.className = keeper ? "chip gk" : "chip";
		button.setAttribute("aria-describedby", descriptionId);

		const svgNamespace = "http://www.w3.org/2000/svg";
		const jersey = document.createElementNS(svgNamespace, "svg");
		jersey.setAttribute("class", "player-jersey");
		jersey.setAttribute("viewBox", "0 0 24 24");
		jersey.setAttribute("aria-hidden", "true");
		jersey.setAttribute("focusable", "false");
		const shirt = document.createElementNS(svgNamespace, "path");
		shirt.setAttribute(
			"d",
			"M8 2 2 5 0 11l5 2 1-3v12h12V10l1 3 5-2-2-6-6-3a4 4 0 0 1-8 0Z",
		);
		jersey.append(shirt);
		const playerName = nameOf(id);
		const symbol = document.createElement("span");
		symbol.className = "player-symbol";
		symbol.setAttribute("aria-hidden", "true");
		// A display-only initial, not a squad number. Keep the full name intact.
		symbol.dataset.initial = Array.from(playerName.normalize("NFC"))[0] ?? "";
		symbol.append(jersey);
		const name = document.createElement("span");
		name.className = "player-name";
		name.textContent = playerName;
		button.append(symbol, name);
		return button;
	}

	/** Every player's rests so far, from the timeline. */
	function currentRests(): Record<string, Rest[]> {
		if (!live) return {};
		// Rendering asks twice per tick; the answer only changes when the
		// second, the timeline or the squad does.
		const key = `${now()}:${live.timeline.length}:${live.schedulerState.order.length}`;
		if (restCache?.key !== key) {
			restCache = {
				key,
				rests: restsOf(live.timeline, live.schedulerState.order, now()),
			};
		}
		return restCache.rests;
	}

	function benchChip(id: string, idx: number): HTMLButtonElement {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "bench-chip";
		const name = document.createElement("span");
		name.className = "bench-name";
		name.textContent = nameOf(id);
		button.appendChild(name);
		button.addEventListener("click", () => onBenchClick(idx));
		return button;
	}

	function updateBenchText(
		button: HTMLButtonElement,
		className: string,
		text: string | null,
	): void {
		let element = button.querySelector<HTMLElement>(`.${className}`);
		if (text === null) {
			element?.remove();
			return;
		}
		if (!element) {
			element = document.createElement("span");
			element.className = className;
			button.insertBefore(
				element,
				className === "bench-countdown"
					? button.querySelector(".bench-rest")
					: null,
			);
		}
		if (element.textContent !== text) element.textContent = text;
	}

	function tacticalSupported(): boolean {
		return (
			live !== null &&
			supportsTacticalFormat(live.format.id) &&
			live.clock.phase !== "finished"
		);
	}

	function tacticalActual(): TacticalPlacement[] {
		if (!live) return [];
		const current = live;
		return current.format.zones.flatMap((zone) =>
			Array.from({ length: zone.count }, (_, slot) => {
				const id = current.currentAssignment.zones[zone.id]?.[slot];
				return {
					zoneId: zone.id,
					slot,
					playerId:
						id !== undefined &&
						id !== current.schedulerState.keeperId &&
						current.playerNames.has(id) &&
						current.schedulerState.players[id]?.unavailable === false
							? id
							: null,
				};
			}),
		);
	}

	function tacticalEligible(
		placements: readonly TacticalPlacement[],
	): string[] {
		return placements
			.flatMap((position) =>
				position.playerId === null ? [] : [position.playerId],
			)
			.sort();
	}

	function tacticalKey(): string {
		return JSON.stringify([
			live?.matchId,
			live?.clock.phase,
			live?.clock.period,
			live?.schedulerState.keeperId,
			live?.currentAssignment,
			tacticalActual(),
			live?.tactics?.status === "recorded" ? live.tactics.records.length : 0,
		]);
	}

	function latestTacticalPlan() {
		const history = live?.tactics;
		return history?.status === "recorded"
			? history.records[history.records.length - 1]
			: undefined;
	}

	function compatibleTacticalPlan(): boolean {
		const latest = latestTacticalPlan();
		return (
			live?.tactics?.status === "recorded" &&
			live.tactics.active &&
			latest !== undefined &&
			JSON.stringify(tacticalEligible(latest.after)) ===
				JSON.stringify(tacticalEligible(tacticalActual()))
		);
	}

	function tacticalBase(): readonly TacticalPlacement[] {
		const latest = latestTacticalPlan();
		return latest && compatibleTacticalPlan() ? latest.after : tacticalActual();
	}

	function refreshTacticalValidity(): void {
		if (live?.tactics?.status === "recorded" && live.tactics.active)
			live.tactics = invalidateTacticalPlan(
				live.tactics,
				tacticalEligible(tacticalActual()),
			);
		if (tacticalDraft && tacticalDraft.key !== tacticalKey()) {
			tacticalDraft = null;
			tacticalMessage = TEXT.match.tacticalChanged;
		}
	}

	function renderTactical(): void {
		refreshTacticalValidity();
		const supported = tacticalSupported();
		if (!supported) {
			tacticalEnabled = false;
			tacticalDraft = null;
		}
		els.tacticalControls.hidden = !supported;
		els.tacticalToggle.disabled = live?.tactics?.status === "damaged";
		setAttribute(els.tacticalToggle, "aria-pressed", String(tacticalEnabled));
		els.tacticalActions.hidden = !tacticalEnabled;
		els.tacticalConfirm.disabled = !tacticalDraft?.after;
		els.tacticalCancel.disabled = tacticalDraft === null;
		els.tacticalUndo.disabled =
			tacticalDraft !== null ||
			!compatibleTacticalPlan() ||
			latestTacticalPlan()?.reverses !== null;
		const title = tacticalEnabled ? TEXT.match.tacticalTitle : actualPitchTitle;
		if (els.pitchTitle.textContent !== title)
			els.pitchTitle.textContent = title;
		const hint = tacticalEnabled ? TEXT.match.tacticalHint : actualPitchHint;
		if (els.pitchActionHint.textContent !== hint)
			els.pitchActionHint.textContent = hint;
		const compatible = compatibleTacticalPlan();
		if (!compatible && tacticalMessage === TEXT.match.tacticalAccepted)
			tacticalMessage = "";
		const reference = !compatible
			? latestTacticalPlan()
				? TEXT.match.tacticalHistorical
				: TEXT.match.tacticalReference
			: "";
		const message =
			live?.tactics?.status === "damaged"
				? TEXT.match.tacticalDamaged
				: tacticalEnabled
					? tacticalDraft?.after
						? TEXT.match.tacticalDraft
						: [tacticalMessage, reference].filter(Boolean).join(" ")
					: "";
		if (els.tacticalStatus.textContent !== message)
			els.tacticalStatus.textContent = message;
	}

	function sameSlot(slot: PitchSlot, placement: TacticalPlacement): boolean {
		return slot.zoneId === placement.zoneId && slot.idx === placement.slot;
	}

	function selectTacticalSlot(slot: PitchSlot): void {
		if (
			!tacticalEnabled ||
			!tacticalSupported() ||
			!live ||
			tacticalDraft?.after
		)
			return;
		if (tacticalDraft && tacticalDraft.key !== tacticalKey()) {
			tacticalDraft = null;
			tacticalMessage = TEXT.match.tacticalChanged;
			render();
			return;
		}
		const base = tacticalBase();
		const position = base.find((p) => sameSlot(slot, p));
		if (!position?.playerId) return;
		tacticalMessage = "";
		if (!tacticalDraft) {
			tacticalDraft = { key: tacticalKey(), before: base, first: slot };
		} else {
			const first = tacticalDraft.before.find((p) =>
				sameSlot(tacticalDraft?.first ?? slot, p),
			);
			if (!first?.playerId || sameSlot(slot, first)) {
				tacticalDraft = null;
			} else {
				tacticalDraft.after = tacticalDraft.before.map((p) =>
					sameSlot(slot, p)
						? { ...p, playerId: first.playerId }
						: sameSlot({ zoneId: first.zoneId, idx: first.slot }, p)
							? { ...p, playerId: position.playerId }
							: p,
				);
			}
		}
		render();
	}

	function saveTacticalDecision(reverse: boolean): void {
		if (
			!live ||
			!tacticalEnabled ||
			!tacticalSupported() ||
			live.tactics?.status === "damaged"
		)
			return;
		const scope = { matchId: live.matchId, formatId: live.format.id };
		const history =
			live.tactics ?? newTacticalHistory(scope, __APP_VERSION__, "unknown");
		const last = latestTacticalPlan();
		const draft = tacticalDraft;
		if (
			reverse
				? !last ||
					draft !== null ||
					!compatibleTacticalPlan() ||
					last.reverses !== null
				: !draft?.after || draft.key !== tacticalKey()
		) {
			tacticalDraft = null;
			tacticalMessage = TEXT.match.tacticalChanged;
			render();
			return;
		}
		const before = reverse ? last?.after : draft?.before;
		const after = reverse ? last?.before : draft?.after;
		if (!before || !after) return;
		const result = commitTacticalPlan(
			history,
			{
				...scope,
				phase: live.clock.phase,
				period: live.clock.period,
				at: now(),
				eligible: tacticalEligible(tacticalActual()),
			},
			{
				expected: history.records.length,
				before,
				after,
				...(reverse && last ? { reverses: last.sequence } : {}),
			},
		);
		tacticalDraft = null;
		if (result.status === "committed") {
			live.tactics = result.history;
			tacticalMessage = TEXT.match.tacticalAccepted;
		} else {
			tacticalMessage =
				result.status === "full"
					? TEXT.match.tacticalFull
					: TEXT.match.tacticalInvalid;
		}
		render();
		els.tacticalToggle.focus();
	}

	function renderPitch(): void {
		if (!live) return;
		const zonesTopFirst = [...live.format.zones].reverse();
		const assignment = live.currentAssignment;
		const planned = tacticalEnabled
			? (tacticalDraft?.after ?? tacticalBase())
			: null;
		const assignments = zonesTopFirst.map((zone) => ({
			zone,
			players: planned
				? planned.filter((p) => p.zoneId === zone.id).map((p) => p.playerId)
				: (assignment.zones[zone.id] ?? []),
		}));
		const keeperId = live.schedulerState.keeperId;
		const key = JSON.stringify([
			live.matchId,
			live.format.id,
			tacticalEnabled,
			assignments.map(({ zone, players }) => [
				zone.id,
				players.map((id) => [id, id === null ? null : nameOf(id)]),
			]),
			keeperId === null
				? [null, canSelectVacantKeeper()]
				: [keeperId, nameOf(keeperId)],
		]);
		if (pitchKey !== key) {
			const focused = pitchControls.find(
				(entry) => entry.button === document.activeElement,
			);
			const keeperFocused = keeperControl?.button === document.activeElement;
			pitchKey = key;
			pitchControls = [];
			keeperControl = null;
			els.pitch.dataset.format = teamSizeOf(live.format.id);
			els.pitchRows.replaceChildren();
			for (const { zone, players } of assignments) {
				const row = document.createElement("div");
				row.className = "line-row";
				const label = document.createElement("span");
				label.className = "zone-label";
				label.textContent = TEXT.match.zoneName(zone.id);
				label.id = `pitch-zone-${zone.id}`;
				const chips = document.createElement("div");
				chips.className = "line-chips";
				for (const [idx, id] of players.entries()) {
					if (id === null) {
						const empty = document.createElement("span");
						empty.textContent = TEXT.match.tacticalUnassigned;
						chips.appendChild(empty);
						continue;
					}
					const button = playerChip(id, label.id, false);
					button.addEventListener("click", () =>
						tacticalEnabled
							? selectTacticalSlot({ zoneId: zone.id, idx })
							: onPitchClick(zone.id, idx),
					);
					pitchControls.push({ zoneId: zone.id, idx, id, button });
					chips.appendChild(button);
				}
				row.append(label, chips);
				els.pitchRows.appendChild(row);
			}
			const row = document.createElement("div");
			row.className = "line-row";
			const label = document.createElement("span");
			label.className = "zone-label";
			label.textContent = TEXT.match.keeperLine;
			label.id = "pitch-keeper";
			const chips = document.createElement("div");
			chips.className = "line-chips";
			if (keeperId === null && !canSelectVacantKeeper()) {
				const status = document.createElement("span");
				status.className = "keeper-unassigned-status";
				status.textContent = live.limited
					? TEXT.match.keeperChooseInSetup
					: TEXT.match.keeperChooseBeforeKickoff;
				chips.appendChild(status);
			} else {
				const chip =
					keeperId === null
						? document.createElement("button")
						: playerChip(keeperId, label.id, true);
				if (keeperId === null) {
					chip.type = "button";
					chip.className = "keeper-unassigned";
					chip.textContent = TEXT.match.chooseKeeper;
					chip.setAttribute("aria-describedby", label.id);
				}
				chip.addEventListener("click", toggleKeeperPanel);
				keeperControl = { id: keeperId, button: chip };
				chips.appendChild(chip);
			}
			row.append(label, chips);
			els.pitchRows.appendChild(row);
			if (focused) focusPitchSlot(focused);
			else if (keeperFocused)
				(keeperControl?.button ?? pitchControls[0]?.button)?.focus();
		}
		for (const entry of pitchControls) {
			entry.button.disabled = live.clock.phase === "finished";
			setSelected(
				entry.button,
				tacticalEnabled
					? tacticalDraft?.first.zoneId === entry.zoneId &&
							tacticalDraft.first.idx === entry.idx
					: live.selected?.zoneId === entry.zoneId &&
							live.selected.idx === entry.idx,
			);
		}
		if (keeperControl) {
			keeperControl.button.disabled = !canOpenKeeperPanel();
			setAttribute(
				keeperControl.button,
				"aria-expanded",
				String(keeperPanelOpen),
			);
		}
	}

	// ---------------- goalkeeper ----------------

	let keeperPanelOpen = false;

	/**
	 * Who may take over in goal: available players other than the keeper,
	 * marked goalkeepers first, then everyone else in squad order.
	 */
	function keeperCandidates(): string[] {
		if (!live) return [];
		const { schedulerState: state, currentAssignment, limited } = live;
		const available = state.order.filter(
			(id) =>
				id !== state.keeperId &&
				actualKeeperCandidateAllowed(
					state,
					currentAssignment,
					id,
					limited?.sittingOut,
				),
		);
		const goalkeepers = available.filter((id) =>
			live?.goalkeepers.includes(id),
		);
		return [
			...goalkeepers,
			...available.filter((id) => !goalkeepers.includes(id)),
		];
	}

	function fillKeeperOptions(
		select: HTMLSelectElement,
		ids: readonly string[],
		selected: string | null,
	): void {
		const optionLabels = rosterLabels(
			(live?.schedulerState.order ?? []).map((id) => ({
				id,
				name: live?.goalkeepers.includes(id)
					? TEXT.match.goalkeeperOption(nameOf(id))
					: nameOf(id),
			})),
		);
		select.replaceChildren(
			...ids.map((id) => {
				const option = document.createElement("option");
				option.value = id;
				option.textContent = optionLabels.get(id) ?? nameOf(id);
				option.selected = id === selected;
				return option;
			}),
		);
	}

	function canSelectVacantKeeper(): boolean {
		return (
			live !== null &&
			keeperSelectionAllowed(
				live.clock.phase,
				null,
				live.limited === null && live.substitutions.kind === "free",
			)
		);
	}

	function canOpenKeeperPanel(): boolean {
		return (
			live !== null &&
			keeperSelectionAllowed(
				live.clock.phase,
				live.schedulerState.keeperId,
				live.limited === null && live.substitutions.kind === "free",
			)
		);
	}

	function toggleKeeperPanel(): void {
		if (!canOpenKeeperPanel()) return;
		if (tacticalEnabled) {
			tacticalEnabled = false;
			tacticalDraft = null;
			render();
		}
		keeperPanelOpen = !keeperPanelOpen;
		renderKeeperPanel();
		renderPitch();
	}

	function renderKeeperPanel(selected = ""): void {
		const keeperId = live?.schedulerState.keeperId ?? null;
		const open = keeperPanelOpen && canOpenKeeperPanel();
		els.keeperPanel.classList.toggle("show", open);
		if (!open) return;
		els.keeperPanelText.textContent =
			keeperId === null
				? TEXT.match.keeperNotChosen
				: TEXT.match.keeperInGoal(nameOf(keeperId));
		const candidates = keeperCandidates();
		fillKeeperOptions(els.keeperPanelSelect, candidates, selected);
		const blank = document.createElement("option");
		blank.value = "";
		blank.textContent = TEXT.match.chooseKeeper;
		els.keeperPanelSelect.prepend(blank);
		els.keeperPanelSelect.value = candidates.includes(selected) ? selected : "";
		els.keeperPanelConfirm.disabled = els.keeperPanelSelect.value === "";
	}

	function confirmKeeperChange(): void {
		if (!canOpenKeeperPanel()) return;
		const next = els.keeperPanelSelect.value;
		if (!next) return;
		if (!switchKeeper(next)) {
			// Nobody may take the new keeper's seat: say so, keep the panel open.
			els.keeperPanelText.textContent = TEXT.match.keeperChangeBlocked(
				nameOf(next),
			);
			return;
		}
		const wasFocused = els.keeperPanel.contains(document.activeElement);
		keeperPanelOpen = false;
		renderKeeperPanel();
		render();
		if (wasFocused) keeperControl?.button.focus();
	}

	let sparsePeriodKey: string | null = null;
	function currentSparseKey(): string | null {
		if (
			!live ||
			live.limited ||
			live.clock.phase !== "periodBreak" ||
			(live.nextKeeperId ?? live.schedulerState.keeperId) !==
				live.schedulerState.keeperId
		)
			return null;
		return JSON.stringify([
			live.matchId,
			live.clock.period,
			live.schedulerState.keeperId,
			live.currentAssignment,
			live.schedulerState.order,
			Object.values(live.schedulerState.players).map((player) => [
				player.id,
				player.unavailable,
			]),
		]);
	}
	function paintSparsePeriod(): void {
		if (sparsePeriodKey !== null && sparsePeriodKey !== currentSparseKey()) {
			sparsePeriodKey = null;
			if (els.clockNotice.textContent === TEXT.match.periodSparseOffer)
				els.clockNotice.textContent = TEXT.match.periodBlocked;
		}
		els.sparsePeriodBtn.hidden = sparsePeriodKey === null;
		els.sparsePeriodBtn.disabled = sparsePeriodKey === null;
	}
	/** During a break: keep the keeper, or pick who plays in goal next period. */
	function renderBreakKeeper(): void {
		paintSparsePeriod();
		if (!live) return;
		const keeperId = live.schedulerState.keeperId;
		const show = live.clock.phase === "periodBreak" && keeperId !== null;
		els.breakKeeperField.hidden = !show;
		if (!show || keeperId === null) return;
		const { schedulerState, currentAssignment, limited } = live;
		const options = [keeperId, ...keeperCandidates()].filter((id) =>
			actualKeeperCandidateAllowed(
				schedulerState,
				currentAssignment,
				id,
				limited?.sittingOut,
			),
		);
		const selected = live.nextKeeperId ?? keeperId;
		const key = JSON.stringify([
			live.matchId,
			options,
			selected,
			labelRevision,
		]);
		if (els.breakKeeperSelect.dataset.key === key) return;
		els.breakKeeperSelect.dataset.key = key;
		fillKeeperOptions(els.breakKeeperSelect, options, selected);
		if (!options.includes(selected)) {
			els.breakKeeperSelect.prepend(new Option(TEXT.match.chooseKeeper, ""));
			els.breakKeeperSelect.value = "";
		}
	}

	function renderBench(): void {
		if (!live) return;
		const key = JSON.stringify([
			live.matchId,
			live.currentAssignment.bench.map((id) => [id, nameOf(id)]),
		]);
		if (benchKey !== key) {
			const focused = benchControls.find(
				(entry) => entry.button === document.activeElement,
			);
			benchKey = key;
			benchControls = [];
			els.benchList.replaceChildren();
			if (live.currentAssignment.bench.length === 0) {
				const empty = document.createElement("p");
				empty.className = "empty-state";
				empty.textContent = TEXT.match.emptyBench;
				els.benchList.appendChild(empty);
			}
			for (const [idx, id] of live.currentAssignment.bench.entries()) {
				const button = benchChip(id, idx);
				benchControls.push({ id, button });
				els.benchList.appendChild(button);
			}
			if (focused) {
				const target =
					benchControls.find((entry) => entry.id === focused.id)?.button ??
					pitchControls.find((entry) => entry.id === focused.id)?.button ??
					(keeperControl?.id === focused.id
						? keeperControl.button
						: undefined) ??
					benchControls[0]?.button;
				if (target) target.focus();
				else focusPitchSlot(null);
			}
		}
		const rests = currentRests();
		for (const [idx, { id, button }] of benchControls.entries()) {
			button.disabled = live.clock.phase === "finished";
			const selected = live.pendingBenchIdx === idx;
			setSelected(button, selected);
			button.classList.toggle("is-target", !selected && live.selected !== null);
			const activeTemp = live.tempSwaps.find((t) => t.outId === id);
			updateBenchText(
				button,
				"bench-countdown",
				activeTemp
					? TEXT.match.backIn(formatTime(activeTemp.remainingSeconds))
					: null,
			);
			const ongoing = rests[id]?.find((r) => r.endedAt === null);
			updateBenchText(
				button,
				"bench-rest",
				ongoing ? TEXT.rest.resting(formatTime(ongoing.seconds)) : null,
			);
		}
	}

	/** Build a paragraph from plain text and bold (player name) parts, without innerHTML. */
	function sentence(
		parts: readonly (string | { bold: string })[],
	): HTMLElement {
		const p = document.createElement("p");
		for (const part of parts) {
			if (typeof part === "string") p.append(part);
			else {
				const strong = document.createElement("strong");
				strong.textContent = part.bold;
				p.appendChild(strong);
			}
		}
		return p;
	}

	function renderSwapPanel(): void {
		if (!live) return;
		let selected = live.selected;
		const outId = selected
			? live.currentAssignment.zones[selected.zoneId]?.[selected.idx]
			: undefined;
		if (selected && outId === undefined) {
			live.selected = null;
			live.pendingBenchIdx = null;
			selected = null;
		}
		const inId =
			selected && live.pendingBenchIdx !== null
				? live.currentAssignment.bench[live.pendingBenchIdx]
				: undefined;
		if (selected && live.pendingBenchIdx !== null && inId === undefined)
			live.pendingBenchIdx = null;
		const beforeKickoff = live.clock.phase === "beforeKickoff";
		const limited = live.limited !== null;
		const key = JSON.stringify([
			live.matchId,
			selected?.zoneId,
			selected?.idx,
			outId,
			outId === undefined ? null : nameOf(outId),
			live.pendingBenchIdx,
			inId,
			inId === undefined ? null : nameOf(inId),
			beforeKickoff,
			limited,
		]);
		if (swapPanelKey === key) return;
		const focused = els.swapPanel.contains(document.activeElement);
		const previousSlot = swapPanelSlot;
		swapPanelKey = key;
		swapPanelSlot = selected;
		els.swapPanel.replaceChildren();
		if (!selected || outId === undefined) {
			els.swapPanel.classList.remove("show");
			if (focused) focusPitchSlot(previousSlot);
			return;
		}
		els.swapPanel.classList.add("show");

		if (live.pendingBenchIdx === null) {
			els.swapPanel.appendChild(
				sentence([{ bold: nameOf(outId) }, TEXT.match.selected]),
			);
			const row = document.createElement("div");
			row.className = "row";
			const outBtn = document.createElement("button");
			outBtn.type = "button";
			outBtn.className = "btn-danger";
			outBtn.textContent = TEXT.match.outForMatch;
			const slot = selected;
			outBtn.addEventListener("click", () =>
				markUnavailable(slot.zoneId, slot.idx),
			);
			const cancelBtn = document.createElement("button");
			cancelBtn.type = "button";
			cancelBtn.className = "btn-cancel";
			cancelBtn.textContent = TEXT.match.cancel;
			cancelBtn.addEventListener("click", () => {
				if (live) live.selected = null;
				render();
			});
			row.appendChild(outBtn);
			row.appendChild(cancelBtn);
			els.swapPanel.appendChild(row);
		} else if (inId !== undefined) {
			els.swapPanel.appendChild(
				sentence([
					{ bold: nameOf(inId) },
					TEXT.match.goesInFor,
					{ bold: nameOf(outId) },
					beforeKickoff
						? "."
						: limited
							? TEXT.match.forGood
							: TEXT.match.howLong,
				]),
			);
			const row = document.createElement("div");
			row.className = "row";
			// With limited swaps a swap is for the rest of the match: no
			// temporary swaps (a replaced player could not come back anyway).
			const durations = limited || beforeKickoff ? [] : LIMITS.tempSwapSeconds;
			durations.forEach((secs) => {
				const b = document.createElement("button");
				b.type = "button";
				b.className = "btn-chip";
				b.textContent = TEXT.match.minutes(secs / 60);
				b.addEventListener("click", () => commitTempSwap(secs));
				row.appendChild(b);
			});
			const untilNext = document.createElement("button");
			untilNext.type = "button";
			untilNext.className = "btn-chip";
			untilNext.textContent = beforeKickoff
				? TEXT.match.confirmStartingChange
				: limited
					? TEXT.match.swapNowLimited
					: TEXT.match.untilNextSwap;
			untilNext.addEventListener("click", () => commitTempSwap(null));
			row.appendChild(untilNext);
			const cancelBtn = document.createElement("button");
			cancelBtn.type = "button";
			cancelBtn.className = "btn-cancel";
			cancelBtn.textContent = TEXT.match.cancel;
			cancelBtn.addEventListener("click", () => {
				if (live) {
					live.selected = null;
					live.pendingBenchIdx = null;
				}
				render();
			});
			row.appendChild(cancelBtn);
			els.swapPanel.appendChild(row);
		}
		if (focused) focusPitchSlot(previousSlot ?? selected);
	}

	function renderAlertBanner(): void {
		if (!live) return;
		const currentLive = live;
		const unavailableIds = currentLive.schedulerState.order.filter(
			(id) => currentLive.schedulerState.players[id]?.unavailable,
		);
		// The banner is role="alert" and render() runs every clock tick; only
		// rebuild when the list changes so screen readers don't re-announce it.
		const key = JSON.stringify(unavailableIds.map((id) => [id, nameOf(id)]));
		if (els.alertList.dataset.key === key) return;
		els.alertList.dataset.key = key;
		els.alertList.innerHTML = "";
		if (unavailableIds.length === 0) {
			els.alertBanner.classList.remove("show");
			return;
		}
		els.alertBanner.classList.add("show");
		unavailableIds.forEach((id) => {
			const row = document.createElement("div");
			row.className = "alert-row";
			const span = document.createElement("span");
			span.textContent = TEXT.match.notPlayingToday(nameOf(id));
			const btn = document.createElement("button");
			btn.type = "button";
			btn.textContent = TEXT.match.backInSquad;
			if (nameOf(id) !== rawNameOf(id))
				btn.setAttribute(
					"aria-label",
					`${TEXT.match.backInSquad}: ${nameOf(id)}`,
				);
			btn.addEventListener("click", () => {
				// Rows outlive a single render now, so resolve the match at click time.
				if (!live) return;
				setUnavailable(live.schedulerState, id, false);
				if (live.limited) {
					// With limited swaps nothing rebuilds the lineup: back on the bench.
					const assignment = live.currentAssignment;
					const onPitch = Object.values(assignment.zones).flat().includes(id);
					if (!onPitch && !assignment.bench.includes(id))
						assignment.bench.push(id);
					replanLimited();
				}
				render();
			});
			row.appendChild(span);
			row.appendChild(btn);
			els.alertList.appendChild(row);
		});
	}

	function nameColumn(
		title: string,
		className: string,
		ids: readonly string[],
		emptyText: string,
	): HTMLElement {
		const col = document.createElement("div");
		col.className = `next-col ${className}`;
		const h = document.createElement("h3");
		h.textContent = title;
		col.appendChild(h);
		if (ids.length === 0) {
			const p = document.createElement("span");
			p.className = "next-empty";
			p.textContent = emptyText;
			col.appendChild(p);
			return col;
		}
		const list = document.createElement("ul");
		list.className = "next-names";
		for (const id of ids) {
			const li = document.createElement("li");
			li.textContent = nameOf(id);
			list.appendChild(li);
		}
		col.appendChild(list);
		return col;
	}

	/**
	 * The warning before a swap: one row per substitution, each with Klart.
	 * The rows are rebuilt only when the substitutions change, so keyboard
	 * focus stays put while the countdown ticks, and the screen reader hears
	 * the warning once when it starts and once when the swap is due.
	 */
	function renderSwapWarning(): void {
		if (!live?.pendingSwap) return;
		const { remainingSeconds, due } = swapStatus(live);
		const chains = pendingChains();
		const rowsKey = JSON.stringify([
			chains,
			changedSuggestion(live.pendingSwap),
			live.pendingSwap.unavailable,
			live.pendingSwap.next,
			labelRevision,
		]);

		let status = els.previewBody.querySelector<HTMLElement>(
			".swap-warning-status",
		);
		if (!status || els.previewBody.dataset.rows !== rowsKey) {
			els.previewBody.dataset.rows = rowsKey;
			els.previewBody.replaceChildren();
			status = document.createElement("p");
			status.className = "swap-warning-status";
			els.previewBody.append(status, swapRows(chains, live.pendingSwap));
			if (live.pendingSwap.unavailable) {
				const problem = document.createElement("p");
				problem.className = "hint";
				problem.textContent = TEXT.match.noSafeAutomatic;
				els.previewBody.append(problem);
			}
			if (changedSuggestion(live.pendingSwap)) {
				const hint = document.createElement("p");
				hint.className = "hint";
				hint.textContent = TEXT.match.editedNext;
				els.previewBody.append(hint);
				const list = document.createElement("ul");
				for (const zone of [...live.format.zones].reverse()) {
					const li = document.createElement("li");
					li.textContent = `${TEXT.match.zoneName(zone.id)}: ${(live.pendingSwap.next.zones[zone.id] ?? []).map(nameOf).join(", ")}`;
					list.append(li);
				}
				const bench = document.createElement("li");
				bench.textContent = `${TEXT.match.benchLine}: ${live.pendingSwap.next.bench.map(nameOf).join(", ")}`;
				list.append(bench);
				els.previewBody.append(list);
				if (chains.length === 0) {
					const done = document.createElement("button");
					done.type = "button";
					done.className = "btn btn-primary";
					done.textContent = TEXT.match.confirmPositions;
					previewFocusKeys.set(done, "confirm-positions");
					const pending = live.pendingSwap;
					const planned = JSON.stringify(pending.next);
					done.addEventListener("click", () => {
						if (
							live?.pendingSwap !== pending ||
							JSON.stringify(pending.next) !== planned
						)
							return;
						finishSwap();
						refreshClock();
						render();
					});
					els.previewBody.append(done);
				}
			}
		}
		status.textContent = due
			? TEXT.match.swapNow
			: TEXT.match.swapIn(formatTime(remainingSeconds));

		const announcement = due
			? TEXT.match.swapNow
			: TEXT.match.swapAnnouncement(
					chains.map((c) =>
						TEXT.match.substitution(nameOf(c.inId), nameOf(c.outId)),
					),
				);
		const announceKey = due ? "due" : `warning:${rowsKey}`;
		if (els.swapAnnouncer.dataset.key !== announceKey) {
			els.swapAnnouncer.dataset.key = announceKey;
			els.swapAnnouncer.textContent = announcement;
		}
	}

	function swapRows(
		chains: readonly SubstitutionChain[],
		pending: PendingSwap,
	): HTMLElement {
		if (chains.length === 0) {
			const same = document.createElement("p");
			same.className = "preview-none";
			same.textContent = TEXT.match.sameTeam;
			return same;
		}
		const list = document.createElement("ul");
		list.className = "swap-list";
		for (const chain of chains) {
			const item = document.createElement("li");
			item.className = "swap-item";
			const text = document.createElement("div");
			const main = document.createElement("span");
			main.className = "swap-title";
			main.textContent = TEXT.match.substitution(
				nameOf(chain.inId),
				nameOf(chain.outId),
			);
			text.appendChild(main);
			for (const move of chain.moves) {
				const line = document.createElement("span");
				line.className = "swap-move";
				line.textContent = TEXT.match.moves(
					nameOf(move.playerId),
					TEXT.match.zoneName(move.to),
				);
				text.appendChild(line);
			}
			const done = document.createElement("button");
			done.type = "button";
			done.className = "btn btn-primary";
			done.textContent = TEXT.match.done;
			previewFocusKeys.set(done, JSON.stringify([chain.inId, chain.outId]));
			done.setAttribute(
				"aria-label",
				TEXT.match.doneLabel(nameOf(chain.inId), nameOf(chain.outId)),
			);
			done.addEventListener("click", () => {
				if (live?.pendingSwap !== pending) return;
				confirmChain(chain);
				refreshClock();
				render();
			});
			item.append(text, done);
			list.appendChild(item);
		}
		return list;
	}

	function changedSuggestion(swap: PendingSwap): boolean {
		return (
			swap.automatic !== undefined &&
			JSON.stringify(swap.automatic) !== JSON.stringify(swap.next)
		);
	}

	function invalidatePendingSwap(): void {
		if (!live?.pendingSwap) return;
		live.pendingSwap = null;
		closeNextEditor();
		delete els.previewBody.dataset.rows;
		delete els.nextEditor.dataset.key;
	}

	function closeNextEditor(): void {
		editing = null;
		draftSelection = null;
	}

	function renderNextEditor(): void {
		if (!live) return;
		const pending = live.pendingSwap;
		if (editing !== pending || pending === null || pending.confirmed)
			closeNextEditor();
		const open = editing !== null;
		els.editNextBtn.hidden =
			open ||
			live.clock.phase !== "playing" ||
			pending?.confirmed === true ||
			(live.limited !== null && !pending && !editableOccasion());
		els.nextEditor.hidden = !open;
		els.previewBody.hidden = open;
		if (!open || !pending) return;
		const key = JSON.stringify([pending.next, draftSelection, labelRevision]);
		if (els.nextEditor.dataset.key === key) return;
		els.nextEditor.dataset.key = key;
		const group = document.createElement("div");
		group.setAttribute("role", "group");
		group.setAttribute("aria-label", TEXT.match.nextEditorTitle);
		const hint = document.createElement("p");
		hint.className = "hint";
		hint.textContent = TEXT.match.nextEditorHint;
		group.append(hint);
		function row(label: string, ids: readonly string[]): void {
			const line = document.createElement("div");
			line.className = "preview-line";
			const tag = document.createElement("span");
			tag.className = "zone-tag";
			tag.textContent = label;
			line.append(tag);
			for (const id of ids) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "btn-chip";
				button.textContent = nameOf(id);
				previewFocusKeys.set(button, JSON.stringify([id]));
				button.setAttribute("aria-pressed", String(draftSelection === id));
				button.addEventListener("click", () => {
					if (!pending || live?.pendingSwap !== pending || editing !== pending)
						return;
					if (draftSelection === id) draftSelection = null;
					else if (draftSelection === null) draftSelection = id;
					else {
						exchangeAssignmentPlayers(pending.next, draftSelection, id);
						draftSelection = null;
					}
					render();
				});
				line.append(button);
			}
			group.append(line);
		}
		for (const zone of [...live.format.zones].reverse())
			row(TEXT.match.zoneName(zone.id), pending.next.zones[zone.id] ?? []);
		row(TEXT.match.benchLine, pending.next.bench);
		const controls = document.createElement("div");
		controls.className = "row";
		const reset = document.createElement("button");
		reset.type = "button";
		reset.className = "btn-chip";
		reset.textContent = TEXT.match.resetNext;
		previewFocusKeys.set(reset, "reset");
		reset.addEventListener("click", () => {
			if (live?.pendingSwap !== pending || !pending.automatic) return;
			pending.next = cloneAssignment(pending.automatic);
			draftSelection = null;
			render();
		});
		const done = document.createElement("button");
		done.type = "button";
		done.className = "btn btn-primary";
		done.textContent = TEXT.match.doneEditing;
		previewFocusKeys.set(done, "done");
		done.addEventListener("click", () => {
			closeNextEditor();
			refreshClock();
			render();
		});
		controls.append(reset, done);
		group.append(controls);
		els.nextEditor.replaceChildren(group);
	}

	function renderPreview(): void {
		if (!live) return;
		const active = document.activeElement;
		const inEditor = els.nextEditor.contains(active);
		const inPreview = els.previewBody.contains(active);
		if (active !== els.editNextBtn && !inEditor && !inPreview) {
			renderPreviewContent();
			return;
		}

		renderPreviewContent();
		if (
			active instanceof HTMLElement &&
			active.isConnected &&
			!active.hidden &&
			!(inEditor && els.nextEditor.hidden) &&
			!(inPreview && els.previewBody.hidden)
		)
			return;

		// Move focus only when the focused control was removed or hidden.
		const focusKey =
			active instanceof HTMLElement ? previewFocusKeys.get(active) : undefined;
		const visible = els.nextEditor.hidden ? els.previewBody : els.nextEditor;
		const controls = [
			...visible.querySelectorAll<HTMLElement>("button, summary"),
		];
		const same = focusKey
			? controls.find((control) => previewFocusKeys.get(control) === focusKey)
			: undefined;
		const edit = els.editNextBtn.hidden ? undefined : els.editNextBtn;
		(
			same ??
			(inEditor ? edit : undefined) ??
			controls[0] ??
			edit ??
			els.nextTitle
		).focus();
	}

	function renderPreviewContent(): void {
		if (!live) return;
		renderNextEditor();
		els.previewBody.parentElement?.classList.toggle(
			"heads-up",
			live.pendingSwap !== null,
		);
		if (live.pendingSwap) {
			delete els.previewBody.dataset.plan;
			freePreviewKey = null;
			renderSwapWarning();
			return;
		}
		delete els.previewBody.dataset.rows;
		delete els.swapAnnouncer.dataset.key;
		if (els.swapAnnouncer.textContent !== "")
			els.swapAnnouncer.textContent = "";
		if (live.limited) {
			freePreviewKey = null;
			renderLimitedPlan();
			return;
		}
		delete els.previewBody.dataset.plan;
		let next: RotationAssignment;
		try {
			next = generateRotation(live.schedulerState);
		} catch (err) {
			freePreviewKey = null;
			const p = document.createElement("p");
			p.className = "preview-none";
			p.textContent =
				err instanceof SchedulingError
					? TEXT.match.schedulingProblem(err.problem)
					: TEXT.match.cannotPlanNextSwap;
			els.previewBody.replaceChildren(p);
			return;
		}
		const { comingIn, goingOut } = lineupChanges(live.currentAssignment, next);
		const zonesTopFirst = [...live.format.zones].reverse();
		const players = (ids: readonly string[]) =>
			ids.map((id) => [id, nameOf(id)]);
		const key = JSON.stringify([
			live.matchId,
			zonesTopFirst.map((zone) => [
				zone.id,
				players(next.zones[zone.id] ?? []),
			]),
			players(next.bench),
			players(comingIn),
			players(goingOut),
		]);
		if (freePreviewKey === key) return;
		freePreviewKey = key;

		const summary = document.createElement("div");
		summary.className = "next-summary";
		summary.appendChild(
			nameColumn(
				TEXT.match.comingIn,
				"next-in",
				comingIn,
				TEXT.match.noneComingIn,
			),
		);
		summary.appendChild(
			nameColumn(
				TEXT.match.goingOut,
				"next-out",
				goingOut,
				TEXT.match.noneGoingOut,
			),
		);
		let lineup =
			els.previewBody.querySelector<HTMLDetailsElement>(".next-lineup");
		if (lineup) {
			els.previewBody.querySelector(".next-summary")?.replaceWith(summary);
			// Keep the native disclosure and its focused summary mounted.
			while (lineup.childElementCount > 1) lineup.lastElementChild?.remove();
		} else {
			lineup = document.createElement("details");
			lineup.className = "next-lineup";
			const lineupSummary = document.createElement("summary");
			lineupSummary.textContent = TEXT.match.showFullLineup;
			lineup.appendChild(lineupSummary);
			els.previewBody.replaceChildren(summary, lineup);
		}
		for (const zone of zonesTopFirst) {
			const row = document.createElement("div");
			row.className = "preview-line";
			const tag = document.createElement("span");
			tag.className = "zone-tag";
			tag.textContent = TEXT.match.zoneName(zone.id);
			row.appendChild(tag);
			(next.zones[zone.id] ?? []).forEach((id) => {
				const c = document.createElement("span");
				c.className = "chip-ghost";
				c.textContent = nameOf(id);
				if (comingIn.includes(id)) {
					// Colour marks incoming players visually; the hidden text says it
					// for screen readers, so the legend isn't colour-only.
					c.classList.add("is-new");
					const sr = document.createElement("span");
					sr.className = "visually-hidden";
					sr.textContent = TEXT.match.comingInHint;
					c.appendChild(sr);
				}
				row.appendChild(c);
			});
			lineup.appendChild(row);
		}
		const benchRow = document.createElement("div");
		benchRow.className = "preview-line";
		const benchTag = document.createElement("span");
		benchTag.className = "zone-tag";
		benchTag.textContent = TEXT.match.benchLine;
		benchRow.appendChild(benchTag);
		next.bench.forEach((id) => {
			const c = document.createElement("span");
			c.className = "chip-ghost";
			c.textContent = nameOf(id);
			benchRow.appendChild(c);
		});
		lineup.appendChild(benchRow);
		const legend = document.createElement("p");
		legend.className = "hint";
		legend.textContent = TEXT.match.comingInLegend;
		lineup.appendChild(legend);
	}

	function renderPlaytime(): void {
		if (!live) return;
		const currentLive = live;
		els.playtimeList.innerHTML = "";
		const onPitch = new Set(Object.values(live.currentAssignment.zones).flat());
		const maxSeconds = Math.max(
			1,
			...currentLive.schedulerState.order.map(
				(id) => currentLive.schedulerState.players[id]?.totalSeconds ?? 0,
			),
		);
		currentLive.schedulerState.order.forEach((id) => {
			const p = currentLive.schedulerState.players[id];
			if (!p) return;
			const inGoal = id === currentLive.schedulerState.keeperId;
			const sittingOut = currentLive.limited?.sittingOut.includes(id) ?? false;
			const status = p.unavailable
				? "out"
				: onPitch.has(id) || inGoal
					? "on-pitch"
					: "on-bench";
			const row = document.createElement("div");
			row.className = `pt-row${status === "on-bench" ? " is-bench" : ""}`;
			const nameEl = document.createElement("span");
			nameEl.className = `pt-name ${status}`;
			nameEl.textContent = nameOf(id);
			if (status === "on-pitch" || sittingOut) {
				const tag = document.createElement("span");
				tag.className = "pt-status";
				tag.textContent = sittingOut
					? TEXT.match.sittingOut
					: inGoal
						? TEXT.match.inGoal
						: TEXT.match.onPitch;
				nameEl.appendChild(tag);
			}
			const timeEl = document.createElement("span");
			timeEl.className = "pt-time";
			timeEl.textContent = formatTime(p.totalSeconds);
			const bar = document.createElement("div");
			bar.className = "pt-bar";
			bar.setAttribute("aria-hidden", "true");
			const fill = document.createElement("span");
			fill.style.width = `${(p.totalSeconds / maxSeconds) * 100}%`;
			bar.appendChild(fill);
			row.appendChild(nameEl);
			row.appendChild(timeEl);
			row.appendChild(bar);
			els.playtimeList.appendChild(row);
		});
	}

	function render(save = true): void {
		if (!live) return;
		// Inside a live region: skip identical writes so ticks don't re-announce.
		const rotationText = String(live.rotationIndex + 1);
		if (els.rotationLabel.textContent !== rotationText)
			els.rotationLabel.textContent = rotationText;
		els.fairnessLabel.textContent = applies(
			"equalPlaytime",
			live.substitutions.kind,
		)
			? TEXT.match.fairness(formatTime(fairnessSpread(live.schedulerState)))
			: "";
		renderTactical();
		const beforeKickoff = live.clock.phase === "beforeKickoff";
		els.kickoffHint.hidden = !beforeKickoff || tacticalEnabled;
		els.livePositionHint.hidden =
			live.clock.phase !== "playing" || tacticalEnabled;
		els.undoBtn.hidden =
			beforeKickoff || live.clock.phase === "finished" || live.limited !== null;
		els.addLateBtn.disabled = live.clock.phase === "finished";
		els.tempSwapHint.hidden =
			beforeKickoff || live.limited !== null || tacticalEnabled;
		renderLimitedStatus();
		if (keeperPanelOpen && !canOpenKeeperPanel()) {
			keeperPanelOpen = false;
			renderKeeperPanel();
		}
		renderPitch();
		renderBreakKeeper();
		renderBench();
		renderSwapPanel();
		renderAlertBanner();
		renderPreview();
		renderPlaytime();
		if (save) persist();
	}

	// ---------------- interactions ----------------

	function onPitchClick(zoneId: string, idx: number): void {
		if (!live || live.clock.phase === "finished") return;
		reconcileRests();
		const selected = live.selected;
		if (selected?.zoneId === zoneId && selected.idx === idx) {
			live.selected = null;
		} else if (
			selected &&
			live.pendingBenchIdx === null &&
			(live.clock.phase === "beforeKickoff" || live.clock.phase === "playing")
		) {
			// A second explicitly selected position is a lineup edit, not a swap
			// event. After kickoff the actual position change is recorded.
			if (
				swapPitchPositions(live.currentAssignment, selected, { zoneId, idx })
			) {
				if (live.clock.phase === "playing") {
					live.timeline.push({
						type: "coachChange",
						kind: "position",
						at: now(),
						period: live.clock.period,
					});
					// Keep a timed rest attached to the player when their cover changes position.
					for (const swap of live.tempSwaps) {
						for (const [zone, ids] of Object.entries(
							live.currentAssignment.zones,
						)) {
							const seat = ids.indexOf(swap.inId);
							if (seat >= 0) {
								swap.zoneId = zone;
								swap.idx = seat;
							}
						}
					}
					noteLineup();
				}
				replanLimited();
			}
			live.selected = null;
		} else {
			live.selected = { zoneId, idx };
		}
		live.pendingBenchIdx = null;
		render();
	}

	function onBenchClick(idx: number): void {
		if (!live?.selected || live.clock.phase === "finished") return;
		live.pendingBenchIdx = idx;
		render();
	}

	function commitTempSwap(durationSeconds: number | null): void {
		if (
			!live?.selected ||
			live.clock.phase === "finished" ||
			live.pendingBenchIdx === null
		)
			return;
		const { zoneId, idx } = live.selected;
		const outId = live.currentAssignment.zones[zoneId]?.[idx];
		const inId = live.currentAssignment.bench[live.pendingBenchIdx];
		const planned = live.pendingSwap;
		const followsSuggestion =
			planned &&
			substitutionChains(
				live.currentAssignment,
				planned.automatic ?? planned.next,
			).some(
				(c) =>
					c.inId === inId &&
					c.outId === outId &&
					c.zoneId === zoneId &&
					c.moves.length === 0,
			) &&
			durationSeconds === null;
		// Obtain the event identifier before changing the lineup.
		const eventId =
			(live.limited || live.pendingSwap) &&
			live.clock.phase !== "beforeKickoff" &&
			inId !== undefined &&
			outId !== undefined
				? newId()
				: null;
		const swap = swapWithBench(
			live.currentAssignment,
			zoneId,
			idx,
			live.pendingBenchIdx,
			durationSeconds,
		);
		if (swap === undefined) return;
		reconcileRests();
		if (swap) live.tempSwaps.push(swap);
		if (eventId !== null && inId !== undefined && outId !== undefined) {
			// A swap off the plan is made at once; the rest is planned again.
			const broken = recordSwap(
				eventId,
				inId,
				outId,
				zoneId,
				live.pendingSwap?.plannedAt ?? now(),
			);
			if (live.limited) live.limited.notice = broken.length > 0 ? broken : null;
			if (
				live.pendingSwap &&
				live.clock.phase === "playing" &&
				!followsSuggestion
			)
				recordRotationOverride(live.pendingSwap);
			live.pendingSwap = null;
			closeNextEditor();
		} else if (live.clock.phase === "playing") {
			live.timeline.push({
				type: "coachChange",
				kind: "manual",
				at: now(),
				period: live.clock.period,
			});
		}
		live.selected = null;
		live.pendingBenchIdx = null;
		noteLineup();
		replanLimited();
		render();
	}

	function markUnavailable(zoneId: string, idx: number): void {
		if (!live || live.clock.phase === "finished") return;
		const playerId = live.currentAssignment.zones[zoneId]?.[idx];
		if (live.limited) {
			takeOutWithinRules(zoneId, idx);
		} else {
			takeOutForMatch(live.schedulerState, live.currentAssignment, zoneId, idx);
			if (playerId !== undefined) {
				live.timeline.push({
					type: "outForMatch",
					at: now(),
					period: live.clock.period,
					playerId,
				});
			}
		}
		// The planned swap may include the player; plan it again.
		live.pendingSwap = null;
		noteLineup();
		live.selected = null;
		live.pendingBenchIdx = null;
		replanLimited();
		render();
	}

	/**
	 * Take a player out for the rest of a match with limited swaps. The
	 * least-played bench player who may come on covers, but only if the
	 * rules still allow one more substitute (and, during play, one more
	 * occasion); otherwise the team plays one short and the coach is told.
	 */
	function takeOutWithinRules(zoneId: string, idx: number): void {
		const rules = limitedRules();
		const zone = live?.currentAssignment.zones[zoneId];
		const playerId = zone?.[idx];
		if (!live || !rules || !zone || playerId === undefined) return;
		const state = live.schedulerState;
		const usage = substitutionUsage(live.timeline, rules);
		const occasionLeft =
			live.clock.phase !== "playing" ||
			rules.occasions === null ||
			usage.occasions < rules.occasions;
		const been = everOnPitch(live.timeline);
		const cover =
			usage.substitutesIn < rules.substitutesIn && occasionLeft
				? live.currentAssignment.bench
						.filter(
							(id) =>
								id !== playerId &&
								!state.players[id]?.unavailable &&
								(rules.reEntry || !been.has(id)),
						)
						.sort(
							(a, b) =>
								(state.players[a]?.totalSeconds ?? 0) -
								(state.players[b]?.totalSeconds ?? 0),
						)[0]
				: undefined;
		const eventId =
			cover !== undefined && live.clock.phase !== "beforeKickoff"
				? newId()
				: null;
		setUnavailable(state, playerId, true);
		live.timeline.push({
			type: "outForMatch",
			at: now(),
			period: live.clock.period,
			playerId,
		});
		if (cover === undefined) {
			zone.splice(idx, 1);
			return;
		}
		zone[idx] = cover;
		live.currentAssignment.bench = live.currentAssignment.bench.filter(
			(id) => id !== cover,
		);
		// Before kickoff it is a change to the lineup, not a substitution.
		if (eventId !== null) recordSwap(eventId, cover, playerId, zoneId, now());
		if (live.limited) live.limited.notice = null;
	}

	// ---------------- clock ----------------
	// The rules live in core/matchClock.ts; here we only tick it once a second
	// while the match is running and show its state.

	/**
	 * The clock follows the device's wall clock, not the number of timer
	 * callbacks: a phone that pauses timers while the screen is locked, or a
	 * page that was reloaded, catches up the seconds it missed. The seconds
	 * are counted one by one, so swaps, rests, period ends and the timeline
	 * come out exactly as if the page had stayed open.
	 */
	function validActual(): boolean {
		return (
			live !== null &&
			actualAssignmentValid(
				live.schedulerState,
				live.currentAssignment,
				live.limited?.sittingOut,
			)
		);
	}

	function reconcileRests(): void {
		if (live)
			live.tempSwaps = reconcileTempSwaps(
				live.currentAssignment,
				live.tempSwaps,
				live.schedulerState,
				live.limited?.sittingOut,
			);
	}

	function ensureActual(): boolean {
		if (validActual()) {
			if (els.clockNotice.textContent === TEXT.match.invalidActual)
				els.clockNotice.textContent = "";
			return true;
		}
		stopTimer();
		refreshClock();
		els.clockNotice.textContent = TEXT.match.invalidActual;
		return false;
	}

	function tick(): void {
		if (live?.running !== true || live.clock.phase !== "playing") return;
		if (practicing && !practiceActive()) {
			stopTimer();
			return;
		}
		if (!ensureActual()) return;
		const passed = Math.floor((Date.now() - live.lastTickMs) / 1000);
		if (passed < 0) {
			// The device clock went backwards: start again from now and count
			// just the one second this timer call stands for.
			live.lastTickMs = Date.now() - 1000;
			countSeconds(1, { show: true });
			return;
		}
		// Less than a whole second since the last count (a timer that fired a
		// hair early, or right after catching up): nothing to add yet.
		if (passed >= 1) countSeconds(passed, { show: true });
	}

	/** One second of play; true if it ended the match. */
	function step(): boolean {
		if (live?.clock.phase !== "playing") return false;
		reconcileRests();
		applyElapsed(live.schedulerState, live.currentAssignment, 1);
		const restsBefore = live.tempSwaps.length;
		live.tempSwaps = tickTempSwaps(
			live.currentAssignment,
			live.tempSwaps,
			1,
			live.schedulerState,
			live.limited?.sittingOut,
		);
		const restEnded = live.tempSwaps.length < restsBefore;
		const result = tickClock(live.clock, live.plan);
		live.clock = result.clock;
		// A rest that ended changed the lineup; record it from this second.
		if (restEnded) {
			invalidatePendingSwap();
			live.selected = null;
			live.pendingBenchIdx = null;
			noteLineup();
		}
		let matchEnded = false;
		for (const event of result.events) {
			if (event.type === "matchEnded") matchEnded = true;
			if (event.type === "periodEnded") {
				noteMissedRotation();
				live.timeline.push({
					type: "periodEnd",
					at: now(),
					period: event.period,
				});
				live.pendingSwap = null;
				// The break rests everyone: no stretch carries over it.
				resetLoadInARow(live.schedulerState);
			}
		}
		if (live.clock.phase === "playing") prepareSwapWarning();
		return matchEnded;
	}

	/** Count `seconds` of play; returns how many were counted (a period end stops early). */
	function countSeconds(
		seconds: number,
		options: { show: boolean; simulated?: boolean },
	): number {
		if (!live || !ensureActual()) return 0;
		let matchEnded = false;
		let counted = 0;
		while (counted < seconds && live.clock.phase === "playing") {
			if (!ensureActual()) return counted;
			matchEnded = step() || matchEnded;
			counted++;
			if (!options.simulated) live.lastTickMs += 1000;
		}
		// A period end stops the clock; the coach starts the next period.
		if (live.clock.phase !== "playing") stopTimer();
		if (matchEnded) captureCompletionAudit();
		refreshClock();
		render(!matchEnded);
		if (matchEnded) finishMatch(options);
		return counted;
	}

	function captureCompletionAudit(): void {
		if (live?.clock.phase !== "finished") return;
		live.selected = null;
		live.pendingBenchIdx = null;
		closeNextEditor();
		keeperPanelOpen = false;
		renderKeeperPanel();
		els.lateArrivalPanel.classList.remove("show");
		if (!live.completionAudit)
			live.completionAudit = {
				createdAt: new Date().toISOString(),
				createdBy: loadCoachName().trim(),
				appVersion: __APP_VERSION__,
			};
	}

	/** The report from the timeline so far, as it would be saved. */
	function currentReport(): StoredReport | null {
		if (!live?.completionAudit) return null;
		return {
			schemaVersion: 1,
			matchId: live.matchId,
			savedAt: live.completionAudit.createdAt,
			createdBy: live.completionAudit.createdBy,
			appVersion: live.completionAudit.appVersion,
			formatLabel: live.format.label,
			...(live.tactics === undefined ? {} : { tactics: live.tactics }),
			match: live.match,
			report: buildReport({
				timeline: live.timeline,
				players: live.schedulerState.order.map((id) => ({
					id,
					name: rawNameOf(id),
				})),
				endedAt: now(),
				rules: live.substitutions,
			}),
		};
	}

	/** The match file: audit, setup, squad and the whole timeline. */
	function currentMatchFile(): MatchFile | null {
		if (!live?.completionAudit) return null;
		const { plan } = live;
		return newMatchFile({
			audit: {
				matchId: live.matchId,
				...live.completionAudit,
			},
			match: live.match,
			setup: {
				formatId: live.format.id,
				periods: plan.periods,
				periodSeconds: plan.periodSeconds,
				rotationSeconds: plan.rotationSeconds,
				substitutions: live.substitutions,
			},
			players: live.schedulerState.order.map((id) => ({
				id,
				name: rawNameOf(id),
				goalkeeper: live?.goalkeepers.includes(id) ?? false,
			})),
			timeline: live.timeline,
			endedAt: now(),
		});
	}

	/**
	 * The match is over: keep its report and its match file on this device
	 * (for the season history) and show the report. A match file that would
	 * not pass the same checks as an imported one is not kept.
	 */
	function finishMatch(
		options: { show: boolean; retry?: boolean } = { show: true },
	): void {
		if (
			live?.clock.phase !== "finished" ||
			liveTeamId === null ||
			tryActiveTeamId() !== liveTeamId
		) {
			els.clockNotice.textContent = TEXT.teamStorageBlocked;
			return;
		}
		if (!live.completionAudit) {
			const saved =
				legacyCompletionId === null
					? undefined
					: completion.savedReportFor(liveTeamId, legacyCompletionId);
			if (saved && options.show) callbacks.onShowReport(saved);
			else els.clockNotice.textContent = TEXT.legacyCompletionUnavailable;
			return;
		}
		if (!persist()) {
			els.clockNotice.textContent = TEXT.reportStorageBlocked;
			if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
			caughtUpTimer = null;
			return;
		}
		if (
			completionSnapshot === null ||
			completionSnapshot.report.matchId !== live.matchId
		) {
			const report = currentReport();
			if (!report) return;
			completionSnapshot = {
				teamId: liveTeamId,
				report,
				file: currentMatchFile(),
			};
		}
		const { teamId, report, file } = completionSnapshot;
		if (tryActiveTeamId() !== teamId) {
			els.clockNotice.textContent = TEXT.teamStorageBlocked;
			return;
		}
		const result = completion.keepCompletedMatch(teamId, report, file);
		savedCompletion = result.reportSaved
			? { ...report, historyStatus: result.historyStatus }
			: null;
		if (!result.reportSaved || result.historyStatus === "failed") {
			els.clockNotice.textContent = result.reportSaved
				? TEXT.matchHistoryStorageBlocked
				: TEXT.reportStorageBlocked;
			if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
			caughtUpTimer = null;
			if (!options.retry || !savedCompletion) return;
		}
		if (options.show && savedCompletion)
			callbacks.onShowReport(savedCompletion);
	}

	/** End the match now, in the middle of a period or during a break. */
	function endMatch(): void {
		if (!live) return;
		const { phase, period } = live.clock;
		if (phase !== "playing" && phase !== "periodBreak") return;
		if (phase === "playing") {
			stopTimer();
			noteMissedRotation();
			live.timeline.push({ type: "periodEnd", at: now(), period });
		}
		live.pendingSwap = null;
		live.clock = { ...live.clock, phase: "finished" };
		captureCompletionAudit();
		refreshClock();
		render(false);
		finishMatch();
	}

	function nextPracticeCheckpoint(): number | null {
		if (!live?.running || live.clock.phase !== "playing") return null;
		const rotation = swapStatus(live);
		const period = periodStatus(live.clock, live.plan);
		return !rotation.due &&
			rotation.remainingSeconds > 0 &&
			rotation.remainingSeconds < period.remainingSeconds
			? rotation.remainingSeconds
			: null;
	}

	/** Timer, period and buttons, all from the match state in one place. */
	function refreshClock(): void {
		if (!live) return;
		const { clock, plan } = live;
		const rotation = swapStatus(live);
		const period = periodStatus(clock, plan);
		const due = clock.phase === "playing" && rotation.due;
		const noPlan =
			live.limited !== null &&
			live.pendingSwap === null &&
			nextInPlayOccasion() === undefined;

		// Match time never restarts with a lineup change. The swap countdown
		// below remains independent and uses the next planned swap.
		els.timerDisplay.textContent = formatTime(matchSecond(clock, plan));
		els.timerDisplay.classList.toggle("done", due);
		els.clockCard.classList.toggle("is-due", due);
		els.timerProgress.style.width = `${rotation.progress * 100}%`;
		els.timerRemaining.textContent =
			clock.phase === "finished"
				? TEXT.match.matchOver
				: clock.phase === "periodBreak"
					? TEXT.match.periodOver(clock.period)
					: due
						? TEXT.match.swapDue(
								formatTime(rotation.lateSeconds),
								rotation.lateSeconds > 0,
							)
						: noPlan
							? TEXT.match.noMoreSwaps
							: TEXT.match.timeLeft(formatTime(rotation.remainingSeconds));

		// Inside a live region: only write when the text changes.
		const periodText = TEXT.match.periodOf(period.period, period.periods);
		if (els.periodLabel.textContent !== periodText)
			els.periodLabel.textContent = periodText;
		els.periodTime.textContent = TEXT.match.periodLeft(
			formatTime(period.remainingSeconds),
		);

		// One obvious action at a time (disabled buttons are hidden).
		const active = document.activeElement;
		const canRun = clock.phase === "beforeKickoff" || clock.phase === "playing";
		const showBulkSwap = due && editing === null;
		const actual = validActual();
		els.startBtn.disabled = live.running || !canRun || !actual;
		if (!actual) els.clockNotice.textContent = TEXT.match.invalidActual;
		els.startBtn.textContent =
			clock.phase === "beforeKickoff"
				? TEXT.match.kickoff
				: TEXT.match.continueClock;
		els.pauseBtn.disabled = !live.running;
		els.newTeamBtn.classList.toggle("show", showBulkSwap);
		els.endMatchBtn.disabled =
			clock.phase === "beforeKickoff" || clock.phase === "finished";
		els.reportBtn.hidden = clock.phase !== "finished";
		els.nextPeriodBtn.disabled = clock.phase !== "periodBreak";
		els.nextPeriodBtn.textContent = TEXT.match.startPeriod(clock.period + 1);
		for (const button of practiceButtons)
			button.disabled = !live.running || clock.phase !== "playing";
		if (
			import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
			practiceCheckpointButton
		)
			practiceCheckpointButton.disabled = nextPracticeCheckpoint() === null;
		if (
			active instanceof HTMLButtonElement &&
			practiceButtons.includes(active) &&
			active.disabled
		) {
			if (!els.nextPeriodBtn.disabled) els.nextPeriodBtn.focus();
			else if (!els.startBtn.disabled) els.startBtn.focus();
			else if (
				import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
				showBulkSwap
			)
				els.newTeamBtn.focus();
		}
		if (
			(active === els.startBtn && els.startBtn.disabled) ||
			(active === els.pauseBtn && els.pauseBtn.disabled) ||
			(active === els.nextPeriodBtn && els.nextPeriodBtn.disabled) ||
			(active === els.sparsePeriodBtn && els.sparsePeriodBtn.disabled) ||
			(active === els.newTeamBtn && !showBulkSwap)
		) {
			if (!els.nextPeriodBtn.disabled) els.nextPeriodBtn.focus();
			else if (!els.pauseBtn.disabled) els.pauseBtn.focus();
			else if (!els.startBtn.disabled) els.startBtn.focus();
		}
	}

	function startClock(): void {
		if (!live || live.running || !ensureActual()) return;
		const kickingOff = live.clock.phase === "beforeKickoff";
		live.clock = kickoff(live.clock);
		if (live.clock.phase !== "playing") return;
		if (kickingOff) {
			if (live.schedulerState.keeperId === null) {
				keeperPanelOpen = false;
				renderKeeperPanel();
			}
			live.timeline.push({ type: "periodStart", at: now(), period: 1 });
			noteLineup();
			live.selected = null;
			live.pendingBenchIdx = null;
		}
		live.running = true;
		if (els.clockNotice.textContent === TEXT.match.unknownElapsed)
			els.clockNotice.textContent = "";
		live.lastTickMs = Date.now();
		live.timerHandle = setInterval(tick, 1000);
		refreshClock();
		if (kickingOff) render();
		else persist();
	}

	function stopTimer(): void {
		if (!live) return;
		live.running = false;
		if (live.timerHandle !== null) clearInterval(live.timerHandle);
		live.timerHandle = null;
	}

	function pauseClock(): void {
		if (!live?.running) return;
		stopTimer();
		refreshClock();
		persist();
	}

	// ---------------- swaps and the timeline ----------------

	/** Seconds since kickoff: the time stamp for timeline events. */
	function now(): number {
		return live ? matchSecond(live.clock, live.plan) : 0;
	}

	/** Record the lineup if it changed (recordLineup skips duplicates). */
	function noteLineup(): void {
		if (!live || !validActual()) return;
		reconcileRests();
		refreshTacticalValidity();
		if (live.clock.phase === "beforeKickoff") return;
		recordLineup(
			live.timeline,
			now(),
			live.currentAssignment,
			live.schedulerState.keeperId,
		);
	}

	/** Change the exact keeper/lineup pair only after both are valid. */
	function switchKeeper(toId: string): boolean {
		if (!live || !canOpenKeeperPanel()) return false;
		const fromId = live.schedulerState.keeperId;
		const candidate = prospectiveKeeperChange(
			live.schedulerState,
			live.currentAssignment,
			toId,
			live.limited?.sittingOut,
		);
		if (!candidate) return false;
		const state = { ...live.schedulerState, keeperId: candidate.keeperId };
		const timeline = [...live.timeline];
		if (fromId !== null)
			timeline.push({
				type: "keeperChange",
				at: now(),
				period: live.clock.period,
				fromId,
				toId,
			});
		if (live.clock.phase !== "beforeKickoff")
			recordLineup(timeline, now(), candidate.assignment, candidate.keeperId);
		let plan: ReturnType<typeof prospectiveLimitedPlan>;
		try {
			plan = prospectiveLimitedPlan(
				state,
				candidate.assignment,
				live.clock,
				timeline,
			);
		} catch {
			return false;
		}
		if (live.limited && !plan) return false;
		live.schedulerState.keeperId = candidate.keeperId;
		live.currentAssignment = candidate.assignment;
		live.timeline = timeline;
		invalidatePendingSwap();
		reconcileRests();
		refreshTacticalValidity();
		if (live.limited && plan) Object.assign(live.limited, plan);
		return true;
	}

	/**
	 * From LIMITS.headsUpSeconds before a swap is due, fix the next lineup so
	 * the coach can call players over and make the swaps one at a time.
	 */
	function prepareSwapWarning(force = false): void {
		if (!live || live.pendingSwap || live.clock.phase !== "playing") return;
		if (live.limited) {
			// The next planned occasion, from the heads-up on.
			const occasion = force ? editableOccasion() : nextInPlayOccasion();
			if (!occasion || (!force && occasion.at - now() > LIMITS.headsUpSeconds))
				return;
			const next = cloneAssignment(live.currentAssignment);
			for (const swap of occasion.swaps) {
				const seat = next.zones[swap.zoneId]?.indexOf(swap.outId) ?? -1;
				const benchSeat = next.bench.indexOf(swap.inId);
				if (seat === -1 || benchSeat === -1) continue;
				swapWithBench(next, swap.zoneId, seat, benchSeat, null);
			}
			live.pendingSwap = { plannedAt: occasion.at, next };
			return;
		}
		const { remainingSeconds } = rotationStatus(live.clock, live.plan);
		if (!force && remainingSeconds > LIMITS.headsUpSeconds) return;
		let next: MutableAssignment;
		let unavailable = false;
		try {
			next = cloneAssignment(generateRotation(live.schedulerState));
		} catch (error) {
			if (!(error instanceof SchedulingError)) throw error;
			next = cloneAssignment(live.currentAssignment);
			unavailable = true;
		}
		live.pendingSwap = {
			plannedAt: swapDueAt(live.clock, live.plan),
			next,
			...(unavailable ? { unavailable: true } : {}),
		};
	}

	function pendingChains(): SubstitutionChain[] {
		if (!live?.pendingSwap) return [];
		return substitutionChains(live.currentAssignment, live.pendingSwap.next);
	}

	/** Make one substitution now; minutes change hands from this second. */
	function confirmChain(chain: SubstitutionChain, eventId?: string): boolean {
		if (
			!live?.pendingSwap ||
			live.clock.phase === "finished" ||
			editing !== null ||
			!ensureActual()
		)
			return false;
		const candidate = actualChainAssignment(
			live.schedulerState,
			live.currentAssignment,
			chain,
			live.limited?.sittingOut,
		);
		if (
			!candidate ||
			!pendingChains().some(
				(current) => JSON.stringify(current) === JSON.stringify(chain),
			)
		) {
			invalidatePendingSwap();
			return false;
		}
		const id = eventId ?? newId();
		const pending = live.pendingSwap;
		if (
			changedSuggestion(pending) &&
			!pending.overrideRecorded &&
			pending.automatic &&
			!substitutionChains(live.currentAssignment, pending.automatic).some(
				(c) => JSON.stringify(c) === JSON.stringify(chain),
			)
		) {
			recordRotationOverride(pending);
		}
		pending.confirmed = true;
		live.currentAssignment = candidate;
		live.selected = null;
		live.pendingBenchIdx = null;
		live.timeline.push({
			type: "substitution",
			id,
			at: now(),
			plannedAt: live.pendingSwap.plannedAt,
			period: live.clock.period,
			...chain,
		});
		noteLineup();
		if (pendingChains().length === 0) finishSwap();
		return true;
	}

	/** All substitutions made: the planned lineup is on, swap timer restarts. */
	function recordRotationOverride(pending: PendingSwap): void {
		if (!live || pending.overrideRecorded) return;
		live.timeline.push({
			type: "coachChange",
			kind: "rotation",
			at: now(),
			period: live.clock.period,
		});
		pending.overrideRecorded = true;
	}

	function noteMissedRotation(): void {
		if (
			!live?.pendingSwap ||
			live.pendingSwap.plannedAt >= now() ||
			(pendingChains().length === 0 && !changedSuggestion(live.pendingSwap))
		)
			return;
		live.timeline.push({
			type: "coachChange",
			kind: "missed",
			at: now(),
			period: live.clock.period,
			plannedAt: live.pendingSwap.plannedAt,
		});
	}

	function finishSwap(): void {
		if (
			!live?.pendingSwap ||
			live.clock.phase === "finished" ||
			editing !== null
		)
			return;
		if (
			!canCompleteActualRotation(
				live.schedulerState,
				live.currentAssignment,
				live.pendingSwap.next,
				live.limited?.sittingOut,
			)
		) {
			invalidatePendingSwap();
			return;
		}
		if (changedSuggestion(live.pendingSwap))
			recordRotationOverride(live.pendingSwap);
		live.currentAssignment = cloneAssignment(live.pendingSwap.next);
		live.rotationIndex += 1;
		live.selected = null;
		live.pendingBenchIdx = null;
		live.pendingSwap = null;
		live.clock = lineupChanged(live.clock);
		noteLineup();
		if (live.limited) live.limited.notice = null;
		replanLimited();
	}

	function advanceRotation(): void {
		if (live?.clock.phase !== "playing" || editing !== null) return;
		const matchAtClick = live;
		const pendingAtClick = live.pendingSwap;
		const snapshot = (current: LiveMatch): string =>
			JSON.stringify([
				tryActiveTeamId(),
				current.matchId,
				current.clock.phase,
				current.clock.period,
				current.rotationIndex,
				current.running,
				current.schedulerState.keeperId,
				current.currentAssignment,
				current.pendingSwap,
				nextEditorRevision,
			]);
		const stateAtClick = snapshot(live);
		const swap = () => {
			if (!live) return;
			try {
				if (
					live !== matchAtClick ||
					editing !== null ||
					live.pendingSwap !== pendingAtClick ||
					snapshot(live) !== stateAtClick
				)
					return;
				prepareSwapWarning();
				const chains = pendingChains().map((chain) => ({ chain, id: newId() }));
				let accepted = true;
				for (const { chain, id } of chains) {
					if (!confirmChain(chain, id)) {
						accepted = false;
						break;
					}
				}
				if (accepted) finishSwap();
				refreshClock();
				render();
			} finally {
				els.pitch.classList.remove("fade-out");
				els.benchList.classList.remove("fade-out");
			}
		};
		// With reduced motion there is no fade to wait for.
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			swap();
			return;
		}
		els.pitch.classList.add("fade-out");
		els.benchList.classList.add("fade-out");
		setTimeout(swap, 380);
	}

	function refusePeriod(sparse = false): void {
		if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
		caughtUpTimer = null;
		const sparseFocused = document.activeElement === els.sparsePeriodBtn;
		sparsePeriodKey = sparse ? currentSparseKey() : null;
		paintSparsePeriod();
		els.clockNotice.textContent =
			sparsePeriodKey === null
				? TEXT.match.periodBlocked
				: TEXT.match.periodSparseOffer;
		if (
			sparsePeriodKey !== null &&
			document.activeElement === els.nextPeriodBtn
		)
			els.sparsePeriodBtn.focus();
		else if (
			sparseFocused &&
			sparsePeriodKey === null &&
			!els.nextPeriodBtn.disabled
		)
			els.nextPeriodBtn.focus();
	}

	/** After a break: validate the whole pairing and observation batch before starting time. */
	function beginNextPeriod(keepCurrent = false): void {
		if (live?.clock.phase !== "periodBreak") return;
		const previousKeeper = live.schedulerState.keeperId;
		const chosen = live.nextKeeperId ?? previousKeeper;
		const clock = startNextPeriod(live.clock, live.plan);
		if (
			clock.phase !== "playing" ||
			!validActual() ||
			(previousKeeper === null && chosen !== null) ||
			(previousKeeper !== null &&
				(chosen === null ||
					chosen !== els.breakKeeperSelect.value ||
					!actualKeeperCandidateAllowed(
						live.schedulerState,
						live.currentAssignment,
						chosen,
						live.limited?.sittingOut,
					)))
		) {
			refusePeriod();
			return;
		}
		if (
			keepCurrent &&
			(sparsePeriodKey === null || sparsePeriodKey !== currentSparseKey())
		) {
			refusePeriod();
			return;
		}
		const state = { ...live.schedulerState, keeperId: chosen };
		const timeline = [...live.timeline];
		const at = now();
		let assignment = cloneAssignment(live.currentAssignment);
		let plan: ReturnType<typeof prospectiveLimitedPlan> = null;
		try {
			const keeperChanges = chosen !== previousKeeper;
			if (keeperChanges && chosen !== null)
				timeline.push({
					type: "keeperChange",
					at,
					period: live.clock.period,
					fromId: previousKeeper,
					toId: chosen,
				});
			if (live.limited) {
				if (keepCurrent) {
					refusePeriod();
					return;
				}
				let occasions = live.limited.occasions;
				if (keeperChanges) {
					const pair =
						chosen !== null
							? prospectiveKeeperChange(
									live.schedulerState,
									live.currentAssignment,
									chosen,
									live.limited.sittingOut,
								)
							: null;
					if (!pair) {
						refusePeriod();
						return;
					}
					assignment = pair.assignment;
					const projected = [...timeline];
					recordLineup(projected, at, assignment, pair.keeperId);
					const revised = prospectiveLimitedPlan(
						state,
						assignment,
						live.clock,
						projected,
					);
					if (!revised) {
						refusePeriod();
						return;
					}
					occasions = revised.occasions;
				}
				const atBreak = occasions.filter((o) => o.atBreak && o.at === at);
				if (
					atBreak.length > 1 ||
					(atBreak[0] && !Array.isArray(atBreak[0].swaps))
				) {
					refusePeriod();
					return;
				}
				const swaps = atBreak[0]?.swaps ?? [];
				const next = prospectiveBreakAssignment(
					state,
					assignment,
					swaps,
					live.limited.sittingOut,
				);
				if (!next) {
					refusePeriod();
					return;
				}
				assignment = next;
				for (const swap of swaps)
					timeline.push(swapEvent(newId(), swap, at, at, live.clock.period));
				recordLineup(timeline, at, assignment, chosen);
			} else {
				const candidate = prospectiveFreePeriod(
					live.schedulerState,
					live.currentAssignment,
					chosen,
				);
				if (
					candidate.kind === "invalid" ||
					(keepCurrent && candidate.kind !== "retain-current")
				) {
					refusePeriod();
					return;
				}
				if (candidate.kind === "retain-current" && !keepCurrent) {
					refusePeriod(true);
					return;
				}
				assignment = candidate.assignment;
			}
			timeline.push({
				type: "periodStart",
				at: matchSecond(clock, live.plan),
				period: clock.period,
			});
			if (!live.limited) recordLineup(timeline, at, assignment, chosen);
			plan = prospectiveLimitedPlan(state, assignment, clock, timeline);
			if (live.limited && !plan) {
				refusePeriod();
				return;
			}
		} catch {
			refusePeriod();
			return;
		}
		live.schedulerState.keeperId = chosen;
		live.currentAssignment = assignment;
		live.timeline = timeline;
		live.clock = clock;
		live.rotationIndex += 1;
		live.nextKeeperId = null;
		live.selected = null;
		live.pendingBenchIdx = null;
		invalidatePendingSwap();
		reconcileRests();
		refreshTacticalValidity();
		if (live.limited && plan) Object.assign(live.limited, plan);
		const sparseFocused = document.activeElement === els.sparsePeriodBtn;
		sparsePeriodKey = null;
		paintSparsePeriod();
		els.clockNotice.textContent = "";
		startClock();
		render(false);
		if (sparseFocused && !els.pauseBtn.disabled) els.pauseBtn.focus();
	}

	// ---------------- public API ----------------

	/** Wire every button; runs once, when the view is created. */
	function wire(): void {
		if (practicing) {
			function createPracticeButton(
				label: string,
				seconds: (current: LiveMatch) => number | null,
			): HTMLButtonElement {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "btn btn-secondary";
				button.textContent = label;
				button.disabled = true;
				button.addEventListener("click", () => {
					if (
						!practiceActive() ||
						!live?.running ||
						live.clock.phase !== "playing"
					)
						return;
					const amount = seconds(live);
					if (amount !== null)
						countSeconds(amount, { show: true, simulated: true });
				});
				return button;
			}
			practiceCheckpointButton = createPracticeButton(
				"Till nästa byteskontroll",
				nextPracticeCheckpoint,
			);
			practiceButtons = [
				createPracticeButton("+30 sekunder", (current) =>
					Math.min(
						30,
						periodStatus(current.clock, current.plan).remainingSeconds,
					),
				),
				practiceCheckpointButton,
				createPracticeButton(
					"Till periodslut",
					(current) =>
						periodStatus(current.clock, current.plan).remainingSeconds,
				),
			];
			const simulationControls = document.createElement("div");
			simulationControls.className = "row-buttons";
			simulationControls.setAttribute("role", "group");
			simulationControls.setAttribute("aria-label", "Simulerad matchtid");
			simulationControls.append(...practiceButtons);
			els.clockCard.append(simulationControls);
		}

		els.tacticalToggle.textContent = TEXT.match.tacticalToggle;
		els.tacticalConfirm.textContent = TEXT.match.tacticalConfirm;
		els.tacticalCancel.textContent = TEXT.match.tacticalCancel;
		els.tacticalUndo.textContent = TEXT.match.tacticalUndo;
		els.tacticalToggle.addEventListener("click", () => {
			if (!live || !tacticalSupported() || live.tactics?.status === "damaged")
				return;
			tacticalEnabled = !tacticalEnabled;
			tacticalDraft = null;
			tacticalMessage = "";
			live.selected = null;
			live.pendingBenchIdx = null;
			keeperPanelOpen = false;
			renderKeeperPanel();
			render();
			if (tacticalEnabled) pitchControls[0]?.button.focus();
		});
		els.tacticalConfirm.addEventListener("click", () =>
			saveTacticalDecision(false),
		);
		els.tacticalCancel.addEventListener("click", () => {
			tacticalDraft = null;
			tacticalMessage = TEXT.match.tacticalCancelled;
			render();
			els.tacticalToggle.focus();
		});
		els.tacticalUndo.addEventListener("click", () =>
			saveTacticalDecision(true),
		);
		els.kickoffHint.textContent = TEXT.match.startingLineupHint;
		els.livePositionHint.textContent = TEXT.match.livePositionHint;
		els.editNextBtn.textContent = TEXT.match.editNext;
		els.editNextBtn.addEventListener("click", () => {
			prepareSwapWarning(true);
			if (!live?.pendingSwap || live.pendingSwap.confirmed) return;
			const pending = live.pendingSwap;
			pending.automatic ??= cloneAssignment(pending.next);
			editing = pending;
			nextEditorRevision += 1;
			draftSelection = null;
			delete els.nextEditor.dataset.key;
			refreshClock();
			render();
		});
		const menuSummary = els.matchMenu.querySelector<HTMLElement>("summary");

		// Back on the page after the screen was locked or the tab was hidden:
		// count what the timers missed right away.
		document.addEventListener("visibilitychange", () => {
			if (!document.hidden) tick();
		});
		els.reportBtn.addEventListener("click", () => {
			if (live?.clock.phase !== "finished") return;
			if (
				liveTeamId === null ||
				tryActiveTeamId() !== liveTeamId ||
				(completionSnapshot && tryActiveTeamId() !== completionSnapshot.teamId)
			) {
				els.clockNotice.textContent = TEXT.teamStorageBlocked;
				return;
			}
			if (savedCompletion && savedCompletion.historyStatus !== "failed")
				callbacks.onShowReport(savedCompletion);
			else finishMatch({ show: true, retry: true });
		});
		confirmWithSecondTap(els.endMatchBtn, {
			confirmLabel: TEXT.match.confirmEnd,
			onConfirm: () => {
				els.matchMenu.open = false;
				endMatch();
			},
		});
		els.startBtn.addEventListener("click", startClock);
		els.pauseBtn.addEventListener("click", pauseClock);
		els.newTeamBtn.addEventListener("click", advanceRotation);
		els.nextPeriodBtn.addEventListener("click", () => beginNextPeriod());
		els.sparsePeriodBtn.textContent = TEXT.match.periodSparseContinue;
		els.sparsePeriodBtn.addEventListener("click", () => beginNextPeriod(true));
		els.breakKeeperSelect.addEventListener("change", () => {
			if (live) live.nextKeeperId = els.breakKeeperSelect.value;
			sparsePeriodKey = null;
			paintSparsePeriod();
			if (
				els.clockNotice.textContent === TEXT.match.periodBlocked ||
				els.clockNotice.textContent === TEXT.match.periodSparseOffer
			)
				els.clockNotice.textContent = "";
		});
		els.keeperPanelSelect.addEventListener("change", () => {
			els.keeperPanelConfirm.disabled = els.keeperPanelSelect.value === "";
		});
		els.keeperPanelConfirm.addEventListener("click", confirmKeeperChange);
		els.keeperPanelCancel.addEventListener("click", () => {
			const wasFocused = els.keeperPanel.contains(document.activeElement);
			keeperPanelOpen = false;
			renderKeeperPanel();
			renderPitch();
			if (wasFocused) keeperControl?.button.focus();
		});
		els.undoBtn.addEventListener("click", () => {
			if (!live || live.clock.phase === "finished") return;
			const changed = undoTempSwaps(
				live.currentAssignment,
				live.tempSwaps,
				live.schedulerState,
				live.limited?.sittingOut,
			);
			live.tempSwaps = [];
			live.selected = null;
			live.pendingBenchIdx = null;
			if (changed) {
				invalidatePendingSwap();
				noteLineup();
				prepareSwapWarning();
			}
			render();
		});
		els.backToSetupBtn.addEventListener("click", () => {
			els.matchMenu.open = false;
			if (
				!live ||
				liveTeamId === null ||
				!clearSessionForMatch(liveTeamId, live.matchId, lastSessionRaw)
			) {
				els.clockNotice.textContent = TEXT.match.resetStorageBlocked;
				return;
			}
			lastSessionRaw = null;
			stopTimer();
			callbacks.onExitToSetup();
		});
		els.policyLink.addEventListener("click", () => {
			els.matchMenu.open = false;
		});

		els.addLateBtn.addEventListener("click", () => {
			if (!live || live.clock.phase === "finished") return;
			const focused = document.activeElement === els.addLateBtn;
			els.matchMenu.open = false;
			els.lateArrivalPanel.classList.toggle("show");
			if (!els.lateArrivalPanel.classList.contains("show")) {
				if (focused) menuSummary?.focus();
				return;
			}
			els.lateArrivalPanel.innerHTML = "";
			const title = document.createElement("p");
			title.textContent = TEXT.match.lateArrivalHelp;
			els.lateArrivalPanel.appendChild(title);
			const form = document.createElement("form");
			form.className = "add-player-form";
			const input = document.createElement("input");
			input.type = "text";
			input.setAttribute("aria-label", TEXT.match.lateArrivalLabel);
			input.placeholder = TEXT.match.lateArrivalPlaceholder;
			input.maxLength = LIMITS.playerNameLength;
			input.required = true;
			if (practicing && live) {
				input.readOnly = true;
				input.value = nextPracticeName(live.playerNames.values());
			}
			const btn = document.createElement("button");
			btn.type = "submit";
			btn.className = "btn btn-primary";
			btn.textContent = TEXT.match.add;
			form.appendChild(input);
			form.appendChild(btn);
			form.addEventListener("submit", (e) => {
				e.preventDefault();
				if (
					!live ||
					live.clock.phase === "finished" ||
					(practicing && !practiceActive())
				)
					return;
				const name = practicing
					? nextPracticeName(live.playerNames.values())
					: input.value.trim();
				if (!name) return;
				// Unique even for two arrivals in the same millisecond.
				const id = `late-${Date.now()}-${live.schedulerState.order.length}`;
				live.playerNames.set(id, name);
				schedulerAddPlayer(live.schedulerState, id);
				refreshDisplayLabels();
				live.currentAssignment.bench.push(id);
				live.timeline.push({
					type: "lateArrival",
					at: now(),
					period: live.clock.period,
					playerId: id,
				});
				live.pendingSwap = null;
				replanLimited();
				if (keeperPanelOpen) renderKeeperPanel(els.keeperPanelSelect.value);
				const focused = form.contains(document.activeElement);
				els.lateArrivalPanel.classList.remove("show");
				render();
				if (focused)
					benchControls.find((entry) => entry.id === id)?.button.focus();
			});
			els.lateArrivalPanel.appendChild(form);
			input.focus();
		});

		confirmWithSecondTap(els.resetBtn, {
			confirmLabel: TEXT.match.confirmReset,
			onConfirm: () => {
				if (!live) return;
				const candidate = prospectiveMatchReset(
					live.schedulerState,
					live.limited,
				);
				let plan: ReturnType<typeof prospectiveLimitedPlan> = null;
				if (candidate) {
					try {
						plan = prospectiveLimitedPlan(
							candidate.state,
							candidate.assignment,
							NEW_CLOCK,
							[],
						);
					} catch {
						plan = null;
					}
				}
				const focused = document.activeElement === els.resetBtn;
				if (!candidate || (live.limited && !plan)) {
					els.matchMenu.open = false;
					els.clockNotice.textContent = TEXT.match.resetBlocked;
					if (focused) els.matchMenu.querySelector("summary")?.focus();
					return;
				}
				const matchId = newId();
				const tactics = supportsTacticalFormat(live.format.id)
					? newTacticalHistory(
							{ matchId, formatId: live.format.id },
							__APP_VERSION__,
							"complete",
						)
					: undefined;
				els.matchMenu.open = false;
				if (
					liveTeamId === null ||
					!clearSessionForMatch(liveTeamId, live.matchId, lastSessionRaw)
				) {
					els.clockNotice.textContent = TEXT.match.resetStorageBlocked;
					if (focused) els.matchMenu.querySelector("summary")?.focus();
					return;
				}
				lastSessionRaw = null;
				stopTimer();
				live.matchId = matchId;
				delete live.completionAudit;
				savedCompletion = null;
				completionSnapshot = null;
				legacyCompletionId = null;
				tacticalEnabled = false;
				tacticalDraft = null;
				tacticalMessage = "";
				live.tactics = tactics;
				live.schedulerState = candidate.state;
				live.rotationIndex = 0;
				live.clock = NEW_CLOCK;
				live.timeline = [];
				restCache = null;
				live.pendingSwap = null;
				live.currentAssignment = candidate.assignment;
				if (live.limited && plan) {
					Object.assign(live.limited, plan);
					live.limited.notice = null;
				}
				live.nextKeeperId = null;
				sparsePeriodKey = null;
				keeperPanelOpen = false;
				renderKeeperPanel();
				els.clockNotice.textContent = "";
				live.tempSwaps = [];
				live.selected = null;
				live.pendingBenchIdx = null;
				refreshClock();
				render();
				if (focused) els.startBtn.focus();
			},
		});
	}

	function loadLive(
		next: LiveMatch,
		selection: SavedSessionSelection,
	): boolean {
		if (!isCurrentSavedSession(selection)) return false;
		live = next;
		liveTeamId = selection.teamId;
		lastSessionRaw = selection.raw;
		legacyCompletionId = null;
		savedCompletion = null;
		completionSnapshot = null;
		sparsePeriodKey = null;
		tacticalEnabled = false;
		tacticalDraft = null;
		tacticalMessage = "";
		refreshDisplayLabels();
		closeNextEditor();
		restCache = null;
		els.formatLabel.textContent = live.limited
			? TEXT.match.limitedLabel(live.format.label)
			: TEXT.match.formatLabel(
					live.format.label,
					Math.round(live.schedulerState.rotationSeconds / 60),
				);
		els.lateArrivalPanel.classList.remove("show");
		refreshClock();
		render(false);
		if (!isCurrentSavedSession(selection)) {
			live = null;
			return false;
		}
		if (live.clock.phase !== "finished") persist();
		return true;
	}

	async function start(
		roster: RosterFile,
		setup: MatchSetupChoices,
		selection: SavedSessionSelection,
	): Promise<boolean> {
		if (selection.raw !== null || !isCurrentSavedSession(selection))
			return false;
		const format = FOOTBALL_PROFILE.getFormat(roster.formatId);
		const substitutions = rulesForMatch(roster, setup);
		// With limited swaps the match starts from the proposal the coach saw
		// on the setup screen, worked out again from the same records.
		const ahead =
			substitutions.kind === "limited"
				? await aheadOfSquad(selection.teamId, roster, records)
				: {};
		const plan = proposalFor(roster, setup, ahead);
		const playerNames = new Map(
			roster.players.map((p) => [p.id, p.name] as const),
		);
		const schedulerState = createSchedulerState(
			format,
			roster.rotationSeconds,
			roster.players.map((p) => p.id),
			roster.startingKeeperId,
		);
		const matchId = newId();
		const next: LiveMatch = {
			matchId,
			tactics: supportsTacticalFormat(format.id)
				? newTacticalHistory(
						{ matchId, formatId: format.id },
						__APP_VERSION__,
						"complete",
					)
				: undefined,
			schedulerState,
			playerNames,
			format,
			rotationIndex: 0,
			plan: {
				periods: roster.periods,
				periodSeconds: roster.periodSeconds,
				rotationSeconds: roster.rotationSeconds,
			},
			clock: NEW_CLOCK,
			match: roster.match,
			substitutions: structuredClone(substitutions),
			limited: plan && {
				sittingOut: plan.sittingOut.map((p) => p.playerId),
				ahead,
				occasions: plan.occasions,
				warnings: plan.warnings,
				notice: null,
				kickoff: cloneAssignment({ zones: plan.zones, bench: plan.bench }),
				kickoffKeeperId: schedulerState.keeperId,
			},
			goalkeepers: roster.players.filter((p) => p.goalkeeper).map((p) => p.id),
			timeline: [],
			pendingSwap: null,
			nextKeeperId: null,
			running: false,
			lastTickMs: Date.now(),
			timerHandle: null,
			currentAssignment: plan
				? cloneAssignment({ zones: plan.zones, bench: plan.bench })
				: cloneAssignment(generateRotationSafe(schedulerState)),
			tempSwaps: [],
			selected: null,
			pendingBenchIdx: null,
		};
		return loadLive(next, selection);
	}

	function resume(
		session: MatchSession,
		selection: SavedSessionSelection,
	): boolean {
		if (
			selection.raw === null ||
			!session.currentAssignment ||
			!isCurrentSavedSession(selection)
		)
			return false;
		const format = FOOTBALL_PROFILE.getFormat(session.formatId);
		const schedulerState: SchedulerState = {
			format,
			rotationSeconds: session.plan.rotationSeconds,
			players: session.schedulerPlayers,
			order: session.schedulerOrder,
			keeperId: session.keeperId,
		};
		const playerNames = new Map(Object.entries(session.playerNames));
		const next: LiveMatch = {
			matchId: session.matchId ?? newId(),
			...(session.completionAudit === undefined
				? {}
				: { completionAudit: session.completionAudit }),
			tactics: session.tactics,
			schedulerState,
			playerNames,
			format,
			rotationIndex: session.rotationIndex,
			plan: session.plan,
			clock: session.clock,
			match: session.match,
			substitutions: session.substitutions,
			limited: session.limited,
			goalkeepers: session.goalkeepers ?? [],
			timeline: session.timeline ?? [],
			pendingSwap: session.pendingSwap ?? null,
			nextKeeperId: null,
			running: false,
			lastTickMs:
				typeof session.lastTickMs === "number" &&
				Number.isSafeInteger(session.lastTickMs) &&
				session.lastTickMs >= 0
					? session.lastTickMs
					: Date.now(),
			timerHandle: null,
			currentAssignment: session.currentAssignment,
			tempSwaps: session.tempSwaps,
			selected: null,
			pendingBenchIdx: null,
		};
		const loaded = loadLive(next, selection);
		if (!loaded) return false;
		if (
			session.clock.phase === "finished" &&
			!session.completionAudit &&
			typeof session.matchId === "string" &&
			session.matchId.length > 0
		)
			legacyCompletionId = session.matchId;
		continueRunningClock(session);
		return true;
	}

	/**
	 * A match that was running when the page went away keeps running: the
	 * seconds since it was last saved are counted, and the clock carries on.
	 * A match the coach paused stays paused, whatever time has passed.
	 */
	function continueRunningClock(session: MatchSession): void {
		if (!live || session.running !== true) return;
		if (live.clock.phase !== "playing" || !ensureActual()) return;
		if (
			typeof session.lastTickMs !== "number" ||
			!Number.isSafeInteger(session.lastTickMs) ||
			session.lastTickMs < 0 ||
			session.lastTickMs > Date.now()
		) {
			els.clockNotice.textContent = TEXT.match.unknownElapsed;
			return;
		}
		const away = practicing
			? 0
			: Math.max(0, Math.floor((Date.now() - live.lastTickMs) / 1000));
		live.running = true;
		if (practicing) live.lastTickMs = Date.now();
		live.timerHandle = setInterval(tick, 1000);
		if (away >= 1) {
			const counted = countSeconds(away, { show: false });
			if (
				counted > 0 &&
				els.clockNotice.textContent !== TEXT.matchHistoryStorageBlocked &&
				els.clockNotice.textContent !== TEXT.reportStorageBlocked &&
				els.clockNotice.textContent !== TEXT.match.liveStorageBlocked
			)
				showCaughtUp(counted);
		} else {
			refreshClock();
			persist();
		}
	}

	/** Tell the coach how much time the clock caught up, for a moment. */
	function showCaughtUp(seconds: number): void {
		const notice = TEXT.match.caughtUp(formatTime(seconds));
		els.clockNotice.textContent = notice;
		// A newer notice must not be cleared by an older timer.
		if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
		caughtUpTimer = setTimeout(() => {
			if (els.clockNotice.textContent === notice)
				els.clockNotice.textContent = "";
			caughtUpTimer = null;
		}, 20_000);
	}

	wire();
	return { start, resume };
}
