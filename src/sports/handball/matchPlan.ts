import { isHandballIdentity } from "./matchIdentity.js";
import {
	type Availability,
	type HandballSession,
	MAX_HANDBALL_ROSTER_AMENDMENTS,
	replaceReadyHandballMember,
	validateLineup,
} from "./matchSession.js";
import {
	getHandballProfile,
	type HandballProfileId,
	hasObservedStartingKeeper,
} from "./policy.js";

export const MAX_MATCH_PLAN_REVISIONS = 64;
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
type RosterAmendment = Readonly<{
	type: "roster-amendment";
	half: 0;
	elapsedSeconds: 0;
	afterEventCount: number;
	priorPlanSequence: number;
	outgoing: number;
	incoming: number;
}>;
export type MatchPlanHistory = Readonly<{
	scope: Scope;
	initialRoster: readonly number[];
	amendments: readonly RosterAmendment[];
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
function plainList(
	value: unknown,
	max = Number.MAX_SAFE_INTEGER,
): value is readonly unknown[] {
	if (
		!Array.isArray(value) ||
		Object.getPrototypeOf(value) !== Array.prototype ||
		value.length > max ||
		Reflect.ownKeys(value).length !== value.length + 1
	)
		return false;
	for (let index = 0; index < value.length; index++) {
		const field = Object.getOwnPropertyDescriptor(value, String(index));
		if (field?.enumerable !== true || !("value" in field)) return false;
	}
	return true;
}
function numericList(value: unknown, max: number): number[] | undefined {
	if (!plainList(value, max)) return undefined;
	const ids: number[] = [];
	for (const id of value) {
		if (typeof id !== "number") return undefined;
		ids.push(id);
	}
	return ids;
}
function safeId(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function nonnegative(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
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
export function plannedForLineup(
	value: PlannedParticipation | undefined,
): boolean {
	return value === "available" || value === "leaving-early";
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
	if (lineup.some((id) => !plannedForLineup(participation[id])))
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
	if (!isHandballIdentity(matchId) || !readySessionShape(session))
		throw new Error("Invalid handball planning scope");
	const profile = getHandballProfile(session.profileId);
	if (!plainList(session.players, profile.maxRoster))
		throw new Error("Invalid handball roster");
	const roster: number[] = [];
	for (const player of session.players) {
		const field = Object.getOwnPropertyDescriptor(player, "id");
		if (!field?.enumerable || !safeId(field.value))
			throw new Error("Invalid handball roster");
		roster.push(field.value);
	}
	const scope = Object.freeze({
		matchId,
		profileId: session.profileId,
		rosterRevision: 1,
		roster: Object.freeze(roster),
	});
	const history = Object.freeze({
		scope,
		initialRoster: scope.roster,
		amendments: Object.freeze([]),
		revisions: Object.freeze([]),
	});
	if (!readyState(history, session))
		throw new Error("Invalid handball planning scope");
	return history;
}
export function restoreMatchPlanDraft(
	history: MatchPlanHistory,
): MatchPlanDraft {
	if (!rosterTimeline(history))
		throw new Error("Invalid handball plan history");
	const last = history.revisions[history.revisions.length - 1];
	return Object.freeze({
		scope: history.scope,
		prior: last?.sequence ?? 0,
		participation: Object.freeze(
			Object.fromEntries(
				history.scope.roster.map((id) => [
					id,
					last?.participation[id] ?? "unknown",
				]),
			),
		),
		lineup: Object.freeze(
			last?.lineup.filter((id) => history.scope.roster.includes(id)) ?? [],
		),
		goalkeeper:
			typeof last?.goalkeeper === "number" &&
			!history.scope.roster.includes(last.goalkeeper)
				? "unknown"
				: (last?.goalkeeper ?? "unknown"),
	});
}
type DraftEdit =
	| { type: "participation"; player: number; status: PlannedParticipation }
	| { type: "lineup"; incoming?: number; outgoing?: number }
	| { type: "keeper"; player: MatchPlanDraft["goalkeeper"] }
	| { type: "suggest" };

export function editMatchPlanDraft(
	draft: MatchPlanDraft,
	edit: DraftEdit,
): MatchPlanDraft {
	const profile = getHandballProfile(draft.scope.profileId);
	const roster = draft.scope.roster;
	const participation = { ...draft.participation };
	let lineup = [...draft.lineup];
	let goalkeeper = draft.goalkeeper;
	const eligible = (id: number) =>
		roster.includes(id) && plannedForLineup(participation[id]);
	switch (edit.type) {
		case "participation":
			if (!roster.includes(edit.player) || !plannedStatus(edit.status))
				throw new Error("Invalid planned participant");
			participation[edit.player] = edit.status;
			if (!eligible(edit.player)) {
				lineup = lineup.filter((id) => id !== edit.player);
				if (goalkeeper === edit.player) goalkeeper = "unknown";
			}
			break;
		case "lineup":
			if (edit.outgoing !== undefined) {
				if (!lineup.includes(edit.outgoing))
					throw new Error("Invalid outgoing player");
				lineup = lineup.filter((id) => id !== edit.outgoing);
				if (goalkeeper === edit.outgoing) goalkeeper = "unknown";
			}
			if (edit.incoming !== undefined) {
				if (
					!eligible(edit.incoming) ||
					lineup.includes(edit.incoming) ||
					lineup.length >= profile.onCourt
				)
					throw new Error("Invalid incoming player");
				lineup.push(edit.incoming);
			}
			break;
		case "keeper":
			if (typeof edit.player === "number") {
				if (!eligible(edit.player))
					throw new Error("Invalid planned goalkeeper");
				if (!lineup.includes(edit.player)) {
					if (lineup.length >= profile.onCourt) throw new Error("Full lineup");
					lineup.push(edit.player);
				}
			} else if (
				edit.player !== "unknown" &&
				!hasObservedStartingKeeper(profile, edit.player)
			)
				throw new Error("Invalid goalkeeper");
			goalkeeper = edit.player;
			break;
		case "suggest": {
			if (
				!hasObservedStartingKeeper(profile, goalkeeper) ||
				(typeof goalkeeper === "number" && !eligible(goalkeeper))
			)
				throw new Error("Choose planned goalkeeper");
			const available = roster.filter(eligible);
			if (available.length < profile.minStartingPlayers)
				throw new Error("Insufficient planned participants");
			lineup =
				typeof goalkeeper === "number"
					? [
							goalkeeper,
							...available
								.filter((id) => id !== goalkeeper)
								.slice(0, profile.onCourt - 1),
						]
					: available.slice(0, profile.onCourt);
			break;
		}
	}
	return {
		...draft,
		participation,
		lineup: roster.filter((id) => lineup.includes(id)),
		goalkeeper,
	};
}

export function applyMatchPlan(
	history: MatchPlanHistory,
	matchId: string,
	session: HandballSession,
	draft: unknown,
): Result {
	const rejected = { kind: "rejected", history } as const;
	let next: MatchPlanDraft | undefined;
	try {
		if (!readyState(history, session) || history.scope.matchId !== matchId)
			return rejected;
		next = readDraft(history.scope, draft);
	} catch {
		return rejected;
	}
	const scope = history.scope;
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
	if (history.revisions.length >= MAX_MATCH_PLAN_REVISIONS)
		return { kind: "full", history };
	const revision = Object.freeze({
		...next,
		sequence: history.revisions.length + 1,
	});
	return {
		kind: "accepted",
		history: Object.freeze({
			...history,
			scope,
			revisions: Object.freeze([...history.revisions, revision]),
		}),
	};
}

function rosterTimeline(history: MatchPlanHistory) {
	if (
		!record(history) ||
		!Object.isFrozen(history) ||
		!exact(history, ["scope", "initialRoster", "amendments", "revisions"]) ||
		!record(history.scope) ||
		!Object.isFrozen(history.scope) ||
		!exact(history.scope, [
			"matchId",
			"profileId",
			"rosterRevision",
			"roster",
		]) ||
		!isHandballIdentity(history.scope.matchId) ||
		!Object.isFrozen(history.scope.roster) ||
		!Object.isFrozen(history.initialRoster) ||
		!Object.isFrozen(history.amendments) ||
		!Object.isFrozen(history.revisions) ||
		!plainList(history.amendments, MAX_HANDBALL_ROSTER_AMENDMENTS) ||
		!plainList(history.revisions, MAX_MATCH_PLAN_REVISIONS)
	)
		return undefined;
	const profile = getHandballProfile(history.scope.profileId);
	const initial = numericList(history.initialRoster, profile.maxRoster);
	if (
		!initial ||
		initial.length < profile.minStartingPlayers ||
		initial.some((id) => !safeId(id)) ||
		new Set(initial).size !== initial.length
	)
		return undefined;
	const used = new Set(initial);
	const rosters: number[][] = [initial];
	let priorPlan = 0,
		priorEvent = 0;
	for (const fact of history.amendments) {
		const current = rosters[rosters.length - 1];
		if (
			!current ||
			!record(fact) ||
			!Object.isFrozen(fact) ||
			!exact(fact, [
				"type",
				"half",
				"elapsedSeconds",
				"afterEventCount",
				"priorPlanSequence",
				"outgoing",
				"incoming",
			]) ||
			fact.type !== "roster-amendment" ||
			fact.half !== 0 ||
			fact.elapsedSeconds !== 0 ||
			!nonnegative(fact.afterEventCount) ||
			fact.afterEventCount < priorEvent ||
			!nonnegative(fact.priorPlanSequence) ||
			fact.priorPlanSequence < priorPlan ||
			fact.priorPlanSequence > history.revisions.length ||
			!safeId(fact.outgoing) ||
			!safeId(fact.incoming) ||
			!current.includes(fact.outgoing) ||
			used.has(fact.incoming)
		)
			return undefined;
		used.add(fact.incoming);
		rosters.push(
			current.map((id) => (id === fact.outgoing ? fact.incoming : id)),
		);
		priorPlan = fact.priorPlanSequence;
		priorEvent = fact.afterEventCount;
	}
	const current = rosters[rosters.length - 1];
	if (
		!current ||
		history.scope.rosterRevision !== rosters.length ||
		!sameIds(current, numericList(history.scope.roster, profile.maxRoster))
	)
		return undefined;
	for (const [index, revision] of history.revisions.entries()) {
		const rosterRevision =
			1 + history.amendments.filter((f) => f.priorPlanSequence <= index).length;
		const roster = rosters[rosterRevision - 1];
		if (
			!roster ||
			!record(revision) ||
			!Object.isFrozen(revision) ||
			!exact(revision, [
				"scope",
				"prior",
				"participation",
				"lineup",
				"goalkeeper",
				"sequence",
			]) ||
			revision.sequence !== index + 1 ||
			revision.prior !== index ||
			!Object.isFrozen(revision.scope) ||
			!Object.isFrozen(revision.participation) ||
			!Object.isFrozen(revision.lineup)
		)
			return undefined;
		const { sequence: _, ...draft } = revision;
		const parsed = readDraft(
			{ ...history.scope, rosterRevision, roster },
			draft,
		);
		const previous = history.revisions[index - 1];
		if (
			!parsed ||
			!Object.isFrozen(revision.scope.roster) ||
			!sameIds(parsed.lineup, revision.lineup) ||
			(previous && samePlan(previous, parsed))
		)
			return undefined;
	}
	return { used, initial };
}
function observedStatus(value: unknown): value is Availability {
	return (
		value === "unknown" ||
		value === "expected" ||
		value === "available" ||
		value === "unavailable"
	);
}
function readySessionShape(session: HandballSession): boolean {
	return (
		record(session) &&
		exact(session, [
			"profileId",
			"phase",
			"recoveryPending",
			"half",
			"clock",
			"elapsedSeconds",
			"measuredSeconds",
			"participationQuality",
			"unknownGoalkeeperSeconds",
			"players",
			"lineup",
			"goalkeeper",
			"events",
		]) &&
		session.phase === "ready" &&
		session.recoveryPending === false &&
		session.half === 0 &&
		session.clock === "stopped" &&
		session.elapsedSeconds === 0 &&
		session.measuredSeconds === 0 &&
		session.unknownGoalkeeperSeconds === 0 &&
		session.participationQuality === "measured"
	);
}
function readyState(history: MatchPlanHistory, session: HandballSession) {
	const timeline = rosterTimeline(history);
	if (
		!timeline ||
		!readySessionShape(session) ||
		session.profileId !== history.scope.profileId
	)
		return undefined;
	const profile = getHandballProfile(session.profileId);
	if (
		!plainList(session.players, profile.maxRoster) ||
		session.players.length !== history.scope.roster.length ||
		!plainList(session.events)
	)
		return undefined;
	const lineup = numericList(session.lineup, profile.onCourt);
	if (
		!lineup ||
		(typeof session.goalkeeper !== "number" &&
			session.goalkeeper !== "empty" &&
			session.goalkeeper !== "unknown")
	)
		return undefined;
	validateLineup(profile, history.scope.roster, lineup, session.goalkeeper);
	const observed = new Map<number, Availability>(
		timeline.initial.map((id) => [id, "unknown"]),
	);
	let amendment = 0;
	for (let index = 0; index <= session.events.length; index++) {
		while (history.amendments[amendment]?.afterEventCount === index) {
			const fact = history.amendments[amendment];
			if (!fact) return undefined;
			observed.delete(fact.outgoing);
			observed.set(fact.incoming, "unknown");
			amendment++;
		}
		if (index === session.events.length) break;
		const event = session.events[index];
		if (
			!record(event) ||
			!exact(event, ["type", "half", "elapsedSeconds", "ids", "from", "to"]) ||
			event.type !== "availability" ||
			event.half !== 0 ||
			event.elapsedSeconds !== 0 ||
			!observedStatus(event.from) ||
			!observedStatus(event.to) ||
			event.to === "unknown" ||
			event.from === event.to
		)
			return undefined;
		const ids = numericList(event.ids, profile.maxRoster);
		if (
			!ids?.length ||
			new Set(ids).size !== ids.length ||
			(ids.length > 1 &&
				(event.from !== "unknown" || event.to !== "available")) ||
			ids.some((id) => observed.get(id) !== event.from)
		)
			return undefined;
		for (const id of ids) observed.set(id, event.to);
	}
	if (amendment !== history.amendments.length) return undefined;
	for (const [index, player] of session.players.entries()) {
		if (
			!record(player) ||
			!exact(player, [
				"id",
				"playedSeconds",
				"goalkeeperSeconds",
				"availability",
				"eligibleBenchSeconds",
				"expectedSeconds",
				"unavailableSeconds",
				"unknownAvailabilitySeconds",
			]) ||
			player.id !== history.scope.roster[index] ||
			player.playedSeconds !== 0 ||
			player.goalkeeperSeconds !== 0 ||
			player.eligibleBenchSeconds !== 0 ||
			player.expectedSeconds !== 0 ||
			player.unavailableSeconds !== 0 ||
			player.unknownAvailabilitySeconds !== 0 ||
			!observedStatus(player.availability) ||
			observed.get(player.id) !== player.availability
		)
			return undefined;
	}
	return { used: timeline.used };
}
function amendmentGeneration(
	history: MatchPlanHistory,
	session: HandballSession,
): string {
	return JSON.stringify([history, session]);
}
export function prepareRosterAmendment(
	history: MatchPlanHistory,
	session: HandballSession,
	outgoing: number,
	incoming: number,
) {
	const ready = readyState(history, session);
	if (!ready) throw new Error("Invalid handball amendment scope");
	return Object.freeze({
		scope: history.scope,
		prior: history.revisions.length,
		generation: amendmentGeneration(history, session),
		outgoing,
		incoming,
	});
}
export function amendMatchRoster(
	history: MatchPlanHistory,
	matchId: string,
	session: HandballSession,
	command: unknown,
): Readonly<{
	kind: "amended" | "rejected" | "full";
	history: MatchPlanHistory;
	session: HandballSession;
}> {
	const rejected = { kind: "rejected", history, session } as const;
	try {
		const ready = readyState(history, session);
		if (
			!ready ||
			history.scope.matchId !== matchId ||
			!record(command) ||
			!exact(command, [
				"scope",
				"prior",
				"generation",
				"outgoing",
				"incoming",
			]) ||
			!sameScope(history.scope, command.scope) ||
			command.prior !== history.revisions.length ||
			command.generation !== amendmentGeneration(history, session) ||
			!safeId(command.outgoing) ||
			!safeId(command.incoming) ||
			!history.scope.roster.includes(command.outgoing) ||
			ready.used.has(command.incoming)
		)
			return rejected;
		if (
			history.amendments.length >= MAX_HANDBALL_ROSTER_AMENDMENTS ||
			history.revisions.length >= MAX_MATCH_PLAN_REVISIONS
		)
			return { kind: "full", history, session };
		const { outgoing, incoming } = command;
		const amendedSession = replaceReadyHandballMember(
			session,
			ready.used,
			outgoing,
			incoming,
		);
		const roster = Object.freeze(amendedSession.players.map((p) => p.id));
		const fact = Object.freeze({
			type: "roster-amendment",
			half: 0,
			elapsedSeconds: 0,
			afterEventCount: session.events.length,
			priorPlanSequence: history.revisions.length,
			outgoing,
			incoming,
		} as const);
		const scope = Object.freeze({
			...history.scope,
			rosterRevision: history.scope.rosterRevision + 1,
			roster,
		});
		return {
			kind: "amended",
			history: Object.freeze({
				...history,
				scope,
				amendments: Object.freeze([...history.amendments, fact]),
			}),
			session: amendedSession,
		};
	} catch {
		return rejected;
	}
}
