import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";
import {
	applySchematicDraft,
	enableSchematicPlan,
	type SchematicPlan,
} from "./schematicPlan.js";

type EnabledPlan = Extract<SchematicPlan, { enabled: true }>;
type Placements = EnabledPlan["placements"];
type Draft = readonly Readonly<{ player: number; spot: string }>[];
type Revision = Readonly<{
	sequence: number;
	prior: number;
	provenance: "planned";
	lineup: readonly number[];
	period: number;
	phase: Exclude<BasketballSession["phase"], "complete">;
	elapsedSeconds: number;
	before: Placements;
	after: Placements;
	reversal?: number;
}>;
export type TacticalHistory = Readonly<{
	coverage: "complete" | "unknown-prefix";
	revisions: readonly Revision[];
}>;
export const MAX_TACTICAL_REVISIONS = 64;

export function emptyTacticalHistory(
	coverage: TacticalHistory["coverage"],
): TacticalHistory {
	return Object.freeze({ coverage, revisions: Object.freeze([]) });
}
function samePlacements(a: Placements, b: Placements) {
	return (
		a.length === b.length &&
		a.every((item) =>
			b.some(
				(other) => other.player === item.player && other.spot === item.spot,
			),
		)
	);
}
function sameLineup(a: readonly number[], b: readonly number[]) {
	return (
		a.length === b.length &&
		new Set(a).size === a.length &&
		a.every((id) => b.includes(id))
	);
}
function append(
	history: TacticalHistory,
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: Draft,
	session: BasketballSession,
	reversal?: number,
): { plan: SchematicPlan; history: TacticalHistory } {
	if (
		session.phase === "complete" ||
		!plan.enabled ||
		!sameLineup(plan.lineup, session.lineup)
	)
		throw new Error("Tactical plan unavailable");
	const next = applySchematicDraft(plan, base, draft);
	if (samePlacements(plan.placements, next.placements))
		return { plan, history };
	if (history.revisions.length >= MAX_TACTICAL_REVISIONS)
		throw new Error("Tactical history full");
	const sequence = history.revisions.length + 1;
	const revision: Revision = Object.freeze({
		sequence,
		prior: sequence - 1,
		provenance: "planned",
		lineup: Object.freeze([...plan.lineup]),
		period: session.period,
		phase: session.phase,
		elapsedSeconds: session.elapsedSeconds,
		before: plan.placements,
		after: next.placements,
		...(reversal === undefined ? {} : { reversal }),
	});
	return {
		plan: next,
		history: Object.freeze({
			...history,
			revisions: Object.freeze([...history.revisions, revision]),
		}),
	};
}
export function commitTacticalDraft(
	history: TacticalHistory,
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: Draft,
	session: BasketballSession,
) {
	return append(history, plan, base, draft, session);
}
export function reversibleTacticalRevision(
	history: TacticalHistory,
	plan: SchematicPlan,
	session: BasketballSession,
) {
	const latest = history.revisions[history.revisions.length - 1];
	return session.phase !== "complete" &&
		latest &&
		plan.enabled &&
		sameLineup(plan.lineup, session.lineup) &&
		sameLineup(plan.lineup, latest.lineup) &&
		samePlacements(plan.placements, latest.after)
		? latest
		: undefined;
}
export function reverseTacticalRevision(
	history: TacticalHistory,
	plan: SchematicPlan,
	session: BasketballSession,
) {
	const latest = reversibleTacticalRevision(history, plan, session);
	if (!latest) throw new Error("Tactical reversal unavailable");
	return append(history, plan, plan, latest.before, session, latest.sequence);
}
const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
function strict(value: Record<string, unknown>, keys: readonly string[]) {
	return (
		Object.keys(value).length === keys.length &&
		keys.every((key) => Object.keys(value).includes(key))
	);
}
function placements(
	value: unknown,
	lineup: readonly number[],
): Placements | undefined {
	if (!Array.isArray(value) || value.length > lineup.length) return undefined;
	const draft: { player: number; spot: string }[] = [];
	for (const item of value) {
		if (
			!record(item) ||
			!strict(item, ["player", "spot"]) ||
			typeof item.player !== "number" ||
			typeof item.spot !== "string"
		)
			return undefined;
		draft.push({ player: item.player, spot: item.spot });
	}
	const plan = enableSchematicPlan(lineup);
	try {
		return applySchematicDraft(plan, plan, draft).placements;
	} catch {
		return undefined;
	}
}
export function readTacticalHistory(
	value: unknown,
	session: BasketballSession,
): TacticalHistory | undefined {
	if (
		!record(value) ||
		!strict(value, ["coverage", "revisions"]) ||
		(value.coverage !== "complete" && value.coverage !== "unknown-prefix") ||
		!Array.isArray(value.revisions) ||
		value.revisions.length > MAX_TACTICAL_REVISIONS
	)
		return undefined;
	const profile = basketballProfile(session.profileId);
	const revisions: Revision[] = [];
	const roster = session.players.map((p) => p.id);
	for (const item of value.revisions) {
		const previous = revisions[revisions.length - 1];
		const sequence = revisions.length + 1;
		if (
			!record(item) ||
			!strict(item, [
				"sequence",
				"prior",
				"provenance",
				"lineup",
				"period",
				"phase",
				"elapsedSeconds",
				"before",
				"after",
				...(Object.keys(item).includes("reversal") ? ["reversal"] : []),
			]) ||
			item.sequence !== sequence ||
			item.prior !== sequence - 1 ||
			item.provenance !== "planned" ||
			!Array.isArray(item.lineup) ||
			item.lineup.length !== profile.onCourt ||
			!item.lineup.every(
				(id: unknown) => typeof id === "number" && roster.includes(id),
			) ||
			new Set(item.lineup).size !== item.lineup.length ||
			typeof item.elapsedSeconds !== "number" ||
			!Number.isSafeInteger(item.elapsedSeconds) ||
			item.elapsedSeconds < (previous?.elapsedSeconds ?? 0) ||
			item.elapsedSeconds > session.elapsedSeconds ||
			typeof item.period !== "number" ||
			!Number.isSafeInteger(item.period) ||
			item.period < (previous?.period ?? 0) ||
			item.period > session.period
		)
			return undefined;
		const phase = item.phase;
		const period = item.period;
		const elapsedSeconds = item.elapsedSeconds;
		if (
			phase === "ready"
				? period !== 0 || elapsedSeconds !== 0
				: phase === "active-period"
					? period < 1 ||
						elapsedSeconds < (period - 1) * profile.periodSeconds ||
						elapsedSeconds > period * profile.periodSeconds
					: phase === "period-pause"
						? period < 1 ||
							period >= profile.periods ||
							elapsedSeconds !== period * profile.periodSeconds
						: true
		)
			return undefined;
		if (
			(previous &&
				previous.period === period &&
				previous.phase === "period-pause" &&
				phase !== "period-pause") ||
			(session.period === period &&
				session.phase === "active-period" &&
				phase === "period-pause")
		)
			return undefined;
		const lineup: number[] = item.lineup;
		const before = placements(item.before, lineup);
		const after = placements(item.after, lineup);
		if (!before || !after || samePlacements(before, after)) return undefined;
		if (
			Object.keys(item).includes("reversal") &&
			(!previous ||
				item.reversal !== previous.sequence ||
				!sameLineup(lineup, previous.lineup) ||
				!samePlacements(before, previous.after) ||
				!samePlacements(after, previous.before))
		)
			return undefined;
		revisions.push(
			Object.freeze({
				sequence,
				prior: sequence - 1,
				provenance: "planned",
				lineup: Object.freeze([...lineup]),
				period,
				phase: phase as Revision["phase"],
				elapsedSeconds,
				before,
				after,
				...(previous && item.reversal === previous.sequence
					? { reversal: previous.sequence }
					: {}),
			}),
		);
	}
	return Object.freeze({
		coverage: value.coverage,
		revisions: Object.freeze(revisions),
	});
}
