import {
	type AttackPlan,
	assignRole,
	createPlan,
	eligiblePlayers,
	isAttackRole,
} from "./attackingPlan.js";
import {
	type HandballMatchIdentity,
	isHandballIdentity,
} from "./matchIdentity.js";
import {
	amendMatchRoster,
	applyMatchPlan,
	createMatchPlanHistory,
	MAX_MATCH_PLAN_REVISIONS,
	type MatchPlanDraft,
	type MatchPlanHistory,
	prepareRosterAmendment,
} from "./matchPlan.js";
import type { HandballSession } from "./matchSession.js";
import {
	type HandballJournal,
	MAX_HANDBALL_JOURNAL_ACTIONS,
	MAX_HANDBALL_JOURNAL_BYTES,
	type OrderedHandballJournal,
	readHandballJournal,
	readOrderedHandballJournal,
} from "./recoveryJournal.js";
import { createReviewSchedule } from "./reviewReminder.js";
import {
	MAX_TACTICAL_REVISIONS,
	readTacticalHistory,
	type TacticalHistory,
} from "./tacticalRevisions.js";

/** Bounded journal plus a small envelope of committed coach preferences. */
export const MAX_HANDBALL_SNAPSHOT_BYTES = MAX_HANDBALL_JOURNAL_BYTES + 1024;

export interface HandballReviewSettings {
	readonly enabled: boolean;
	readonly intervalMinutes: number | null;
	readonly estimateEnabled: boolean;
}

type SnapshotCore = {
	readonly confirmed: true;
	readonly journal: HandballJournal;
	readonly attackPlan: AttackPlan;
	readonly review: HandballReviewSettings;
};
type LegacySnapshot = HandballMatchIdentity & SnapshotCore;
type TacticalSnapshot = SnapshotCore & {
	readonly version: 3;
	readonly identity: HandballMatchIdentity;
	readonly tacticalHistory?: unknown;
};
export type HandballRecoverySnapshot = LegacySnapshot | TacticalSnapshot;
export function handballSnapshotIdentity(
	snapshot: HandballRecoverySnapshot,
): HandballMatchIdentity {
	return snapshot.version === 3
		? snapshot.identity
		: snapshot.version === 1
			? { version: 1 }
			: { version: 2, matchId: snapshot.matchId };
}
export function sameHandballRecoveryIdentity(
	current: HandballMatchIdentity,
	snapshot: HandballRecoverySnapshot,
): boolean {
	const stored = handballSnapshotIdentity(snapshot);
	return (
		current.version === 2 &&
		current.matchId !== null &&
		stored.version === 2 &&
		current.matchId === stored.matchId
	);
}

type AuditResult =
	| { readonly status: "valid"; readonly history: TacticalHistory }
	| { readonly status: "damaged" };

type ReadResult =
	| {
			readonly status: "valid";
			readonly snapshot: LegacySnapshot;
			readonly session: HandballSession;
	  }
	| {
			readonly status: "valid";
			readonly snapshot: TacticalSnapshot;
			readonly session: HandballSession;
			readonly tactical: AuditResult;
	  }
	| { readonly status: "invalid" | "unsupported" };

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRecord(
	value: unknown,
	keys: readonly string[],
): value is Record<string, unknown> {
	if (!record(value)) return false;
	const actual = Object.keys(value);
	return (
		actual.length === keys.length && actual.every((key) => keys.includes(key))
	);
}

function readAttackPlan(
	value: unknown,
	session: Pick<HandballSession, "lineup" | "goalkeeper">,
): AttackPlan | undefined {
	if (
		!exactRecord(value, ["enabled", "placements"]) ||
		typeof value.enabled !== "boolean" ||
		!record(value.placements)
	)
		return undefined;
	const entries = Object.entries(value.placements);
	if (!value.enabled && entries.length !== 0) return undefined;
	let plan = createPlan(value.enabled);
	const assigned = new Set<number>();
	for (const [role, player] of entries) {
		if (
			!isAttackRole(role) ||
			typeof player !== "number" ||
			!Number.isSafeInteger(player) ||
			assigned.has(player)
		)
			return undefined;
		plan = assignRole(plan, session, player, role);
		assigned.add(player);
	}
	return plan;
}

function readReviewSettings(
	value: unknown,
	session: HandballSession,
): HandballReviewSettings | undefined {
	if (
		!exactRecord(value, ["enabled", "intervalMinutes", "estimateEnabled"]) ||
		typeof value.enabled !== "boolean" ||
		typeof value.estimateEnabled !== "boolean"
	)
		return undefined;
	const { enabled, intervalMinutes, estimateEnabled } = value;
	if (intervalMinutes === null) {
		if (estimateEnabled) return undefined;
	} else {
		if (!enabled || typeof intervalMinutes !== "number") return undefined;
		// Delegate interval validity to the existing profile-aware domain rule.
		createReviewSchedule(session, intervalMinutes);
	}
	return { enabled, intervalMinutes, estimateEnabled };
}

export function handballSnapshotFits(raw: unknown): raw is string {
	return (
		typeof raw === "string" &&
		raw.length <= MAX_HANDBALL_SNAPSHOT_BYTES &&
		new TextEncoder().encode(raw).length <= MAX_HANDBALL_SNAPSHOT_BYTES
	);
}

/** Decode the confirmed numeric journal and preferences, never live timer anchors. */
export function readHandballSnapshot(raw: string): ReadResult {
	if (!handballSnapshotFits(raw)) return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 1 && value.version !== 2 && value.version !== 3)
			return { status: "unsupported" };
		const fields = ["version", "confirmed", "journal", "attackPlan", "review"];
		if (
			!exactRecord(
				value,
				value.version === 1
					? fields
					: value.version === 2
						? [...fields, "matchId"]
						: [
								...fields,
								"identity",
								...(Object.keys(value).includes("tacticalHistory")
									? ["tacticalHistory"]
									: []),
							],
			) ||
			value.confirmed !== true
		)
			return { status: "invalid" };

		const identityInput = value.version === 3 ? value.identity : value;
		if (!record(identityInput)) return { status: "invalid" };
		let identity: HandballMatchIdentity;
		if (identityInput.version === 1) {
			if (value.version === 3 && !exactRecord(identityInput, ["version"]))
				return { status: "invalid" };
			identity = { version: 1 };
		} else {
			if (
				identityInput.version !== 2 ||
				(identityInput.matchId !== null &&
					!isHandballIdentity(identityInput.matchId)) ||
				(value.version === 3 &&
					!exactRecord(identityInput, ["version", "matchId"]))
			)
				return { status: "invalid" };
			identity = { version: 2, matchId: identityInput.matchId };
		}

		const replay = readHandballJournal(JSON.stringify(value.journal));
		if (replay.status !== "valid") return replay;
		const attackPlan = readAttackPlan(value.attackPlan, replay.session);
		const review = readReviewSettings(value.review, replay.session);
		if (attackPlan === undefined || review === undefined)
			return { status: "invalid" };
		const core: SnapshotCore = {
			confirmed: true,
			journal: replay.journal,
			attackPlan,
			review,
		};
		if (value.version === 3) {
			const history = readTacticalHistory(
				value.tacticalHistory,
				replay.journal.roster,
				replay.journal.actions.length,
			);
			return {
				status: "valid",
				snapshot: {
					version: 3,
					identity,
					...core,
					...(Object.keys(value).includes("tacticalHistory")
						? { tacticalHistory: value.tacticalHistory }
						: {}),
				},
				session: replay.session,
				tactical: history
					? { status: "valid", history }
					: { status: "damaged" },
			};
		}
		return {
			status: "valid",
			snapshot: { ...identity, ...core },
			session: replay.session,
		};
	} catch {
		return { status: "invalid" };
	}
}

/**
 * Serialize own in-memory values only after the journal agrees with the actual
 * domain session. The caller must explicitly mark recovered live matches and
 * synchronize official time before recording further actions.
 */
export function encodeHandballSnapshot(
	snapshot: HandballRecoverySnapshot,
	session: HandballSession,
): string {
	if (snapshot.journal.actions.length > MAX_HANDBALL_JOURNAL_ACTIONS)
		throw new Error("Invalid handball recovery snapshot");
	const raw = JSON.stringify(snapshot);
	const replay = readHandballSnapshot(raw);
	if (
		replay.status !== "valid" ||
		JSON.stringify(replay.session) !== JSON.stringify(session)
	)
		throw new Error("Invalid handball recovery snapshot");
	return raw;
}

type PlanningResult =
	| {
			readonly status: "valid";
			readonly history: MatchPlanHistory;
			readonly anchors: readonly number[];
	  }
	| { readonly status: "unknown" | "unconfirmed" }
	| { readonly status: "damaged"; readonly raw: string };
type OrderedReplay = Extract<
	ReturnType<typeof readOrderedHandballJournal>,
	{ status: "valid" }
>;
type AcceptedPlanRecord = Pick<
	MatchPlanDraft,
	"participation" | "lineup" | "goalkeeper"
> & { readonly actionIndex: number };
type PlanningSnapshotCore = Omit<SnapshotCore, "journal" | "attackPlan"> & {
	readonly version: 4 | 5;
	readonly journal: OrderedHandballJournal;
	readonly acceptedPlans?: readonly AcceptedPlanRecord[];
	readonly tacticalHistory?: TacticalHistory;
};
type UnavailableAttackPlan =
	| { readonly status: "unknown" }
	| { readonly status: "damaged"; readonly raw: string };
type CurrentAttackResult =
	| { readonly status: "valid"; readonly plan: AttackPlan }
	| UnavailableAttackPlan;
type SnapshotQuarantine = {
	readonly acceptedPlans?: string;
	readonly tacticalHistory?: string;
	readonly attackPlan?: UnavailableAttackPlan;
};
export type PlanningSnapshot = PlanningSnapshotCore &
	(
		| { readonly attackPlan: AttackPlan; readonly quarantine?: never }
		| {
				readonly attackPlan?: AttackPlan;
				readonly quarantine: SnapshotQuarantine;
		  }
	);
type PlanningReadResult =
	| Exclude<ReadResult, { status: "valid" }>
	| (Extract<ReadResult, { status: "valid" }> & {
			readonly planning: { readonly status: "unknown" | "unconfirmed" };
	  })
	| {
			readonly status: "valid";
			readonly snapshot: PlanningSnapshot;
			readonly session: HandballSession;
			readonly planning: PlanningResult;
			readonly currentAttack: CurrentAttackResult;
			readonly tactical:
				| AuditResult
				| { readonly status: "unknown" }
				| { readonly status: "damaged"; readonly raw: string };
	  };

function collectAnchors(value: unknown, anchors: Set<number>, limit: number) {
	if (!Array.isArray(value) || value.length > limit) return;
	for (const revision of value)
		if (
			record(revision) &&
			typeof revision.actionIndex === "number" &&
			Number.isSafeInteger(revision.actionIndex) &&
			revision.actionIndex >= 0 &&
			revision.actionIndex <= MAX_HANDBALL_JOURNAL_ACTIONS
		)
			anchors.add(revision.actionIndex);
}
function readAcceptedPlans(
	value: unknown,
	replay: OrderedReplay,
): PlanningResult {
	if (value === undefined) return { status: "unknown" };
	const damaged = { status: "damaged", raw: JSON.stringify(value) } as const;
	try {
		if (!Array.isArray(value) || value.length > MAX_MATCH_PLAN_REVISIONS)
			return damaged;
		const initial = replay.checkpoints.get(0);
		if (!initial) return damaged;
		let history = createMatchPlanHistory(replay.journal.matchId, initial);
		const anchors: number[] = [];
		let amendment = 0;
		function advance(index: number) {
			while (amendment < replay.amendments.length) {
				const fact = replay.amendments[amendment];
				if (!fact || fact.actionIndex >= index) break;
				const before = replay.checkpoints.get(fact.actionIndex);
				if (!before) throw new Error("Missing amendment checkpoint");
				const result = amendMatchRoster(
					history,
					replay.journal.matchId,
					before,
					prepareRosterAmendment(history, before, fact.outgoing, fact.incoming),
				);
				if (result.kind !== "amended")
					throw new Error("Invalid planning amendment");
				history = result.history;
				amendment++;
			}
		}
		for (const revision of value) {
			if (
				!exactRecord(revision, [
					"actionIndex",
					"participation",
					"lineup",
					"goalkeeper",
				]) ||
				typeof revision.actionIndex !== "number" ||
				revision.actionIndex < (anchors[anchors.length - 1] ?? 0)
			)
				return damaged;
			const state = replay.checkpoints.get(revision.actionIndex);
			if (!state) return damaged;
			advance(revision.actionIndex);
			const result = applyMatchPlan(history, replay.journal.matchId, state, {
				scope: history.scope,
				prior: history.revisions.length,
				participation: revision.participation,
				lineup: revision.lineup,
				goalkeeper: revision.goalkeeper,
			});
			if (result.kind !== "accepted") return damaged;
			history = result.history;
			anchors.push(revision.actionIndex);
		}
		advance(
			replay.journal.legacy.actions.length + replay.journal.actions.length,
		);
		return { status: "valid", history, anchors: Object.freeze(anchors) };
	} catch {
		return damaged;
	}
}

function readCurrentAttack(
	value: unknown,
	session: Pick<HandballSession, "lineup" | "goalkeeper">,
): CurrentAttackResult {
	if (value === undefined) return { status: "unknown" };
	const damaged = { status: "damaged", raw: JSON.stringify(value) } as const;
	try {
		const plan = readAttackPlan(value, session);
		return plan ? { status: "valid", plan } : damaged;
	} catch {
		return damaged;
	}
}

export function readPlanningHandballSnapshot(raw: string): PlanningReadResult {
	if (!handballSnapshotFits(raw)) return { status: "invalid" };
	try {
		const value: unknown = JSON.parse(raw);
		if (
			!record(value) ||
			JSON.stringify(value) !== raw ||
			!Number.isSafeInteger(value.version)
		)
			return { status: "invalid" };
		if (value.version !== 4 && value.version !== 5) {
			const legacy = readHandballSnapshot(raw);
			return legacy.status === "valid"
				? {
						...legacy,
						planning: {
							status:
								legacy.session.phase === "ready" ? "unconfirmed" : "unknown",
						},
					}
				: legacy;
		}
		const fields = ["version", "confirmed", "journal", "review"];
		for (const optional of ["attackPlan", "acceptedPlans", "tacticalHistory"])
			if (Object.keys(value).includes(optional)) fields.push(optional);
		if (!exactRecord(value, fields) || value.confirmed !== true)
			return { status: "invalid" };
		const anchors = new Set([0]);
		collectAnchors(value.acceptedPlans, anchors, MAX_MATCH_PLAN_REVISIONS);
		if (record(value.tacticalHistory))
			collectAnchors(
				value.tacticalHistory.revisions,
				anchors,
				MAX_TACTICAL_REVISIONS,
			);
		const replay = readOrderedHandballJournal(
			JSON.stringify(value.journal),
			anchors,
		);
		if (replay.status !== "valid") return replay;
		const planning = readAcceptedPlans(value.acceptedPlans, replay);
		const planAnchored =
			value.version === 5 && replay.session.phase === "ready";
		const applied =
			planning.status === "valid"
				? planning.history.revisions[planning.history.revisions.length - 1]
				: undefined;
		const basis = planAnchored
			? (applied ?? { lineup: [], goalkeeper: "unknown" as const })
			: replay.session;
		const parsedAttack = readCurrentAttack(value.attackPlan, basis);
		const currentAttack =
			planAnchored &&
			!applied &&
			parsedAttack.status === "valid" &&
			parsedAttack.plan.enabled
				? ({
						status: "damaged",
						raw: JSON.stringify(value.attackPlan),
					} as const)
				: parsedAttack;
		const review = readReviewSettings(value.review, replay.session);
		if (!review) return { status: "invalid" };
		const tactical = readTacticalHistory(
			value.tacticalHistory,
			(index) => {
				const state = replay.checkpoints.get(index);
				return state &&
					(value.version !== 5 ||
						state.phase !== "ready" ||
						(index <= replay.journal.legacy.actions.length &&
							(planning.status !== "valid" ||
								index <=
									(planning.anchors[0] ??
										replay.journal.legacy.actions.length)))) &&
					!state.recoveryPending &&
					state.phase !== "complete" &&
					state.phase !== "incomplete"
					? eligiblePlayers(state)
					: undefined;
			},
			replay.journal.legacy.actions.length + replay.journal.actions.length,
			value.version === 5
				? (index, sequence) => {
						if (planning.status !== "valid") return undefined;
						const plan = planning.history.revisions[sequence - 1];
						const at = planning.anchors[sequence - 1];
						const later = planning.anchors[sequence];
						const state = replay.checkpoints.get(index);
						return plan &&
							at !== undefined &&
							at <= index &&
							(later === undefined || later >= index) &&
							state?.phase === "ready" &&
							!state.recoveryPending &&
							state.players.length === plan.scope.roster.length &&
							state.players.every(
								(player, i) => player.id === plan.scope.roster[i],
							)
							? eligiblePlayers(plan)
							: undefined;
					}
				: undefined,
		);
		const tacticalResult = tactical
			? ({ status: "valid", history: tactical } as const)
			: value.tacticalHistory === undefined
				? ({ status: "unknown" } as const)
				: ({
						status: "damaged",
						raw: JSON.stringify(value.tacticalHistory),
					} as const);
		const quarantine: SnapshotQuarantine = {
			...(planning.status === "damaged" ? { acceptedPlans: planning.raw } : {}),
			...(tacticalResult.status === "damaged"
				? { tacticalHistory: tacticalResult.raw }
				: {}),
			...(currentAttack.status !== "valid"
				? { attackPlan: currentAttack }
				: {}),
		};
		const core: PlanningSnapshotCore = {
			version: value.version,
			confirmed: true,
			journal: replay.journal,
			review,
			...(planning.status === "valid"
				? {
						acceptedPlans: planning.anchors.map((actionIndex, i) => {
							const revision = planning.history.revisions[i];
							if (!revision) throw new Error("Missing accepted revision");
							const { participation, lineup, goalkeeper } = revision;
							return { actionIndex, participation, lineup, goalkeeper };
						}),
					}
				: {}),
			...(tactical ? { tacticalHistory: tactical } : {}),
		};
		const snapshot: PlanningSnapshot =
			Object.keys(quarantine).length === 0 && currentAttack.status === "valid"
				? { ...core, attackPlan: currentAttack.plan }
				: {
						...core,
						...(currentAttack.status === "valid"
							? { attackPlan: currentAttack.plan }
							: {}),
						quarantine,
					};
		return {
			status: "valid",
			snapshot,
			session: replay.session,
			planning,
			currentAttack,
			tactical: tacticalResult,
		};
	} catch {
		return { status: "invalid" };
	}
}

export function encodePlanningHandballSnapshot(
	snapshot: PlanningSnapshot,
	session: HandballSession,
): string {
	if (snapshot.quarantine !== undefined)
		throw new Error("Invalid planning handball snapshot");
	const raw = JSON.stringify(snapshot);
	const replay = readPlanningHandballSnapshot(raw);
	if (
		replay.status !== "valid" ||
		(replay.snapshot.version !== 4 && replay.snapshot.version !== 5) ||
		replay.snapshot.quarantine !== undefined ||
		JSON.stringify(replay.session) !== JSON.stringify(session)
	)
		throw new Error("Invalid planning handball snapshot");
	return raw;
}
