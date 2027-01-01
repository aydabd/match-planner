import { isBasketballIdentity } from "./matchIdentity.js";
import { basketballMatchReport } from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

interface MatchIdentity {
	readonly teamId: string;
	readonly seasonId: string;
	readonly matchId: string;
	readonly playedOn: string;
}

interface StatisticsScope {
	readonly teamId: string;
	readonly seasonId: string;
	readonly profileId: BasketballProfileId;
}

type Report = ReturnType<typeof basketballMatchReport>;

type BasketballMatchFacts = MatchIdentity &
	Pick<StatisticsScope, "profileId"> & {
		readonly schemaVersion: 1;
	} & (
		| { readonly status: "incomplete" }
		| {
				readonly status: "complete";
				readonly elapsedSeconds: number;
				readonly participation: Readonly<NonNullable<Report["participation"]>>;
				readonly substitutions: Readonly<NonNullable<Report["substitutions"]>>;
		  }
	);

function validateId(id: unknown): asserts id is string {
	if (!isBasketballIdentity(id))
		throw new Error("Invalid basketball record identity");
}

export function validateBasketballMatchDate(
	date: unknown,
): asserts date is string {
	if (
		typeof date !== "string" ||
		date.length !== 10 ||
		!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ||
		!Number.isFinite(Date.parse(date)) ||
		new Date(date).toISOString().slice(0, 10) !== date
	) {
		throw new Error("Invalid basketball match date");
	}
}

/** Capture descriptive team facts, only when measurement coverage was explicitly confirmed. */
export function basketballMatchFacts(
	session: BasketballSession,
	identity: MatchIdentity,
	coverage: "observed" | "incomplete",
): BasketballMatchFacts {
	validateId(identity.teamId);
	validateId(identity.seasonId);
	validateId(identity.matchId);
	validateBasketballMatchDate(identity.playedOn);
	if (coverage !== "observed" && coverage !== "incomplete")
		throw new Error("Invalid basketball measurement coverage");
	const profile = basketballProfile(session.profileId);
	const report = basketballMatchReport(session);
	if (report.status === "not-started")
		throw new Error("Basketball match has not started");

	const base = {
		schemaVersion: 1 as const,
		teamId: identity.teamId,
		seasonId: identity.seasonId,
		matchId: identity.matchId,
		playedOn: identity.playedOn,
		profileId: profile.id,
	};
	if (report.status === "partial" || coverage === "incomplete") {
		return Object.freeze({ ...base, status: "incomplete" });
	}
	if (
		!report.participation ||
		!report.substitutions ||
		session.elapsedSeconds !== profile.periods * profile.periodSeconds
	) {
		throw new Error("Invalid completed basketball measurement");
	}
	if (
		session.players.reduce((sum, player) => sum + player.playedSeconds, 0) !==
		session.elapsedSeconds * profile.onCourt
	)
		return Object.freeze({ ...base, status: "incomplete" });
	return Object.freeze({
		...base,
		status: "complete",
		elapsedSeconds: session.elapsedSeconds,
		participation: Object.freeze(report.participation),
		substitutions: Object.freeze(report.substitutions),
	});
}

/** Aggregate trusted domain facts only, not unvalidated transport or storage input. */
export function basketballStatistics(
	facts: readonly BasketballMatchFacts[],
	scope: StatisticsScope,
) {
	validateId(scope.teamId);
	validateId(scope.seasonId);
	basketballProfile(scope.profileId);
	const ids = new Set<string>();
	let completedMatches = 0;
	let incompleteMatches = 0;
	let matchSeconds = 0;
	let playedOpportunities = 0;
	let selectedOpportunities = 0;
	let maximumMatchSpreadSeconds = 0;
	const substitutions = { matched: 0, deviation: 0, unassessed: 0 };
	for (const match of facts) {
		if (
			match.teamId !== scope.teamId ||
			match.seasonId !== scope.seasonId ||
			match.profileId !== scope.profileId
		)
			continue;
		if (ids.has(match.matchId))
			throw new Error("Duplicate basketball match ID");
		ids.add(match.matchId);
		if (match.status === "incomplete") {
			incompleteMatches++;
			continue;
		}
		completedMatches++;
		matchSeconds += match.elapsedSeconds;
		playedOpportunities += match.participation.played;
		selectedOpportunities += match.participation.roster;
		maximumMatchSpreadSeconds = Math.max(
			maximumMatchSpreadSeconds,
			match.participation.spreadSeconds,
		);
		substitutions.matched += match.substitutions.matched;
		substitutions.deviation += match.substitutions.deviation;
		substitutions.unassessed += match.substitutions.unassessed;
	}
	return {
		completedMatches,
		incompleteMatches,
		measured:
			completedMatches === 0
				? null
				: {
						matchSeconds,
						playedOpportunities,
						selectedOpportunities,
						maximumMatchSpreadSeconds,
						substitutions,
					},
	};
}

// History transport limits, not competition rules or data retention policy.
// Canonical JSON contains only ASCII; length bounds UTF-16 code units before parsing.
const MAX_HISTORY_RECORDS = 1000;
const MAX_HISTORY_CHARACTERS = 1024 * 1024;
const MAX_HISTORY_COUNT = Math.floor(
	Number.MAX_SAFE_INTEGER / MAX_HISTORY_RECORDS,
);

function invalidHistory(): never {
	throw new Error("Invalid basketball match history");
}

function hasFields(
	value: unknown,
	fields: readonly string[],
): value is Record<string, unknown> {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		Object.keys(value).length === fields.length &&
		fields.every((field) => Object.keys(value).includes(field))
	);
}

function count(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= 0 &&
		value <= MAX_HISTORY_COUNT
	);
}

// Counts and duration have already been bounded by the profile's total playing
// seconds. Check whether integer per-player times could have this sum and spread,
// without claiming that the imported record proves any actual observations.
function feasibleParticipation(
	played: number,
	roster: number,
	spread: number,
	elapsed: number,
	total: number,
): boolean {
	if (played < roster) {
		// At least one zero, one maximum of spread, all other played times positive.
		return total >= spread + played - 1 && total <= played * spread;
	}
	// All players played. For a minimum m, one time is m + spread and
	// at least one is m; the remaining times lie between those extremes.
	const lower = Math.max(
		1,
		Math.ceil((total - (played - 1) * spread) / played),
	);
	const upper = Math.min(
		elapsed - spread,
		Math.floor((total - spread) / played),
	);
	return lower <= upper;
}

function readHistoryRecord(
	value: unknown,
	scope: StatisticsScope,
): BasketballMatchFacts {
	const fields = [
		"schemaVersion",
		"teamId",
		"seasonId",
		"matchId",
		"playedOn",
		"profileId",
		"status",
	];
	const incomplete = hasFields(value, fields) && value.status === "incomplete";
	if (
		!incomplete &&
		!hasFields(value, [
			...fields,
			"elapsedSeconds",
			"participation",
			"substitutions",
		])
	)
		return invalidHistory();
	if (
		value.schemaVersion !== 1 ||
		value.teamId !== scope.teamId ||
		value.seasonId !== scope.seasonId ||
		value.profileId !== scope.profileId
	)
		return invalidHistory();
	validateId(value.matchId);
	validateBasketballMatchDate(value.playedOn);
	const base = {
		schemaVersion: 1 as const,
		teamId: scope.teamId,
		seasonId: scope.seasonId,
		matchId: value.matchId,
		playedOn: value.playedOn,
		profileId: scope.profileId,
	};
	if (incomplete) return Object.freeze({ ...base, status: "incomplete" });
	const profile = basketballProfile(scope.profileId);
	const elapsedSeconds = profile.periodSeconds * profile.periods;
	const totalPlayingSeconds = elapsedSeconds * profile.onCourt;
	const participation = value.participation;
	const substitutions = value.substitutions;
	if (
		value.status !== "complete" ||
		value.elapsedSeconds !== elapsedSeconds ||
		!hasFields(participation, ["played", "roster", "spreadSeconds"]) ||
		!count(participation.played) ||
		!count(participation.roster) ||
		!count(participation.spreadSeconds) ||
		participation.played < profile.onCourt ||
		participation.played > participation.roster ||
		participation.played > totalPlayingSeconds ||
		participation.spreadSeconds > elapsedSeconds ||
		!feasibleParticipation(
			participation.played,
			participation.roster,
			participation.spreadSeconds,
			elapsedSeconds,
			totalPlayingSeconds,
		) ||
		!hasFields(substitutions, ["matched", "deviation", "unassessed"]) ||
		!count(substitutions.matched) ||
		!count(substitutions.deviation) ||
		!count(substitutions.unassessed)
	)
		return invalidHistory();
	return Object.freeze({
		...base,
		status: "complete",
		elapsedSeconds,
		participation: Object.freeze({
			played: participation.played,
			roster: participation.roster,
			spreadSeconds: participation.spreadSeconds,
		}),
		substitutions: Object.freeze({
			matched: substitutions.matched,
			deviation: substitutions.deviation,
			unassessed: substitutions.unassessed,
		}),
	});
}
function readHistory(
	records: unknown,
	scope: StatisticsScope,
): readonly BasketballMatchFacts[] {
	validateId(scope.teamId);
	validateId(scope.seasonId);
	basketballProfile(scope.profileId);
	if (!Array.isArray(records) || records.length > MAX_HISTORY_RECORDS)
		return invalidHistory();
	const ids = new Set<string>();
	const result: BasketballMatchFacts[] = [];
	for (const item of records) {
		const match = readHistoryRecord(item, scope);
		if (ids.has(match.matchId)) return invalidHistory();
		ids.add(match.matchId);
		result.push(match);
	}
	return Object.freeze(result);
}

/** Encode validated match-level facts for one explicitly selected scope. No storage or encryption. */
export function encodeBasketballHistory(
	records: unknown,
	scope: StatisticsScope,
): string {
	// Validated bounded records have fixed field names, UUIDs, dates and profile IDs.
	return JSON.stringify({
		schemaVersion: 1,
		records: readHistory(records, scope),
	});
}

/** Validate the canonical history transport before handing records to the trusted aggregator. */
export function parseBasketballHistory(
	raw: unknown,
	scope: StatisticsScope,
): readonly BasketballMatchFacts[] {
	if (typeof raw !== "string" || raw.length > MAX_HISTORY_CHARACTERS)
		return invalidHistory();
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return invalidHistory();
	}
	if (
		!hasFields(value, ["schemaVersion", "records"]) ||
		value.schemaVersion !== 1
	)
		return invalidHistory();
	const records = readHistory(value.records, scope);
	if (JSON.stringify({ schemaVersion: 1, records }) !== raw)
		return invalidHistory();
	return records;
}
