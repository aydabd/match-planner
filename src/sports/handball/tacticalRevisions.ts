import {
	type AttackPlan,
	eligiblePlayers,
	isAttackRole,
} from "./attackingPlan.js";
import type { HandballSession } from "./matchSession.js";
import { MAX_HANDBALL_JOURNAL_ACTIONS } from "./recoveryJournal.js";

export const MAX_TACTICAL_REVISIONS = 64;
type Placements = AttackPlan["placements"];
type TacticalContext = Pick<
	HandballSession,
	"phase" | "recoveryPending" | "lineup" | "goalkeeper"
>;
export type TacticalRevision = Readonly<{
	sequence: number;
	prior: number;
	actionIndex: number;
	planSequence?: number;
	provenance: "planned";
	before: Placements;
	after: Placements;
	reversalOf?: number;
}>;
export type TacticalHistory = Readonly<{
	coverage: "complete" | "unknown-prefix";
	revisions: readonly TacticalRevision[];
}>;
type Edit = Readonly<{
	base: AttackPlan;
	prior: number;
	actionIndex: number;
	next: AttackPlan;
}>;
type Result = Readonly<{
	kind: "accepted" | "unchanged" | "rejected" | "full";
	history: TacticalHistory;
	plan: AttackPlan;
}>;

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(
	value: Record<string, unknown>,
	keys: readonly string[],
): boolean {
	return (
		Object.keys(value).length === keys.length &&
		Object.keys(value).every((key) => keys.includes(key))
	);
}
function placements(
	value: unknown,
	roster: readonly number[],
): Placements | undefined {
	if (!record(value)) return undefined;
	const next: Partial<Record<keyof Placements, number>> = {};
	const used = new Set<number>();
	for (const [key, id] of Object.entries(value)) {
		if (
			!isAttackRole(key) ||
			typeof id !== "number" ||
			!roster.includes(id) ||
			used.has(id)
		)
			return undefined;
		next[key] = id;
		used.add(id);
	}
	return Object.freeze(next);
}
function equal(first: Placements, second: Placements): boolean {
	return (
		Object.keys(first).length === Object.keys(second).length &&
		Object.entries(first).every(
			([key, id]) => isAttackRole(key) && second[key] === id,
		)
	);
}
function anchor(value: unknown, actionCount: number): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		value <= actionCount &&
		value <= MAX_HANDBALL_JOURNAL_ACTIONS
	);
}
export function newTacticalHistory(
	coverage: TacticalHistory["coverage"],
): TacticalHistory {
	return Object.freeze({ coverage, revisions: Object.freeze([]) });
}
function commit(
	history: TacticalHistory,
	plan: AttackPlan,
	session: TacticalContext,
	actionIndex: number,
	edit: Edit,
	reversalOf?: number,
	planSequence?: number,
): Result {
	const rejected = { kind: "rejected", history, plan } as const;
	const last = history.revisions[history.revisions.length - 1];
	if (
		!plan.enabled ||
		!edit.base.enabled ||
		!edit.next.enabled ||
		session.recoveryPending ||
		session.phase === "complete" ||
		session.phase === "incomplete" ||
		!anchor(actionIndex, MAX_HANDBALL_JOURNAL_ACTIONS) ||
		actionIndex < (last?.actionIndex ?? 0) ||
		edit.actionIndex !== actionIndex ||
		edit.prior !== history.revisions.length ||
		!equal(plan.placements, edit.base.placements)
	)
		return rejected;
	const eligible = eligiblePlayers(session);
	const before = placements(plan.placements, eligible);
	const after = placements(edit.next.placements, eligible);
	if (!before || !after) return rejected;
	if (equal(before, after)) return { kind: "unchanged", history, plan };
	if (history.revisions.length >= MAX_TACTICAL_REVISIONS)
		return { kind: "full", history, plan };
	const revision: TacticalRevision = Object.freeze({
		sequence: history.revisions.length + 1,
		prior: history.revisions.length,
		actionIndex,
		...(planSequence === undefined ? {} : { planSequence }),
		provenance: "planned",
		before,
		after,
		...(reversalOf === undefined ? {} : { reversalOf }),
	});
	return {
		kind: "accepted",
		plan: Object.freeze({ enabled: true, placements: after }),
		history: Object.freeze({
			...history,
			revisions: Object.freeze([...history.revisions, revision]),
		}),
	};
}
export function commitTacticalRevision(
	history: TacticalHistory,
	plan: AttackPlan,
	session: TacticalContext,
	actionIndex: number,
	edit: Edit,
	planSequence?: number,
): Result {
	return commit(
		history,
		plan,
		session,
		actionIndex,
		edit,
		undefined,
		planSequence,
	);
}
export function reverseTacticalRevision(
	history: TacticalHistory,
	plan: AttackPlan,
	session: TacticalContext,
	actionIndex: number,
	planSequence?: number,
): Result {
	const last = history.revisions[history.revisions.length - 1];
	if (
		!last ||
		last.reversalOf !== undefined ||
		!equal(plan.placements, last.after)
	)
		return { kind: "rejected", history, plan };
	return commit(
		history,
		plan,
		session,
		actionIndex,
		{
			base: plan,
			prior: last.sequence,
			actionIndex,
			next: { enabled: true, placements: last.before },
		},
		last.sequence,
		planSequence,
	);
}
export function readTacticalHistory(
	value: unknown,
	roster:
		| readonly number[]
		| ((actionIndex: number) => readonly number[] | undefined),
	actionCount: number,
	planRoster?: (
		actionIndex: number,
		planSequence: number,
	) => readonly number[] | undefined,
): TacticalHistory | undefined {
	if (
		!record(value) ||
		!exact(value, ["coverage", "revisions"]) ||
		(value.coverage !== "complete" && value.coverage !== "unknown-prefix") ||
		!Array.isArray(value.revisions) ||
		value.revisions.length > MAX_TACTICAL_REVISIONS ||
		!anchor(actionCount, MAX_HANDBALL_JOURNAL_ACTIONS)
	)
		return undefined;
	const revisions: TacticalRevision[] = [];
	for (const raw of value.revisions) {
		if (!record(raw)) return undefined;
		const previous = revisions[revisions.length - 1];
		const fields = [
			"sequence",
			"prior",
			"actionIndex",
			"provenance",
			"before",
			"after",
		];
		const reversal = Object.keys(raw).includes("reversalOf");
		const planned = Object.keys(raw).includes("planSequence");
		if (planned) fields.push("planSequence");
		const planSequence = raw.planSequence;
		if (
			planned &&
			(!planRoster ||
				typeof planSequence !== "number" ||
				!Number.isSafeInteger(planSequence) ||
				planSequence < 1 ||
				revisions.some(
					(revision) => (revision.planSequence ?? 0) > planSequence,
				))
		)
			return undefined;
		if (
			planned &&
			previous &&
			previous.planSequence === undefined &&
			revisions.some((revision) => revision.planSequence !== undefined)
		)
			return undefined;
		if (
			!planned &&
			previous?.planSequence !== undefined &&
			raw.actionIndex === previous.actionIndex
		)
			return undefined;
		if (
			!exact(raw, reversal ? [...fields, "reversalOf"] : fields) ||
			raw.sequence !== revisions.length + 1 ||
			raw.prior !== revisions.length ||
			!anchor(raw.actionIndex, actionCount) ||
			raw.actionIndex < (previous?.actionIndex ?? 0) ||
			raw.provenance !== "planned"
		)
			return undefined;
		const eligible =
			planned && typeof planSequence === "number" && planRoster
				? planRoster(raw.actionIndex, planSequence)
				: typeof roster === "function"
					? roster(raw.actionIndex)
					: roster;
		if (!eligible) return undefined;
		const before = placements(raw.before, eligible);
		const after = placements(raw.after, eligible);
		if (!before || !after || equal(before, after)) return undefined;
		if (
			reversal &&
			(!previous ||
				previous.reversalOf !== undefined ||
				raw.reversalOf !== previous.sequence ||
				!equal(before, previous.after) ||
				!equal(after, previous.before))
		)
			return undefined;
		revisions.push(
			Object.freeze({
				sequence: raw.sequence,
				prior: raw.prior,
				actionIndex: raw.actionIndex,
				...(planned && typeof planSequence === "number"
					? { planSequence }
					: {}),
				provenance: "planned",
				before,
				after,
				...(reversal && previous ? { reversalOf: previous.sequence } : {}),
			}),
		);
	}
	return Object.freeze({
		coverage: value.coverage,
		revisions: Object.freeze(revisions),
	});
}
