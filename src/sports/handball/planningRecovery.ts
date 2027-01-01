import {
	type RecoveryLocation,
	resolveRecoveryScope,
} from "../../shared/recoveryScope.js";
import type { RecoveryLease } from "../../shared/recoveryStorage.js";
import { createPlan, reconcilePlan } from "./attackingPlan.js";
import { MAX_MATCH_PLAN_REVISIONS } from "./matchPlan.js";
import {
	applyHandballAction,
	assessAvailability,
	type HandballSession,
	markHandballSessionRecovered,
} from "./matchSession.js";
import { getHandballProfile, type HandballProfileId } from "./policy.js";
import {
	appendOrderedHandballAction,
	prepareOrderedHandballAction,
} from "./recoveryJournal.js";
import {
	encodePlanningHandballSnapshot,
	readPlanningHandballSnapshot,
} from "./recoverySnapshot.js";

type Scope = Readonly<{ matchId: string; profileId: HandballProfileId }>;
type Context = Readonly<{ raw: string | null }> &
	(
		| Readonly<{ kind: "disabled" }>
		| Readonly<{
				kind: "leased";
				lease: RecoveryLease;
				location: Omit<RecoveryLocation, "sport">;
		  }>
	);
type Operation = "planning" | "kickoff" | "actual";
type ActualAction = Exclude<
	Parameters<typeof prepareOrderedHandballAction>[1],
	{ type: "roster-amendment" }
>;
type Stage = Readonly<{ kind: "snapshot" | "delete" }>;
type Staged = Readonly<{
	before: string | null;
	after: string | null;
	operation: Operation | "delete";
	generation: number;
}>;
type StageResult =
	| Readonly<{ kind: "staged"; stage: Stage }>
	| Readonly<{ kind: "invalid" | "unchanged" | "full" | "unavailable" }>
	| Readonly<{
			kind: "actual-incomplete";
			reason: "unknown-audit" | "damaged-audit" | "capacity" | "not-staged";
			session: HandballSession;
	  }>;
type CommitResult =
	| Readonly<{
			kind: "written" | "local-only";
			raw: string;
			recovery: ReturnType<typeof readPlanningHandballSnapshot>;
	  }>
	| Readonly<{
			kind:
				| "deleted"
				| "local-deleted"
				| "conflict"
				| "invalid"
				| "full"
				| "quota"
				| "oversized"
				| "released"
				| "unavailable";
	  }>;

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}
function oneAppend(
	before: readonly unknown[],
	after: readonly unknown[],
): boolean {
	return (
		after.length >= before.length &&
		after.length <= before.length + 1 &&
		same(before, after.slice(0, before.length))
	);
}
function scoped(raw: string, scope: Scope) {
	const recovered = readPlanningHandballSnapshot(raw);
	if (
		recovered.status !== "valid" ||
		!("currentAttack" in recovered) ||
		recovered.snapshot.journal.matchId !== scope.matchId ||
		recovered.session.profileId !== scope.profileId
	)
		return undefined;
	return recovered;
}
function candidate(raw: string, scope: Scope) {
	const recovered = scoped(raw, scope);
	if (
		!recovered ||
		recovered.snapshot.quarantine !== undefined ||
		recovered.planning.status !== "valid"
	)
		return undefined;
	return recovered;
}
type Scoped = NonNullable<ReturnType<typeof scoped>>;
function sameMetadata(
	previous: Scoped,
	next: Scoped,
	action: Parameters<typeof prepareOrderedHandballAction>[1] | undefined,
): boolean {
	if (
		!same(previous.snapshot.review, next.snapshot.review) ||
		!same(previous.tactical, next.tactical)
	)
		return false;
	if (previous.currentAttack.status !== "valid")
		return same(previous.currentAttack, next.currentAttack);
	if (next.currentAttack.status !== "valid") return false;
	const move =
		action?.type === "set-lineup" ||
		action?.type === "observe-availability" ||
		action?.type === "roster-amendment";
	return same(
		next.currentAttack.plan,
		reconcilePlan(
			previous.currentAttack.plan,
			next.session,
			move ? previous.session : undefined,
			getHandballProfile(previous.session.profileId).kickoffGoalkeeper ===
				"explicit-empty-allowed",
		),
	);
}
function actualAllowed(
	session: HandballSession,
	action: Parameters<typeof prepareOrderedHandballAction>[1],
): boolean {
	return (
		action.type !== "roster-amendment" &&
		(session.phase !== "ready" || action.type === "observe-availability")
	);
}
function transition(
	scope: Scope,
	beforeRaw: string | null,
	afterRaw: string,
	operation: Operation,
): "valid" | "invalid" | "full" {
	const next = candidate(afterRaw, scope);
	if (next?.planning.status !== "valid") return "invalid";
	if (beforeRaw === null) {
		return operation === "planning" &&
			next.session.phase === "ready" &&
			next.snapshot.journal.legacy.actions.length === 0 &&
			next.snapshot.journal.actions.length === 0 &&
			next.planning.history.revisions.length <= 1 &&
			next.currentAttack.status === "valid" &&
			same(next.currentAttack.plan, createPlan(false)) &&
			!next.snapshot.review.enabled &&
			next.snapshot.review.intervalMinutes === null &&
			!next.snapshot.review.estimateEnabled &&
			(next.tactical.status === "unknown" ||
				(next.tactical.status === "valid" &&
					next.tactical.history.revisions.length === 0))
			? "valid"
			: "invalid";
	}
	const previous = candidate(beforeRaw, scope);
	if (previous?.planning.status !== "valid") return "invalid";
	const before = previous.snapshot.journal;
	const after = next.snapshot.journal;
	const previousPlans = previous.planning.history.revisions;
	const nextPlans = next.planning.history.revisions;
	if (
		!same(before.legacy, after.legacy) ||
		!oneAppend(before.actions, after.actions) ||
		!oneAppend(previousPlans, nextPlans) ||
		!oneAppend(previous.planning.anchors, next.planning.anchors)
	)
		return "invalid";
	const action =
		after.actions.length === before.actions.length
			? undefined
			: after.actions[after.actions.length - 1]?.action;
	if (
		(action && same(previous.session, next.session)) ||
		!sameMetadata(previous, next, action)
	)
		return "invalid";
	const firstKickoff =
		previous.session.phase === "ready" && action?.type === "start-half";
	if (operation === "actual")
		return same(previousPlans, nextPlans) &&
			action !== undefined &&
			actualAllowed(previous.session, action)
			? "valid"
			: "invalid";
	if (
		previous.session.phase !== "ready" ||
		previousPlans.length >= MAX_MATCH_PLAN_REVISIONS
	)
		return previousPlans.length >= MAX_MATCH_PLAN_REVISIONS
			? "full"
			: "invalid";
	if (operation === "kickoff") {
		const applied = previousPlans[previousPlans.length - 1];
		return firstKickoff &&
			applied !== undefined &&
			applied.scope.rosterRevision ===
				previous.planning.history.scope.rosterRevision &&
			same(applied.lineup, previous.session.lineup) &&
			applied.goalkeeper === previous.session.goalkeeper &&
			assessAvailability(previous.session, previous.session.lineup) ===
				"confirmed-at-time" &&
			same(previousPlans, nextPlans)
			? "valid"
			: "invalid";
	}
	if (
		next.session.phase !== "ready" ||
		(!action && previousPlans.length === nextPlans.length) ||
		(action &&
			action.type !== "roster-amendment" &&
			action.type !== "set-lineup")
	)
		return "invalid";
	if (
		nextPlans.length > previousPlans.length &&
		next.planning.anchors[next.planning.anchors.length - 1] !==
			after.legacy.actions.length + after.actions.length
	)
		return "invalid";
	return "valid";
}

export function createPlanningRecovery(scope: Scope, context: Context) {
	const capturedScope = { ...scope };
	const lease = context.kind === "leased" ? context.lease : undefined;
	const storageScope =
		context.kind === "leased"
			? resolveRecoveryScope({ ...context.location, sport: "handball" })
			: undefined;
	const key =
		storageScope && storageScope.kind !== "denied"
			? storageScope.key
			: undefined;
	const validContext =
		context.kind === "disabled" ||
		(context.kind === "leased" && key !== undefined && lease?.key === key);
	let generation = 0;
	let current = context.raw;
	let paused = false;
	let incomplete:
		| Extract<StageResult, { kind: "actual-incomplete" }>
		| undefined;
	const stages = new WeakMap<Stage, Staged>();
	function register(staged: Omit<Staged, "generation">): StageResult {
		const stage = Object.freeze({
			kind: staged.operation === "delete" ? "delete" : "snapshot",
		} as const);
		stages.set(stage, { ...staged, generation });
		return { kind: "staged", stage };
	}
	async function pause(): Promise<CommitResult> {
		paused = true;
		if (lease) await lease.release();
		return { kind: "unavailable" };
	}
	function stageSnapshot(
		operation: Operation,
		after: string,
		session: HandballSession,
	): StageResult {
		if (paused) return { kind: "unavailable" };
		if (incomplete || !validContext || lease?.key !== key)
			return { kind: "invalid" };
		const previous =
			current === null ? undefined : candidate(current, capturedScope);
		const valid = candidate(after, capturedScope);
		const unchanged =
			previous !== undefined &&
			valid !== undefined &&
			same(previous.snapshot, valid.snapshot);
		if (
			!unchanged &&
			operation !== "actual" &&
			previous?.planning.status === "valid" &&
			previous.planning.history.revisions.length >= MAX_MATCH_PLAN_REVISIONS
		)
			return { kind: "full" };
		if (!valid) return { kind: "invalid" };
		try {
			encodePlanningHandballSnapshot(valid.snapshot, session);
		} catch {
			return { kind: "invalid" };
		}
		if (unchanged) return { kind: "unchanged" };
		const result = transition(capturedScope, current, after, operation);
		if (result !== "valid") return { kind: result };
		return register({ before: current, after, operation });
	}
	function stage(
		operation: Exclude<Operation, "actual">,
		after: string,
		session: HandballSession,
	): StageResult {
		if (operation !== "planning" && operation !== "kickoff")
			return { kind: "invalid" };
		return stageSnapshot(operation, after, session);
	}
	function rememberIncomplete(
		reason: Extract<StageResult, { kind: "actual-incomplete" }>["reason"],
		session: HandballSession,
	): StageResult {
		incomplete = {
			kind: "actual-incomplete",
			reason,
			session: structuredClone(session),
		};
		generation++;
		return { kind: "actual-incomplete", reason, session };
	}
	function stageActual(
		action: ActualAction,
		after: string | null,
		observedSession: HandballSession,
	): StageResult {
		if (paused) return { kind: "unavailable" };
		if (!validContext || lease?.key !== key || current === null)
			return { kind: "invalid" };
		const previous = scoped(current, capturedScope);
		if (!previous) return { kind: "invalid" };
		const base = incomplete?.session ?? previous.session;
		if (!actualAllowed(base, action)) return { kind: "invalid" };
		const journal = JSON.stringify(previous.snapshot.journal);
		let session: HandballSession;
		let prepared: ReturnType<typeof prepareOrderedHandballAction>;
		try {
			prepared = prepareOrderedHandballAction(journal, action);
			session =
				action.type === "mark-recovered"
					? markHandballSessionRecovered(base)
					: applyHandballAction(base, action);
			if (same(session, base) || !same(session, observedSession))
				return { kind: "invalid" };
		} catch {
			return { kind: "invalid" };
		}
		if (incomplete)
			return after === null
				? rememberIncomplete(incomplete.reason, session)
				: { kind: "invalid" };
		let expected: string;
		try {
			expected = appendOrderedHandballAction(journal, prepared);
		} catch {
			return after === null
				? rememberIncomplete("capacity", session)
				: { kind: "invalid" };
		}
		if (after !== null) {
			const next = scoped(after, capturedScope);
			if (
				!next ||
				JSON.stringify(next.snapshot.journal) !== expected ||
				!same(next.session, session) ||
				!same(previous.planning, next.planning) ||
				!sameMetadata(previous, next, action)
			)
				return { kind: "invalid" };
		}
		if (
			previous.planning.status === "damaged" ||
			previous.tactical.status === "damaged" ||
			previous.currentAttack.status === "damaged"
		)
			return rememberIncomplete("damaged-audit", session);
		if (
			previous.planning.status !== "valid" ||
			previous.currentAttack.status !== "valid"
		)
			return rememberIncomplete("unknown-audit", session);
		if (after === null) return rememberIncomplete("not-staged", session);
		return stageSnapshot("actual", after, session);
	}
	function stageDelete(): StageResult {
		if (paused) return { kind: "unavailable" };
		if (!validContext || lease?.key !== key) return { kind: "invalid" };
		if (current === null) return { kind: "unchanged" };
		if (!scoped(current, capturedScope)) return { kind: "invalid" };
		return register({ before: current, after: null, operation: "delete" });
	}
	async function commit(stage: Stage): Promise<CommitResult> {
		const staged = stages.get(stage);
		stages.delete(stage);
		if (paused) return { kind: "unavailable" };
		if (
			!validContext ||
			!staged ||
			staged.generation !== generation ||
			current !== staged.before ||
			lease?.key !== key
		)
			return { kind: "conflict" };
		if (staged.operation === "delete") {
			if (current === null || !scoped(current, capturedScope))
				return { kind: "invalid" };
		} else {
			if (staged.after === null) return { kind: "invalid" };
			const result = transition(
				capturedScope,
				current,
				staged.after,
				staged.operation,
			);
			if (result !== "valid") return { kind: result };
		}
		if (lease) {
			const observed = lease.read();
			if (observed.kind === "unavailable") return pause();
			if (observed.kind === "released" || observed.kind === "oversized")
				return observed;
			if ((observed.kind === "record" ? observed.raw : null) !== current)
				return { kind: "conflict" };
			const result =
				staged.after === null ? lease.remove() : lease.write(staged.after);
			if (result.kind === "unavailable") return pause();
			if (result.kind !== "written" && result.kind !== "deleted") return result;
		}
		current = staged.after;
		generation++;
		if (current === null) return { kind: lease ? "deleted" : "local-deleted" };
		return {
			kind: lease ? "written" : "local-only",
			raw: current,
			recovery: readPlanningHandballSnapshot(current),
		};
	}
	return { stage, stageActual, stageDelete, commit };
}
