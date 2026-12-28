import { expect, it } from "vitest";
import {
	emptyBasketballHistoryEnvelope,
	parseBasketballHistoryEnvelope,
	updateBasketballHistoryEnvelope,
} from "../../src/sports/basketball/historyEnvelope.js";
import {
	encodeBasketballHistory,
	parseBasketballHistory,
} from "../../src/sports/basketball/matchStatistics.js";

const id = (number: number) =>
	`00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
const teamId = id(1);
const seasonId = id(2);
const profileId = "basketball.easy-basket-orange-u11.v1";
const scope = { teamId, seasonId, profileId } as const;
const second = { teamId: id(3), seasonId: id(4), profileId } as const;
const third = {
	...scope,
	profileId: "basketball.easy-basket-purple-u12.v1",
} as const;
const record = {
	schemaVersion: 1,
	...scope,
	matchId: id(5),
	playedOn: "2026-12-27",
	status: "incomplete",
};
const empty = '{"schemaVersion":1,"teams":[]}';
type Command = Parameters<typeof updateBasketballHistoryEnvelope>[1];
function update(raw: string, ...commands: Command[]) {
	return commands.reduce(updateBasketballHistoryEnvelope, raw);
}
function addScope(raw: string, context: typeof scope | typeof second) {
	return update(
		raw,
		{ kind: "create-team", teamId: context.teamId },
		{
			kind: "create-season",
			teamId: context.teamId,
			seasonId: context.seasonId,
		},
		{ kind: "create-profile", scope: context },
	);
}
function populated() {
	return addScope(addScope(empty, scope), second);
}
function append(raw: string, match: unknown = record, target = scope) {
	return update(raw, { kind: "append", scope: target, record: match });
}

it("starts empty and creates independently scoped numbered teams, seasons and profiles explicitly", () => {
	expect(emptyBasketballHistoryEnvelope()).toBe(empty);
	const raw = update(
		populated(),
		{ kind: "create-season", teamId, seasonId: id(6) },
		{ kind: "create-profile", scope: third },
	);
	const result = parseBasketballHistoryEnvelope(raw);
	expect(result.teams.map((team) => [team.teamId, team.number])).toEqual([
		[teamId, 1],
		[second.teamId, 2],
	]);
	expect(
		result.teams[0]?.seasons.map((season) => [season.seasonId, season.number]),
	).toEqual([
		[seasonId, 1],
		[id(6), 2],
	]);
	expect(
		result.teams[0]?.seasons[0]?.profiles.map((profile) => profile.profileId),
	).toEqual([profileId, third.profileId]);
	expect(Object.isFrozen(result.teams)).toBe(true);
	expect(Object.isFrozen(result.teams[0]?.seasons[0]?.profiles[0])).toBe(true);
});

it("serializes the existing canonical scoped codec and handles incomplete facts separately", () => {
	const raw = append(populated());
	const parsed = parseBasketballHistoryEnvelope(raw);
	const scoped = parsed.teams[0]?.seasons[0]?.profiles[0];
	expect(scoped?.history).toBe(encodeBasketballHistory([record], scope));
	expect(parseBasketballHistory(scoped?.history, scope)).toEqual([record]);
	expect(parsed.teams[1]?.seasons[0]?.profiles[0]?.history).toBe(
		encodeBasketballHistory([], second),
	);
	expect(append(raw)).toBe(raw);
});

it("rejects differing duplicate match, duplicates across profiles/teams, and invalid scope/facts without changing the prior history", () => {
	const raw = append(
		update(populated(), { kind: "create-profile", scope: third }),
	);
	expect(() => append(raw, { ...record, playedOn: "2026-12-28" })).toThrow();
	expect(() => append(raw, { ...record, ...second }, second)).toThrow();
	expect(() =>
		update(raw, {
			kind: "append",
			scope: third,
			record: { ...record, ...third },
		}),
	).toThrow();
	expect(() => append(raw, { ...record, ...second })).toThrow();
	expect(() => append(raw, { ...record, name: "Not permitted" })).toThrow();
	expect(() => append(raw, { ...record, playedOn: "2026-02-31" })).toThrow();
	expect(() => append(empty)).toThrow();
	expect(
		parseBasketballHistoryEnvelope(raw).teams[0]?.seasons[0]?.profiles[0]
			?.history,
	).toBe(encodeBasketballHistory([record], scope));
});

it("requires explicit creation, rejects absent parents, repeated IDs, invalid ordinals/IDs/profile", () => {
	const raw = populated();
	const commands: Command[] = [
		{ kind: "create-team", teamId },
		{ kind: "create-team", teamId: seasonId },
		{ kind: "create-team", teamId: `${id(8)}\n` },
		{ kind: "create-season", teamId: id(10), seasonId: id(8) },
		{ kind: "create-season", teamId: second.teamId, seasonId },
		{ kind: "create-profile", scope },
		{ kind: "create-profile", scope: { ...scope, seasonId: id(8) } },
		{
			kind: "create-profile",
			scope: { ...scope, profileId: "invalid" } as unknown as typeof scope,
		},
	];
	for (const command of commands) expect(() => update(raw, command)).toThrow();
	expect(() =>
		update(raw, { kind: "unknown" } as unknown as Command),
	).toThrow();
});

it("deletes only the explicitly selected profile, season or team, with no silent missing-target success", () => {
	const raw = append(
		update(populated(), { kind: "create-profile", scope: third }),
	);
	const other = append(raw, { ...record, ...second, matchId: id(9) }, second);
	const withoutProfile = update(other, { kind: "delete-profile", scope });
	const result = parseBasketballHistoryEnvelope(withoutProfile);
	expect(
		result.teams[0]?.seasons[0]?.profiles.map((profile) => profile.profileId),
	).toEqual([third.profileId]);
	expect(result.teams[1]).toEqual(
		parseBasketballHistoryEnvelope(other).teams[1],
	);
	expect(() =>
		update(withoutProfile, { kind: "delete-profile", scope }),
	).toThrow();
	const withoutSeason = update(withoutProfile, {
		kind: "delete-season",
		teamId,
		seasonId,
	});
	expect(
		parseBasketballHistoryEnvelope(withoutSeason).teams[0]?.seasons,
	).toEqual([]);
	expect(() =>
		update(withoutSeason, { kind: "delete-season", teamId, seasonId }),
	).toThrow();
	const withoutTeam = update(withoutSeason, { kind: "delete-team", teamId });
	expect(parseBasketballHistoryEnvelope(withoutTeam).teams).toEqual([
		result.teams[1],
	]);
	expect(() => update(withoutTeam, { kind: "delete-team", teamId })).toThrow();
	expect(
		parseBasketballHistoryEnvelope(
			update(withoutTeam, { kind: "create-team", teamId: id(10) }),
		).teams[1]?.number,
	).toBe(3);
});

it("rejects malformed, oversized, noncanonical and extra fields at every nesting level", () => {
	const raw = append(populated());
	const parsed = JSON.parse(raw);
	for (const bad of [
		null,
		1,
		"{",
		` ${raw}`,
		`${raw}\n`,
		"x".repeat(1024 * 1024 + 1),
		JSON.stringify({ ...parsed, schemaVersion: 2 }),
		JSON.stringify({ ...parsed, name: "PII" }),
		'{"schemaVersion":1,"teams":null}',
		'{"schemaVersion":1,"schemaVersion":1,"teams":[]}',
	]) {
		expect(() => parseBasketballHistoryEnvelope(bad)).toThrow();
	}
	for (const mutate of [
		(value: typeof parsed) => {
			value.teams[0].name = "PII";
		},
		(value: typeof parsed) => {
			value.teams[0].number = 0;
		},
		(value: typeof parsed) => {
			value.teams[1].number = 1;
		},
		(value: typeof parsed) => {
			value.teams[0].teamId = "invalid";
		},
		(value: typeof parsed) => {
			value.teams[0].seasons = null;
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].name = "PII";
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].number = 1.5;
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].seasonId = value.teams[1].seasons[0].seasonId;
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].profiles = null;
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].profiles[0].name = "PII";
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].profiles.push(
				value.teams[0].seasons[0].profiles[0],
			);
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].profiles[0].history = "not json";
		},
		(value: typeof parsed) => {
			value.teams[0].seasons[0].profiles[0].history = encodeBasketballHistory(
				[record],
				scope,
			);
			value.teams[1].seasons[0].profiles[0].history = encodeBasketballHistory(
				[{ ...record, ...second }],
				second,
			);
		},
	]) {
		const value = JSON.parse(raw);
		mutate(value);
		expect(() =>
			parseBasketballHistoryEnvelope(JSON.stringify(value)),
		).toThrow();
	}
});

it("enforces aggregate metadata and record limits, without eviction or partial writes", () => {
	let raw = empty;
	for (let i = 1; i <= 64; i++)
		raw = update(raw, { kind: "create-team", teamId: id(i) });
	expect(parseBasketballHistoryEnvelope(raw).teams).toHaveLength(64);
	expect(() => update(raw, { kind: "create-team", teamId: id(65) })).toThrow();
	const parsed = JSON.parse(populated());
	parsed.teams[0].seasons[0].profiles[0].history = encodeBasketballHistory(
		Array.from({ length: 1000 }, (_, i) => ({
			...record,
			matchId: id(i + 100),
		})),
		scope,
	);
	raw = JSON.stringify(parsed);
	expect(parseBasketballHistoryEnvelope(raw).teams).toHaveLength(2);
	expect(() =>
		append(raw, { ...record, ...second, matchId: id(2000) }, second),
	).toThrow();
	expect(() => append(raw, { ...record, matchId: id(2000) })).toThrow();
	expect(append(raw, { ...record, matchId: id(100) })).toBe(raw);
});

it("does not coerce command identities or overflow display ordinals", () => {
	const raw = populated();
	const disguised = { toJSON: () => id(15) } as unknown as string;
	expect(() =>
		update(raw, { kind: "create-team", teamId: disguised }),
	).toThrow();
	expect(() =>
		update(raw, { kind: "create-season", teamId, seasonId: disguised }),
	).toThrow();
	const parsed = JSON.parse(raw);
	parsed.teams[0].number = Number.MAX_SAFE_INTEGER;
	parsed.teams[0].seasons[0].number = Number.MAX_SAFE_INTEGER;
	const full = JSON.stringify(parsed);
	expect(parseBasketballHistoryEnvelope(full).teams[0]?.number).toBe(
		Number.MAX_SAFE_INTEGER,
	);
	expect(() => update(full, { kind: "create-team", teamId: id(15) })).toThrow();
	expect(() =>
		update(full, { kind: "create-season", teamId, seasonId: id(16) }),
	).toThrow();
});

it("deletes only an explicitly chosen match within its scope", () => {
	const raw = append(append(populated()), { ...record, matchId: id(6) });
	const result = update(raw, {
		kind: "delete-match",
		scope,
		matchId: record.matchId,
	});
	const parsed = parseBasketballHistoryEnvelope(result);
	expect(
		parseBasketballHistory(
			parsed.teams[0]?.seasons[0]?.profiles[0]?.history,
			scope,
		),
	).toEqual([{ ...record, matchId: id(6) }]);
	expect(parsed.teams[1]).toEqual(parseBasketballHistoryEnvelope(raw).teams[1]);
	expect(() =>
		update(result, { kind: "delete-match", scope, matchId: record.matchId }),
	).toThrow();
	expect(() =>
		update(raw, {
			kind: "delete-match",
			scope: second,
			matchId: record.matchId,
		}),
	).toThrow();
});
