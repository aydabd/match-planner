import { LIMITS } from "../../core/limits.js";
import { isOpaqueId, type TeamScope } from "../identity/scopedPlayers.js";

/** Transport bounds/capabilities, not competition rules. Extra sports are
 * synthetic profiles until their age and competition rules have been verified. */
const profiles = {
	"football-5v5": { sport: "football", capacity: 5 },
	"football-7v7": { sport: "football", capacity: 7 },
	"football-9v9": { sport: "football", capacity: 9 },
	"football-11v11": { sport: "football", capacity: 11 },
	"basketball-fixture-4v4": { sport: "basketball", capacity: 4 },
	"basketball-fixture-5v5": { sport: "basketball", capacity: 5 },
	"handball-fixture-7v7": { sport: "handball", capacity: 7 },
} as const;
const roles = {
	football: ["back", "mid", "fwd", "dmid", "amid", "goal"],
	basketball: ["guard", "forward", "center", "court"],
	handball: ["wing", "back", "pivot", "goal", "court"],
} as const;

export type ProfileId = keyof typeof profiles;
export type Eligibility = "eligible" | "excluded" | "unknown";
export interface ParticipantFact {
	id: string;
	eligibility: Eligibility;
}
export interface ActivePlayer {
	id: string;
	role: string;
}
interface EventBase {
	seq: number;
	at: number;
}
/** Sequence is the immutable local event identifier within a finalized match.
 * All timestamps are accumulated game time, never wall-clock timestamps. */
export type MatchFactEvent = EventBase &
	(
		| { type: "periodStart"; period: number }
		| { type: "periodEnd"; period: number }
		| { type: "lineup"; active: ActivePlayer[] }
		| { type: "plan"; plannedAt: number; outcome: "executed" | "missed" }
	);

export interface MatchFacts {
	version: 1;
	scope: TeamScope;
	matchId: string;
	profile: ProfileId;
	profileVersion: 1;
	progression: "running-clock" | "stoppable-clock";
	ruleEvidence: "football-free" | "unassessed";
	periods: number;
	periodSeconds: number;
	endedAt: number;
	evidence: "complete" | "partial";
	participants: ParticipantFact[];
	events: MatchFactEvent[];
}

function invalid(): never {
	throw new Error("invalid match facts");
}

function record(
	value: unknown,
	keys: readonly string[],
): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		invalid();
	const actual = Object.keys(value);
	if (
		actual.length !== keys.length ||
		keys.some((key) => !actual.includes(key))
	)
		invalid();
	return value as Record<string, unknown>;
}
function list(value: unknown, max: number): unknown[] {
	if (!Array.isArray(value) || value.length > max) invalid();
	return value;
}
function integer(value: unknown, min: number, max: number): number {
	if (
		typeof value !== "number" ||
		!Number.isSafeInteger(value) ||
		value < min ||
		value > max
	)
		invalid();
	return value;
}

/** Strict JSON DTO validation. Never echo values or unknown field names in an error. */
export function parseMatchFacts(value: unknown): MatchFacts {
	const raw = record(value, [
		"version",
		"scope",
		"matchId",
		"profile",
		"profileVersion",
		"progression",
		"ruleEvidence",
		"periods",
		"periodSeconds",
		"endedAt",
		"evidence",
		"participants",
		"events",
	]);
	const scope = record(raw.scope, ["tenantId", "teamId"]);
	if (
		raw.version !== 1 ||
		raw.profileVersion !== 1 ||
		!isOpaqueId(scope.tenantId) ||
		!isOpaqueId(scope.teamId) ||
		!isOpaqueId(raw.matchId)
	)
		invalid();
	if (
		typeof raw.profile !== "string" ||
		!Object.keys(profiles).includes(raw.profile)
	)
		invalid();
	const profile = profiles[raw.profile as ProfileId];
	if (
		raw.progression !== "running-clock" &&
		raw.progression !== "stoppable-clock"
	)
		invalid();
	if (profile.sport === "football" && raw.progression !== "running-clock")
		invalid();
	if (
		raw.ruleEvidence !== "unassessed" &&
		(raw.ruleEvidence !== "football-free" || profile.sport !== "football")
	)
		invalid();
	if (raw.evidence !== "complete" && raw.evidence !== "partial") invalid();
	const periods = integer(raw.periods, 1, LIMITS.factsSegments);
	const seconds = integer(raw.periodSeconds, 1, LIMITS.factsPeriodSeconds);
	const endedAt = integer(raw.endedAt, 0, periods * seconds);
	const participants = new Set<string>();
	for (const item of list(raw.participants, LIMITS.squadSize)) {
		const p = record(item, ["id", "eligibility"]);
		if (
			!isOpaqueId(p.id) ||
			participants.has(p.id) ||
			typeof p.eligibility !== "string" ||
			!["eligible", "excluded", "unknown"].includes(p.eligibility)
		)
			invalid();
		participants.add(p.id);
	}
	if (participants.size === 0) invalid();
	let seq = 0;
	let previousAt = 0;
	let period = 0;
	let periodStart: number | null = null;
	let previousEnd = 0;
	let kickoff = false;
	let complete = true;
	for (const item of list(raw.events, LIMITS.timelineEvents)) {
		if (
			typeof item !== "object" ||
			item === null ||
			!Object.keys(item).includes("type")
		)
			invalid();
		const type = (item as { type: unknown }).type;
		const fields =
			type === "periodStart" || type === "periodEnd"
				? ["period"]
				: type === "lineup"
					? ["active"]
					: type === "plan"
						? ["plannedAt", "outcome"]
						: invalid();
		const e = record(item, ["seq", "type", "at", ...fields]);
		if (e.seq !== ++seq) invalid();
		const at = integer(e.at, previousAt, endedAt);
		previousAt = at;
		if (type === "periodStart") {
			if (
				periodStart !== null ||
				e.period !== period + 1 ||
				period + 1 > periods
			)
				invalid();
			if (at !== previousEnd) complete = false;
			period++;
			periodStart = at;
		} else if (type === "periodEnd") {
			if (
				periodStart === null ||
				e.period !== period ||
				at - periodStart > seconds
			)
				invalid();
			if (!kickoff) complete = false;
			periodStart = null;
			previousEnd = at;
		} else if (type === "lineup") {
			const seen = new Set<string>();
			let keeper = false;
			for (const item of list(e.active, profile.capacity)) {
				const p = record(item, ["id", "role"]);
				if (
					!isOpaqueId(p.id) ||
					!participants.has(p.id) ||
					seen.has(p.id) ||
					typeof p.role !== "string" ||
					!(roles[profile.sport] as readonly string[]).includes(p.role)
				)
					invalid();
				if (p.role === "goal") {
					if (keeper) invalid();
					keeper = true;
				}
				seen.add(p.id);
			}
			if (!kickoff) {
				if (periodStart !== 0 || at !== 0) complete = false;
				kickoff = true;
			}
		} else {
			integer(e.plannedAt, 0, periods * seconds);
			if (e.outcome !== "executed" && e.outcome !== "missed") invalid();
		}
	}
	if (
		raw.evidence === "complete" &&
		(!complete ||
			!kickoff ||
			periodStart !== null ||
			previousEnd !== endedAt ||
			endedAt === 0)
	)
		invalid();
	// The shape is fully checked; detach the output from mutable input.
	return structuredClone(raw) as unknown as MatchFacts;
}
