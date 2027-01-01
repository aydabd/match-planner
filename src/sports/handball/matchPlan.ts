import { isHandballIdentity } from "./matchIdentity.js";
import { type HandballSession, validateLineup } from "./matchSession.js";
import {
	getHandballProfile,
	type HandballProfileId,
	hasObservedStartingKeeper,
} from "./policy.js";

const MAX_REVISIONS = 64;
export type PlannedParticipation =
	| "unknown"
	| "available"
	| "uncertain"
	| "expected-later"
	| "leaving-early"
	| "unavailable";
type Scope = Readonly<{
	matchId: string;
	profileId: HandballProfileId;
	rosterRevision: number;
	roster: readonly number[];
}>;
export type MatchPlanDraft = Readonly<{
	scope: Scope;
	prior: number;
	participation: Readonly<Record<number, PlannedParticipation>>;
	lineup: readonly number[];
	goalkeeper: HandballSession["goalkeeper"];
}>;
type Revision = MatchPlanDraft & Readonly<{ sequence: number }>;
export type MatchPlanHistory = Readonly<{
	scope: Scope;
	revisions: readonly Revision[];
}>;
type Result = Readonly<{
	kind: "accepted" | "unchanged" | "rejected" | "full";
	history: MatchPlanHistory;
}>;

function record(value: unknown): value is Record<string, unknown> {
	return (
		typeof value === "object" &&
		value !== null &&
		Object.getPrototypeOf(value) === Object.prototype
	);
}
function exact(
	value: Record<string, unknown>,
	keys: readonly string[],
): boolean {
	return (
		Reflect.ownKeys(value).length === keys.length &&
		keys.every((key) => {
			const field = Object.getOwnPropertyDescriptor(value, key);
			return field?.enumerable === true && "value" in field;
		})
	);
}
function numericList(value: unknown, max: number): number[] | undefined {
	if (
		!Array.isArray(value) ||
		value.length > max ||
		Reflect.ownKeys(value).length !== value.length + 1
	)
		return undefined;
	const ids: number[] = [];
	for (let index = 0; index < value.length; index++) {
		const field = Object.getOwnPropertyDescriptor(value, String(index));
		if (field?.enumerable !== true || typeof field.value !== "number")
			return undefined;
		ids.push(field.value);
	}
	return ids;
}
function sameIds(expected: readonly number[], value: unknown): boolean {
	return (
		Array.isArray(value) &&
		value.length === expected.length &&
		expected.every((id, index) => id === value[index])
	);
}
function sameScope(scope: Scope, value: unknown): boolean {
	return (
		record(value) &&
		exact(value, ["matchId", "profileId", "rosterRevision", "roster"]) &&
		value.matchId === scope.matchId &&
		value.profileId === scope.profileId &&
		value.rosterRevision === scope.rosterRevision &&
		sameIds(scope.roster, numericList(value.roster, scope.roster.length))
	);
}
function plannedStatus(value: unknown): value is PlannedParticipation {
	return (
		value === "unknown" ||
		value === "available" ||
		value === "uncertain" ||
		value === "expected-later" ||
		value === "leaving-early" ||
		value === "unavailable"
	);
}
function readDraft(scope: Scope, value: unknown): MatchPlanDraft | undefined {
	if (
		!record(value) ||
		!exact(value, [
			"scope",
			"prior",
			"participation",
			"lineup",
			"goalkeeper",
		]) ||
		!sameScope(scope, value.scope) ||
		typeof value.prior !== "number" ||
		!Number.isSafeInteger(value.prior) ||
		value.prior < 0 ||
		!record(value.participation) ||
		!exact(value.participation, scope.roster.map(String))
	)
		return undefined;
	const participation: Record<number, PlannedParticipation> = {};
	for (const id of scope.roster) {
		const status = value.participation[String(id)];
		if (!plannedStatus(status)) return undefined;
		participation[id] = status;
	}
	const profile = getHandballProfile(scope.profileId);
	const goalkeeper = value.goalkeeper;
	const lineup = numericList(value.lineup, profile.onCourt);
	if (
		(typeof goalkeeper !== "number" &&
			goalkeeper !== "empty" &&
			goalkeeper !== "unknown") ||
		!hasObservedStartingKeeper(profile, goalkeeper) ||
		!lineup ||
		lineup.length < profile.minStartingPlayers
	)
		return undefined;
	validateLineup(profile, scope.roster, lineup, goalkeeper);
	if (
		lineup.some(
			(id) =>
				participation[id] !== "available" &&
				participation[id] !== "leaving-early",
		)
	)
		return undefined;
	return Object.freeze({
		scope,
		prior: value.prior,
		participation: Object.freeze(participation),
		lineup: Object.freeze(scope.roster.filter((id) => lineup.includes(id))),
		goalkeeper,
	});
}
function samePlan(first: MatchPlanDraft, second: MatchPlanDraft): boolean {
	return (
		sameScope(first.scope, second.scope) &&
		first.goalkeeper === second.goalkeeper &&
		sameIds(first.lineup, second.lineup) &&
		first.scope.roster.every(
			(id) => first.participation[id] === second.participation[id],
		)
	);
}

export function createMatchPlanHistory(
	matchId: string,
	session: HandballSession,
): MatchPlanHistory {
	if (
		!isHandballIdentity(matchId) ||
		session.phase !== "ready" ||
		session.recoveryPending
	)
		throw new Error("Invalid handball planning scope");
	const scope = Object.freeze({
		matchId,
		profileId: session.profileId,
		rosterRevision: 1,
		roster: Object.freeze(session.players.map(({ id }) => id)),
	});
	return Object.freeze({ scope, revisions: Object.freeze([]) });
}
export function restoreMatchPlanDraft(
	history: MatchPlanHistory,
): MatchPlanDraft {
	const last = history.revisions[history.revisions.length - 1];
	return Object.freeze({
		scope: history.scope,
		prior: last?.sequence ?? 0,
		participation:
			last?.participation ??
			Object.freeze(
				Object.fromEntries(
					history.scope.roster.map((id) => [id, "unknown" as const]),
				),
			),
		lineup: last?.lineup ?? Object.freeze([]),
		goalkeeper: last?.goalkeeper ?? "unknown",
	});
}
export function applyMatchPlan(
	history: MatchPlanHistory,
	matchId: string,
	session: HandballSession,
	draft: unknown,
): Result {
	const rejected = { kind: "rejected", history } as const;
	const scope = history.scope;
	if (
		scope.matchId !== matchId ||
		scope.profileId !== session.profileId ||
		session.phase !== "ready" ||
		session.recoveryPending ||
		!sameIds(
			scope.roster,
			session.players.map(({ id }) => id),
		)
	)
		return rejected;
	let next: MatchPlanDraft | undefined;
	try {
		next = readDraft(scope, draft);
	} catch {
		return rejected;
	}
	if (!next) return rejected;
	const previous = history.revisions[history.revisions.length - 1];
	if (next.prior !== history.revisions.length) {
		const replay = history.revisions[next.prior];
		return replay && samePlan(replay, next)
			? { kind: "unchanged", history }
			: rejected;
	}
	if (previous && samePlan(previous, next))
		return { kind: "unchanged", history };
	if (history.revisions.length >= MAX_REVISIONS)
		return { kind: "full", history };
	const revision = Object.freeze({
		...next,
		sequence: history.revisions.length + 1,
	});
	return {
		kind: "accepted",
		history: Object.freeze({
			scope,
			revisions: Object.freeze([...history.revisions, revision]),
		}),
	};
}
