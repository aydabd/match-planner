import { expect, it } from "vitest";
import { createEasyBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	applyBasketballAction,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import {
	BASKETBALL_PROFILES,
	STANDARD_BASKETBALL_PROFILES,
	type StandardBasketballProfileId,
} from "../../src/sports/basketball/policy.js";
import {
	enableSchematicPlan,
	reconcileSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";
import {
	applyStandardBasketballJournalAction,
	beginStandardBasketballJournal,
	encodeStandardBasketballJournal,
	type StandardBasketballRecording,
} from "../../src/sports/basketball/standardRecoveryJournal.js";
import * as senior from "../../src/sports/basketball/tacticalHistory.js";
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

const seniorRoster = [1, 2, 3, 4, 5, 6, 7];
const seniorLineup = [1, 2, 3, 4, 5];
const seniorDraft = [
	{ player: 1, spot: "upper-left" },
	{ player: 2, spot: "lower-right" },
];

function seniorFixture(
	profile: StandardBasketballProfileId = STANDARD_BASKETBALL_PROFILES[0].id,
) {
	const recording = beginStandardBasketballJournal(
		seniorRoster,
		seniorLineup,
		profile,
	);
	const plan = enableSchematicPlan(recording.session.lineup);
	const history = senior.emptySeniorTacticalHistory("complete", recording);
	return { recording, plan, history };
}

it("records explicit ready plans for both senior profiles, without altering authoritative journal bytes", () => {
	expect(typeof senior.emptySeniorTacticalHistory).toBe("function");
	for (const profile of STANDARD_BASKETBALL_PROFILES) {
		const { recording, plan, history } = seniorFixture(profile.id);
		const actual = encodeStandardBasketballJournal(recording);
		const accepted = senior.commitSeniorTacticalDraft(
			history,
			plan,
			plan,
			seniorDraft,
			recording,
			false,
			history.generation,
		);
		expect(accepted.history).toMatchObject({
			profileId: profile.id,
			generation: 0,
			revisions: [
				{
					sequence: 1,
					prior: 0,
					provenance: "planned",
					period: 0,
					phase: "ready",
					transitionCount: 0,
					generation: 0,
					observedElapsedTicks: null,
					clock: "unknown",
					before: [],
					after: seniorDraft,
				},
			],
		});
		expect(
			senior.commitSeniorTacticalDraft(
				accepted.history,
				accepted.plan,
				accepted.plan,
				[...seniorDraft].reverse(),
				recording,
				false,
				accepted.history.generation,
			).history,
		).toBe(accepted.history);
		expect(() =>
			senior.commitSeniorTacticalDraft(
				accepted.history,
				accepted.plan,
				plan,
				seniorDraft,
				recording,
				false,
				accepted.history.generation,
			),
		).toThrow();
		const reversed = senior.reverseSeniorTacticalRevision(
			accepted.history,
			accepted.plan,
			recording,
			false,
		);
		expect(reversed.history.revisions).toMatchObject([
			{ sequence: 1 },
			{ sequence: 2, prior: 1, reversal: 1, after: [] },
		]);
		expect(
			senior.readSeniorTacticalHistory(reversed.history, recording),
		).toEqual(reversed.history);
		expect(encodeStandardBasketballJournal(recording)).toBe(actual);
	}
});

it("renders senior planned decisions, precise observed time and reversals in Swedish without inventing match facts", () => {
	const f = seniorFixture();
	let recording = f.recording;
	let accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		recording,
		false,
		f.history.generation,
	);
	recording = applyStandardBasketballJournalAction(recording, {
		type: "start-period",
	});
	recording = applyStandardBasketballJournalAction(recording, {
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	recording = applyStandardBasketballJournalAction(recording, {
		type: "observe-clock",
		elapsedTicks: 123,
		clock: "stopped",
		coverage: "confirmed-lineup",
	});
	accepted = senior.reverseSeniorTacticalRevision(
		accepted.history,
		accepted.plan,
		recording,
		false,
	);
	recording = applyStandardBasketballJournalAction(recording, {
		type: "observe-clock",
		elapsedTicks: 6000,
		clock: "stopped",
		coverage: "unknown",
	});
	recording = applyStandardBasketballJournalAction(recording, {
		type: "end-period",
	});
	const actual = encodeStandardBasketballJournal(recording);
	accepted = senior.commitSeniorTacticalDraft(
		accepted.history,
		accepted.plan,
		accepted.plan,
		seniorDraft,
		recording,
		false,
		accepted.history.generation,
	);
	expect(
		accepted.history.revisions.map(tacticalMessages.seniorRevision),
	).toEqual([
		"Ändring 1 · Period 0 · Före start · Ej observerad · Före: Inga placeringar · Efter: Spelare 1: Vänster hörn; Spelare 2: Höger yta",
		"Ändring 2 · Period 1 · Under period · registrerad tid 00:12.3 · Återför ändring 1 · Före: Spelare 1: Vänster hörn; Spelare 2: Höger yta · Efter: Inga placeringar",
		"Ändring 3 · Period 1 · Periodpaus · registrerad tid 10:00 · Före: Inga placeringar · Efter: Spelare 1: Vänster hörn; Spelare 2: Höger yta",
	]);
	expect(encodeStandardBasketballJournal(recording)).toBe(actual);
});

it("anchors official ticks even when clock state is unknown, unobserved null, sparse lineups and backwards reopened periods", () => {
	const f = seniorFixture();
	let recording = applyStandardBasketballJournalAction(f.recording, {
		type: "start-period",
	});
	let accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		recording,
		false,
		f.history.generation,
	);
	recording = applyStandardBasketballJournalAction(recording, {
		type: "observe-clock",
		elapsedTicks: 500,
		clock: "unknown",
		coverage: "unknown",
	});
	accepted = senior.reverseSeniorTacticalRevision(
		accepted.history,
		accepted.plan,
		recording,
		false,
	);
	const beforeLineup = recording;
	recording = applyStandardBasketballJournalAction(recording, {
		type: "record-lineup",
		lineup: [1, 2, 3],
		at: null,
		opportunity: "unknown",
	});
	const updated = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		beforeLineup,
		recording,
	);
	if (!updated) throw new Error("Missing valid history");
	const sparse = reconcileSchematicPlan(
		accepted.plan,
		recording.session.lineup,
	);
	accepted = senior.commitSeniorTacticalDraft(
		updated,
		sparse,
		sparse,
		seniorDraft,
		recording,
		false,
		updated.generation,
	);
	recording = applyStandardBasketballJournalAction(recording, {
		type: "observe-clock",
		elapsedTicks: 6000,
		clock: "stopped",
		coverage: "unknown",
	});
	recording = applyStandardBasketballJournalAction(recording, {
		type: "end-period",
	});
	accepted = senior.reverseSeniorTacticalRevision(
		accepted.history,
		accepted.plan,
		recording,
		false,
	);
	recording = applyStandardBasketballJournalAction(recording, {
		type: "correct-clock",
		elapsedTicks: 5999,
		clock: "stopped",
	});
	accepted = senior.commitSeniorTacticalDraft(
		accepted.history,
		accepted.plan,
		accepted.plan,
		seniorDraft,
		recording,
		false,
		accepted.history.generation,
	);
	const actual = encodeStandardBasketballJournal(recording);
	expect(accepted.history.revisions).toMatchObject([
		{
			phase: "active",
			transitionCount: 1,
			observedElapsedTicks: null,
			clock: "unknown",
		},
		{
			phase: "active",
			transitionCount: 2,
			observedElapsedTicks: 500,
			clock: "unknown",
		},
		{
			phase: "active",
			transitionCount: 3,
			generation: 1,
			observedElapsedTicks: null,
			lineup: [1, 2, 3],
		},
		{ phase: "interval", transitionCount: 5, observedElapsedTicks: 6000 },
		{ phase: "active", transitionCount: 6, observedElapsedTicks: 5999 },
	]);
	expect(senior.readSeniorTacticalHistory(accepted.history, recording)).toEqual(
		accepted.history,
	);
	expect(encodeStandardBasketballJournal(recording)).toBe(actual);
	const last =
		accepted.history.revisions[accepted.history.revisions.length - 1];
	if (!last) throw new Error("Missing revision");
	for (const bad of [
		{ ...last, transitionCount: 5 },
		{ ...last, phase: "interval" },
		{ ...last, observedElapsedTicks: 6000 },
		{ ...last, clock: "unknown" },
		{ ...last, lineup: [1, 2, 3, 4, 5] },
		{ ...last, generation: 2 },
		{ ...last, estimated: true },
		{ ...last, provenance: "observed" },
		{ ...last, before: last.after },
	])
		expect(
			senior.readSeniorTacticalHistory(
				{
					...accepted.history,
					revisions: [...accepted.history.revisions.slice(0, -1), bad],
				},
				recording,
			),
		).toBeUndefined();
	expect(
		senior.readSeniorTacticalHistory(
			{ ...accepted.history, profileId: STANDARD_BASKETBALL_PROFILES[1].id },
			recording,
		),
	).toBeUndefined();
	expect(
		senior.readSeniorTacticalHistory(accepted.history, {
			...recording,
			session: { ...recording.session, periodElapsedTicks: 5998 },
		}),
	).toBeUndefined();
});

it("ready membership changes invalidate reversal even if original group returns, but order-only changes do not", () => {
	const f = seniorFixture();
	const accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		f.recording,
		false,
		f.history.generation,
	);
	const ordered = beginStandardBasketballJournal(
		seniorRoster,
		[...seniorLineup].reverse(),
		f.recording.session.profileId,
	);
	expect(
		senior.advanceSeniorTacticalGeneration(
			accepted.history,
			f.recording,
			ordered,
		),
	).toBe(accepted.history);
	const changed = beginStandardBasketballJournal(
		seniorRoster,
		[1, 2, 3, 4, 6],
		f.recording.session.profileId,
	);
	const first = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		ordered,
		changed,
	);
	const returned = beginStandardBasketballJournal(
		seniorRoster,
		seniorLineup,
		f.recording.session.profileId,
	);
	const second = senior.advanceSeniorTacticalGeneration(
		first,
		changed,
		returned,
	);
	if (!second) throw new Error("Missing valid history");
	expect(second.generation).toBe(2);
	expect(
		senior.reversibleSeniorTacticalRevision(
			second,
			accepted.plan,
			returned,
			false,
		),
	).toBeUndefined();
	expect(() =>
		senior.reverseSeniorTacticalRevision(
			second,
			accepted.plan,
			returned,
			false,
		),
	).toThrow();
	const next = senior.commitSeniorTacticalDraft(
		second,
		accepted.plan,
		accepted.plan,
		[],
		returned,
		false,
		second.generation,
	);
	const reversed = senior.reverseSeniorTacticalRevision(
		next.history,
		next.plan,
		returned,
		false,
	);
	expect(reversed.history.revisions).toMatchObject([
		{ generation: 0 },
		{ generation: 2 },
		{ generation: 2, reversal: 2 },
	]);
	expect(senior.readSeniorTacticalHistory(reversed.history, returned)).toEqual(
		reversed.history,
	);
	const kickoff = applyStandardBasketballJournalAction(returned, {
		type: "start-period",
	});
	expect(senior.readSeniorTacticalHistory(reversed.history, kickoff)).toEqual(
		reversed.history,
	);
});

it("invalidates reversals across actual A-B-A and same-lineup resynchronization without counting automatic changes", () => {
	const f = seniorFixture();
	let recording = applyStandardBasketballJournalAction(f.recording, {
		type: "start-period",
	});
	let accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		recording,
		false,
		f.history.generation,
	);
	const initial = recording;
	const changed = applyStandardBasketballJournalAction(recording, {
		type: "record-lineup",
		lineup: [1, 2, 3, 4, 6],
		at: null,
		opportunity: "unknown",
	});
	const first = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		recording,
		changed,
	);
	recording = applyStandardBasketballJournalAction(changed, {
		type: "record-lineup",
		lineup: seniorLineup,
		at: null,
		opportunity: "unknown",
	});
	const returned = senior.advanceSeniorTacticalGeneration(
		first,
		changed,
		recording,
	);
	if (!returned) throw new Error("Missing valid history");
	expect(returned.generation).toBe(2);
	expect(returned.revisions).toHaveLength(1);
	expect(
		senior.reversibleSeniorTacticalRevision(
			returned,
			accepted.plan,
			recording,
			false,
		),
	).toBeUndefined();
	expect(
		senior.reversibleSeniorTacticalRevision(
			accepted.history,
			accepted.plan,
			recording,
			false,
		),
	).toBeUndefined();
	expect(
		senior.advanceSeniorTacticalGeneration(returned, recording, recording),
	).toBe(returned);
	accepted = senior.commitSeniorTacticalDraft(
		returned,
		accepted.plan,
		accepted.plan,
		[],
		recording,
		false,
		returned.generation,
	);
	const resynced = applyStandardBasketballJournalAction(recording, {
		type: "resynchronize",
		period: 1,
		elapsedTicks: 10,
		clock: "stopped",
		lineup: seniorLineup,
	});
	const afterGap = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		recording,
		resynced,
	);
	if (!afterGap) throw new Error("Missing valid history");
	expect(afterGap.generation).toBe(3);
	expect(
		senior.reversibleSeniorTacticalRevision(
			afterGap,
			accepted.plan,
			resynced,
			false,
		),
	).toBeUndefined();
	const next = senior.commitSeniorTacticalDraft(
		afterGap,
		accepted.plan,
		accepted.plan,
		seniorDraft,
		resynced,
		false,
		afterGap.generation,
	);
	const reversed = senior.reverseSeniorTacticalRevision(
		next.history,
		next.plan,
		resynced,
		false,
	);
	expect(senior.readSeniorTacticalHistory(reversed.history, resynced)).toEqual(
		reversed.history,
	);
	expect(
		senior.readSeniorTacticalHistory(reversed.history, initial),
	).toBeUndefined();
	const last =
		reversed.history.revisions[reversed.history.revisions.length - 1];
	if (!last) throw new Error("Missing revision");
	expect(
		senior.readSeniorTacticalHistory(
			{
				...reversed.history,
				revisions: [
					...reversed.history.revisions.slice(0, -1),
					{ ...last, reversal: 1 },
				],
			},
			resynced,
		),
	).toBeUndefined();
});

function endSeniorPeriod(recording: StandardBasketballRecording) {
	const started = applyStandardBasketballJournalAction(recording, {
		type: "start-period",
	});
	const ended = applyStandardBasketballJournalAction(started, {
		type: "observe-clock",
		elapsedTicks: started.session.period > 4 ? 3000 : 6000,
		clock: "stopped",
		coverage: "unknown",
	});
	return applyStandardBasketballJournalAction(ended, { type: "end-period" });
}

it("locks needs-sync, awaiting-end and either terminal phase; permits observed overtime period", () => {
	const f = seniorFixture();
	const accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		f.recording,
		false,
		f.history.generation,
	);
	let recording = f.recording;
	for (let i = 0; i < 4; i++) recording = endSeniorPeriod(recording);
	expect(recording.session.phase).toBe("awaiting-end");
	for (const locked of [
		recording,
		applyStandardBasketballJournalAction(recording, { type: "confirm-end" }),
		applyStandardBasketballJournalAction(recording, {
			type: "finish-incomplete",
		}),
	]) {
		expect(() =>
			senior.commitSeniorTacticalDraft(
				accepted.history,
				accepted.plan,
				accepted.plan,
				[],
				locked,
				false,
				accepted.history.generation,
			),
		).toThrow();
		expect(
			senior.reversibleSeniorTacticalRevision(
				accepted.history,
				accepted.plan,
				locked,
				false,
			),
		).toBeUndefined();
		expect(senior.readSeniorTacticalHistory(accepted.history, locked)).toEqual(
			accepted.history,
		);
	}
	const overtime = applyStandardBasketballJournalAction(recording, {
		type: "confirm-overtime",
	});
	const active = applyStandardBasketballJournalAction(overtime, {
		type: "start-period",
	});
	expect(() =>
		senior.commitSeniorTacticalDraft(
			accepted.history,
			accepted.plan,
			accepted.plan,
			[],
			active,
			true,
			accepted.history.generation,
		),
	).toThrow();
	expect(
		senior.reversibleSeniorTacticalRevision(
			accepted.history,
			accepted.plan,
			active,
			true,
		),
	).toBeUndefined();
	const reversed = senior.reverseSeniorTacticalRevision(
		accepted.history,
		accepted.plan,
		active,
		false,
	);
	expect(
		reversed.history.revisions[reversed.history.revisions.length - 1],
	).toMatchObject({
		period: 5,
		phase: "active",
		observedElapsedTicks: null,
	});
	expect(senior.readSeniorTacticalHistory(reversed.history, active)).toEqual(
		reversed.history,
	);
});

it("bounds accepted senior history while actual actions remain independent and degraded generation is explicit", () => {
	const f = seniorFixture();
	let accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		f.recording,
		false,
		f.history.generation,
	);
	for (let i = 1; i < 64; i++)
		accepted = senior.reverseSeniorTacticalRevision(
			accepted.history,
			accepted.plan,
			f.recording,
			false,
		);
	expect(accepted.history.revisions).toHaveLength(64);
	expect(() =>
		senior.reverseSeniorTacticalRevision(
			accepted.history,
			accepted.plan,
			f.recording,
			false,
		),
	).toThrow();
	const active = applyStandardBasketballJournalAction(f.recording, {
		type: "start-period",
	});
	const changed = applyStandardBasketballJournalAction(active, {
		type: "record-lineup",
		lineup: [1, 2, 3, 4, 6],
		at: null,
		opportunity: "unknown",
	});
	const advanced = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		active,
		changed,
	);
	expect(advanced?.generation).toBe(1);
	expect(advanced?.revisions).toHaveLength(64);
	expect(
		senior.advanceSeniorTacticalGeneration(
			{ ...accepted.history, generation: Number.MAX_SAFE_INTEGER },
			active,
			changed,
		),
	).toBeUndefined();
	expect(
		senior.advanceSeniorTacticalGeneration(undefined, active, changed),
	).toBeUndefined();
	expect(changed.session.lineup).toEqual([1, 2, 3, 4, 6]);
	const restarted = senior.emptySeniorTacticalHistory(
		"unknown-prefix",
		changed,
	);
	expect(restarted).toMatchObject({
		generation: 1,
		coverage: "unknown-prefix",
		revisions: [],
	});
	expect(senior.readSeniorTacticalHistory(restarted, changed)).toEqual(
		restarted,
	);
});

it("validates earlier ready lineups as planned subsets without accepting a contradictory final ready generation", () => {
	const f = seniorFixture();
	const accepted = senior.commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		seniorDraft,
		f.recording,
		false,
		f.history.generation,
	);
	const changed = beginStandardBasketballJournal(
		seniorRoster,
		[1, 2, 3, 4, 6],
		f.recording.session.profileId,
	);
	const history = senior.advanceSeniorTacticalGeneration(
		accepted.history,
		f.recording,
		changed,
	);
	if (!history) throw new Error("Missing valid history");
	const started = applyStandardBasketballJournalAction(changed, {
		type: "start-period",
	});
	expect(senior.readSeniorTacticalHistory(history, started)).toEqual(history);
	expect(
		senior.readSeniorTacticalHistory(accepted.history, changed),
	).toBeUndefined();
	expect(
		senior.readSeniorTacticalHistory(accepted.history, started),
	).toBeUndefined();
});

it("rejects a stale captured senior draft after unseen membership change or same-lineup gap, then allows a fresh capture", () => {
	for (const gap of [false, true]) {
		const f = seniorFixture();
		const active = applyStandardBasketballJournalAction(f.recording, {
			type: "start-period",
		});
		const accepted = senior.commitSeniorTacticalDraft(
			f.history,
			f.plan,
			f.plan,
			seniorDraft,
			active,
			false,
			f.history.generation,
		);
		const capturedGeneration = accepted.history.generation;
		let previous = active;
		let history: senior.SeniorTacticalHistory | undefined = accepted.history;
		if (!gap) {
			const changed = applyStandardBasketballJournalAction(active, {
				type: "record-lineup",
				lineup: [1, 2, 3, 4, 6],
				at: null,
				opportunity: "unknown",
			});
			history = senior.advanceSeniorTacticalGeneration(
				history,
				active,
				changed,
			);
			previous = changed;
		}
		const current = applyStandardBasketballJournalAction(
			previous,
			gap
				? {
						type: "resynchronize",
						period: 1,
						elapsedTicks: 10,
						clock: "stopped",
						lineup: seniorLineup,
					}
				: {
						type: "record-lineup",
						lineup: seniorLineup,
						at: null,
						opportunity: "unknown",
					},
		);
		history = senior.advanceSeniorTacticalGeneration(
			history,
			previous,
			current,
		);
		if (!history) throw new Error("Missing valid history");
		const snapshot = JSON.stringify(history);
		const actual = encodeStandardBasketballJournal(current);
		const currentHistory = history;
		expect(() =>
			senior.commitSeniorTacticalDraft(
				currentHistory,
				accepted.plan,
				accepted.plan,
				[],
				current,
				false,
				capturedGeneration,
			),
		).toThrow();
		expect(JSON.stringify(currentHistory)).toBe(snapshot);
		expect(encodeStandardBasketballJournal(current)).toBe(actual);
		const refreshed = senior.commitSeniorTacticalDraft(
			currentHistory,
			accepted.plan,
			accepted.plan,
			[],
			current,
			false,
			currentHistory.generation,
		);
		expect(refreshed.history.revisions).toHaveLength(2);
		expect(
			senior.readSeniorTacticalHistory(refreshed.history, current),
		).toEqual(refreshed.history);
	}
});

it("cannot append or reverse a planned tactical revision for an actual sparse Easy lineup", () => {
	const { session, plan, history, draft } = fixture();
	const accepted = commitTacticalDraft(history, plan, plan, draft, session);
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: session.profileId,
			selected: [1, 2, 3, 4, 5, 6],
			expectedLater: [],
			observed: {
				1: "available",
				2: "available",
				3: "available",
				4: "available",
				5: "available",
				6: "available",
			},
			lineup: [1, 2, 3, 4],
		},
		() => 0,
	);
	controller.dispatch({ type: "start-period" });
	controller.dispatch({ type: "observe", id: 4, status: "unavailable" });
	const sparse = controller.read().session;
	const sparsePlan = reconcileSchematicPlan(accepted.plan, sparse.lineup);
	if (!sparsePlan.enabled) throw Error("missing sparse display plan");
	expect(() =>
		commitTacticalDraft(
			accepted.history,
			sparsePlan,
			sparsePlan,
			[{ player: 1, spot: "middle-left" }],
			sparse,
		),
	).toThrow();
	const impossible = {
		...accepted.history,
		revisions: accepted.history.revisions.map((revision) => ({
			...revision,
			lineup: sparse.lineup,
		})),
	};
	expect(() =>
		reverseTacticalRevision(impossible, sparsePlan, sparse),
	).toThrow();
});
