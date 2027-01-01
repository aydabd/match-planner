import type { BasketballSession } from "./matchSession.js";
import {
	basketballProfile,
	type StandardBasketballProfileId,
	standardBasketballProfile,
} from "./policy.js";
import {
	applySchematicDraft,
	enableSchematicPlan,
	type SchematicPlan,
} from "./schematicPlan.js";
import type { StandardBasketballRecording } from "./standardRecoveryJournal.js";
import {
	applyStandardBasketballAction,
	createStandardBasketballSession,
	MAX_STANDARD_BASKETBALL_TRANSITIONS,
	type StandardBasketballAction,
	type StandardBasketballSession,
} from "./standardSession.js";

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
function acceptedDraft(
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: Draft,
	lineup: readonly number[],
	count: number,
) {
	if (!plan.enabled || !sameLineup(plan.lineup, lineup))
		throw new Error("Tactical plan unavailable");
	const next = applySchematicDraft(plan, base, draft);
	if (samePlacements(plan.placements, next.placements)) return undefined;
	if (count >= MAX_TACTICAL_REVISIONS) throw new Error("Tactical history full");
	return { before: plan, after: next };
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
		session.lineup.length !== basketballProfile(session.profileId).onCourt
	)
		throw new Error("Tactical plan unavailable");
	const decision = acceptedDraft(
		plan,
		base,
		draft,
		session.lineup,
		history.revisions.length,
	);
	if (!decision) return { plan, history };
	const { before, after: next } = decision;
	const sequence = history.revisions.length + 1;
	const revision: Revision = Object.freeze({
		sequence,
		prior: sequence - 1,
		provenance: "planned",
		lineup: Object.freeze([...before.lineup]),
		period: session.period,
		phase: session.phase,
		elapsedSeconds: session.elapsedSeconds,
		before: before.placements,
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
		session.lineup.length === basketballProfile(session.profileId).onCourt &&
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

type SeniorPhase = Extract<
	StandardBasketballSession["phase"],
	"ready" | "active" | "interval"
>;
type SeniorRevision = Readonly<
	Omit<Revision, "phase" | "elapsedSeconds"> & {
		phase: SeniorPhase;
		transitionCount: number;
		generation: number;
		observedElapsedTicks: number | null;
		clock: StandardBasketballSession["clock"];
	}
>;
export type SeniorTacticalHistory = Readonly<{
	profileId: StandardBasketballProfileId;
	coverage: TacticalHistory["coverage"];
	generation: number;
	revisions: readonly SeniorRevision[];
}>;

function lineupTransition(action: StandardBasketballAction) {
	return action.type === "record-lineup" || action.type === "resynchronize";
}
function generationNumber(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		!Object.is(value, -0)
	);
}
export function emptySeniorTacticalHistory(
	coverage: TacticalHistory["coverage"],
	recording: StandardBasketballRecording,
): SeniorTacticalHistory {
	return Object.freeze({
		profileId: recording.session.profileId,
		coverage,
		generation: recording.journal.actions.filter(lineupTransition).length,
		revisions: Object.freeze([]),
	});
}

/** Called after a successful actual transition; audit exhaustion never rejects the observation. */
export function advanceSeniorTacticalGeneration(
	history: SeniorTacticalHistory | undefined,
	previous: StandardBasketballRecording,
	next: StandardBasketballRecording,
): SeniorTacticalHistory | undefined {
	if (
		!history ||
		history.profileId !== previous.session.profileId ||
		history.profileId !== next.session.profileId
	)
		return undefined;
	const resynchronized =
		next.session.transitionCount > previous.session.transitionCount &&
		next.journal.actions[next.journal.actions.length - 1]?.type ===
			"resynchronize";
	if (
		sameLineup(previous.session.lineup, next.session.lineup) &&
		!resynchronized
	)
		return history;
	if (
		!generationNumber(history.generation) ||
		history.generation === Number.MAX_SAFE_INTEGER
	)
		return undefined;
	return Object.freeze({ ...history, generation: history.generation + 1 });
}
function seniorEditable(
	session: StandardBasketballSession,
	needsSync: boolean,
): session is StandardBasketballSession & { phase: SeniorPhase } {
	return (
		needsSync === false &&
		(session.phase === "ready" ||
			session.phase === "active" ||
			session.phase === "interval")
	);
}
function officialTicks(session: StandardBasketballSession) {
	return session.clockObserved ? session.periodElapsedTicks : null;
}
function appendSenior(
	history: SeniorTacticalHistory,
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: Draft,
	recording: StandardBasketballRecording,
	needsSync: boolean,
	reversal?: number,
): { plan: SchematicPlan; history: SeniorTacticalHistory } {
	const session = recording.session;
	if (
		!seniorEditable(session, needsSync) ||
		history.profileId !== session.profileId ||
		!generationNumber(history.generation)
	)
		throw new Error("Senior tactical plan unavailable");
	const decision = acceptedDraft(
		plan,
		base,
		draft,
		session.lineup,
		history.revisions.length,
	);
	if (!decision) return { plan, history };
	const sequence = history.revisions.length + 1;
	const revision: SeniorRevision = Object.freeze({
		sequence,
		prior: sequence - 1,
		provenance: "planned",
		lineup: Object.freeze([...decision.before.lineup]),
		period: session.period,
		phase: session.phase,
		transitionCount: session.transitionCount,
		generation: history.generation,
		observedElapsedTicks: officialTicks(session),
		clock: session.clock,
		before: decision.before.placements,
		after: decision.after.placements,
		...(reversal === undefined ? {} : { reversal }),
	});
	return {
		plan: decision.after,
		history: Object.freeze({
			...history,
			revisions: Object.freeze([...history.revisions, revision]),
		}),
	};
}
export function commitSeniorTacticalDraft(
	history: SeniorTacticalHistory,
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: Draft,
	recording: StandardBasketballRecording,
	needsSync: boolean,
	capturedGeneration: number,
) {
	if (capturedGeneration !== history.generation)
		throw new Error("Stale senior tactical draft");
	return appendSenior(history, plan, base, draft, recording, needsSync);
}
export function reversibleSeniorTacticalRevision(
	history: SeniorTacticalHistory,
	plan: SchematicPlan,
	recording: StandardBasketballRecording,
	needsSync: boolean,
) {
	const latest = history.revisions[history.revisions.length - 1];
	const session = recording.session;
	return seniorEditable(session, needsSync) &&
		history.profileId === session.profileId &&
		latest &&
		plan.enabled &&
		latest.generation === history.generation &&
		latest.transitionCount <= session.transitionCount &&
		!recording.journal.actions
			.slice(latest.transitionCount)
			.some(lineupTransition) &&
		sameLineup(plan.lineup, session.lineup) &&
		sameLineup(plan.lineup, latest.lineup) &&
		samePlacements(plan.placements, latest.after)
		? latest
		: undefined;
}
export function reverseSeniorTacticalRevision(
	history: SeniorTacticalHistory,
	plan: SchematicPlan,
	recording: StandardBasketballRecording,
	needsSync: boolean,
) {
	const latest = reversibleSeniorTacticalRevision(
		history,
		plan,
		recording,
		needsSync,
	);
	if (!latest) throw new Error("Senior tactical reversal unavailable");
	return appendSenior(
		history,
		plan,
		plan,
		latest.before,
		recording,
		needsSync,
		latest.sequence,
	);
}

/** Validate senior anchors using one replay of the already validated actual recording. */
export function readSeniorTacticalHistory(
	value: unknown,
	recording: StandardBasketballRecording,
): SeniorTacticalHistory | undefined {
	if (
		!record(value) ||
		!strict(value, ["profileId", "coverage", "generation", "revisions"]) ||
		value.profileId !== recording.session.profileId ||
		(value.coverage !== "complete" && value.coverage !== "unknown-prefix") ||
		!generationNumber(value.generation) ||
		!Array.isArray(value.revisions) ||
		value.revisions.length > MAX_TACTICAL_REVISIONS ||
		recording.journal.actions.length > MAX_STANDARD_BASKETBALL_TRANSITIONS
	)
		return undefined;
	try {
		const { journal, session } = recording;
		const profile = standardBasketballProfile(session.profileId);
		const readyGeneration =
			value.generation - journal.actions.filter(lineupTransition).length;
		if (readyGeneration < 0) return undefined;
		let replay = createStandardBasketballSession(
			journal.roster,
			journal.lineup,
			profile.id,
		);
		let generation = readyGeneration;
		function replayTo(transitionCount: number) {
			while (replay.transitionCount < transitionCount) {
				const action = journal.actions[replay.transitionCount];
				if (!action) throw new Error("Missing actual anchor");
				const next = applyStandardBasketballAction(replay, action);
				if (next === replay) throw new Error("Unaccepted actual anchor");
				if (lineupTransition(action)) generation++;
				replay = next;
			}
		}
		const revisions: SeniorRevision[] = [];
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
					"transitionCount",
					"generation",
					"observedElapsedTicks",
					"clock",
					"before",
					"after",
					...(Object.keys(item).includes("reversal") ? ["reversal"] : []),
				]) ||
				item.sequence !== sequence ||
				item.prior !== sequence - 1 ||
				item.provenance !== "planned" ||
				!generationNumber(item.transitionCount) ||
				item.transitionCount < (previous?.transitionCount ?? 0) ||
				item.transitionCount > journal.actions.length ||
				!generationNumber(item.generation) ||
				item.generation < (previous?.generation ?? 0) ||
				item.generation > value.generation ||
				!Array.isArray(item.lineup) ||
				item.lineup.length > profile.onCourt ||
				![...item.lineup].every(
					(id: unknown) =>
						typeof id === "number" && journal.roster.includes(id),
				) ||
				new Set(item.lineup).size !== item.lineup.length
			)
				return undefined;
			const lineup: number[] = item.lineup;
			const transitionCount = item.transitionCount;
			const itemGeneration = item.generation;
			replayTo(transitionCount);
			if (transitionCount === 0) {
				if (
					item.phase !== "ready" ||
					item.period !== 0 ||
					item.observedElapsedTicks !== null ||
					item.clock !== "unknown" ||
					lineup.length !== profile.onCourt ||
					itemGeneration > readyGeneration ||
					(itemGeneration === readyGeneration &&
						!sameLineup(lineup, journal.lineup)) ||
					(previous &&
						previous.generation === itemGeneration &&
						!sameLineup(previous.lineup, lineup))
				)
					return undefined;
			} else if (
				!seniorEditable(replay, false) ||
				replay.phase === "ready" ||
				item.phase !== replay.phase ||
				item.period !== replay.period ||
				item.observedElapsedTicks !== officialTicks(replay) ||
				item.clock !== replay.clock ||
				itemGeneration !== generation ||
				!sameLineup(lineup, replay.lineup)
			)
				return undefined;
			const before = placements(item.before, lineup);
			const after = placements(item.after, lineup);
			if (!before || !after || samePlacements(before, after)) return undefined;
			if (
				Object.keys(item).includes("reversal") &&
				(!previous ||
					item.reversal !== previous.sequence ||
					previous.generation !== itemGeneration ||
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
					period: item.period as number,
					phase: item.phase as SeniorPhase,
					transitionCount,
					generation: itemGeneration,
					observedElapsedTicks: item.observedElapsedTicks as number | null,
					clock: item.clock as SeniorRevision["clock"],
					before,
					after,
					...(previous && item.reversal === previous.sequence
						? { reversal: previous.sequence }
						: {}),
				}),
			);
		}
		replayTo(journal.actions.length);
		if (
			generation !== value.generation ||
			JSON.stringify(replay) !== JSON.stringify(session)
		)
			return undefined;
		return Object.freeze({
			profileId: profile.id,
			coverage: value.coverage,
			generation: value.generation,
			revisions: Object.freeze(revisions),
		});
	} catch {
		return undefined;
	}
}
