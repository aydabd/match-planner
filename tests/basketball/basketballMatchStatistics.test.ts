import { expect, it } from "vitest";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import {
	basketballMatchFacts,
	basketballStatistics,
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
const next = { ...identity, matchId: "00000000-0000-4000-8000-000000000004" };
const ready = createBasketballSession(
	[1, 2, 3, 4, 5],
	[1, 2, 3, 4],
	scope.profileId,
);
const active = act(ready, { type: "start-period" });
function finish(initial = ready, rotate = true) {
	let state = initial;
	for (let period = 1; period <= 8; period++) {
		state = act(state, { type: "start-period" });
		state = act(state, { type: "advance-clock", elapsedSeconds: period * 240 });
		state = act(state, { type: "end-period" });
		if (period === 4 && rotate)
			state = act(state, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	}
	return state;
}

it("captures immutable finalized team facts without player identifiers", () => {
	const facts = basketballMatchFacts(finish(), identity, "observed");
	expect(facts).toEqual({
		schemaVersion: 1,
		...identity,
		profileId: scope.profileId,
		status: "complete",
		elapsedSeconds: 1920,
		participation: { played: 5, roster: 5, spreadSeconds: 960 },
		substitutions: { matched: 1, deviation: 0, unassessed: 0 },
	});
	expect(Object.isFrozen(facts)).toBe(true);
	if (facts.status !== "complete") throw new Error("Expected completed match");
	expect(Object.isFrozen(facts.participation)).toBe(true);
	expect(Object.isFrozen(facts.substitutions)).toBe(true);
});

it("separates incomplete or unobserved recordings from measured totals", () => {
	const partial = basketballMatchFacts(
		act(active, { type: "advance-clock", elapsedSeconds: 120 }),
		identity,
		"observed",
	);
	const unobserved = basketballMatchFacts(finish(), next, "incomplete");
	expect(partial).toEqual({
		schemaVersion: 1,
		...identity,
		profileId: scope.profileId,
		status: "incomplete",
	});
	expect(unobserved.status).toBe("incomplete");
	expect(basketballStatistics([partial, unobserved], scope)).toEqual({
		completedMatches: 0,
		incompleteMatches: 2,
		measured: null,
	});
});

it("aggregates only exact team, season, profile, and completed facts", () => {
	const complete = basketballMatchFacts(finish(), identity, "observed");
	const incomplete = basketballMatchFacts(active, next, "observed");
	const unrelated = [
		{ ...complete, teamId: next.matchId },
		{ ...complete, seasonId: next.matchId },
		{ ...complete, profileId: "basketball.easy-basket-blue-u8-u9.v1" as const },
	];
	expect(
		basketballStatistics([complete, incomplete, ...unrelated], scope),
	).toEqual({
		completedMatches: 1,
		incompleteMatches: 1,
		measured: {
			matchSeconds: 1920,
			playedOpportunities: 5,
			selectedOpportunities: 5,
			maximumMatchSpreadSeconds: 960,
			substitutions: { matched: 1, deviation: 0, unassessed: 0 },
		},
	});
	const largerRoster = createBasketballSession(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4],
		scope.profileId,
	);
	const another = basketballMatchFacts(
		finish(largerRoster, false),
		next,
		"observed",
	);
	expect(
		basketballStatistics([complete, another], scope).measured,
	).toMatchObject({
		matchSeconds: 3840,
		playedOpportunities: 9,
		selectedOpportunities: 11,
		maximumMatchSpreadSeconds: 1920,
		substitutions: { matched: 1 },
	});
	expect(basketballStatistics([], scope)).toEqual({
		completedMatches: 0,
		incompleteMatches: 0,
		measured: null,
	});
});

it("rejects duplicate match IDs within the selected scope", () => {
	const completed = basketballMatchFacts(finish(), identity, "observed");
	expect(() => basketballStatistics([completed, completed], scope)).toThrow(
		/duplicate/i,
	);
});

it("refuses nonstarted sessions, invalid identities, dates, and unspecified coverage", () => {
	expect(() => basketballMatchFacts(ready, identity, "observed")).toThrow();
	for (const bad of [
		{ ...identity, matchId: "name" },
		{ ...identity, teamId: "" },
		{ ...identity, seasonId: "season" },
		{ ...identity, playedOn: "2026-02-31" },
		{ ...identity, playedOn: "2026" },
	])
		expect(() => basketballMatchFacts(active, bad, "observed")).toThrow();
	expect(() =>
		basketballMatchFacts(active, identity, undefined as never),
	).toThrow();
	expect(() => basketballStatistics([], { ...scope, teamId: "" })).toThrow();
});

it("refuses completed snapshots with missing measured duration", () => {
	const complete = finish();
	expect(() =>
		basketballMatchFacts(
			{ ...complete, elapsedSeconds: 0 },
			identity,
			"observed",
		),
	).toThrow(/invalid completed/i);
	expect(() =>
		basketballMatchFacts(
			{ ...complete, elapsedSeconds: 1919 },
			identity,
			"observed",
		),
	).toThrow(/invalid completed/i);
});

it.each([
	"00000000-0000-0000-0000-000000000000",
	"00000000-0000-5000-8000-000000000001",
	"00000000-0000-4000-7000-000000000001",
	"ABCDEF00-0000-4000-8000-000000000001",
	` ${identity.matchId}`,
	`${identity.matchId}\n`,
	"player-name",
	"",
	undefined as never,
])("rejects noncanonical opaque record and scope identity %j", (id) => {
	for (const bad of [
		{ ...identity, matchId: id },
		{ ...identity, teamId: id },
		{ ...identity, seasonId: id },
	]) {
		expect(() => basketballMatchFacts(active, bad, "observed")).toThrow(
			/invalid basketball record identity/i,
		);
	}
	for (const bad of [
		{ ...scope, teamId: id },
		{ ...scope, seasonId: id },
	]) {
		expect(() => basketballStatistics([], bad)).toThrow(
			/invalid basketball record identity/i,
		);
	}
});

it("accepts explicit canonical UUIDv4 identifiers in an empty scope", () => {
	const canonical = "abcdef00-1234-4abc-babc-abcdef000001";
	expect(
		basketballStatistics([], {
			...scope,
			teamId: canonical,
			seasonId: canonical,
		}).measured,
	).toBeNull();
	expect(
		basketballMatchFacts(
			active,
			{ ...identity, matchId: canonical },
			"observed",
		).matchId,
	).toBe(canonical);
});
