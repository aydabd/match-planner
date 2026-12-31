import { expect, it } from "vitest";
import {
	assignRole,
	createPlan,
} from "../../src/sports/handball/attackingPlan";
import { handballReport } from "../../src/sports/handball/handballReport";
import {
	applyHandballAction,
	createHandballSession,
	type HandballSession,
	handballParticipation,
	markHandballSessionRecovered,
	suggestStartingLineup,
} from "../../src/sports/handball/matchSession";
import { handballView } from "../../src/sports/handball/matchView";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy";
import {
	appendHandballJournal,
	beginHandballJournal,
	MAX_HANDBALL_JOURNAL_ACTIONS,
	readHandballJournal,
} from "../../src/sports/handball/recoveryJournal";
import {
	encodeHandballSnapshot,
	MAX_HANDBALL_SNAPSHOT_BYTES,
	readHandballSnapshot,
} from "../../src/sports/handball/recoverySnapshot";
import {
	createReviewSchedule,
	reviewReminder,
} from "../../src/sports/handball/reviewReminder";
import {
	commitTacticalRevision,
	newTacticalHistory,
} from "../../src/sports/handball/tacticalRevisions";

const roster = Array.from({ length: 14 }, (_, i) => i + 1);
const ready = () =>
	createHandballSession(roster, roster.slice(0, 7), 1, HF_SYD_U11_2026_27.id);
const status = (
	state: HandballSession,
	ids: number[],
	from: "unknown" | "expected" | "available" | "unavailable",
	to: "expected" | "available" | "unavailable",
	elapsedSeconds = state.elapsedSeconds,
	remove = false,
) => ({
	type: "observe-availability" as const,
	ids,
	from,
	to,
	elapsedSeconds,
	remove,
	half: state.half,
	phase: state.phase,
	clock: state.clock,
	previousElapsedSeconds: state.elapsedSeconds,
	eventCount: state.events.length,
	lineup: state.lineup,
	goalkeeper: state.goalkeeper,
});
const observe = (state: HandballSession, elapsedSeconds: number) =>
	applyHandballAction(state, { type: "advance-clock", elapsedSeconds });
const kickoff = (state: HandballSession) =>
	applyHandballAction(state, { type: "start-half", elapsedSeconds: 0 });
it("requires confirmed available players for a starting proposal and rejects unconfirmed keeper", () => {
	const state = ready();
	expect(() => suggestStartingLineup(state, 1)).toThrow();
	const prepared = applyHandballAction(
		state,
		status(state, [1, 2, 3, 4, 5, 6, 7], "unknown", "available"),
	);
	expect(suggestStartingLineup(prepared, 1).lineup).toEqual(roster.slice(0, 7));
	expect(() => suggestStartingLineup(prepared, 8)).toThrow();
});
it("conserves measured intervals, excludes late arrivals from proposals and does not infer a return", () => {
	let state = ready();
	state = applyHandballAction(
		state,
		status(state, roster.slice(0, 7), "unknown", "available"),
	);
	state = applyHandballAction(state, status(state, [8], "unknown", "expected"));
	state = kickoff(state);
	const schedule = createReviewSchedule(state, 3);
	expect(reviewReminder(observe(state, 100), schedule).status).toBe(
		"no-eligible-bench",
	);
	state = applyHandballAction(
		state,
		status(state, [8], "expected", "available", 120),
	);
	expect(reviewReminder(state, schedule)).toMatchObject({
		status: "soon",
		incoming: 8,
	});
	state = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 150,
		lineup: [1, 3, 4, 5, 6, 7, 8],
		goalkeeper: 1,
	});
	state = applyHandballAction(
		state,
		status(state, [2], "available", "unavailable", 150),
	);
	state = applyHandballAction(
		state,
		status(state, [2], "unavailable", "available", 165),
	);
	state = observe(state, 180);
	expect(state.lineup).not.toContain(2);
	const report = handballParticipation(state);
	expect(report.players.find((p) => p.id === 8)).toMatchObject({
		playedSeconds: 30,
		eligibleBenchSeconds: 30,
		expectedSeconds: 120,
		unavailableSeconds: 0,
		unknownAvailabilitySeconds: 0,
	});
	expect(report.players.find((p) => p.id === 2)).toMatchObject({
		playedSeconds: 150,
		eligibleBenchSeconds: 15,
		unavailableSeconds: 15,
	});
	for (const p of report.players)
		expect(
			p.playedSeconds +
				p.eligibleBenchSeconds +
				p.expectedSeconds +
				p.unavailableSeconds +
				p.unknownAvailabilitySeconds,
		).toBe(report.measuredSeconds);
});
it("rejects stale membership, time, and status; explicit keeper withdrawal does not fill the space", () => {
	let state = ready();
	state = applyHandballAction(
		state,
		status(state, roster, "unknown", "available"),
	);
	state = kickoff(state);
	const action = status(state, [1], "available", "unavailable", 30, true);
	expect(() => applyHandballAction(observe(state, 10), action)).toThrow();
	expect(() =>
		applyHandballAction(state, { ...action, remove: false }),
	).toThrow();
	state = applyHandballAction(state, action);
	expect(state.lineup).toEqual([2, 3, 4, 5, 6, 7]);
	expect(state.goalkeeper).toBe("unknown");
	expect(() => applyHandballAction(state, action)).toThrow();
});

it("upgrades only for a new observation, replays exact v2, and resets current availability on recovery without relabelling history", () => {
	let state = ready();
	let journal = beginHandballJournal(state);
	expect(journal.version).toBe(1);
	const first = status(state, roster, "unknown", "available");
	state = applyHandballAction(state, first);
	journal = appendHandballJournal(journal, first);
	expect(journal.version).toBe(2);
	expect(readHandballJournal(JSON.stringify(journal))).toMatchObject({
		status: "valid",
		session: state,
	});
	expect(
		readHandballJournal(JSON.stringify({ ...journal, version: 1 })).status,
	).toBe("invalid");
	expect(
		readHandballJournal(
			JSON.stringify({ ...journal, actions: [{ ...first, unexpected: "x" }] }),
		).status,
	).toBe("invalid");
	expect(
		readHandballJournal(JSON.stringify({ ...journal, actions: [first, first] }))
			.status,
	).toBe("invalid");
	const start = { type: "start-half", elapsedSeconds: 0 } as const;
	state = applyHandballAction(state, start);
	journal = appendHandballJournal(journal, start);
	const advance = { type: "advance-clock", elapsedSeconds: 30 } as const;
	state = applyHandballAction(state, advance);
	journal = appendHandballJournal(journal, advance);
	state = markHandballSessionRecovered(state);
	journal = appendHandballJournal(journal, { type: "mark-recovered" });
	const sync = {
		type: "recover-sync",
		half: 1,
		phase: "active-half",
		clock: "running",
		goalkeeper: state.goalkeeper,
		lineup: state.lineup,
		elapsedSeconds: 60,
	} as const;
	state = applyHandballAction(state, sync);
	journal = appendHandballJournal(journal, sync);
	expect(state.players.every((p) => p.availability === "unknown")).toBe(true);
	expect(state.players.find((p) => p.id === 8)?.eligibleBenchSeconds).toBe(30);
	expect(readHandballJournal(JSON.stringify(journal))).toMatchObject({
		status: "valid",
		journal,
		session: state,
	});
});

it("reports an observed conflict separately from possession and measured availability", () => {
	let state = ready();
	state = applyHandballAction(
		state,
		status(state, [8], "unknown", "unavailable"),
	);
	state = kickoff(state);
	state = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 60,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: 1,
		observation: {
			possession: "own",
			replacedPlayerExited: true,
			officialException: "unknown",
		},
	});
	state = observe(state, 90);
	expect(handballReport(state)).toMatchObject({
		eligibilityAssessments: { conflict: 1, "confirmed-at-time": 0, unknown: 0 },
		substitutionAssessments: { "rule-matched": 1 },
	});
	expect(
		handballView(state, 14, state.profileId).players.find((p) => p.id === 8),
	).toMatchObject({
		played: "00:30",
		unavailable: "01:00",
		eligibleBench: "00:00",
		expected: "00:00",
		unknownAvailability: "00:00",
	});
	expect(
		handballReport(state).players.find((p) => p.id === 8)?.availability,
	).toBe("unavailable");
});

it("rejects repeating same-second observations from a previous half, stale lineup and stopped-time advancement", () => {
	let state = ready();
	state = applyHandballAction(
		state,
		status(state, roster, "unknown", "available"),
	);
	state = kickoff(state);
	const old = status(state, [8], "available", "unavailable");
	const changed = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: 1,
	});
	expect(() => applyHandballAction(changed, old)).toThrow();
	const stopped = applyHandballAction(state, {
		type: "stop-clock",
		elapsedSeconds: 0,
		reason: "other",
	});
	expect(() => applyHandballAction(stopped, old)).toThrow();
	expect(() =>
		applyHandballAction(
			stopped,
			status(stopped, [8], "available", "unavailable", 1),
		),
	).toThrow();
	const observed = applyHandballAction(
		stopped,
		status(stopped, [8], "available", "unavailable"),
	);
	expect(observed.measuredSeconds).toBe(0);
	state = applyHandballAction(state, {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	state = kickoff(state);
	expect(() => applyHandballAction(state, old)).toThrow();
	expect(() =>
		applyHandballAction(state, status(state, [8], "available", "expected")),
	).toThrow();
});

it("limits batch actions to explicit ready confirmation of unknown players", () => {
	const state = ready();
	expect(() =>
		applyHandballAction(state, status(state, [8, 9], "unknown", "expected")),
	).toThrow();
	expect(() =>
		applyHandballAction(state, status(state, [8, 8], "unknown", "available")),
	).toThrow();
	expect(() =>
		applyHandballAction(state, status(state, [99], "unknown", "available")),
	).toThrow();
	expect(() =>
		applyHandballAction(state, status(state, [8], "unknown", "available", 1)),
	).toThrow();
	expect(state.players.every((p) => p.availability === "unknown")).toBe(true);
});

it("ready recovery retains explicitly confirmed preparation without creating measured or live facts", () => {
	const state = ready();
	const action = status(state, [8], "unknown", "expected");
	const prepared = applyHandballAction(state, action);
	const journal = appendHandballJournal(beginHandballJournal(state), action);
	expect(readHandballJournal(JSON.stringify(journal))).toMatchObject({
		status: "valid",
		session: prepared,
	});
	expect(markHandballSessionRecovered(prepared)).toBe(prepared);
	expect(prepared.measuredSeconds).toBe(0);
	expect(
		prepared.players.every(
			(p) =>
				p.playedSeconds === 0 &&
				p.eligibleBenchSeconds === 0 &&
				p.expectedSeconds === 0,
		),
	).toBe(true);
});

it("v1 retains exact bytes, all measured historical nonplaying is unknown and v2 cannot be declared without a new observation", () => {
	const state = ready();
	const started = { type: "start-half", elapsedSeconds: 0 } as const;
	const advanced = { type: "advance-clock", elapsedSeconds: 60 } as const;
	const journal = appendHandballJournal(
		appendHandballJournal(beginHandballJournal(state), started),
		advanced,
	);
	const raw = JSON.stringify(journal);
	const replay = readHandballJournal(raw);
	expect(replay.status).toBe("valid");
	if (replay.status !== "valid") throw new Error("Missing legacy replay");
	expect(JSON.stringify(replay.journal)).toBe(raw);
	expect(replay.session.events[0]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "unknown",
	});
	expect(replay.session.players.find((p) => p.id === 8)).toMatchObject({
		unknownAvailabilitySeconds: 60,
		eligibleBenchSeconds: 0,
		expectedSeconds: 0,
		unavailableSeconds: 0,
	});
	expect(
		readHandballJournal(JSON.stringify({ ...journal, version: 2 })),
	).toEqual({ status: "invalid" });
});

it("retains the exact H1 audit anchor when a status-only v2 observation is accepted", () => {
	const state = ready();
	const base = createPlan(true);
	const accepted = commitTacticalRevision(
		newTacticalHistory("complete"),
		base,
		state,
		0,
		{ base, prior: 0, actionIndex: 0, next: assignRole(base, state, 2, "V6") },
	);
	expect(accepted.kind).toBe("accepted");
	const action = status(state, [8], "unknown", "available");
	const next = applyHandballAction(state, action);
	const snapshot = {
		version: 3,
		identity: { version: 1 },
		confirmed: true,
		journal: appendHandballJournal(beginHandballJournal(state), action),
		attackPlan: accepted.plan,
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
		tacticalHistory: accepted.history,
	} as const;
	const raw = encodeHandballSnapshot(snapshot, next);
	expect(readHandballSnapshot(raw)).toMatchObject({
		status: "valid",
		session: next,
		tactical: { status: "valid", history: accepted.history },
	});
	expect(snapshot.tacticalHistory.revisions[0]?.actionIndex).toBe(0);
});

it("rejects prospective mutation at the complete H1 envelope cap while retaining prior bytes and factual action", () => {
	const state = ready();
	const snapshot = {
		version: 3,
		identity: { version: 1 },
		confirmed: true,
		journal: beginHandballJournal(state),
		attackPlan: createPlan(false),
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
		tacticalHistory: "",
	} as const;
	const damaged = {
		...snapshot,
		tacticalHistory: "å".repeat(
			Math.floor(
				(MAX_HANDBALL_SNAPSHOT_BYTES - JSON.stringify(snapshot).length) / 2,
			),
		),
	};
	const raw = encodeHandballSnapshot(damaged, state);
	expect(new TextEncoder().encode(raw).length).toBeGreaterThanOrEqual(
		MAX_HANDBALL_SNAPSHOT_BYTES - 1,
	);
	const optional = status(state, [8], "unknown", "available");
	const next = applyHandballAction(state, optional);
	expect(() =>
		encodeHandballSnapshot(
			{ ...damaged, journal: appendHandballJournal(damaged.journal, optional) },
			next,
		),
	).toThrow();
	expect(encodeHandballSnapshot(damaged, state)).toBe(raw);
	expect(state.players.find((p) => p.id === 8)?.availability).toBe("unknown");
	expect(kickoff(state).phase).toBe("active-half");
	const identical = {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: state.lineup,
		goalkeeper: state.goalkeeper,
	} as const;
	const fullJournal = {
		...snapshot.journal,
		actions: Array.from(
			{ length: MAX_HANDBALL_JOURNAL_ACTIONS },
			() => identical,
		),
	};
	expect(readHandballJournal(JSON.stringify(fullJournal)).status).toBe("valid");
	expect(() =>
		encodeHandballSnapshot(
			{ ...snapshot, journal: appendHandballJournal(fullJournal, optional) },
			next,
		),
	).toThrow();
});

it("reports kickoff availability independently without promoting an unknown or conflicting actual lineup", () => {
	const unknown = kickoff(ready());
	expect(unknown.events.slice(-1)[0]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "unknown",
	});
	expect(
		handballView(unknown, 14, unknown.profileId).events.slice(-1)[0],
	).toContain("Tillgänglighet ej bedömd");
	let prepared = ready();
	prepared = applyHandballAction(
		prepared,
		status(prepared, [8], "unknown", "unavailable"),
	);
	prepared = applyHandballAction(prepared, {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: 1,
	});
	const conflict = kickoff(prepared);
	expect(conflict.events.slice(-1)[0]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "conflict",
	});
	expect(conflict.players.find((p) => p.id === 8)?.availability).toBe(
		"unavailable",
	);
	expect(conflict.measuredSeconds).toBe(0);
	expect(
		handballView(conflict, 14, conflict.profileId).events.slice(-1)[0],
	).toContain("Avvikelse från registrerad tillgänglighet");
	const confirmed = kickoff(
		applyHandballAction(
			ready(),
			status(ready(), roster, "unknown", "available"),
		),
	);
	expect(confirmed.events.slice(-1)[0]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "confirmed-at-time",
	});
});

it("distinguishes known conflict, unknown lineup, and reduced actual lineup in that precedence", () => {
	let state = ready();
	state = applyHandballAction(
		state,
		status(state, [8], "unknown", "unavailable"),
	);
	state = kickoff(state);
	const schedule = createReviewSchedule(state, 3);
	const conflict = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 8],
		goalkeeper: 1,
	});
	expect(reviewReminder(conflict, schedule).status).toBe("lineup-conflict");
	const uncertain = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6],
		goalkeeper: 1,
	});
	expect(reviewReminder(uncertain, schedule).status).toBe("lineup-unknown");
	const original = ready();
	const available = kickoff(
		applyHandballAction(
			original,
			status(original, roster, "unknown", "available"),
		),
	);
	const reduced = applyHandballAction(available, {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6],
		goalkeeper: 1,
	});
	expect(
		reviewReminder(reduced, createReviewSchedule(available, 3)).status,
	).toBe("lineup-reduced");
});
