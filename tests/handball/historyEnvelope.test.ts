import { expect, it } from "vitest";
import { finalizeHandballMatch } from "../../src/sports/handball/handballStatistics.js";
import {
	emptyHandballHistoryEnvelope,
	parseHandballHistoryEnvelope,
	selectHandballHistory,
	updateHandballHistoryEnvelope as update,
} from "../../src/sports/handball/historyEnvelope.js";
import {
	applyHandballAction as apply,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";

const scope = {
	teamId: "00000000-0000-4000-8000-000000000001",
	seasonId: "00000000-0000-4000-8000-000000000002",
	profileId: "handball.hf-syd-u11-2026-27.v1",
} as const;
const matchId = "00000000-0000-4000-8000-000000000003";
const otherScope = {
	...scope,
	teamId: "00000000-0000-4000-8000-000000000004",
	seasonId: "00000000-0000-4000-8000-000000000005",
} as const;

function context(raw: string, value: typeof scope | typeof otherScope) {
	raw = update(raw, { kind: "create-team", teamId: value.teamId });
	raw = update(raw, {
		kind: "create-season",
		teamId: value.teamId,
		seasonId: value.seasonId,
	});
	return update(raw, { kind: "create-profile", scope: value });
}
function facts(value: typeof scope | typeof otherScope) {
	const session = apply(
		createHandballSession(
			[1, 2, 3, 4, 5, 6, 7, 8],
			[1, 2, 3, 4, 5, 6, 7],
			1,
			value.profileId,
		),
		{ type: "start-half", elapsedSeconds: 0 },
	);
	return finalizeHandballMatch(
		apply(session, { type: "abandon", elapsedSeconds: 30 }),
		value,
		matchId,
	);
}
const item = {
	playedOn: "2026-12-28",
	coverage: "incomplete",
	facts: facts(scope),
} as const;

it("preserves scoped dated observations and exact duplicate retries", () => {
	const empty = context(
		context(emptyHandballHistoryEnvelope(), scope),
		otherScope,
	);
	const raw = update(empty, { kind: "append", scope, record: item });
	expect(update(raw, { kind: "append", scope, record: item })).toBe(raw);
	expect(
		selectHandballHistory(raw, scope, { from: "2026-12-28", to: "2026-12-28" }),
	).toEqual([item]);
	expect(selectHandballHistory(raw, otherScope, { from: "", to: "" })).toEqual(
		[],
	);
	expect(
		selectHandballHistory(raw, scope, { from: "2026-12-29", to: "" }),
	).toEqual([]);
	expect(parseHandballHistoryEnvelope(raw).teams).toHaveLength(2);
	expect(raw).not.toContain('"players"');
	expect(raw).not.toContain('"events"');
});

it("rejects cross-scope and changed duplicate identity without changing prior bytes", () => {
	const raw = update(
		context(context(emptyHandballHistoryEnvelope(), scope), otherScope),
		{ kind: "append", scope, record: item },
	);
	expect(() =>
		update(raw, {
			kind: "append",
			scope: otherScope,
			record: { ...item, facts: facts(otherScope) },
		}),
	).toThrow("Conflicting");
	expect(() =>
		update(raw, {
			kind: "append",
			scope,
			record: { ...item, playedOn: "2026-12-29" },
		}),
	).toThrow("Conflicting");
	expect(selectHandballHistory(raw, scope, { from: "", to: "" })).toEqual([
		item,
	]);
});

it("rejects missing contexts, invalid dates, coverage and unknown schemas", () => {
	const raw = context(emptyHandballHistoryEnvelope(), scope);
	for (const record of [
		{ ...item, playedOn: "2026-02-30" },
		{ ...item, coverage: "assumed" },
		{ ...item, name: "synthetic" },
		{ ...item, coverage: "observed" },
	])
		expect(() => update(raw, { kind: "append", scope, record })).toThrow();
	expect(() =>
		update(raw, { kind: "append", scope: otherScope, record: item }),
	).toThrow();
	expect(() =>
		parseHandballHistoryEnvelope('{"schemaVersion":2,"teams":[]}'),
	).toThrow();
	expect(() => parseHandballHistoryEnvelope(`${raw} `)).toThrow();
	expect(() =>
		selectHandballHistory(raw, scope, { from: "2026-12-30", to: "2026-12-28" }),
	).toThrow();
});

it("deletes only an explicit requested match or scope", () => {
	const raw = update(
		context(context(emptyHandballHistoryEnvelope(), scope), otherScope),
		{ kind: "append", scope, record: item },
	);
	const removed = update(raw, { kind: "delete-match", scope, matchId });
	expect(selectHandballHistory(removed, scope, { from: "", to: "" })).toEqual(
		[],
	);
	const reduced = update(raw, {
		kind: "delete-team",
		teamId: otherScope.teamId,
	});
	expect(selectHandballHistory(reduced, scope, { from: "", to: "" })).toEqual([
		item,
	]);
	expect(parseHandballHistoryEnvelope(reduced).teams).toHaveLength(1);
});

it("enforces unique and bounded context nodes", () => {
	const raw = context(emptyHandballHistoryEnvelope(), scope);
	expect(() =>
		update(raw, { kind: "create-team", teamId: scope.teamId }),
	).toThrow();
	expect(() =>
		update(raw, {
			kind: "create-season",
			teamId: scope.teamId,
			seasonId: scope.seasonId,
		}),
	).toThrow();
	expect(() => update(raw, { kind: "create-profile", scope })).toThrow();
	expect(() =>
		update(raw, { kind: "create-team", teamId: "not-an-id" }),
	).toThrow();
	const teams = Array.from({ length: 65 }, (_, n) => ({
		teamId: `00000000-0000-4000-8000-${(n + 10).toString(16).padStart(12, "0")}`,
		number: n + 1,
		seasons: [],
	}));
	expect(() =>
		parseHandballHistoryEnvelope(JSON.stringify({ schemaVersion: 1, teams })),
	).toThrow();
	expect(() =>
		parseHandballHistoryEnvelope(" ".repeat(1024 * 1024 + 1)),
	).toThrow();
	expect(() => parseHandballHistoryEnvelope("{")).toThrow();
	expect(() => parseHandballHistoryEnvelope(null)).toThrow();
	expect(() => update(raw, { kind: "delete-match", scope, matchId })).toThrow();
	const deletedProfile = update(raw, { kind: "delete-profile", scope });
	const deletedSeason = update(deletedProfile, {
		kind: "delete-season",
		teamId: scope.teamId,
		seasonId: scope.seasonId,
	});
	expect(parseHandballHistoryEnvelope(deletedSeason).teams[0]?.seasons).toEqual(
		[],
	);
});
