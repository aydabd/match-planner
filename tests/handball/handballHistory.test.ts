import { expect, it } from "vitest";
import {
	encodeHandballHistory,
	finalizeHandballMatch,
	handballStatistics,
	parseHandballHistory,
} from "../../src/sports/handball/handballStatistics.js";
import {
	applyHandballAction as apply,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";

const scope = {
	teamId: "00000000-0000-4000-8000-000000000001",
	seasonId: "00000000-0000-4000-8000-000000000002",
	profileId: "handball.hf-syd-u11-2026-27.v1",
} as const;
const matchId = "00000000-0000-4000-8000-000000000003";
const start = () =>
	apply(
		createHandballSession(
			[1, 2, 3, 4, 5, 6, 7, 8],
			[1, 2, 3, 4, 5, 6, 7],
			1,
			scope.profileId,
		),
		{ type: "start-half", elapsedSeconds: 0 },
	);
const complete = () =>
	finalizeHandballMatch(
		apply(
			apply(apply(start(), { type: "end-half", elapsedSeconds: 1200 }), {
				type: "start-half",
				elapsedSeconds: 0,
			}),
			{ type: "end-half", elapsedSeconds: 1200 },
		),
		scope,
		matchId,
	);
const abandon = (elapsedSeconds: number) =>
	finalizeHandballMatch(
		apply(start(), { type: "abandon", elapsedSeconds }),
		scope,
		matchId,
	);

it("round-trips explicit complete, partial and unmeasured facts without identifying players", () => {
	const records = [
		complete(),
		{ ...abandon(30), matchId: "00000000-0000-4000-8000-000000000004" },
		{ ...abandon(0), matchId: "00000000-0000-4000-8000-000000000005" },
	];
	const raw = encodeHandballHistory(records, scope);
	const result = parseHandballHistory(raw, scope);
	expect(result).toEqual(records);
	expect(handballStatistics(result, scope)).toEqual(
		handballStatistics(records, scope),
	);
	expect(encodeHandballHistory(result, scope)).toBe(raw);
	expect(Object.isFrozen(result)).toBe(true);
	expect(Object.isFrozen(result[0]?.scope)).toBe(true);
	expect(Object.isFrozen(result[0]?.substitutionAssessments)).toBe(true);
	expect(raw).not.toContain('"players"');
	expect(raw).not.toContain('"events"');
});

it("retains actual correction and unknown keeper coverage rather than capping to nominal time", () => {
	let s = apply(start(), { type: "advance-clock", elapsedSeconds: 30 });
	s = apply(markHandballSessionRecovered(s), {
		type: "recover-sync",
		half: 1,
		phase: "active-half",
		clock: "running",
		elapsedSeconds: 90,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: "unknown",
	});
	s = apply(s, { type: "correct-clock", elapsedSeconds: 0 });
	s = apply(s, { type: "end-half", elapsedSeconds: 1200 });
	s = apply(s, { type: "start-half", elapsedSeconds: 0 });
	s = apply(s, { type: "end-half", elapsedSeconds: 1200 });
	const fact = finalizeHandballMatch(s, scope, matchId);
	expect(fact.measuredSeconds).toBe(2430);
	expect(
		parseHandballHistory(encodeHandballHistory([fact], scope), scope),
	).toEqual([fact]);
	expect(fact.unknownGoalkeeperSeconds).toBe(2400);
});

it.each([
	{
		playersWithTime: 7,
		rosterCount: 7,
		spreadSeconds: 0,
		playedSeconds: 16799,
		restSeconds: 1,
	},
	{ playersWithTime: 7, rosterCount: 8, spreadSeconds: 1 },
	{ playedSeconds: 16801, restSeconds: 2399 },
	{ restSeconds: 2399 },
	{ goalkeeperSeconds: 2401 },
	{ unknownGoalkeeperSeconds: 1 },
	{ participationQuality: "partial", measuredSeconds: 0 },
	{ phase: "incomplete" },
	{ participationQuality: "partial" },
	{ clockCorrections: 1 },
	{ educationDepartureEvents: 1 },
	{ goalkeeperChanges: 1 },
	{ rosterCount: 17 },
	{ playedSeconds: Number.MAX_SAFE_INTEGER },
	{ spreadSeconds: null },
	{ schemaVersion: 2 },
	{ playerName: "fictional" },
])("rejects impossible or unsupported record fields %o", (overrides) => {
	expect(() =>
		encodeHandballHistory([{ ...complete(), ...overrides }], scope),
	).toThrow();
});

it("supports zero active players during measured time and a single player with time", () => {
	for (const lineup of [[], [1]]) {
		const changed = apply(start(), {
			type: "set-lineup",
			lineup,
			goalkeeper: "empty",
			elapsedSeconds: 0,
		});
		const r = finalizeHandballMatch(
			apply(changed, { type: "abandon", elapsedSeconds: 30 }),
			scope,
			matchId,
		);
		expect(r.otherLineupChanges).toBe(1);
		expect(r.playersWithTime).toBe(lineup.length);
		expect(r.playedSeconds).toBe(lineup.length * 30);
		expect(
			parseHandballHistory(encodeHandballHistory([r], scope), scope),
		).toEqual([r]);
	}
});

it.each([
	{ playersWithTime: 4, playedSeconds: 120, restSeconds: 120 },
	{
		playersWithTime: 8,
		playedSeconds: 210,
		restSeconds: 30,
		spreadSeconds: 10,
	},
	{ playedSeconds: 209, restSeconds: 31 },
	{ goalkeeperSeconds: 29, unknownGoalkeeperSeconds: 1 },
	{ goalkeeperSeconds: 29 },
	{ spreadSeconds: 29, playedSeconds: 203, restSeconds: 37 },
	{ otherLineupChanges: 1, educationDepartureEvents: 1 },
])(
	"rejects observations incompatible with recorded event counts %o",
	(overrides) => {
		expect(() =>
			encodeHandballHistory([{ ...abandon(30), ...overrides }], scope),
		).toThrow();
	},
);

it("allows departures during observed education timeouts or a recovered education stop", () => {
	const stopped = apply(start(), {
		type: "stop-clock",
		reason: "education",
		elapsedSeconds: 10,
	});
	const recovered = apply(markHandballSessionRecovered(start()), {
		type: "recover-sync",
		half: 1,
		phase: "active-half",
		clock: "education-timeout",
		elapsedSeconds: 10,
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: 1,
	});
	for (const state of [stopped, recovered]) {
		const changed = apply(state, {
			type: "set-lineup",
			elapsedSeconds: 10,
			lineup: [1, 2, 3, 4, 5, 6],
			goalkeeper: 1,
		});
		const r = finalizeHandballMatch(
			apply(changed, { type: "abandon", elapsedSeconds: 10 }),
			scope,
			matchId,
		);
		expect(r.educationDepartureEvents).toBe(1);
		expect(
			parseHandballHistory(encodeHandballHistory([r], scope), scope),
		).toEqual([r]);
	}
});

it("keeps a five-player constant lineup through a clock correction", () => {
	const initial = createHandballSession(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		1,
		scope.profileId,
	);
	let state = apply(initial, { type: "start-half", elapsedSeconds: 0 });
	state = apply(state, { type: "advance-clock", elapsedSeconds: 20 });
	state = apply(state, { type: "correct-clock", elapsedSeconds: 10 });
	const r = finalizeHandballMatch(
		apply(state, { type: "abandon", elapsedSeconds: 20 }),
		scope,
		matchId,
	);
	expect(r.measuredSeconds).toBe(30);
	expect(r.goalkeeperSeconds).toBe(30);
	expect(r.spreadSeconds).toBe(0);
	expect(
		parseHandballHistory(encodeHandballHistory([r], scope), scope),
	).toEqual([r]);
});

it("rejects duplicate, wrong scope, malformed or noncanonical inputs atomically", () => {
	const record = complete();
	const raw = encodeHandballHistory([record], scope);
	expect(() => encodeHandballHistory([record, record], scope)).toThrow();
	expect(() =>
		encodeHandballHistory([record, { ...record, measuredSeconds: 0 }], scope),
	).toThrow();
	expect(() =>
		encodeHandballHistory([record], { ...scope, teamId: matchId }),
	).toThrow();
	expect(() =>
		parseHandballHistory(raw, { ...scope, seasonId: matchId }),
	).toThrow();
	for (const bad of [
		null,
		{},
		"{}",
		"x",
		`${raw}\n`,
		raw.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
		" ".repeat(1024 * 1024 + 1),
	])
		expect(() => parseHandballHistory(bad, scope)).toThrow();
	expect(() =>
		encodeHandballHistory(Array(1001).fill(record), scope),
	).toThrow();
	expect(() =>
		encodeHandballHistory([], { ...scope, teamId: "Alice" }),
	).toThrow();
	expect(parseHandballHistory(encodeHandballHistory([], scope), scope)).toEqual(
		[],
	);
});

it.each([
	{ matchId: "Alice" },
	{ scope: { ...scope, teamId: matchId } },
	{ scope: { ...scope, seasonId: matchId } },
	{ scope: { ...scope, profileId: "handball.hf-syd-u12-2026-27.v1" } },
	{ scope: { ...scope, label: "fictional" } },
	{ phase: "ready" },
	{ participationQuality: "unknown" },
	{ measuredSeconds: -1 },
	{ measuredSeconds: 9_000_000_000_000 },
	{ rosterCount: 4 },
	{ rosterCount: "8" },
	{ playersWithTime: 9 },
	{ playersWithTime: 1.5 },
	{ playedSeconds: -1 },
	{ restSeconds: -1 },
	{ goalkeeperSeconds: -1 },
	{ unknownGoalkeeperSeconds: -1 },
	{ recoveryGaps: -1 },
	{ clockCorrections: -1 },
	{ otherLineupChanges: -1 },
	{ goalkeeperChanges: -1 },
	{ educationTimeouts: -1 },
	{ educationDepartureEvents: -1 },
	{
		substitutionAssessments: {
			...complete().substitutionAssessments,
			label: "fictional",
		},
	},
	{
		substitutionAssessments: {
			...complete().substitutionAssessments,
			"rule-matched": -1,
		},
	},
	{
		substitutionAssessments: {
			...complete().substitutionAssessments,
			"official-exception": -1,
		},
	},
	{
		substitutionAssessments: {
			...complete().substitutionAssessments,
			deviation: -1,
		},
	},
	{
		substitutionAssessments: {
			...complete().substitutionAssessments,
			unassessed: -1,
		},
	},
	{ spreadSeconds: 2401 },
])("rejects malformed or out-of-bound fact fields %o", (overrides) => {
	expect(() =>
		encodeHandballHistory([{ ...complete(), ...overrides }], scope),
	).toThrow();
});

it("rejects impossible duration and spread without fabricating partial observations", () => {
	const fact = abandon(30);
	for (const r of [
		{
			...fact,
			measuredSeconds: 2401,
			playedSeconds: 16807,
			restSeconds: 2401,
			spreadSeconds: 2401,
		},
		{ ...fact, playersWithTime: 0 },
		{
			...fact,
			otherLineupChanges: 1,
			playersWithTime: 1,
			playedSeconds: 0,
			restSeconds: 240,
			spreadSeconds: 0,
			goalkeeperSeconds: 0,
		},
		{
			...fact,
			playersWithTime: 1,
			playedSeconds: 1,
			restSeconds: 239,
			spreadSeconds: 30,
			goalkeeperSeconds: 0,
		},
		{
			...fact,
			playersWithTime: 1,
			playedSeconds: 1,
			restSeconds: 239,
			spreadSeconds: 0,
			goalkeeperSeconds: 0,
		},
		{ ...fact, playedSeconds: 0, restSeconds: 240, goalkeeperSeconds: 1 },
		{ ...abandon(0), spreadSeconds: 0 },
		{ ...abandon(0), playersWithTime: 1 },
		{
			...complete(),
			measuredSeconds: 2399,
			playedSeconds: 16793,
			restSeconds: 2399,
			goalkeeperSeconds: 2399,
			spreadSeconds: 2399,
		},
	])
		expect(() => encodeHandballHistory([r], scope)).toThrow();
	let state = start();
	const roster = [1, 2, 3, 4, 5, 6, 7, 8];
	for (const [i, rest] of roster.entries()) {
		const lineup = roster.filter((id) => id !== rest);
		state = apply(state, {
			type: "set-lineup",
			elapsedSeconds: i,
			lineup,
			goalkeeper: rest === 1 ? 2 : 1,
		});
	}
	const equalTimes = finalizeHandballMatch(
		apply(state, { type: "abandon", elapsedSeconds: 8 }),
		scope,
		matchId,
	);
	expect(equalTimes.spreadSeconds).toBe(0);
	expect(equalTimes.playersWithTime).toBe(8);
	expect(
		parseHandballHistory(encodeHandballHistory([equalTimes], scope), scope),
	).toEqual([equalTimes]);
});

it("does not execute accessors or accept mismatched envelope fields", () => {
	let accessed = false;
	const record = complete();
	const accessor = {
		...record,
		get playedSeconds() {
			accessed = true;
			return record.playedSeconds;
		},
	};
	expect(() => encodeHandballHistory([accessor], scope)).toThrow();
	expect(accessed).toBe(false);
	for (const input of [null, {}, [null], [[]], [3], [Object.create(record)]])
		expect(() => encodeHandballHistory(input, scope)).toThrow();
	for (const raw of [
		"null",
		"[]",
		'{"schemaVersion":2,"records":[]}',
		'{"schemaVersion":1,"records":{}}',
	])
		expect(() => parseHandballHistory(raw, scope)).toThrow();
});

it("round-trips the maximum bounded list and retains safe aggregate totals", () => {
	const record = complete();
	const maxCount = Math.floor(Number.MAX_SAFE_INTEGER / 1000);
	const records = Array.from({ length: 1000 }, (_, index) => ({
		...record,
		matchId: `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
		otherLineupChanges: maxCount,
		goalkeeperChanges: maxCount,
	}));
	const raw = encodeHandballHistory(records, scope);
	expect(raw.length).toBeLessThan(1024 * 1024);
	const parsed = parseHandballHistory(raw, scope);
	expect(parsed).toHaveLength(1000);
	expect(handballStatistics(parsed, scope).fullyMeasured?.measuredSeconds).toBe(
		2400000,
	);
});
