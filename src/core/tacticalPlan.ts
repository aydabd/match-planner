import {
	getFormat,
	TEAM_SIZES,
	teamSizeOf,
} from "../sports/football/formations.js";
import { LIMITS } from "./limits.js";
import type { MatchPhase } from "./matchClock.js";

export interface TacticalScope {
	readonly matchId: string;
	readonly formatId: string;
}

export interface TacticalPlacement {
	readonly zoneId: string;
	readonly slot: number;
	readonly playerId: string | null;
}

type PlanPhase = Exclude<MatchPhase, "finished">;

export interface TacticalContext extends TacticalScope {
	readonly phase: MatchPhase;
	readonly period: number;
	readonly at: number | null;
	readonly eligible: readonly string[];
}

interface TacticalRevision {
	readonly sequence: number;
	readonly prior: number;
	readonly continued: boolean;
	readonly provenance: "planned";
	readonly phase: PlanPhase;
	readonly period: number;
	readonly at: number | null;
	readonly before: readonly TacticalPlacement[];
	readonly after: readonly TacticalPlacement[];
	readonly reverses: number | null;
}

export interface TacticalHistory {
	readonly status: "recorded";
	readonly schemaVersion: 1;
	readonly scope: TacticalScope;
	readonly edition: string;
	readonly coverage: "complete" | "unknown";
	readonly active: boolean;
	readonly records: readonly TacticalRevision[];
}

export type TacticalAudit = TacticalHistory | { readonly status: "damaged" };

interface TacticalCommit {
	readonly expected: number;
	readonly before: readonly TacticalPlacement[];
	readonly after: readonly TacticalPlacement[];
	readonly reverses?: number;
}

type CommitResult =
	| { status: "committed"; history: TacticalHistory }
	| { status: "invalid" | "stale" | "noChange" | "full" };

export function newTacticalHistory(
	scope: TacticalScope,
	edition: string,
	coverage: TacticalHistory["coverage"],
): TacticalHistory {
	return {
		status: "recorded",
		schemaVersion: 1,
		scope: { ...scope },
		edition,
		coverage,
		active: false,
		records: [],
	};
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const boundedId = (value: unknown): value is string =>
	typeof value === "string" &&
	value.length > 0 &&
	value.length <= LIMITS.localIdentityKeyLength;

function boundedNumber(
	value: unknown,
	min: number,
	max: number,
): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= min &&
		value <= max
	);
}

export function supportsTacticalFormat(formatId: string): boolean {
	try {
		return (
			getFormat(formatId).id === formatId && teamSizeOf(formatId) === "7v7"
		);
	} catch {
		return false;
	}
}

function supportedScope(scope: TacticalScope): boolean {
	return boundedId(scope.matchId) && supportsTacticalFormat(scope.formatId);
}

function normalize(
	value: unknown,
	formatId: string,
	eligible: readonly string[],
): TacticalPlacement[] | null {
	const slots = getFormat(formatId).zones.flatMap((zone) =>
		Array.from({ length: zone.count }, (_, slot) => ({
			zoneId: zone.id,
			slot,
		})),
	);
	if (
		!Array.isArray(value) ||
		value.length !== slots.length ||
		new Set(eligible).size !== eligible.length ||
		!eligible.every(boundedId)
	)
		return null;
	const used = new Set<string>();
	const normalized: TacticalPlacement[] = [];
	for (const position of slots) {
		const candidates = value.filter(
			(p: unknown) =>
				record(p) && p.zoneId === position.zoneId && p.slot === position.slot,
		);
		if (candidates.length !== 1) return null;
		const candidate: unknown = candidates[0];
		if (!record(candidate)) return null;
		const { playerId } = candidate;
		if (playerId !== null) {
			if (
				!boundedId(playerId) ||
				!eligible.includes(playerId) ||
				used.has(playerId)
			)
				return null;
			used.add(playerId);
		}
		normalized.push({ ...position, playerId });
	}
	return used.size === eligible.length ? normalized : null;
}

function samePlan(
	a: readonly TacticalPlacement[],
	b: readonly TacticalPlacement[],
): boolean {
	return (
		a.every((p, index) => p.playerId === b[index]?.playerId) &&
		a.length === b.length
	);
}

export function invalidateTacticalPlan(
	history: TacticalHistory,
	eligible: readonly string[],
): TacticalHistory {
	const last = history.records[history.records.length - 1];
	if (
		!history.active ||
		!last ||
		normalize(last.after, history.scope.formatId, eligible)
	)
		return history;
	return { ...history, active: false };
}

export function commitTacticalPlan(
	history: TacticalHistory,
	context: TacticalContext,
	command: TacticalCommit,
): CommitResult {
	if (
		!supportedScope(history.scope) ||
		history.scope.matchId !== context.matchId ||
		history.scope.formatId !== context.formatId ||
		(context.phase !== "beforeKickoff" &&
			context.phase !== "playing" &&
			context.phase !== "periodBreak") ||
		!boundedNumber(context.period, 1, LIMITS.periods.max) ||
		(context.phase === "beforeKickoff" &&
			(context.period !== 1 || (context.at !== null && context.at !== 0))) ||
		(context.at !== null &&
			!boundedNumber(
				context.at,
				0,
				LIMITS.periods.max * LIMITS.periodMinutes.max * 60,
			))
	)
		return { status: "invalid" };
	const prior = history.records.length;
	if (command.expected !== prior) return { status: "stale" };
	const before = normalize(command.before, context.formatId, context.eligible);
	const after = normalize(command.after, context.formatId, context.eligible);
	if (!before || !after) return { status: "invalid" };
	const last = history.records[history.records.length - 1];
	if (
		last &&
		(context.period < last.period ||
			(context.phase === "beforeKickoff" && last.phase !== "beforeKickoff") ||
			(last.phase === "periodBreak" &&
				context.phase === "playing" &&
				context.period === last.period))
	)
		return { status: "invalid" };
	const registeredTime = context.at;
	if (
		registeredTime !== null &&
		history.records.some(
			(entry) => entry.at !== null && entry.at > registeredTime,
		)
	)
		return { status: "invalid" };
	const previous =
		history.active &&
		last &&
		normalize(last.after, context.formatId, context.eligible);
	if (history.active && !previous) return { status: "stale" };
	if (previous && !samePlan(before, previous)) return { status: "stale" };
	if (
		command.reverses !== undefined &&
		(!last ||
			!previous ||
			last.reverses !== null ||
			command.reverses !== last.sequence ||
			!samePlan(after, last.before))
	)
		return { status: "invalid" };
	if (samePlan(before, after)) return { status: "noChange" };
	const changed = before.filter(
		(placement, index) => placement.playerId !== after[index]?.playerId,
	);
	if (
		changed.length !== 2 ||
		changed.some((placement) => placement.playerId === null)
	)
		return { status: "invalid" };
	if (prior >= LIMITS.tacticalRevisions) return { status: "full" };
	return {
		status: "committed",
		history: {
			...history,
			active: true,
			records: [
				...history.records,
				{
					sequence: prior + 1,
					prior,
					continued: history.active,
					provenance: "planned",
					phase: context.phase,
					period: context.period,
					at: context.at,
					before,
					after,
					reverses: command.reverses ?? null,
				},
			],
		},
	};
}

export function readTacticalHistory(
	value: unknown,
	scope: TacticalScope,
	roster: readonly string[],
	bounds?: { readonly period: number; readonly at: number },
): TacticalAudit | undefined {
	if (value === undefined) return undefined;
	const damaged = { status: "damaged" } as const;
	if (
		!record(value) ||
		value.status !== "recorded" ||
		value.schemaVersion !== 1 ||
		!record(value.scope) ||
		value.scope.matchId !== scope.matchId ||
		value.scope.formatId !== scope.formatId ||
		!supportedScope(scope) ||
		!boundedId(value.edition) ||
		(value.coverage !== "complete" && value.coverage !== "unknown") ||
		typeof value.active !== "boolean" ||
		!Array.isArray(value.records) ||
		(value.active && value.records.length === 0) ||
		value.records.length > LIMITS.tacticalRevisions
	)
		return damaged;
	let history = newTacticalHistory(scope, value.edition, value.coverage);
	for (const item of value.records as unknown[]) {
		if (
			!record(item) ||
			!Array.isArray(item.before) ||
			!Array.isArray(item.after) ||
			item.before.length !== TEAM_SIZES["7v7"].outfield ||
			item.after.length !== TEAM_SIZES["7v7"].outfield ||
			item.provenance !== "planned" ||
			typeof item.continued !== "boolean" ||
			(item.continued && history.records.length === 0) ||
			item.prior !== history.records.length ||
			item.sequence !== history.records.length + 1 ||
			(item.phase !== "beforeKickoff" &&
				item.phase !== "playing" &&
				item.phase !== "periodBreak") ||
			!boundedNumber(item.period, 1, LIMITS.periods.max) ||
			(item.at !== null &&
				!boundedNumber(
					item.at,
					0,
					LIMITS.periods.max * LIMITS.periodMinutes.max * 60,
				)) ||
			(item.reverses !== null &&
				!boundedNumber(item.reverses, 1, history.records.length))
		)
			return damaged;
		if (
			bounds &&
			(item.period > bounds.period || (item.at !== null && item.at > bounds.at))
		)
			return damaged;
		const eligible: string[] = [];
		for (const placement of item.before as unknown[]) {
			if (!record(placement)) return damaged;
			if (placement.playerId !== null) {
				if (
					!boundedId(placement.playerId) ||
					!roster.includes(placement.playerId)
				)
					return damaged;
				eligible.push(placement.playerId);
			}
		}
		const before = normalize(item.before, scope.formatId, eligible);
		const after = normalize(item.after, scope.formatId, eligible);
		if (!before || !after) return damaged;
		const result = commitTacticalPlan(
			{ ...history, active: item.continued },
			{
				...scope,
				phase: item.phase,
				period: item.period,
				at: item.at,
				eligible,
			},
			{
				expected: history.records.length,
				before,
				after,
				...(item.reverses === null ? {} : { reverses: item.reverses }),
			},
		);
		if (result.status !== "committed") return damaged;
		history = result.history;
	}
	return { ...history, active: value.active };
}
