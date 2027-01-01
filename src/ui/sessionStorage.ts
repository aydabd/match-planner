import type { Occasion, PlanWarning } from "../core/limitedPlan.js";
import { actualAssignmentValid, reconcileTempSwaps } from "../core/match.js";
import {
	type MatchClock,
	type MatchPlan,
	matchSecond,
} from "../core/matchClock.js";
import type { DeviationRule } from "../core/report.js";
import {
	type FileAudit,
	type MatchDetails,
	parseAudit,
} from "../core/storage.js";
import {
	parseSubstitutionRules,
	type SubstitutionRules,
} from "../core/substitutionRules.js";
import {
	readTacticalHistory,
	type TacticalAudit,
} from "../core/tacticalPlan.js";
import type { TimelineEvent } from "../core/timeline.js";
import type {
	MutableAssignment,
	SchedulerState,
	TempSwap,
} from "../core/types.js";
import {
	clearMatchStartIntent,
	readItem,
	readItemChecked,
	removeItemChecked,
	replaceItemChecked,
	STORAGE_KEYS,
	teamScoped,
} from "../sports/football/appStorage.js";
import { getFormat } from "../sports/football/formations.js";
import { tryActiveTeamId } from "./teamStorage.js";

export type { MutableAssignment, TempSwap };

/** A swap the coach has been warned about; its lineup no longer changes. */
export interface PendingSwap {
	/** When the swap is due, in seconds since kickoff. */
	plannedAt: number;
	next: MutableAssignment;
	/** Original suggestion, kept only while the coach edits it. */
	automatic?: MutableAssignment;
	/** Some substitutions have already been confirmed. */
	confirmed?: boolean;
	/** No valid automatic proposal was possible; preserve the real lineup. */
	unavailable?: boolean;
	/** The changed suggestion has actually been applied. */
	overrideRecorded?: boolean;
}

/**
 * What a match with limited swaps carries beyond a free one (#171): the
 * plan for what is left of it, and what it was planned from.
 */
export interface LimitedSession {
	/** Players in the squad who sit out today; they are on neither pitch nor bench. */
	sittingOut: string[];
	/** Seconds each player was ahead of the team average before the match. */
	ahead: Record<string, number>;
	/** The swaps still planned, earliest first. */
	occasions: Occasion[];
	warnings: PlanWarning[];
	/** The rules the last swap went past, shown until the next swap. */
	notice: DeviationRule[] | null;
	/** The kickoff lineup, so a reset starts the same match again. */
	kickoff: MutableAssignment;
	kickoffKeeperId?: string | null;
}

/**
 * Everything needed to resume a match exactly where it was left off after
 * a page reload. Kept deliberately flat and small: it is written to browser
 * storage (via appStorage) every second while the clock runs, so it must
 * stay cheap to serialize.
 */
export interface MatchSession {
	schemaVersion: 2;
	/** The clock was running when this was saved; it is caught up on reload. */
	running?: boolean;
	/** Wall-clock time (ms since 1970) up to which the clock has counted. */
	lastTickMs?: number;
	/** Identifies this match in its report; absent in older saved matches. */
	matchId?: string;
	completionAudit?: FileAudit;
	formatId: string;
	plan: MatchPlan;
	clock: MatchClock;
	match: MatchDetails;
	/** The substitution rules for this match (#171). */
	substitutions: SubstitutionRules;
	/** Set exactly when the rules are limited. */
	limited: LimitedSession | null;
	playerNames: Record<string, string>;
	schedulerPlayers: SchedulerState["players"];
	schedulerOrder: string[];
	/** Who is in goal (null when the keeper is not tracked). */
	keeperId: string | null;
	/** Players marked as goalkeeper in the squad, offered first as keeper. */
	goalkeepers: string[];
	rotationIndex: number;
	/** Everything that happened, for minutes per line and the history. */
	timeline: TimelineEvent[];
	/** The next lineup, fixed when the swap warning starts. */
	pendingSwap: PendingSwap | null;
	currentAssignment: MutableAssignment | null;
	tempSwaps: TempSwap[];
	tactics?: TacticalAudit;
}

export function saveSession(
	session: MatchSession,
	captured?: SavedSessionSelection,
): boolean {
	const teamId = tryActiveTeamId();
	if (teamId === null || (captured && captured.teamId !== teamId)) return false;
	const key = teamScoped(STORAGE_KEYS.session, teamId);
	const saved = readItemChecked(key);
	if (saved === null || (captured && captured.raw !== saved.value))
		return false;
	return replaceItemChecked(key, saved.value, JSON.stringify(session));
}

export function saveCompletedSession(
	teamId: string,
	session: MatchSession,
	expectedRaw: string | null,
): string | null {
	if (
		tryActiveTeamId() !== teamId ||
		!session.completionAudit ||
		session.clock.phase !== "finished"
	)
		return null;
	const key = teamScoped(STORAGE_KEYS.session, teamId);
	const saved = readItemChecked(key);
	if (saved === null || saved.value !== expectedRaw) return null;
	const value = JSON.stringify(session);
	const candidate = decodeSavedSession(value);
	if (!candidate?.completionAudit) return null;
	if (saved.value !== null) {
		const prior = decodeSavedSession(saved.value);
		if (
			!prior ||
			(prior.matchId !== undefined && prior.matchId !== session.matchId)
		)
			return null;
		if (prior.clock.phase === "finished")
			return JSON.stringify(prior) === JSON.stringify(candidate)
				? saved.value
				: null;
	}
	return replaceItemChecked(key, saved.value, value) ? value : null;
}

/** Limited rules come with their plan, and free rules without one. */
function isLimitedSession(s: Record<string, unknown>): boolean {
	const rules = parseSubstitutionRules(s.substitutions);
	if (rules === null) return false;
	const { limited } = s;
	if (rules.kind === "free") return limited === null;
	return (
		isRecord(limited) &&
		Array.isArray(limited.sittingOut) &&
		isRecord(limited.ahead) &&
		Array.isArray(limited.occasions) &&
		Array.isArray(limited.warnings) &&
		(limited.notice === null || Array.isArray(limited.notice)) &&
		isRecord(limited.kickoff) &&
		isRecord(limited.kickoff.zones) &&
		Array.isArray(limited.kickoff.bench)
	);
}

const PHASES: readonly string[] = [
	"beforeKickoff",
	"playing",
	"periodBreak",
	"finished",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): boolean =>
	typeof value === "number" && Number.isInteger(value) && value >= 0;

/** A proposal carries exactly the same players once, without affecting the live assignment. */
function assignmentIds(value: unknown): string[] | null {
	if (!isRecord(value) || !isRecord(value.zones) || !Array.isArray(value.bench))
		return null;
	const rows = [...Object.values(value.zones), value.bench];
	if (
		!rows.every(
			(row) =>
				Array.isArray(row) &&
				row.every((id) => typeof id === "string" && id.length > 0),
		)
	)
		return null;
	const ids = rows.flat() as string[];
	return new Set(ids).size === ids.length ? ids.sort() : null;
}

function isPendingSwap(value: unknown, current: unknown): boolean {
	if (value === undefined || value === null) return true;
	if (!isRecord(value) || !isCount(value.plannedAt)) return false;
	const next = assignmentIds(value.next);
	const liveIds = assignmentIds(current);
	if (!next || !liveIds || JSON.stringify(next) !== JSON.stringify(liveIds))
		return false;
	if (
		value.automatic !== undefined &&
		JSON.stringify(assignmentIds(value.automatic)) !== JSON.stringify(next)
	)
		return false;
	return [value.confirmed, value.overrideRecorded, value.unavailable].every(
		(flag) => flag === undefined || typeof flag === "boolean",
	);
}

/**
 * Whether a saved version 2 match has everything resume() reads. A damaged
 * one, or one saved before a field it needs existed, is dropped (the coach
 * lands on setup) instead of crashing the app.
 */
function isResumable(s: Record<string, unknown>): boolean {
	if (s.schemaVersion !== 2 || typeof s.formatId !== "string") return false;
	try {
		getFormat(s.formatId);
	} catch {
		return false;
	}
	const { plan, clock } = s;
	return (
		isRecord(plan) &&
		isCount(plan.periods) &&
		isCount(plan.periodSeconds) &&
		isCount(plan.rotationSeconds) &&
		isRecord(clock) &&
		PHASES.includes(String(clock.phase)) &&
		isCount(clock.period) &&
		isCount(clock.periodElapsed) &&
		isCount(clock.rotationElapsed) &&
		isRecord(s.match) &&
		isLimitedSession(s) &&
		isRecord(s.playerNames) &&
		isRecord(s.schedulerPlayers) &&
		Array.isArray(s.schedulerOrder) &&
		isCount(s.rotationIndex) &&
		Array.isArray(s.tempSwaps)
	);
}

/**
 * The players with their load in a row: a match saved before it existed has
 * none (0), and a value that is not a number of seconds drops the match.
 */
function withLoadInARow(session: MatchSession | null): MatchSession | null {
	if (!session) return null;
	const players: SchedulerState["players"] = {};
	const entries = Object.entries(session.schedulerPlayers);
	if (
		new Set(session.schedulerOrder).size !== session.schedulerOrder.length ||
		entries.length !== session.schedulerOrder.length
	)
		return null;
	for (const [id, player] of entries) {
		if (
			!isRecord(player) ||
			player.id !== id ||
			!session.schedulerOrder.includes(id) ||
			!Number.isSafeInteger(player.totalSeconds) ||
			player.totalSeconds < 0 ||
			typeof player.unavailable !== "boolean" ||
			!Array.isArray(player.zonesPlayed) ||
			!player.zonesPlayed.every((zone) => typeof zone === "string")
		)
			return null;
		const load: unknown = (player as { loadInARow?: unknown }).loadInARow;
		if (load === undefined) {
			players[id] = { ...player, loadInARow: 0 };
		} else if (typeof load === "number" && Number.isFinite(load) && load >= 0) {
			players[id] = player;
		} else {
			return null;
		}
	}
	return { ...session, schedulerPlayers: players };
}

export class SessionStorageError extends Error {}

export type SavedSessionSelection = Readonly<{
	teamId: string;
	raw: string | null;
}>;

export function captureSavedSession(): SavedSessionSelection {
	const teamId = tryActiveTeamId();
	if (teamId === null) throw new SessionStorageError();
	const saved = readItemChecked(teamScoped(STORAGE_KEYS.session, teamId));
	if (saved === null) throw new SessionStorageError();
	return { teamId, raw: saved.value };
}

export function isCurrentSavedSession(
	selection: SavedSessionSelection,
): boolean {
	return (
		tryActiveTeamId() === selection.teamId &&
		readItemChecked(teamScoped(STORAGE_KEYS.session, selection.teamId))
			?.value === selection.raw
	);
}

export function hasSavedSession(): boolean {
	return captureSavedSession().raw !== null;
}

export function clearSession(captured: SavedSessionSelection): boolean {
	return (
		isCurrentSavedSession(captured) &&
		clearMatchStartIntent(captured.teamId) &&
		removeItemChecked(
			teamScoped(STORAGE_KEYS.session, captured.teamId),
			captured.raw,
		)
	);
}

export function discardSavedSession(captured: SavedSessionSelection): boolean {
	return captured.raw !== null && clearSession(captured);
}

export function clearSessionForMatch(
	teamId: string,
	matchId: string,
	expectedRaw: string | null,
): boolean {
	if (tryActiveTeamId() !== teamId) return false;
	const saved = readItemChecked(teamScoped(STORAGE_KEYS.session, teamId));
	if (saved === null || saved.value !== expectedRaw) return false;
	if (saved.value !== null) {
		const session = decodeSavedSession(saved.value);
		if (
			!session ||
			(session.matchId !== matchId && session.matchId !== undefined)
		)
			return false;
	}
	return clearSession({ teamId, raw: saved.value });
}

export function loadSession(
	selection?: SavedSessionSelection,
): MatchSession | null {
	if (selection) return decodeSavedSession(selection.raw);
	const teamId = tryActiveTeamId();
	return teamId === null
		? null
		: decodeSavedSession(readItem(teamScoped(STORAGE_KEYS.session, teamId)));
}

export function decodeSavedSession(raw: string | null): MatchSession | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed !== "object" || parsed === null) return null;
		const session = withLoadInARow(
			isResumable(parsed as Record<string, unknown>)
				? (parsed as MatchSession)
				: null,
		);
		if (!session) return null;
		if (session.completionAudit !== undefined) {
			if (
				session.clock.phase !== "finished" ||
				typeof session.matchId !== "string" ||
				session.matchId.length === 0 ||
				session.matchId.length > 100
			)
				return null;
			const audit = parseAudit(session.completionAudit);
			if (!audit || new Date(audit.createdAt).toISOString() !== audit.createdAt)
				return null;
			session.completionAudit = audit;
		}
		const state: SchedulerState = {
			format: getFormat(session.formatId),
			rotationSeconds: session.plan.rotationSeconds,
			players: session.schedulerPlayers,
			order: session.schedulerOrder,
			keeperId: session.keeperId,
		};
		if (
			!actualAssignmentValid(
				state,
				session.currentAssignment,
				session.limited?.sittingOut,
			)
		)
			return null;
		session.tempSwaps = reconcileTempSwaps(
			session.currentAssignment,
			session.tempSwaps,
			state,
			session.limited?.sittingOut,
		);
		// A proposal can be recomputed; never discard recorded play just because a draft is damaged.
		if (
			!isPendingSwap(session.pendingSwap, session.currentAssignment) ||
			(session.pendingSwap &&
				(!actualAssignmentValid(
					state,
					session.pendingSwap.next,
					session.limited?.sittingOut,
				) ||
					(session.pendingSwap.automatic !== undefined &&
						!actualAssignmentValid(
							state,
							session.pendingSwap.automatic,
							session.limited?.sittingOut,
						))))
		)
			session.pendingSwap = null;
		if (session.tactics !== undefined) {
			session.tactics = readTacticalHistory(
				session.tactics,
				{
					matchId: session.matchId ?? "",
					formatId: getFormat(session.formatId).id,
				},
				session.schedulerOrder,
				{
					period: session.clock.period,
					at: matchSecond(session.clock, session.plan),
				},
			) ?? { status: "damaged" };
		}
		return session;
	} catch {
		return null;
	}
}
