import { expect, it } from "vitest";
import {
	applyBasketballAction,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import { BASKETBALL_PROFILES } from "../../src/sports/basketball/policy.js";
import {
	enableSchematicPlan,
	reconcileSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";
import {
	commitTacticalDraft,
	emptyTacticalHistory,
	readTacticalHistory,
	reverseTacticalRevision,
} from "../../src/sports/basketball/tacticalHistory.js";
import { tacticalMessages } from "../../src/sports/basketball/tacticalMessages.js";

function fixture() {
	const session = createBasketballSession(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4],
		"basketball.easy-basket-orange-u11.v1",
	);
	const plan = enableSchematicPlan(session.lineup);
	const history = emptyTacticalHistory("complete");
	const draft = [
		{ player: 1, spot: "upper-left" },
		{ player: 2, spot: "lower-right" },
	];
	return { session, plan, history, draft };
}

it("records only distinct accepted tactical decisions, links a compatible reversal and preserves actual facts", () => {
	const { session, plan, history, draft } = fixture();
	const actual = JSON.stringify(session);
	const accepted = commitTacticalDraft(history, plan, plan, draft, session);
	expect(accepted.history.revisions).toMatchObject([
		{
			sequence: 1,
			prior: 0,
			provenance: "planned",
			period: 0,
			phase: "ready",
			elapsedSeconds: 0,
			before: [],
			after: draft,
		},
	]);
	expect(
		commitTacticalDraft(
			accepted.history,
			accepted.plan,
			accepted.plan,
			[...draft].reverse(),
			session,
		).history,
	).toBe(accepted.history);
	expect(() =>
		commitTacticalDraft(accepted.history, accepted.plan, plan, draft, session),
	).toThrow();
	const reversed = reverseTacticalRevision(
		accepted.history,
		accepted.plan,
		session,
	);
	expect(reversed.history.revisions).toMatchObject([
		{ sequence: 1 },
		{ sequence: 2, prior: 1, reversal: 1, after: [] },
	]);
	expect(reversed.plan).toEqual(plan);
	expect(readTacticalHistory(reversed.history, session)).toEqual(
		reversed.history,
	);
	expect(JSON.stringify(session)).toBe(actual);
});

it("rejects invalid lineup, malformed placements, incompatible reversals and bounded overflow", () => {
	const { session, plan, history, draft } = fixture();
	expect(() =>
		commitTacticalDraft(
			history,
			plan,
			plan,
			[{ player: 6, spot: "upper-left" }],
			session,
		),
	).toThrow();
	expect(() =>
		commitTacticalDraft(
			history,
			plan,
			plan,
			[...draft, { player: 1, spot: "upper-left" }],
			session,
		),
	).toThrow();
	let accepted = commitTacticalDraft(history, plan, plan, draft, session);
	const changed = applyBasketballAction(session, {
		type: "set-lineup",
		lineup: [1, 2, 5, 6],
	});
	const reconciled = reconcileSchematicPlan(accepted.plan, changed.lineup);
	expect(accepted.history.revisions).toHaveLength(1);
	expect(() =>
		reverseTacticalRevision(accepted.history, reconciled, changed),
	).toThrow();
	for (let i = 1; i < 64; i++)
		accepted = reverseTacticalRevision(
			accepted.history,
			accepted.plan,
			session,
		);
	expect(accepted.history.revisions).toHaveLength(64);
	expect(() =>
		reverseTacticalRevision(accepted.history, accepted.plan, session),
	).toThrow();
	expect(
		readTacticalHistory(
			{
				...accepted.history,
				revisions: [
					...accepted.history.revisions,
					accepted.history.revisions[0],
				],
			},
			session,
		),
	).toBeUndefined();
});

it("validates stored revision identity, scope, placement fields, time and correction links independently of actual reconciliation", () => {
	const { session, plan, history, draft } = fixture();
	const accepted = commitTacticalDraft(history, plan, plan, draft, session);
	const reversed = reverseTacticalRevision(
		accepted.history,
		accepted.plan,
		session,
	);
	const first = reversed.history.revisions[0];
	const second = reversed.history.revisions[1];
	if (!first || !second) throw new Error("Missing test revisions");
	for (const bad of [
		{ ...first, prior: 1 },
		{ ...first, period: 1, phase: "active-period" },
		{ ...first, elapsedSeconds: 1 },
		{ ...first, actor: "invented" },
		{ ...first, provenance: "observed" },
		{ ...first, lineup: [1, 2, 3, 20] },
		{ ...first, after: [{ player: 1, spot: "upper-right", name: "fiction" }] },
		{ ...first, after: first.before },
	])
		expect(
			readTacticalHistory(
				{ ...reversed.history, revisions: [bad, second] },
				session,
			),
		).toBeUndefined();
	expect(
		readTacticalHistory(
			{ ...reversed.history, revisions: [first, { ...second, reversal: 2 }] },
			session,
		),
	).toBeUndefined();
	const changed = applyBasketballAction(session, {
		type: "set-lineup",
		lineup: [1, 2, 5, 6],
	});
	expect(readTacticalHistory(reversed.history, changed)).toEqual(
		reversed.history,
	);
});

it("rejects edits after match finalization and pause history before the actual boundary", () => {
	const { session, plan, history, draft } = fixture();
	const active = applyBasketballAction(session, { type: "start-period" });
	const boundary = applyBasketballAction(active, {
		type: "advance-clock",
		elapsedSeconds: 240,
	});
	const paused = applyBasketballAction(boundary, { type: "end-period" });
	const accepted = commitTacticalDraft(history, plan, plan, draft, paused);
	expect(readTacticalHistory(accepted.history, boundary)).toBeUndefined();
	expect(readTacticalHistory(accepted.history, paused)).toEqual(
		accepted.history,
	);
	let completed = paused;
	for (let period = 2; period <= 8; period++) {
		completed = applyBasketballAction(completed, { type: "start-period" });
		completed = applyBasketballAction(completed, {
			type: "advance-clock",
			elapsedSeconds: period * 240,
		});
		completed = applyBasketballAction(completed, { type: "end-period" });
	}
	expect(completed.phase).toBe("complete");
	expect(() =>
		commitTacticalDraft(
			accepted.history,
			accepted.plan,
			accepted.plan,
			[],
			completed,
		),
	).toThrow();
	expect(() =>
		reverseTacticalRevision(accepted.history, accepted.plan, completed),
	).toThrow();
	expect(readTacticalHistory(accepted.history, completed)).toEqual(
		accepted.history,
	);
});

it("each explicit Easy profile accepts and renders local planned revisions without measured positions", () => {
	for (const profile of BASKETBALL_PROFILES) {
		const roster = [1, 2, 3, 4, 5];
		const session = createBasketballSession(
			roster,
			roster.slice(0, profile.onCourt),
			profile.id,
		);
		const plan = enableSchematicPlan(session.lineup);
		const history = emptyTacticalHistory("complete");
		const accepted = commitTacticalDraft(
			history,
			plan,
			plan,
			[{ player: 1, spot: "upper-left" }],
			session,
		);
		const reversed = reverseTacticalRevision(
			accepted.history,
			accepted.plan,
			session,
		);
		const first = reversed.history.revisions[0];
		const second = reversed.history.revisions[1];
		if (!first || !second) throw new Error("Missing revisions");
		expect(tacticalMessages.revision(first)).toContain(
			"Före: Inga placeringar · Efter: Spelare 1: Vänster hörn",
		);
		expect(tacticalMessages.revision(second)).toContain("Återför ändring 1");
		expect(
			tacticalMessages.withCount(
				tacticalMessages.complete,
				reversed.history.revisions.length,
			),
		).toContain("Antal bekräftade ändringar: 2.");
		expect(readTacticalHistory(reversed.history, session)).toEqual(
			reversed.history,
		);
		expect(session.players.every((player) => player.playedSeconds === 0)).toBe(
			true,
		);
	}
});
