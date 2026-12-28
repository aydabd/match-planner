import { expect, it } from "vitest";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import {
	basketballMatchFacts,
	basketballStatistics,
	encodeBasketballHistory,
	parseBasketballHistory,
} from "../../src/sports/basketball/matchStatistics.js";

const scope = {
	teamId: "00000000-0000-4000-8000-000000000001",
	seasonId: "00000000-0000-4000-8000-000000000002",
	profileId: "basketball.easy-basket-orange-u11.v1",
} as const;
const identity = {
	teamId: scope.teamId,
	seasonId: scope.seasonId,
	matchId: "00000000-0000-4000-8000-000000000003",
	playedOn: "2026-12-27",
};
const active = act(
	createBasketballSession([1, 2, 3, 4], [1, 2, 3, 4], scope.profileId),
	{ type: "start-period" },
);
function completed(extra = false, rotate = false) {
	let state = extra
		? act(
				createBasketballSession([1, 2, 3, 4, 5], [1, 2, 3, 4], scope.profileId),
				{ type: "start-period" },
			)
		: active;
	for (let period = 1; period <= 8; period++) {
		if (period > 1) state = act(state, { type: "start-period" });
		state = act(state, { type: "advance-clock", elapsedSeconds: period * 240 });
		state = act(state, { type: "end-period" });
		if (period === 4 && rotate)
			state = act(state, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	}
	return basketballMatchFacts(state, identity, "observed");
}
const incomplete = basketballMatchFacts(
	active,
	{ ...identity, matchId: "00000000-0000-4000-8000-000000000004" },
	"incomplete",
);
const envelope = (records: unknown[]) =>
	JSON.stringify({ schemaVersion: 1, records });

it("round-trips explicit scoped team facts with incomplete metadata only", () => {
	const facts = [completed(), incomplete];
	const data = encodeBasketballHistory(facts, scope);
	expect(data).toBe(envelope(facts));
	const restored = parseBasketballHistory(data, scope);
	expect(restored).toEqual(facts);
	expect(Object.isFrozen(restored)).toBe(true);
	expect(Object.isFrozen(restored[0])).toBe(true);
	expect(basketballStatistics(restored, scope)).toEqual({
		completedMatches: 1,
		incompleteMatches: 1,
		measured: {
			matchSeconds: 1920,
			playedOpportunities: 4,
			selectedOpportunities: 4,
			maximumMatchSpreadSeconds: 0,
			substitutions: { matched: 0, deviation: 0, unassessed: 0 },
		},
	});
	expect(
		parseBasketballHistory(encodeBasketballHistory([], scope), scope),
	).toEqual([]);
});

it("rejects malformed, oversized and noncanonical history without fallback", () => {
	for (const bad of [
		undefined,
		null,
		"{",
		"",
		"[]",
		` ${envelope([])}`,
		'{"schemaVersion":1,"schemaVersion":1,"records":[]}',
		'{"schemaVersion":2,"records":[]}',
		'{"schemaVersion":1,"records":[],"names":[]}',
		" ".repeat(1024 * 1024 + 1),
	]) {
		expect(() => parseBasketballHistory(bad, scope)).toThrow();
	}
	expect(() =>
		parseBasketballHistory(envelope(Array(1001).fill(incomplete)), scope),
	).toThrow();
	expect(() =>
		encodeBasketballHistory(Array(1001).fill(incomplete), scope),
	).toThrow();
	expect(() =>
		parseBasketballHistory(envelope([]), { ...scope, teamId: "" }),
	).toThrow();
	expect(() =>
		encodeBasketballHistory([], { ...scope, profileId: "unknown" as never }),
	).toThrow();
});

it("rejects duplicate or mixed scope instead of overwriting or filtering", () => {
	for (const records of [
		[incomplete, incomplete],
		[completed(), { ...incomplete, matchId: identity.matchId }],
		[{ ...incomplete, teamId: incomplete.matchId }],
		[{ ...incomplete, seasonId: identity.matchId }],
		[{ ...incomplete, profileId: "basketball.easy-basket-blue-u8-u9.v1" }],
	]) {
		expect(() => parseBasketballHistory(envelope(records), scope)).toThrow();
		expect(() => encodeBasketballHistory(records, scope)).toThrow();
	}
});

it("rejects invalid facts, names, partial totals and impossible complete summaries", () => {
	const fact = completed();
	for (const candidate of [
		null,
		[],
		{ ...incomplete, schemaVersion: 2 },
		{ ...incomplete, matchId: "invalid" },
		{ ...incomplete, playedOn: ["2026-12-27"] },
		{ ...incomplete, playedOn: "2026-02-31" },
		{ ...incomplete, status: "active" },
		{ ...incomplete, players: [] },
		{ ...incomplete, elapsedSeconds: 120 },
		{ ...fact, elapsedSeconds: 1919 },
		{ ...fact, participation: null },
		{ ...fact, participation: { played: 3, roster: 4, spreadSeconds: 0 } },
		{ ...fact, participation: { played: 5, roster: 4, spreadSeconds: 0 } },
		{ ...fact, participation: { played: 4, roster: 4, spreadSeconds: 1 } },
		{ ...fact, participation: { played: 4, roster: 5, spreadSeconds: 0 } },
		{ ...fact, participation: { played: 4, roster: 5, spreadSeconds: 1919 } },
		{
			...fact,
			participation: { played: 7681, roster: 7681, spreadSeconds: 0 },
		},
		{
			...fact,
			participation: { played: 7680, roster: 7680, spreadSeconds: 1 },
		},
		{ ...fact, participation: { played: 5, roster: 5, spreadSeconds: 1920 } },
		{ ...fact, participation: { played: 4, roster: 5, spreadSeconds: 1921 } },
		{ ...fact, participation: { played: 4, roster: 5, spreadSeconds: -1 } },
		{ ...fact, participation: { played: 4, roster: 5, spreadSeconds: 1.1 } },
		{
			...fact,
			participation: { played: 4, roster: 5, spreadSeconds: 10, extra: "name" },
		},
		{
			...fact,
			substitutions: { matched: 0, deviation: 0, unassessed: 0, name: "name" },
		},
		{ ...fact, substitutions: { matched: -1, deviation: 0, unassessed: 0 } },
		{
			...fact,
			substitutions: {
				matched: Number.MAX_SAFE_INTEGER,
				deviation: 0,
				unassessed: 0,
			},
		},
	]) {
		expect(() =>
			parseBasketballHistory(envelope([candidate]), scope),
		).toThrow();
		expect(() => encodeBasketballHistory([candidate], scope)).toThrow();
	}
});

it("accepts the full bounded record list with canonical ASCII output", () => {
	const records = Array.from({ length: 1000 }, (_, i) => ({
		...completed(),
		matchId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
		substitutions: {
			matched: Math.floor(Number.MAX_SAFE_INTEGER / 1000),
			deviation: 0,
			unassessed: 0,
		},
	}));
	const raw = encodeBasketballHistory(records, scope);
	expect(raw.length).toBeLessThan(1024 * 1024);
	expect(parseBasketballHistory(raw, scope)).toEqual(records);
});

it("preserves valid uneven participation, including a player without playing time", () => {
	for (const [rotate, expected] of [
		[false, { played: 4, roster: 5, spreadSeconds: 1920 }],
		[true, { played: 5, roster: 5, spreadSeconds: 960 }],
	] as const) {
		const encoded = encodeBasketballHistory([completed(true, rotate)], scope);
		expect(parseBasketballHistory(encoded, scope)[0]).toMatchObject({
			status: "complete",
			participation: expected,
		});
	}
});

it.each([
	{ played: 7, roster: 7, spreadSeconds: 0 },
	{ played: 7680, roster: 7681, spreadSeconds: 2 },
	{ played: 7680, roster: 7681, spreadSeconds: 1920 },
	{ played: 1, roster: 1, spreadSeconds: 0 },
])("rejects impossible integer playing-time totals %j", (participation) => {
	const fact = { ...completed(), participation };
	expect(() => parseBasketballHistory(envelope([fact]), scope)).toThrow();
	expect(() => encodeBasketballHistory([fact], scope)).toThrow();
});

it.each([
	{ played: 4, roster: 4, spreadSeconds: 0 },
	{ played: 7, roster: 7, spreadSeconds: 1 },
	{ played: 5, roster: 5, spreadSeconds: 1919 },
	{ played: 7680, roster: 7680, spreadSeconds: 0 },
	{ played: 7679, roster: 7680, spreadSeconds: 2 },
	{ played: 4, roster: 5, spreadSeconds: 1920 },
])("accepts feasible integer playing-time boundaries %j", (participation) => {
	const fact = { ...completed(), participation };
	expect(
		parseBasketballHistory(encodeBasketballHistory([fact], scope), scope),
	).toEqual([fact]);
});
