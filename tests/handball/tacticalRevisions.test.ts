import { expect, it } from "vitest";
import type { AttackPlan } from "../../src/sports/handball/attackingPlan.js";
import { handballReport } from "../../src/sports/handball/handballReport.js";
import {
	applyHandballAction,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";
import {
	appendHandballJournal,
	beginHandballJournal,
} from "../../src/sports/handball/recoveryJournal.js";
import { tacticalReport } from "../../src/sports/handball/tacticalMessages.js";
import {
	commitTacticalRevision,
	newTacticalHistory,
	readTacticalHistory,
	reverseTacticalRevision,
} from "../../src/sports/handball/tacticalRevisions.js";

const state = createHandballSession(
	[1, 2, 3, 4, 5, 6, 7, 8],
	[1, 2, 3, 4, 5, 6, 7],
	1,
	"handball.hf-syd-u11-2026-27.v1",
);
const plan: AttackPlan = { enabled: true, placements: { V6: 2, M6: 3 } };
const swapped: AttackPlan = { enabled: true, placements: { V6: 3, M6: 2 } };
const history = newTacticalHistory("complete");
const commit = (next = swapped) =>
	commitTacticalRevision(history, plan, state, 0, {
		base: plan,
		prior: 0,
		actionIndex: 0,
		next,
	});

it("records one planned revision without changing any actual match facts", () => {
	const priorSession = structuredClone(state);
	const result = commit();
	expect(result.kind).toBe("accepted");
	expect(result.history).toEqual({
		coverage: "complete",
		revisions: [
			{
				sequence: 1,
				prior: 0,
				actionIndex: 0,
				provenance: "planned",
				before: plan.placements,
				after: swapped.placements,
			},
		],
	});
	expect(result.plan).toEqual(swapped);
	expect(state).toEqual(priorSession);
	expect(history.revisions).toEqual([]);
	expect(plan.placements).toEqual({ V6: 2, M6: 3 });
});

it("does not count equivalent reordering, stale base or repeated commands", () => {
	expect(commit({ enabled: true, placements: { M6: 3, V6: 2 } }).kind).toBe(
		"unchanged",
	);
	const accepted = commit();
	const edit = { base: plan, prior: 0, actionIndex: 0, next: swapped };
	expect(
		commitTacticalRevision(accepted.history, accepted.plan, state, 0, edit)
			.kind,
	).toBe("rejected");
	expect(commitTacticalRevision(history, plan, state, 1, edit).kind).toBe(
		"rejected",
	);
	expect(commitTacticalRevision(history, swapped, state, 0, edit).kind).toBe(
		"rejected",
	);
});

it.each([{ V6: 1 }, { V6: 8 }, { V6: 9 }, { V6: 2, M6: 2 }, { unknown: 2 }])(
	"rejects invalid current placement %j",
	(placements) => {
		expect(commit({ enabled: true, placements }).kind).toBe("rejected");
	},
);

it("rejects disabled plans, pending recovery and finalization", () => {
	const edit = { base: plan, prior: 0, actionIndex: 0, next: swapped };
	expect(
		commitTacticalRevision(history, { ...plan, enabled: false }, state, 0, edit)
			.kind,
	).toBe("rejected");
	const live = applyHandballAction(state, {
		type: "start-half",
		elapsedSeconds: 0,
	});
	for (const blocked of [
		markHandballSessionRecovered(live),
		applyHandballAction(live, { type: "abandon", elapsedSeconds: 0 }),
	]) {
		expect(commitTacticalRevision(history, plan, blocked, 0, edit).kind).toBe(
			"rejected",
		);
	}
});

it("links an explicit compatible reversal and rejects incompatible current placement", () => {
	const accepted = commit();
	const reversed = reverseTacticalRevision(
		accepted.history,
		accepted.plan,
		state,
		0,
	);
	expect(reversed.kind).toBe("accepted");
	expect(reversed.plan).toEqual(plan);
	expect(
		reverseTacticalRevision(reversed.history, reversed.plan, state, 0).kind,
	).toBe("rejected");

	expect(reversed.history.revisions[1]).toMatchObject({
		sequence: 2,
		prior: 1,
		reversalOf: 1,
		before: swapped.placements,
		after: plan.placements,
	});
	expect(reverseTacticalRevision(accepted.history, plan, state, 0).kind).toBe(
		"rejected",
	);
});

it("rejects the 65th revision without truncation", () => {
	let result = commit();
	for (let i = 1; i < 64; i++)
		result = commitTacticalRevision(result.history, result.plan, state, 0, {
			base: result.plan,
			prior: i,
			actionIndex: 0,
			next: i % 2 === 1 ? plan : swapped,
		});
	expect(result.history.revisions).toHaveLength(64);
	const overflow = reverseTacticalRevision(
		result.history,
		result.plan,
		state,
		0,
	);
	expect(overflow.kind).toBe("full");
	expect(overflow.history).toBe(result.history);
	expect(overflow.plan).toBe(result.plan);
});

it("decodes earlier placements using roster membership rather than current lineup", () => {
	const accepted = commit();
	const reversed = reverseTacticalRevision(
		accepted.history,
		accepted.plan,
		state,
		0,
	);
	expect(
		readTacticalHistory(reversed.history, [1, 2, 3, 4, 5, 6, 7, 8], 0),
	).toEqual(reversed.history);
	expect(
		readTacticalHistory(reversed.history, [1, 3, 4, 5, 6, 7, 8], 0),
	).toBeUndefined();
	expect(
		readTacticalHistory(newTacticalHistory("unknown-prefix"), [1, 2, 3], 0),
	).toEqual({ coverage: "unknown-prefix", revisions: [] });
});

it("rejects corrupt links, unknown keys, duplicate slots, future anchors and semantic no-ops", () => {
	const record = commit().history.revisions[0];
	if (!record) throw new Error("Missing record");
	for (const invalid of [
		{ ...record, sequence: 2 },
		{ ...record, prior: 1 },
		{ ...record, reversalOf: 9 },
		{ ...record, actionIndex: 1 },
		{ ...record, provenance: "observed" },
		{ ...record, name: "untrusted" },
		{ ...record, after: { V6: 2, M6: 2 } },
		{ ...record, after: record.before },
	]) {
		expect(
			readTacticalHistory(
				{ coverage: "complete", revisions: [invalid] },
				[1, 2, 3, 4, 5, 6, 7, 8],
				0,
			),
		).toBeUndefined();
	}
});

it("retains the exact observed journal, measured time and participation report during a live plan edit", () => {
	const started = { type: "start-half", elapsedSeconds: 0 } as const;
	const advanced = { type: "advance-clock", elapsedSeconds: 30 } as const;
	const live = applyHandballAction(
		applyHandballAction(state, started),
		advanced,
	);
	const journal = appendHandballJournal(
		appendHandballJournal(beginHandballJournal(state), started),
		advanced,
	);
	const before = structuredClone({
		live,
		journal,
		report: handballReport(live),
	});
	const result = commitTacticalRevision(
		history,
		plan,
		live,
		journal.actions.length,
		{
			base: plan,
			prior: 0,
			actionIndex: journal.actions.length,
			next: swapped,
		},
	);
	expect(result.kind).toBe("accepted");
	expect(result.history.revisions[0]?.actionIndex).toBe(2);
	expect({ live, journal, report: handballReport(live) }).toEqual(before);
	expect(live.measuredSeconds).toBe(30);
});

it("projects accepted plans and corrections separately, with explicit audit uncertainty", () => {
	const accepted = commit();
	const reversed = reverseTacticalRevision(
		accepted.history,
		accepted.plan,
		state,
		0,
	);
	const report = tacticalReport(reversed.history, (id) => `Spelare ${id}`);
	expect(report.count).toBe("2");
	expect(report.revisions).toEqual([
		"Ändring 1: V6: Spelare 2, M6: Spelare 3 → V6: Spelare 3, M6: Spelare 2",
		"Ändring 2: V6: Spelare 3, M6: Spelare 2 → V6: Spelare 2, M6: Spelare 3 · Korrigerar ändring 1",
	]);
	expect(
		tacticalReport(newTacticalHistory("unknown-prefix"), String),
	).toMatchObject({
		count: "0",
		coverage:
			"Tidigare planändringar är okända. Endast nya registrerade ändringar visas.",
	});
	expect(tacticalReport(undefined, String)).toMatchObject({
		count: "—",
		revisions: [],
	});
});

it("rejects malformed or oversized history and a fabricated reversal after a valid record", () => {
	const first = commit().history.revisions[0];
	if (!first) throw new Error("Missing first revision");
	const read = (candidate: unknown) =>
		readTacticalHistory(candidate, [1, 2, 3, 4, 5, 6, 7, 8], 2);
	for (const candidate of [
		null,
		[],
		{ coverage: "unknown", revisions: [] },
		{ coverage: "complete", revisions: Array(65).fill(first) },
		{ coverage: "complete", revisions: [first, null] },
		{
			coverage: "complete",
			revisions: [first, { ...first, sequence: 2, prior: 1, reversalOf: 1 }],
		},
		{
			coverage: "complete",
			revisions: [
				{ ...first, actionIndex: 2 },
				{ ...first, sequence: 2, prior: 1, actionIndex: 1 },
			],
		},
	])
		expect(read(candidate)).toBeUndefined();
	expect(readTacticalHistory(history, [1, 2, 3], -1)).toBeUndefined();
});

it("accepts legacy revisions before a plan anchor but never a return to planning after observed tactical history", () => {
	const first = commit().history.revisions[0];
	if (!first) throw new Error("Missing first revision");
	const planned = {
		...first,
		sequence: 2,
		prior: 1,
		actionIndex: 1,
		planSequence: 1,
	};
	const later = { ...first, sequence: 3, prior: 2, actionIndex: 2 };
	const invalid = {
		...first,
		sequence: 4,
		prior: 3,
		actionIndex: 2,
		planSequence: 2,
	};
	const eligible = [1, 2, 3, 4, 5, 6, 7, 8];
	const read = (revisions: readonly unknown[]) =>
		readTacticalHistory(
			{ coverage: "complete", revisions },
			eligible,
			2,
			() => eligible,
		);
	expect(read([first, planned])?.revisions).toHaveLength(2);
	expect(read([first, planned, later])?.revisions).toHaveLength(3);
	expect(read([first, planned, later, invalid])).toBeUndefined();
	expect(read([first, planned, { ...later, actionIndex: 1 }])).toBeUndefined();
});
