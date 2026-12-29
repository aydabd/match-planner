import { expect, it } from "vitest";
import {
	finalizeHandballMatch,
	handballStatistics,
	readHandballHistoryRecord,
} from "../../src/sports/handball/handballStatistics.js";
import {
	applyHandballAction as apply,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";

const MATCH_1 = "00000000-0000-4000-8000-000000000003";
const MATCH_2 = "00000000-0000-4000-8000-000000000004";
const MATCH_3 = "00000000-0000-4000-8000-000000000005";
const GAP_MATCH = "00000000-0000-4000-8000-000000000006";
const CORRECTED_MATCH = "00000000-0000-4000-8000-000000000007";
const scope = {
	teamId: "00000000-0000-4000-8000-000000000001",
	seasonId: "00000000-0000-4000-8000-000000000002",
	profileId: "handball.hf-syd-u11-2026-27.v1",
} as const;
const roster = [1, 2, 3, 4, 5, 6, 7, 8];
const lineup = roster.slice(0, 7);
const ready = () => createHandballSession(roster, lineup, 1, scope.profileId);
const start = () => apply(ready(), { type: "start-half", elapsedSeconds: 0 });
const complete = () =>
	apply(
		apply(apply(start(), { type: "end-half", elapsedSeconds: 1200 }), {
			type: "start-half",
			elapsedSeconds: 0,
		}),
		{ type: "end-half", elapsedSeconds: 1200 },
	);
it("rejects unfinalized sessions and mismatched profile or missing identity", () => {
	expect(() => finalizeHandballMatch(ready(), scope, MATCH_1)).toThrow();
	expect(() => finalizeHandballMatch(start(), scope, MATCH_1)).toThrow();
	expect(() =>
		finalizeHandballMatch(
			complete(),
			{ ...scope, profileId: "handball.hf-syd-u12-2026-27.v1" },
			MATCH_1,
		),
	).toThrow();
	expect(() => finalizeHandballMatch(complete(), scope, "")).toThrow();
	expect(() =>
		finalizeHandballMatch(complete(), { ...scope, teamId: "" }, MATCH_1),
	).toThrow();
	expect(() =>
		finalizeHandballMatch(complete(), { ...scope, seasonId: "" }, MATCH_1),
	).toThrow();
});
it("captures measured match-level facts without exporting any player identities", () => {
	const record = finalizeHandballMatch(complete(), scope, MATCH_1);
	expect(record).toMatchObject({
		schemaVersion: 1,
		scope,
		matchId: MATCH_1,
		phase: "complete",
		participationQuality: "measured",
		measuredSeconds: 2400,
		rosterCount: 8,
		playersWithTime: 7,
		playedSeconds: 16800,
		restSeconds: 2400,
		goalkeeperSeconds: 2400,
		unknownGoalkeeperSeconds: 0,
		spreadSeconds: 2400,
	});
	expect(record).not.toHaveProperty("players");
	expect(record).not.toHaveProperty("lineup");
	expect(record).not.toHaveProperty("events");
	expect(Object.isFrozen(record)).toBe(true);
	expect(Object.isFrozen(record.scope)).toBe(true);
	expect(Object.isFrozen(record.substitutionAssessments)).toBe(true);
});
it("does not credit a recovery gap or infer an unobserved substitution", () => {
	let state = apply(start(), { type: "advance-clock", elapsedSeconds: 30 });
	state = apply(markHandballSessionRecovered(state), {
		type: "recover-sync",
		half: 1,
		phase: "active-half",
		clock: "running",
		elapsedSeconds: 90,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: "unknown",
	});
	state = apply(state, { type: "abandon", elapsedSeconds: 120 });
	expect(finalizeHandballMatch(state, scope, GAP_MATCH)).toMatchObject({
		phase: "incomplete",
		participationQuality: "partial",
		measuredSeconds: 60,
		unknownGoalkeeperSeconds: 30,
		recoveryGaps: 1,
		clockCorrections: 0,
		substitutionAssessments: {
			"rule-matched": 0,
			"official-exception": 0,
			deviation: 0,
			unassessed: 0,
		},
		otherLineupChanges: 0,
	});
});
it("separates fully measured, partial and unmeasured games without treating unknown as zero play", () => {
	const partial = apply(start(), { type: "abandon", elapsedSeconds: 30 });
	const unmeasured = apply(start(), { type: "abandon", elapsedSeconds: 0 });
	const records = [
		finalizeHandballMatch(complete(), scope, MATCH_1),
		finalizeHandballMatch(partial, scope, MATCH_2),
		finalizeHandballMatch(unmeasured, scope, MATCH_3),
	];
	expect(records[2]?.spreadSeconds).toBeUndefined();
	expect(handballStatistics(records, scope)).toMatchObject({
		fullyMeasured: {
			matches: 1,
			measuredSeconds: 2400,
			rosterAppearances: 8,
			appearancesWithPlayingTime: 7,
			playedSeconds: 16800,
		},
		partial: {
			matches: 1,
			measuredSeconds: 30,
			rosterAppearances: 8,
			appearancesWithPlayingTime: 7,
			playedSeconds: 210,
		},
		unmeasured: { matches: 1, rosterAppearances: 8 },
	});
	expect(handballStatistics([], scope)).toMatchObject({
		fullyMeasured: null,
		partial: null,
		unmeasured: { matches: 0 },
	});
});
it("rejects duplicate match identities and mixed team, season or profile scopes", () => {
	const record = finalizeHandballMatch(complete(), scope, MATCH_1);
	expect(() => handballStatistics([record, record], scope)).toThrow();
	for (const otherScope of [
		{ ...scope, teamId: "00000000-0000-4000-8000-000000000008" },
		{ ...scope, seasonId: "00000000-0000-4000-8000-000000000009" },
		{ ...scope, profileId: "handball.hf-syd-u12-2026-27.v1" },
	] as const) {
		expect(() => handballStatistics([record], otherScope)).toThrow();
	}
});
it("keeps explicitly observed goalkeeper changes and education timeout observations without estimating corrections", () => {
	let state = apply(start(), { type: "advance-clock", elapsedSeconds: 30 });
	state = apply(state, {
		type: "set-lineup",
		lineup,
		goalkeeper: 2,
		elapsedSeconds: 30,
	});
	state = apply(state, {
		type: "set-lineup",
		lineup,
		goalkeeper: "unknown",
		elapsedSeconds: 40,
	});
	state = apply(state, {
		type: "stop-clock",
		reason: "education",
		elapsedSeconds: 50,
	});
	state = apply(state, { type: "resume-clock", elapsedSeconds: 50 });
	state = apply(state, { type: "correct-clock", elapsedSeconds: 10 });
	state = apply(state, { type: "end-half", elapsedSeconds: 1200 });
	state = apply(state, { type: "start-half", elapsedSeconds: 0 });
	state = apply(state, { type: "end-half", elapsedSeconds: 1200 });
	const record = finalizeHandballMatch(state, scope, CORRECTED_MATCH);
	expect(record).toMatchObject({
		phase: "complete",
		participationQuality: "partial",
		measuredSeconds: 2440,
		goalkeeperChanges: 1,
		clockCorrections: 1,
		educationTimeouts: 1,
		goalkeeperSeconds: 40,
		unknownGoalkeeperSeconds: 2400,
	});
	expect(handballStatistics([record], scope).partial?.measuredSeconds).toBe(
		2440,
	);
});

it("rejects noncanonical or identifying values in all explicit scopes and match identities", () => {
	const matchId = MATCH_1;
	for (const bad of [
		"Alice",
		` ${matchId}`,
		`${matchId} `,
		`${matchId}\n`,
		"00000000-0000-5000-8000-000000000003",
		"00000000-0000-4000-8000-00000000000A",
	]) {
		expect(() => finalizeHandballMatch(complete(), scope, bad)).toThrow();
		expect(() =>
			finalizeHandballMatch(complete(), { ...scope, teamId: bad }, matchId),
		).toThrow();
		expect(() =>
			finalizeHandballMatch(complete(), { ...scope, seasonId: bad }, matchId),
		).toThrow();
		expect(() => handballStatistics([], { ...scope, teamId: bad })).toThrow();
		expect(() => handballStatistics([], { ...scope, seasonId: bad })).toThrow();
	}
	expect(() =>
		handballStatistics([], {
			...scope,
			profileId: "unknown" as typeof scope.profileId,
		}),
	).toThrow();
});
it("rejects coercible non-string identities without invoking their conversion", () => {
	let coerced = false;
	const value = {
		length: 36,
		toString() {
			coerced = true;
			return MATCH_1;
		},
	} as unknown as string;
	expect(() => finalizeHandballMatch(complete(), scope, value)).toThrow();
	expect(() => handballStatistics([], { ...scope, teamId: value })).toThrow();
	expect(() =>
		finalizeHandballMatch(complete(), { ...scope, seasonId: value }, MATCH_1),
	).toThrow();
	expect(coerced).toBe(false);
});

it("accepts measured empty-goal U15 history but rejects impossible keeper time or inapplicable observations", () => {
	const olderScope = {
		...scope,
		profileId: "handball.hf-syd-u15-2026-27.v1",
	} as const;
	const start = apply(
		createHandballSession(roster, lineup, "empty", olderScope.profileId),
		{ type: "start-half", elapsedSeconds: 0 },
	);
	const complete = apply(
		apply(apply(start, { type: "end-half", elapsedSeconds: 1500 }), {
			type: "start-half",
			elapsedSeconds: 0,
		}),
		{ type: "end-half", elapsedSeconds: 1500 },
	);
	const record = finalizeHandballMatch(complete, olderScope, MATCH_1);
	expect(readHandballHistoryRecord(record, olderScope)).toMatchObject({
		measuredSeconds: 3000,
		playedSeconds: 21000,
		restSeconds: 3000,
		goalkeeperSeconds: 0,
		unknownGoalkeeperSeconds: 0,
	});
	expect(
		readHandballHistoryRecord(
			{ ...record, goalkeeperSeconds: 3000 },
			olderScope,
		).goalkeeperSeconds,
	).toBe(3000);
	for (const invalid of [
		{ ...record, goalkeeperSeconds: 1 },
		{ ...record, unknownGoalkeeperSeconds: 1 },
		{ ...record, educationTimeouts: 1 },
		{ ...record, educationDepartureEvents: 1, recoveryGaps: 1 },
		{
			...record,
			substitutionAssessments: {
				...record.substitutionAssessments,
				"official-exception": 1,
			},
		},
	])
		expect(() => readHandballHistoryRecord(invalid, olderScope)).toThrow();
});
