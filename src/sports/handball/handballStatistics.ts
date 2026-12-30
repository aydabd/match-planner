import { handballReport } from "./handballReport.js";
import { isHandballIdentity } from "./matchIdentity.js";
import type { HandballSession } from "./matchSession.js";
import { getHandballProfile, type HandballProfileId } from "./policy.js";

export interface HandballStatisticsScope {
	readonly teamId: string;
	readonly seasonId: string;
	readonly profileId: HandballProfileId;
}

function checkScope(scope: HandballStatisticsScope) {
	if (!isHandballIdentity(scope.teamId) || !isHandballIdentity(scope.seasonId))
		throw new Error("Invalid handball statistics scope");
	getHandballProfile(scope.profileId);
}

// Only finalized match-level facts. Session-local roster numbers are not persistent identities.
export function finalizeHandballMatch(
	session: HandballSession,
	scope: HandballStatisticsScope,
	matchId: string,
) {
	checkScope(scope);
	if (
		(session.phase !== "complete" && session.phase !== "incomplete") ||
		scope.profileId !== session.profileId ||
		!isHandballIdentity(matchId)
	)
		throw new Error("Invalid finalized handball match or scope");

	const report = handballReport(session);
	return Object.freeze({
		schemaVersion: 1 as const,
		matchId,
		scope: Object.freeze({
			teamId: scope.teamId,
			seasonId: scope.seasonId,
			profileId: scope.profileId,
		}),
		phase: session.phase,
		participationQuality: report.participationQuality,
		measuredSeconds: report.measuredSeconds,
		rosterCount: report.players.length,
		playersWithTime: report.playersWithTime,
		playedSeconds: report.players.reduce((sum, p) => sum + p.playedSeconds, 0),
		restSeconds: report.players.reduce((sum, p) => sum + p.restSeconds, 0),
		goalkeeperSeconds: report.players.reduce(
			(sum, p) => sum + p.goalkeeperSeconds,
			0,
		),
		unknownGoalkeeperSeconds: report.unknownGoalkeeperSeconds,
		spreadSeconds: report.spreadSeconds,
		recoveryGaps: session.events.filter((e) => e.type === "recovery-gap")
			.length,
		clockCorrections: session.events.filter(
			(e) => e.type === "clock-correction",
		).length,
		substitutionAssessments: Object.freeze(report.substitutionAssessments),
		otherLineupChanges: report.otherLineupChanges,
		goalkeeperChanges: session.events.filter(
			(e) =>
				(e.type === "lineup" || e.type === "substitution") &&
				typeof e.previousGoalkeeper === "number" &&
				typeof e.goalkeeper === "number" &&
				e.goalkeeper !== e.previousGoalkeeper,
		).length,
		educationTimeouts: report.educationTimeouts,
		educationDepartureEvents: report.educationDepartureEvents,
	});
}

export type HandballMatchRecord = ReturnType<typeof finalizeHandballMatch>;

export function measuredSummary(records: readonly HandballMatchRecord[]) {
	if (records.length === 0) return null;
	return {
		matches: records.length,
		measuredSeconds: records.reduce((sum, r) => sum + r.measuredSeconds, 0),
		rosterAppearances: records.reduce((sum, r) => sum + r.rosterCount, 0),
		appearancesWithPlayingTime: records.reduce(
			(sum, r) => sum + r.playersWithTime,
			0,
		),
		playedSeconds: records.reduce((sum, r) => sum + r.playedSeconds, 0),
		restSeconds: records.reduce((sum, r) => sum + r.restSeconds, 0),
		goalkeeperSeconds: records.reduce((sum, r) => sum + r.goalkeeperSeconds, 0),
		unknownGoalkeeperSeconds: records.reduce(
			(sum, r) => sum + r.unknownGoalkeeperSeconds,
			0,
		),
	};
}

// A roster appearance is a match entry, not a unique player or season retention measure.
// Accept only trusted finalized records; imported data requires separate boundary validation.
// Reject mixed scopes and duplicate records rather than silently filtering or counting them.
export function handballStatistics(
	records: readonly HandballMatchRecord[],
	scope: HandballStatisticsScope,
) {
	checkScope(scope);
	const seen = new Set<string>();
	const fullyMeasured: HandballMatchRecord[] = [];
	const partial: HandballMatchRecord[] = [];
	const unmeasured: HandballMatchRecord[] = [];
	for (const record of records) {
		if (
			record.scope.teamId !== scope.teamId ||
			record.scope.seasonId !== scope.seasonId ||
			record.scope.profileId !== scope.profileId ||
			seen.has(record.matchId)
		)
			throw new Error("Mixed scope or duplicate handball match");
		seen.add(record.matchId);
		if (record.measuredSeconds === 0) unmeasured.push(record);
		else if (
			record.phase === "complete" &&
			record.participationQuality === "measured"
		)
			fullyMeasured.push(record);
		else partial.push(record);
	}
	return {
		fullyMeasured: measuredSummary(fullyMeasured),
		partial: measuredSummary(partial),
		unmeasured: {
			matches: unmeasured.length,
			rosterAppearances: unmeasured.reduce((sum, r) => sum + r.rosterCount, 0),
		},
	};
}

// Transport limits, not match rules or retention policy. The per-record limit
// leaves enough room to sum every numeric field across a full history safely.
export const MAX_HANDBALL_HISTORY_RECORDS = 1000;
export const MAX_HANDBALL_HISTORY_CHARACTERS = 1024 * 1024;
const MAX_HISTORY_COUNT = Math.floor(
	Number.MAX_SAFE_INTEGER / MAX_HANDBALL_HISTORY_RECORDS,
);

function invalidHistory(): never {
	throw new Error("Invalid handball match history");
}

function hasFields(
	value: unknown,
	fields: readonly string[],
): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return false;
	const keys = Reflect.ownKeys(value);
	return (
		keys.length === fields.length &&
		fields.every((field) => {
			const descriptor = Object.getOwnPropertyDescriptor(value, field);
			return (
				descriptor?.enumerable &&
				Object.getOwnPropertyDescriptor(descriptor, "value") !== undefined
			);
		})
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

// Validate possible integer player times, not the authenticity of observations.
// All products are bounded by the validated roster and measured duration.
function feasibleParticipation(
	played: number,
	roster: number,
	spread: number,
	elapsed: number,
	total: number,
) {
	if (played === 0) return total === 0 && spread === 0;
	if (played < roster)
		return (
			spread > 0 && total >= spread + played - 1 && total <= played * spread
		);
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

export function readHandballHistoryRecord(
	value: unknown,
	scope: HandballStatisticsScope,
): HandballMatchRecord {
	checkScope(scope);
	const fields = [
		"schemaVersion",
		"matchId",
		"scope",
		"phase",
		"participationQuality",
		"measuredSeconds",
		"rosterCount",
		"playersWithTime",
		"playedSeconds",
		"restSeconds",
		"goalkeeperSeconds",
		"unknownGoalkeeperSeconds",
		"recoveryGaps",
		"clockCorrections",
		"substitutionAssessments",
		"otherLineupChanges",
		"goalkeeperChanges",
		"educationTimeouts",
		"educationDepartureEvents",
	];
	if (
		!hasFields(value, fields) &&
		!hasFields(value, [...fields, "spreadSeconds"])
	)
		return invalidHistory();
	if (
		value.schemaVersion !== 1 ||
		!isHandballIdentity(value.matchId) ||
		!hasFields(value.scope, ["teamId", "seasonId", "profileId"]) ||
		value.scope.teamId !== scope.teamId ||
		value.scope.seasonId !== scope.seasonId ||
		value.scope.profileId !== scope.profileId
	)
		return invalidHistory();
	const {
		phase,
		participationQuality,
		measuredSeconds,
		rosterCount,
		playersWithTime,
		playedSeconds,
		restSeconds,
		goalkeeperSeconds,
		unknownGoalkeeperSeconds,
		recoveryGaps,
		clockCorrections,
		otherLineupChanges,
		goalkeeperChanges,
		educationTimeouts,
		educationDepartureEvents,
	} = value;
	const spreadSeconds: unknown = Object.getOwnPropertyDescriptor(
		value,
		"spreadSeconds",
	)?.value;
	const assessments = value.substitutionAssessments;
	const profile = getHandballProfile(scope.profileId);
	if (
		(phase !== "complete" && phase !== "incomplete") ||
		(participationQuality !== "measured" &&
			participationQuality !== "partial") ||
		!count(measuredSeconds) ||
		!count(rosterCount) ||
		rosterCount < profile.minStartingPlayers ||
		rosterCount > profile.maxRoster ||
		measuredSeconds > Math.floor(MAX_HISTORY_COUNT / rosterCount) ||
		!count(playersWithTime) ||
		playersWithTime > rosterCount ||
		!count(playedSeconds) ||
		playedSeconds > measuredSeconds * profile.onCourt ||
		!count(restSeconds) ||
		playedSeconds + restSeconds !== measuredSeconds * rosterCount ||
		!count(goalkeeperSeconds) ||
		goalkeeperSeconds > playedSeconds ||
		!count(unknownGoalkeeperSeconds) ||
		goalkeeperSeconds + unknownGoalkeeperSeconds > measuredSeconds ||
		!count(recoveryGaps) ||
		!count(clockCorrections) ||
		!count(otherLineupChanges) ||
		!count(goalkeeperChanges) ||
		!count(educationTimeouts) ||
		!count(educationDepartureEvents) ||
		!hasFields(assessments, [
			"rule-matched",
			"official-exception",
			"deviation",
			"unassessed",
		]) ||
		!count(assessments["rule-matched"]) ||
		!count(assessments["official-exception"]) ||
		!count(assessments.deviation) ||
		!count(assessments.unassessed)
	)
		return invalidHistory();
	const lineupChanges =
		otherLineupChanges +
		assessments["rule-matched"] +
		assessments["official-exception"] +
		assessments.deviation +
		assessments.unassessed;
	const nominalSeconds = profile.periodSeconds * profile.periods;
	// Without a recorded change or recovery gap, the kickoff lineup and
	// known goalkeeper remain constant, even across halves and corrections.
	if (
		measuredSeconds > 0 &&
		lineupChanges === 0 &&
		recoveryGaps === 0 &&
		(playersWithTime < profile.minStartingPlayers ||
			playedSeconds !== playersWithTime * measuredSeconds ||
			unknownGoalkeeperSeconds !== 0 ||
			(goalkeeperSeconds !== measuredSeconds &&
				(profile.kickoffGoalkeeper !== "explicit-empty-allowed" ||
					goalkeeperSeconds !== 0)))
	)
		return invalidHistory();
	if (
		(profile.educationTimeout === "none" &&
			(educationTimeouts !== 0 ||
				educationDepartureEvents !== 0 ||
				assessments["official-exception"] !== 0)) ||
		goalkeeperChanges > lineupChanges ||
		educationDepartureEvents > lineupChanges ||
		(educationDepartureEvents > 0 &&
			educationTimeouts === 0 &&
			recoveryGaps === 0) ||
		(participationQuality === "measured" &&
			(phase !== "complete" ||
				measuredSeconds !== nominalSeconds ||
				clockCorrections !== 0)) ||
		((measuredSeconds > nominalSeconds ||
			(phase === "complete" && participationQuality === "partial")) &&
			recoveryGaps === 0 &&
			clockCorrections === 0) ||
		(measuredSeconds === 0
			? spreadSeconds !== undefined || playersWithTime !== 0
			: !count(spreadSeconds) ||
				spreadSeconds > measuredSeconds ||
				!feasibleParticipation(
					playersWithTime,
					rosterCount,
					spreadSeconds,
					measuredSeconds,
					playedSeconds,
				))
	)
		return invalidHistory();
	// The zero-measurement record has no spread in JSON. Preserve the domain shape.
	return Object.freeze({
		schemaVersion: 1 as const,
		matchId: value.matchId,
		scope: Object.freeze({
			teamId: scope.teamId,
			seasonId: scope.seasonId,
			profileId: scope.profileId,
		}),
		phase,
		participationQuality,
		measuredSeconds,
		rosterCount,
		playersWithTime,
		playedSeconds,
		restSeconds,
		goalkeeperSeconds,
		unknownGoalkeeperSeconds,
		spreadSeconds:
			typeof spreadSeconds === "number" ? spreadSeconds : undefined,
		recoveryGaps,
		clockCorrections,
		substitutionAssessments: Object.freeze({
			"rule-matched": assessments["rule-matched"],
			"official-exception": assessments["official-exception"],
			deviation: assessments.deviation,
			unassessed: assessments.unassessed,
		}),
		otherLineupChanges,
		goalkeeperChanges,
		educationTimeouts,
		educationDepartureEvents,
	});
}

function readHistory(
	records: unknown,
	scope: HandballStatisticsScope,
): readonly HandballMatchRecord[] {
	checkScope(scope);
	if (!Array.isArray(records) || records.length > MAX_HANDBALL_HISTORY_RECORDS)
		return invalidHistory();
	const ids = new Set<string>();
	const result: HandballMatchRecord[] = [];
	for (const item of records) {
		const record = readHandballHistoryRecord(item, scope);
		if (ids.has(record.matchId)) return invalidHistory();
		ids.add(record.matchId);
		result.push(record);
	}
	return Object.freeze(result);
}

/** Encode validated facts for one explicit scope; no storage or encryption. */
export function encodeHandballHistory(
	records: unknown,
	scope: HandballStatisticsScope,
): string {
	// The fixed ASCII fields and bounded counts produce less than 1 MiB
	// even at the record limit. No raw user strings enter the encoding.
	return JSON.stringify({
		schemaVersion: 1,
		records: readHistory(records, scope),
	});
}

/** Validate canonical transport before passing facts to the trusted aggregator. */
export function parseHandballHistory(
	raw: unknown,
	scope: HandballStatisticsScope,
): readonly HandballMatchRecord[] {
	if (typeof raw !== "string" || raw.length > MAX_HANDBALL_HISTORY_CHARACTERS)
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
