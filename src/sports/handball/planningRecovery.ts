import {
	type RecoveryLocation,
	resolveRecoveryScope,
} from "../../shared/recoveryScope.js";
import type { RecoveryLease } from "../../shared/recoveryStorage.js";
import {
	type AttackPlan,
	createPlan,
	reconcilePlan,
	suggestRoles,
} from "./attackingPlan.js";
import {
	amendMatchRoster,
	applyMatchPlan,
	createMatchPlanHistory,
	MAX_MATCH_PLAN_REVISIONS,
	type MatchPlanDraft,
	type MatchPlanHistory,
	prepareRosterAmendment,
} from "./matchPlan.js";
import {
	applyHandballAction,
	assessAvailability,
	type HandballSession,
	markHandballSessionRecovered,
} from "./matchSession.js";
import {
	getHandballProfile,
	type HandballProfileId,
	hasObservedStartingKeeper,
} from "./policy.js";
import {
	appendOrderedHandballAction,
	beginHandballJournal,
	beginOrderedHandballJournal,
	prepareOrderedHandballAction,
	readOrderedHandballJournal,
} from "./recoveryJournal.js";
import {
	encodePlanningHandballSnapshot,
	type HandballReviewSettings,
	handballSnapshotIdentity,
	type PlanningSnapshot,
	readHandballSnapshot,
	readPlanningHandballSnapshot,
} from "./recoverySnapshot.js";
import {
	commitTacticalRevision,
	newTacticalHistory,
	reverseTacticalRevision,
} from "./tacticalRevisions.js";

type Scope = Readonly<{ matchId: string; profileId: HandballProfileId }>;
type Context = Readonly<{ raw: string | null }> &
	(
		| Readonly<{ kind: "disabled"; location?: Omit<RecoveryLocation, "sport"> }>
		| Readonly<{
				kind: "leased";
				lease: RecoveryLease;
				location: Omit<RecoveryLocation, "sport">;
		  }>
	);
type MetadataOperation =
	| "review-settings"
	| "tactical-edit"
	| "tactical-reverse"
	| "tactical-toggle"
	| "tactical-restart";
type Operation =
	| "planning"
	| "planning-tactical"
	| "promote"
	| "promote-tactical"
	| "kickoff"
	| "observed-kickoff"
	| "actual"
	| MetadataOperation;
type ActualAction = Exclude<
	Parameters<typeof prepareOrderedHandballAction>[1],
	{ type: "roster-amendment" }
>;
type Stage = Readonly<{ kind: "snapshot" | "delete" }>;
type Intent = Readonly<{ kind: "intent" }>;
type Staged = Readonly<{
	before: string | null;
	after: string | null;
	operation: Operation | "delete";
	generation: number;
}>;
type ActualIncomplete = Readonly<{
	kind: "actual-incomplete";
	reason:
		| "deleted-audit"
		| "unknown-audit"
		| "damaged-audit"
		| "capacity"
		| "not-staged"
		| "quota"
		| "oversized"
		| "released"
		| "unavailable";
	session: HandballSession;
}>;
type StageResult =
	| Readonly<{ kind: "staged"; stage: Stage }>
	| Readonly<{ kind: "invalid" | "unchanged" | "full" | "unavailable" }>
	| ActualIncomplete;
type CommitResult =
	| ActualIncomplete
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
function appliedPlan(value: Scoped) {
	return value.planning.status === "valid"
		? value.planning.history.revisions[
				value.planning.history.revisions.length - 1
			]
		: undefined;
}
function attackBasis(value: Scoped) {
	return value.snapshot.version === 5 && value.session.phase === "ready"
		? (appliedPlan(value) ?? { lineup: [], goalkeeper: "unknown" as const })
		: value.session;
}
function reconcileAttack(
	previous: Scoped,
	next: Scoped,
	action: Parameters<typeof prepareOrderedHandballAction>[1] | undefined,
) {
	if (previous.currentAttack.status !== "valid") return undefined;
	const move =
		action?.type === "set-lineup" ||
		action?.type === "observe-availability" ||
		action?.type === "roster-amendment" ||
		(previous.snapshot.version === 5 &&
			previous.session.phase === "ready" &&
			next.session.phase === "ready" &&
			appliedPlan(previous)?.sequence !== appliedPlan(next)?.sequence);
	return reconcilePlan(
		previous.currentAttack.plan,
		attackBasis(next),
		move ? attackBasis(previous) : undefined,
		getHandballProfile(previous.session.profileId).kickoffGoalkeeper ===
			"explicit-empty-allowed",
	);
}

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
	return same(next.currentAttack.plan, reconcileAttack(previous, next, action));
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
type KickoffCandidate =
	| { kind: "valid"; snapshot: PlanningSnapshot; session: HandballSession }
	| { kind: "invalid" | "full" };
function deriveKickoff(
	previous: Scoped,
	intent: "kickoff" | "observed-kickoff",
): KickoffCandidate {
	if (previous.planning.status !== "valid") return { kind: "invalid" };
	const revisions = previous.planning.history.revisions;
	if (revisions.length >= MAX_MATCH_PLAN_REVISIONS) return { kind: "full" };
	const applied = revisions[revisions.length - 1];
	const ready = previous.session;
	if (
		!applied ||
		ready.phase !== "ready" ||
		ready.recoveryPending ||
		ready.elapsedSeconds !== 0 ||
		ready.measuredSeconds !== 0 ||
		applied.scope.rosterRevision !==
			previous.planning.history.scope.rosterRevision
	)
		return { kind: "invalid" };
	const eligibility = assessAvailability(ready, applied.lineup);
	if (
		intent === "kickoff"
			? eligibility !== "confirmed-at-time"
			: eligibility === "confirmed-at-time"
	)
		return { kind: "invalid" };
	const change = {
		type: "set-lineup",
		lineup: applied.lineup,
		goalkeeper: applied.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const start = { type: "start-half", elapsedSeconds: 0 } as const;
	try {
		let raw = JSON.stringify(previous.snapshot.journal);
		const selected = applyHandballAction(ready, change);
		const changed = !same(ready, selected);
		if (changed)
			raw = appendOrderedHandballAction(
				raw,
				prepareOrderedHandballAction(raw, change),
			);
		raw = appendOrderedHandballAction(
			raw,
			prepareOrderedHandballAction(raw, start),
		);
		const ordered = readOrderedHandballJournal(raw);
		if (ordered.status !== "valid") return { kind: "invalid" };
		const started = applyHandballAction(selected, start);
		const attackPlan = reconcileAttack(
			previous,
			{ ...previous, session: started },
			changed ? change : start,
		);
		return attackPlan
			? {
					kind: "valid",
					snapshot: {
						...previous.snapshot,
						journal: ordered.journal,
						attackPlan,
					},
					session: started,
				}
			: { kind: "invalid" };
	} catch {
		return { kind: "invalid" };
	}
}
function kickoffTransition(
	previous: Scoped,
	next: Scoped,
	intent: "kickoff" | "observed-kickoff",
): "valid" | "invalid" | "full" {
	const expected = deriveKickoff(previous, intent);
	if (expected.kind !== "valid") return expected.kind;
	return same(expected.snapshot, next.snapshot) &&
		same(expected.session, next.session)
		? "valid"
		: "invalid";
}
function promotionTransition(
	scope: Scope,
	beforeRaw: string,
	next: Scoped,
	combined: boolean,
): "valid" | "invalid" | "full" {
	const previous = readHandballSnapshot(beforeRaw);
	if (
		previous.status !== "valid" ||
		next.planning.status !== "valid" ||
		previous.session.phase !== "ready" ||
		previous.session.recoveryPending ||
		!same(previous.session, next.session)
	)
		return "invalid";
	const identity = handballSnapshotIdentity(previous.snapshot);
	if (
		identity.version !== 2 ||
		identity.matchId !== scope.matchId ||
		next.planning.history.revisions.length !== 1 ||
		next.planning.anchors[0] !== previous.snapshot.journal.actions.length ||
		next.currentAttack.status !== "valid" ||
		!same(previous.snapshot.review, next.snapshot.review)
	)
		return "invalid";
	if ("tactical" in previous && previous.tactical.status !== "valid")
		return "invalid";
	const historical =
		"tactical" in previous ? previous.tactical : { status: "unknown" as const };
	const baseline =
		next.snapshot.version === 5
			? reconcilePlan(
					previous.snapshot.attackPlan,
					attackBasis(next),
					previous.session,
					getHandballProfile(previous.session.profileId).kickoffGoalkeeper ===
						"explicit-empty-allowed",
				)
			: previous.snapshot.attackPlan;
	try {
		if (
			beginOrderedHandballJournal(
				scope.matchId,
				JSON.stringify(previous.snapshot.journal),
			) !== JSON.stringify(next.snapshot.journal)
		)
			return "invalid";
	} catch {
		return "invalid";
	}
	return combined
		? plannedTacticTransition(baseline, historical, next)
		: same(baseline, next.currentAttack.plan) && same(historical, next.tactical)
			? "valid"
			: "invalid";
}
function isMetadataOperation(
	operation: Operation,
): operation is MetadataOperation {
	return (
		operation === "review-settings" ||
		operation === "tactical-edit" ||
		operation === "tactical-reverse" ||
		operation === "tactical-toggle" ||
		operation === "tactical-restart"
	);
}
function toggleAttackPlan(
	plan: AttackPlan,
	basis: Pick<HandballSession, "lineup" | "goalkeeper">,
	profileId: HandballProfileId,
): AttackPlan {
	const profile = getHandballProfile(profileId);
	const toggled = createPlan(!plan.enabled);
	return toggled.enabled && hasObservedStartingKeeper(profile, basis.goalkeeper)
		? suggestRoles(
				toggled,
				basis,
				profile.kickoffGoalkeeper === "explicit-empty-allowed",
			)
		: toggled;
}
type DraftTacticResult =
	| { kind: "valid"; plan: AttackPlan; tactical: Scoped["tactical"] }
	| { kind: "invalid" | "full" };
function deriveDraftTactic(
	baseline: AttackPlan,
	historical: Scoped["tactical"],
	applied: NonNullable<ReturnType<typeof appliedPlan>>,
	state: HandballSession,
	actionIndex: number,
	target: AttackPlan,
): DraftTacticResult {
	if (
		historical.status === "damaged" ||
		state.phase !== "ready" ||
		state.recoveryPending
	)
		return { kind: "invalid" };
	const base =
		baseline.enabled === target.enabled
			? baseline
			: toggleAttackPlan(baseline, applied, state.profileId);
	if (same(base, target))
		return { kind: "valid", plan: base, tactical: historical };
	if (!base.enabled || !target.enabled) return { kind: "invalid" };
	const history =
		historical.status === "valid"
			? historical.history
			: newTacticalHistory("unknown-prefix");
	const result = commitTacticalRevision(
		history,
		base,
		{
			lineup: applied.lineup,
			goalkeeper: applied.goalkeeper,
			phase: state.phase,
			recoveryPending: state.recoveryPending,
		},
		actionIndex,
		{ base, prior: history.revisions.length, actionIndex, next: target },
		applied.sequence,
	);
	return result.kind === "accepted"
		? {
				kind: "valid",
				plan: result.plan,
				tactical: { status: "valid", history: result.history },
			}
		: { kind: result.kind === "full" ? "full" : "invalid" };
}
function plannedTacticTransition(
	baseline: AttackPlan,
	previous: Scoped["tactical"],
	next: Scoped,
): "valid" | "invalid" | "full" {
	const applied = appliedPlan(next);
	if (
		!applied ||
		next.snapshot.version !== 5 ||
		next.currentAttack.status !== "valid"
	)
		return "invalid";
	const result = deriveDraftTactic(
		baseline,
		previous,
		applied,
		next.session,
		next.snapshot.journal.legacy.actions.length +
			next.snapshot.journal.actions.length,
		next.currentAttack.plan,
	);
	if (result.kind !== "valid") return result.kind;
	return same(result.plan, next.currentAttack.plan) &&
		same(result.tactical, next.tactical)
		? "valid"
		: "invalid";
}
function combinedPlanningTransition(
	previous: Scoped,
	next: Scoped,
): "valid" | "invalid" | "full" {
	if (
		previous.snapshot.version !== 5 ||
		previous.planning.status !== "valid" ||
		next.planning.status !== "valid" ||
		previous.session.phase !== "ready" ||
		!same(previous.session, next.session) ||
		!same(previous.snapshot.journal, next.snapshot.journal) ||
		!same(previous.snapshot.review, next.snapshot.review)
	)
		return "invalid";
	const before = previous.planning.history.revisions;
	const after = next.planning.history.revisions;
	const appended = after.length === before.length + 1;
	if (appended && before.length >= MAX_MATCH_PLAN_REVISIONS) return "full";
	const applied = appliedPlan(next);
	if (
		!applied ||
		applied.scope.rosterRevision !==
			next.planning.history.scope.rosterRevision ||
		!oneAppend(before, after) ||
		!oneAppend(previous.planning.anchors, next.planning.anchors) ||
		(appended
			? next.planning.anchors[next.planning.anchors.length - 1] !==
				next.snapshot.journal.legacy.actions.length +
					next.snapshot.journal.actions.length
			: !same(previous.planning, next.planning))
	)
		return "invalid";
	const baseline = reconcileAttack(previous, next, undefined);
	return baseline
		? plannedTacticTransition(baseline, previous.tactical, next)
		: "invalid";
}
type MetadataCandidate =
	| { kind: "valid"; snapshot: PlanningSnapshot }
	| { kind: "invalid" | "full" | "unchanged" };
function deriveMetadata(
	previous: Scoped,
	operation: MetadataOperation,
	review?: HandballReviewSettings,
	target?: AttackPlan,
): MetadataCandidate {
	if (previous.currentAttack.status !== "valid") return { kind: "invalid" };
	if (operation === "review-settings")
		return review
			? { kind: "valid", snapshot: { ...previous.snapshot, review } }
			: { kind: "invalid" };
	const state = previous.session;
	if (
		state.recoveryPending ||
		state.phase === "complete" ||
		state.phase === "incomplete"
	)
		return { kind: "invalid" };
	const plan = previous.currentAttack.plan;
	const planned = previous.snapshot.version === 5 && state.phase === "ready";
	const applied = planned ? appliedPlan(previous) : undefined;
	if (
		planned &&
		(!applied ||
			previous.planning.status !== "valid" ||
			applied.scope.rosterRevision !==
				previous.planning.history.scope.rosterRevision)
	)
		return { kind: "invalid" };
	const basis = applied
		? {
				lineup: applied.lineup,
				goalkeeper: applied.goalkeeper,
				phase: state.phase,
				recoveryPending: state.recoveryPending,
			}
		: state;
	if (operation === "tactical-restart")
		return previous.tactical.status === "unknown"
			? {
					kind: "valid",
					snapshot: {
						...previous.snapshot,
						tacticalHistory: newTacticalHistory("unknown-prefix"),
					},
				}
			: { kind: "invalid" };
	if (operation === "tactical-toggle")
		return {
			kind: "valid",
			snapshot: {
				...previous.snapshot,
				attackPlan: toggleAttackPlan(plan, basis, state.profileId),
			},
		};
	if (previous.tactical.status !== "valid") return { kind: "invalid" };
	const history = previous.tactical.history;
	const actionIndex =
		previous.snapshot.journal.legacy.actions.length +
		previous.snapshot.journal.actions.length;
	const result =
		operation === "tactical-reverse"
			? reverseTacticalRevision(
					history,
					plan,
					basis,
					actionIndex,
					applied?.sequence,
				)
			: target
				? commitTacticalRevision(
						history,
						plan,
						basis,
						actionIndex,
						{
							base: plan,
							prior: history.revisions.length,
							actionIndex,
							next: target,
						},
						applied?.sequence,
					)
				: undefined;
	if (!result || result.kind === "rejected") return { kind: "invalid" };
	if (result.kind !== "accepted") return { kind: result.kind };
	return {
		kind: "valid",
		snapshot: {
			...previous.snapshot,
			attackPlan: result.plan,
			tacticalHistory: result.history,
		},
	};
}
function metadataTransition(
	previous: Scoped,
	next: Scoped,
	operation: MetadataOperation,
): "valid" | "invalid" | "full" {
	if (
		next.currentAttack.status !== "valid" ||
		!same(previous.session, next.session)
	)
		return "invalid";
	const expected = deriveMetadata(
		previous,
		operation,
		next.snapshot.review,
		next.currentAttack.plan,
	);
	if (expected.kind === "full") return "full";
	return expected.kind === "valid" &&
		same(expected.snapshot.journal, next.snapshot.journal) &&
		same(expected.snapshot.acceptedPlans, next.snapshot.acceptedPlans) &&
		same(expected.snapshot.tacticalHistory, next.snapshot.tacticalHistory) &&
		same(expected.snapshot.attackPlan, next.snapshot.attackPlan) &&
		same(expected.snapshot.review, next.snapshot.review)
		? "valid"
		: "invalid";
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
	if (operation === "promote" || operation === "promote-tactical")
		return promotionTransition(
			scope,
			beforeRaw,
			next,
			operation === "promote-tactical",
		);
	const previous = candidate(beforeRaw, scope);
	if (
		previous?.planning.status !== "valid" ||
		previous.snapshot.version !== next.snapshot.version
	)
		return "invalid";
	if (operation === "kickoff" || operation === "observed-kickoff")
		return kickoffTransition(previous, next, operation);
	if (isMetadataOperation(operation))
		return metadataTransition(previous, next, operation);
	if (operation === "planning-tactical")
		return combinedPlanningTransition(previous, next);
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
	let lease = context.kind === "leased" ? context.lease : undefined;
	const storageScope =
		context.location !== undefined
			? resolveRecoveryScope({ ...context.location, sport: "handball" })
			: undefined;
	const boundKey =
		storageScope && storageScope.kind !== "denied"
			? storageScope.key
			: undefined;
	let key = context.kind === "leased" ? boundKey : undefined;
	const validContext =
		context.kind === "disabled" ||
		(context.kind === "leased" && key !== undefined && lease?.key === key);
	let generation = 0;
	let current = context.raw;
	let paused = false;
	let incomplete: ActualIncomplete | undefined;
	const stages = new WeakMap<Stage, Staged>();
	let planGeneration = 0;
	const intents = new WeakMap<
		Intent,
		{ generation: number; planGeneration: number }
	>();
	function captureIntent(): Intent {
		const intent = Object.freeze({ kind: "intent" } as const);
		intents.set(intent, { generation, planGeneration });
		return intent;
	}
	function currentIntent(intent: Intent): boolean {
		return intents.get(intent)?.generation === generation;
	}
	function register(staged: Omit<Staged, "generation">): StageResult {
		const stage = Object.freeze({
			kind: staged.operation === "delete" ? "delete" : "snapshot",
		} as const);
		stages.set(stage, { ...staged, generation });
		return { kind: "staged", stage };
	}
	async function pause(): Promise<CommitResult> {
		paused = true;
		const previous =
			current === null ? undefined : scoped(current, capturedScope);
		if (
			previous?.snapshot.version === 5 &&
			(previous.session.phase === "active-half" ||
				previous.session.phase === "half-pause") &&
			!incomplete
		)
			rememberIncomplete("unavailable", previous.session);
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
			(operation === "planning" ||
				operation === "kickoff" ||
				operation === "observed-kickoff") &&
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
		if (
			operation !== "planning" &&
			operation !== "planning-tactical" &&
			operation !== "promote" &&
			operation !== "promote-tactical" &&
			operation !== "kickoff" &&
			operation !== "observed-kickoff" &&
			!isMetadataOperation(operation)
		)
			return { kind: "invalid" };
		return stageSnapshot(operation, after, session);
	}
	function stageSeed(session: HandballSession): StageResult {
		if (
			incomplete ||
			current !== null ||
			session.profileId !== capturedScope.profileId
		)
			return { kind: "invalid" };
		try {
			const ordered = readOrderedHandballJournal(
				beginOrderedHandballJournal(
					capturedScope.matchId,
					JSON.stringify(beginHandballJournal(session)),
				),
			);
			if (ordered.status !== "valid") return { kind: "invalid" };
			const snapshot: PlanningSnapshot = {
				version: 5,
				confirmed: true,
				journal: ordered.journal,
				acceptedPlans: [],
				attackPlan: createPlan(false),
				review: {
					enabled: false,
					intervalMinutes: null,
					estimateEnabled: false,
				},
				tacticalHistory: newTacticalHistory("complete"),
			};
			return stageSnapshot(
				"planning",
				encodePlanningHandballSnapshot(snapshot, session),
				session,
			);
		} catch {
			return { kind: "invalid" };
		}
	}
	function stagePlan(
		draft: MatchPlanDraft,
		target?: AttackPlan,
		intent?: Intent,
	): StageResult {
		if (paused) return { kind: "unavailable" };
		if (incomplete || current === null) return { kind: "invalid" };
		try {
			const existing = candidate(current, capturedScope);
			const legacy = existing ? undefined : readHandballSnapshot(current);
			let snapshot: PlanningSnapshot;
			let history: MatchPlanHistory;
			let state: HandballSession;
			let historical: Scoped["tactical"];
			let beforeBasis: Pick<HandballSession, "lineup" | "goalkeeper">;
			if (
				existing?.snapshot.version === 5 &&
				existing.planning.status === "valid" &&
				existing.currentAttack.status === "valid"
			) {
				snapshot = existing.snapshot;
				history = existing.planning.history;
				state = existing.session;
				historical = existing.tactical;
				beforeBasis = attackBasis(existing);
			} else if (
				legacy?.status === "valid" &&
				legacy.session.phase === "ready"
			) {
				const identity = handballSnapshotIdentity(legacy.snapshot);
				if (
					identity.version !== 2 ||
					identity.matchId !== capturedScope.matchId ||
					legacy.session.profileId !== capturedScope.profileId ||
					("tactical" in legacy && legacy.tactical.status !== "valid")
				)
					return { kind: "invalid" };
				state = legacy.session;
				history = createMatchPlanHistory(capturedScope.matchId, state);
				historical =
					"tactical" in legacy && legacy.tactical.status === "valid"
						? legacy.tactical
						: { status: "unknown" };
				beforeBasis = state;
				const ordered = readOrderedHandballJournal(
					beginOrderedHandballJournal(
						capturedScope.matchId,
						JSON.stringify(legacy.snapshot.journal),
					),
				);
				if (ordered.status !== "valid") return { kind: "invalid" };
				snapshot = {
					version: 5,
					confirmed: true,
					journal: ordered.journal,
					acceptedPlans: [],
					attackPlan: legacy.snapshot.attackPlan,
					review: legacy.snapshot.review,
					...(historical.status === "valid"
						? { tacticalHistory: historical.history }
						: {}),
				};
			} else return { kind: "invalid" };
			const result = applyMatchPlan(
				history,
				capturedScope.matchId,
				state,
				draft,
			);
			if (result.kind === "full") return { kind: "full" };
			if (
				result.kind === "rejected" ||
				!snapshot.attackPlan ||
				!snapshot.acceptedPlans
			)
				return { kind: "invalid" };
			if (
				result.kind === "unchanged" &&
				(!target || same(snapshot.attackPlan, target))
			)
				return { kind: "unchanged" };
			if (
				result.kind === "unchanged" &&
				draft.prior !== history.revisions.length
			)
				return { kind: "invalid" };
			if (
				target &&
				(!intent || intents.get(intent)?.planGeneration !== planGeneration)
			)
				return { kind: "invalid" };
			const applied =
				result.history.revisions[result.history.revisions.length - 1];
			if (
				!applied ||
				applied.scope.rosterRevision !== result.history.scope.rosterRevision
			)
				return { kind: "invalid" };
			const actionIndex =
				snapshot.journal.legacy.actions.length +
				snapshot.journal.actions.length;
			const baseline = reconcilePlan(
				snapshot.attackPlan,
				applied,
				beforeBasis,
				getHandballProfile(state.profileId).kickoffGoalkeeper ===
					"explicit-empty-allowed",
			);
			const derived = target
				? deriveDraftTactic(
						baseline,
						historical,
						applied,
						state,
						actionIndex,
						target,
					)
				: { kind: "valid" as const, plan: baseline, tactical: historical };
			if (derived.kind !== "valid") return { kind: derived.kind };
			const { participation, lineup, goalkeeper } = applied;
			const acceptedPlans =
				result.kind === "accepted"
					? [
							...snapshot.acceptedPlans,
							{ actionIndex, participation, lineup, goalkeeper },
						]
					: snapshot.acceptedPlans;
			const next: PlanningSnapshot = {
				...snapshot,
				acceptedPlans,
				attackPlan: derived.plan,
				...(derived.tactical.status === "valid"
					? { tacticalHistory: derived.tactical.history }
					: {}),
			};
			const operation = legacy
				? target
					? "promote-tactical"
					: "promote"
				: target
					? "planning-tactical"
					: "planning";
			return stageSnapshot(
				operation,
				encodePlanningHandballSnapshot(next, state),
				state,
			);
		} catch {
			return { kind: "invalid" };
		}
	}
	function stageKickoff(
		intent: "kickoff" | "observed-kickoff",
		command: Intent,
	): StageResult {
		if (!currentIntent(command)) return { kind: "invalid" };
		if (paused) return { kind: "unavailable" };
		if (incomplete || current === null) return { kind: "invalid" };
		const previous = candidate(current, capturedScope);
		if (previous?.snapshot.version !== 5) return { kind: "invalid" };
		const expected = deriveKickoff(previous, intent);
		if (expected.kind !== "valid") return { kind: expected.kind };
		try {
			return stageSnapshot(
				intent,
				encodePlanningHandballSnapshot(expected.snapshot, expected.session),
				expected.session,
			);
		} catch {
			return { kind: "invalid" };
		}
	}
	function stageObserved(action: ActualAction, intent: Intent): StageResult {
		if (!currentIntent(intent)) return { kind: "invalid" };
		if (current === null) {
			if (
				incomplete?.reason !== "deleted-audit" ||
				paused ||
				action.type === "observe-availability" ||
				!actualAllowed(incomplete.session, action)
			)
				return { kind: "invalid" };
			try {
				const base = incomplete.session;
				const observed =
					action.type === "mark-recovered"
						? markHandballSessionRecovered(base)
						: applyHandballAction(base, action);
				return same(base, observed)
					? { kind: "unchanged" }
					: rememberIncomplete("deleted-audit", observed);
			} catch {
				return { kind: "invalid" };
			}
		}
		const previous = scoped(current, capturedScope);
		if (previous?.snapshot.version !== 5) return { kind: "invalid" };
		let observed: HandballSession;
		try {
			const base = incomplete?.session ?? previous.session;
			observed =
				action.type === "mark-recovered"
					? markHandballSessionRecovered(base)
					: applyHandballAction(base, action);
			if (
				validContext &&
				lease?.key === key &&
				!paused &&
				action.type === "advance-clock" &&
				actualAllowed(base, action) &&
				same(base, observed)
			)
				return { kind: "unchanged" };
		} catch {
			return { kind: "invalid" };
		}
		if (incomplete) return stageActual(action, null, observed);
		try {
			const raw = JSON.stringify(previous.snapshot.journal);
			const ordered = readOrderedHandballJournal(
				appendOrderedHandballAction(
					raw,
					prepareOrderedHandballAction(raw, action),
				),
			);
			const attackPlan = reconcileAttack(
				previous,
				{ ...previous, session: observed },
				action,
			);
			if (ordered.status !== "valid" || !attackPlan)
				return stageActual(action, null, observed);
			const snapshot: PlanningSnapshot = {
				...previous.snapshot,
				journal: ordered.journal,
				attackPlan,
			};
			return stageActual(
				action,
				encodePlanningHandballSnapshot(snapshot, observed),
				observed,
			);
		} catch {
			return stageActual(action, null, observed);
		}
	}
	function stageMetadata(
		operation: MetadataOperation,
		settings?: HandballReviewSettings,
		target?: AttackPlan,
	): StageResult {
		if (paused) return { kind: "unavailable" };
		if (incomplete || current === null) return { kind: "invalid" };
		const previous = candidate(current, capturedScope);
		if (previous?.snapshot.version !== 5) return { kind: "invalid" };
		const result = deriveMetadata(previous, operation, settings, target);
		if (result.kind !== "valid") return { kind: result.kind };
		try {
			return stageSnapshot(
				operation,
				encodePlanningHandballSnapshot(result.snapshot, previous.session),
				previous.session,
			);
		} catch {
			return { kind: "invalid" };
		}
	}
	function stageReview(
		settings: HandballReviewSettings,
		intent: Intent,
	): StageResult {
		if (!currentIntent(intent)) return { kind: "invalid" };
		return stageMetadata("review-settings", settings);
	}
	function stageTactical(
		operation: Exclude<MetadataOperation, "review-settings">,
		target: AttackPlan | undefined,
		intent: Intent,
	): StageResult {
		if (!currentIntent(intent)) return { kind: "invalid" };
		return stageMetadata(operation, undefined, target);
	}
	function stageAmend(
		outgoing: number,
		incoming: number,
		intent: Intent,
	): StageResult {
		if (!currentIntent(intent)) return { kind: "invalid" };
		if (paused) return { kind: "unavailable" };
		if (incomplete || current === null) return { kind: "invalid" };
		const previous = candidate(current, capturedScope);
		if (
			previous?.snapshot.version !== 5 ||
			previous.planning.status !== "valid" ||
			previous.currentAttack.status !== "valid"
		)
			return { kind: "invalid" };
		try {
			const history = previous.planning.history;
			const command = prepareRosterAmendment(
				history,
				previous.session,
				outgoing,
				incoming,
			);
			const result = amendMatchRoster(
				history,
				capturedScope.matchId,
				previous.session,
				command,
			);
			if (result.kind !== "amended")
				return { kind: result.kind === "full" ? "full" : "invalid" };
			const raw = JSON.stringify(previous.snapshot.journal);
			const ordered = readOrderedHandballJournal(
				appendOrderedHandballAction(
					raw,
					prepareOrderedHandballAction(raw, {
						type: "roster-amendment",
						outgoing,
						incoming,
					}),
				),
			);
			if (ordered.status !== "valid" || !same(ordered.session, result.session))
				return { kind: "invalid" };
			const snapshot: PlanningSnapshot = {
				...previous.snapshot,
				journal: ordered.journal,
			};
			return stageSnapshot(
				"planning",
				encodePlanningHandballSnapshot(snapshot, result.session),
				result.session,
			);
		} catch {
			return { kind: "invalid" };
		}
	}
	function rememberIncomplete(
		reason: ActualIncomplete["reason"],
		session: HandballSession,
	): ActualIncomplete {
		incomplete = {
			kind: "actual-incomplete",
			reason,
			session: structuredClone(session),
		};
		generation++;
		planGeneration++;
		return { kind: "actual-incomplete", reason, session };
	}
	function stageActual(
		action: ActualAction,
		after: string | null,
		observedSession: HandballSession,
	): StageResult {
		if (paused && (!incomplete || after !== null))
			return { kind: "unavailable" };
		if (!validContext || lease?.key !== key || current === null)
			return { kind: "invalid" };
		const previous = scoped(current, capturedScope);
		if (!previous) return { kind: "invalid" };
		if (
			action.type === "observe-availability" &&
			(incomplete !== undefined ||
				after === null ||
				previous.planning.status !== "valid" ||
				previous.currentAttack.status !== "valid" ||
				previous.tactical.status === "damaged")
		)
			return { kind: "invalid" };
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
				next.snapshot.version !== previous.snapshot.version ||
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
	async function enableSaving(
		requestedLease: RecoveryLease,
		location: Omit<RecoveryLocation, "sport">,
	): Promise<CommitResult> {
		if (paused) return { kind: "unavailable" };
		if (
			!validContext ||
			lease ||
			incomplete ||
			current === null ||
			!candidate(current, capturedScope)
		)
			return { kind: "invalid" };
		const scope = resolveRecoveryScope({ ...location, sport: "handball" });
		if (
			scope.kind === "denied" ||
			scope.key !== boundKey ||
			requestedLease.key !== scope.key
		)
			return { kind: "invalid" };
		const observed = requestedLease.read();
		if (observed.kind === "record") return { kind: "conflict" };
		if (observed.kind === "released" || observed.kind === "oversized")
			return observed;
		if (observed.kind === "unavailable") {
			paused = true;
			generation++;
			planGeneration++;
			await requestedLease.release();
			return { kind: "unavailable" };
		}
		const result = requestedLease.write(current);
		if (result.kind === "unavailable") {
			paused = true;
			generation++;
			planGeneration++;
			await requestedLease.release();
			return result;
		}
		if (result.kind !== "written") return result;
		lease = requestedLease;
		key = scope.key;
		generation++;
		planGeneration++;
		return {
			kind: "written",
			raw: current,
			recovery: readPlanningHandballSnapshot(current),
		};
	}
	async function disableSaving(): Promise<{
		kind: "disabled" | "invalid" | "unavailable";
	}> {
		if (paused) return { kind: "unavailable" };
		if (!validContext || lease?.key !== key) return { kind: "invalid" };
		if (!lease) return { kind: "disabled" };
		paused = true;
		generation++;
		planGeneration++;
		const result = await lease.release();
		if (result.kind !== "released") return { kind: "unavailable" };
		lease = undefined;
		key = undefined;
		paused = false;
		return { kind: "disabled" };
	}
	function stageDelete(): StageResult {
		if (paused) return { kind: "unavailable" };
		if (!validContext || lease?.key !== key) return { kind: "invalid" };
		if (current === null) return { kind: "unchanged" };
		if (!scoped(current, capturedScope)) return { kind: "invalid" };
		return register({ before: current, after: null, operation: "delete" });
	}
	function failedActual(
		staged: Staged,
		reason: "quota" | "oversized" | "released" | "unavailable",
	): ActualIncomplete | undefined {
		if (staged.operation !== "actual" || staged.after === null)
			return undefined;
		const next = scoped(staged.after, capturedScope);
		const actions = next?.snapshot.journal.actions;
		const action = actions?.[actions.length - 1]?.action;
		if (!next || !action) return undefined;
		if (action.type === "observe-availability") {
			const previous =
				current === null ? undefined : scoped(current, capturedScope);
			if (
				(reason === "unavailable" || reason === "released") &&
				previous?.snapshot.version === 5 &&
				(previous.session.phase === "active-half" ||
					previous.session.phase === "half-pause")
			)
				rememberIncomplete(reason, previous.session);
			return undefined;
		}
		return rememberIncomplete(reason, next.session);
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
			if (observed.kind === "unavailable") {
				await pause();
				return failedActual(staged, observed.kind) ?? observed;
			}
			if (observed.kind === "released" || observed.kind === "oversized")
				return failedActual(staged, observed.kind) ?? observed;
			if ((observed.kind === "record" ? observed.raw : null) !== current)
				return { kind: "conflict" };
			const result =
				staged.after === null ? lease.remove() : lease.write(staged.after);
			if (result.kind === "unavailable") {
				await pause();
				return failedActual(staged, result.kind) ?? result;
			}
			if (
				result.kind === "quota" ||
				result.kind === "released" ||
				result.kind === "oversized"
			)
				return failedActual(staged, result.kind) ?? result;
			if (result.kind !== "written" && result.kind !== "deleted") return result;
		}
		if (staged.operation === "delete" && current !== null) {
			const deleted = scoped(current, capturedScope);
			if (
				deleted?.snapshot.version === 5 &&
				(deleted.session.phase === "active-half" ||
					deleted.session.phase === "half-pause")
			)
				rememberIncomplete(
					"deleted-audit",
					incomplete?.session ?? deleted.session,
				);
		}
		current = staged.after;
		generation++;
		if (staged.operation !== "actual" && staged.operation !== "review-settings")
			planGeneration++;
		if (current === null) return { kind: lease ? "deleted" : "local-deleted" };
		return {
			kind: lease ? "written" : "local-only",
			raw: current,
			recovery: readPlanningHandballSnapshot(current),
		};
	}
	return {
		stage,
		stageActual,
		stageSeed,
		captureIntent,
		stagePlan,
		stageKickoff,
		stageObserved,
		stageReview,
		stageTactical,
		stageAmend,
		stageDelete,
		enableSaving,
		disableSaving,
		commit,
	};
}
