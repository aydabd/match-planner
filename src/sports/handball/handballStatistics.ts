import { handballReport } from "./handballReport.js";
import type { HandballSession } from "./matchSession.js";
import { getHandballProfile, type HandballProfileId } from "./policy.js";

export interface HandballStatisticsScope {
	readonly teamId: string;
	readonly seasonId: string;
	readonly profileId: HandballProfileId;
}

function isOpaqueId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length === 36 &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
			value,
		)
	);
}

function checkScope(scope: HandballStatisticsScope) {
	if (!isOpaqueId(scope.teamId) || !isOpaqueId(scope.seasonId))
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
		!isOpaqueId(matchId)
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

function measuredSummary(records: readonly HandballMatchRecord[]) {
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
