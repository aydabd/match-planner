import { expect, it } from "vitest";
import {
	amendMatchRoster,
	applyMatchPlan,
	createMatchPlanHistory,
	prepareRosterAmendment,
	restoreMatchPlanDraft,
} from "../../src/sports/handball/matchPlan.js";
import {
	applyHandballAction,
	availabilityObservation,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy.js";

const matchId = "a1234567-1234-4123-8123-123456789abc";
const roster = [101, 9, 21, 6, 4, 83, 7, 99];
function fixture() {
	const initial = createHandballSession(
		roster,
		roster.slice(0, 5),
		101,
		HF_SYD_U11_2026_27.id,
	);
	const session = applyHandballAction(
		initial,
		availabilityObservation(
			initial,
			[101, 9],
			"unknown",
			"available",
			0,
			false,
		),
	);
	const empty = createMatchPlanHistory(matchId, session);
	const draft = {
		...restoreMatchPlanDraft(empty),
		participation: {
			101: "available",
			9: "available",
			21: "available",
			6: "available",
			4: "leaving-early",
			83: "uncertain",
			7: "expected-later",
			99: "unavailable",
		},
		lineup: roster.slice(0, 5),
		goalkeeper: 101,
	};
	const history = applyMatchPlan(empty, matchId, session, draft).history;
	return { session, empty, history, draft };
}

it("replaces an explicitly selected keeper before kickoff and preserves historical facts", () => {
	const { session, history } = fixture();
	const before = structuredClone({ session, history });
	const command = prepareRosterAmendment(history, session, 101, 102);
	const result = amendMatchRoster(history, matchId, session, command);
	expect(result.kind).toBe("amended");
	expect(result.history.scope).toEqual({
		matchId,
		profileId: session.profileId,
		rosterRevision: 2,
		roster: [102, ...roster.slice(1)],
	});
	expect(result.history.initialRoster).toEqual(roster);
	expect(result.history.revisions).toBe(history.revisions);
	expect(result.history.amendments).toEqual([
		{
			type: "roster-amendment",
			half: 0,
			elapsedSeconds: 0,
			afterEventCount: 1,
			priorPlanSequence: 1,
			outgoing: 101,
			incoming: 102,
		},
	]);
	expect(result.session).toEqual({
		...session,
		players: [
			{ ...session.players[0], id: 102, availability: "unknown" },
			...session.players.slice(1),
		],
		lineup: [9, 21, 6, 4],
		goalkeeper: "unknown",
	});
	expect({ session, history }).toEqual(before);
	expect(Object.isFrozen(result.history.amendments[0])).toBe(true);
	expect(Object.isFrozen(result.session.players[0])).toBe(true);
});

it("preserves r1 and requires an explicit corrected r2 without inferring actual arrival", () => {
	const { session, history, draft } = fixture();
	const amended = amendMatchRoster(
		history,
		matchId,
		session,
		prepareRosterAmendment(history, session, 101, 102),
	);
	const projected = restoreMatchPlanDraft(amended.history);
	expect(projected.participation[102]).toBe("unknown");
	expect(projected.participation[101]).toBeUndefined();
	expect(projected.participation[4]).toBe("leaving-early");
	expect(projected.lineup).toEqual([9, 21, 6, 4]);
	expect(projected.goalkeeper).toBe("unknown");
	expect(
		applyMatchPlan(amended.history, matchId, amended.session, draft).kind,
	).toBe("rejected");
	expect(
		applyMatchPlan(amended.history, matchId, amended.session, projected).kind,
	).toBe("rejected");
	const reapplied = applyMatchPlan(amended.history, matchId, amended.session, {
		...projected,
		participation: { ...projected.participation, 102: "available" },
		lineup: [102, ...projected.lineup],
		goalkeeper: 102,
	});
	expect(reapplied.kind).toBe("accepted");
	expect(
		reapplied.history.revisions.map((r) => [
			r.scope.rosterRevision,
			r.sequence,
			r.prior,
		]),
	).toEqual([
		[1, 1, 0],
		[2, 2, 1],
	]);
	expect(reapplied.history.revisions[0]).toBe(history.revisions[0]);
	expect(reapplied.history.amendments).toEqual(amended.history.amendments);
	expect(amended.session.players.find((p) => p.id === 102)?.availability).toBe(
		"unknown",
	);
});

it("retains retired IDs even when two amendments precede the first acceptance", () => {
	const { session, empty } = fixture();
	const first = amendMatchRoster(
		empty,
		matchId,
		session,
		prepareRosterAmendment(empty, session, 99, 100),
	);
	const second = amendMatchRoster(
		first.history,
		matchId,
		first.session,
		prepareRosterAmendment(first.history, first.session, 100, 103),
	);
	expect(second.kind).toBe("amended");
	expect(second.history.scope.rosterRevision).toBe(3);
	expect(second.history.revisions).toEqual([]);
	for (const id of [99, 100, 101]) {
		const command = prepareRosterAmendment(
			second.history,
			second.session,
			103,
			id,
		);
		expect(
			amendMatchRoster(second.history, matchId, second.session, command),
		).toEqual({
			kind: "rejected",
			history: second.history,
			session: second.session,
		});
	}
});

it("rejects stale accepted-plan, roster, lineup, keeper and observed-action snapshots", () => {
	const { session, history } = fixture();
	const command = prepareRosterAmendment(history, session, 99, 102);
	const amended = amendMatchRoster(history, matchId, session, command);
	expect(
		amendMatchRoster(amended.history, matchId, amended.session, command).kind,
	).toBe("rejected");
	const changedPlan = applyMatchPlan(history, matchId, session, {
		...restoreMatchPlanDraft(history),
		goalkeeper: 9,
	}).history;
	expect(amendMatchRoster(changedPlan, matchId, session, command).kind).toBe(
		"rejected",
	);
	for (const changed of [
		{ ...session, lineup: [101, 9, 21, 6] },
		{ ...session, goalkeeper: 9 },
		applyHandballAction(
			session,
			availabilityObservation(session, [21], "unknown", "available", 0, false),
		),
	]) {
		expect(amendMatchRoster(history, matchId, changed, command)).toEqual({
			kind: "rejected",
			history,
			session: changed,
		});
	}
	const alternate = createHandballSession(
		roster,
		roster.slice(0, 5),
		101,
		session.profileId,
	);
	const alternateObserved = applyHandballAction(
		alternate,
		availabilityObservation(
			alternate,
			[21, 9],
			"unknown",
			"available",
			0,
			false,
		),
	);
	expect(
		amendMatchRoster(history, matchId, alternateObserved, command).kind,
	).toBe("rejected");

	const stale = {
		...command,
		scope: { ...command.scope, roster: [...command.scope.roster].reverse() },
	};
	expect(amendMatchRoster(history, matchId, session, stale).kind).toBe(
		"rejected",
	);
});

it("rejects unavailable match phases, unsafe IDs and wrong scope without mutating either input", () => {
	const { session, history } = fixture();
	const command = prepareRosterAmendment(history, session, 99, 102);
	for (const changed of [
		{ ...session, phase: "active-half" as const },
		{ ...session, recoveryPending: true },
		{ ...session, half: 1 },
		{ ...session, clock: "running" as const },
		{ ...session, elapsedSeconds: 1 },
		{ ...session, measuredSeconds: 1 },
		{ ...session, unknownGoalkeeperSeconds: 1 },
		{
			...session,
			players: session.players.map((p, i) =>
				i === 0 ? { ...p, playedSeconds: 1 } : p,
			),
		},
	]) {
		expect(amendMatchRoster(history, matchId, changed, command)).toEqual({
			kind: "rejected",
			history,
			session: changed,
		});
	}
	for (const incoming of [
		0,
		-1,
		1.5,
		NaN,
		Infinity,
		Number.MAX_SAFE_INTEGER + 1,
		101,
		99,
	]) {
		expect(
			amendMatchRoster(history, matchId, session, { ...command, incoming })
				.kind,
		).toBe("rejected");
	}
	expect(
		amendMatchRoster(history, matchId, session, { ...command, outgoing: 77 })
			.kind,
	).toBe("rejected");
	expect(
		amendMatchRoster(
			history,
			"b1234567-1234-4123-8123-123456789abc",
			session,
			command,
		).kind,
	).toBe("rejected");
	expect(
		amendMatchRoster(history, matchId, session, {
			...command,
			incoming: Number.MAX_SAFE_INTEGER,
		}).kind,
	).toBe("amended");
});

it("rejects malformed or accessor commands without evaluating them", () => {
	const { session, history } = fixture();
	const command = prepareRosterAmendment(history, session, 99, 102);
	let reads = 0;
	const getter = Object.defineProperty({ ...command }, "incoming", {
		get() {
			reads++;
			return 102;
		},
		enumerable: true,
	});
	const hidden = Object.defineProperty({ ...command }, "extra", {
		value: true,
	});
	const scope = Object.defineProperty({ ...command.scope }, "roster", {
		get() {
			reads++;
			return roster;
		},
		enumerable: true,
	});
	for (const malformed of [
		null,
		[],
		{},
		{ ...command, extra: true },
		hidden,
		getter,
		{ ...command, scope },
		{ ...command, generation: "other" },
	]) {
		expect(amendMatchRoster(history, matchId, session, malformed)).toEqual({
			kind: "rejected",
			history,
			session,
		});
	}
	expect(reads).toBe(0);
});

it("bounds the amendment ledger without truncating accepted facts", () => {
	const f = fixture();
	let history = f.history,
		session = f.session,
		outgoing = 99;
	for (let i = 1000; i < 1064; i++) {
		const result = amendMatchRoster(
			history,
			matchId,
			session,
			prepareRosterAmendment(history, session, outgoing, i),
		);
		expect(result.kind).toBe("amended");
		history = result.history;
		session = result.session;
		outgoing = i;
	}
	expect(history.amendments).toHaveLength(64);
	expect(
		amendMatchRoster(
			history,
			matchId,
			session,
			prepareRosterAmendment(history, session, outgoing, 1064),
		),
	).toEqual({ kind: "full", history, session });
});

it("rejects corrupted roster history and observation anchors before a plan can be accepted", () => {
	const { session, history } = fixture();
	const amended = amendMatchRoster(
		history,
		matchId,
		session,
		prepareRosterAmendment(history, session, 99, 102),
	);
	const draft = restoreMatchPlanDraft(amended.history);
	const command = prepareRosterAmendment(
		amended.history,
		amended.session,
		102,
		103,
	);
	const [fact] = amended.history.amendments;
	if (!fact) throw new Error("Expected amendment");
	let reads = 0;
	const accessor = Object.defineProperty({ ...amended.history }, "scope", {
		enumerable: true,
		get() {
			reads++;
			return amended.history.scope;
		},
	});
	const corrupted = [
		Object.freeze({ ...amended.history, amendments: Object.freeze([]) }),
		Object.freeze({
			...amended.history,
			amendments: Object.freeze([
				Object.freeze({ ...fact, priorPlanSequence: 0 }),
			]),
		}),
		Object.freeze({
			...amended.history,
			amendments: Object.freeze([Object.freeze({ ...fact, incoming: 101 })]),
		}),
		Object.freeze(accessor),
	];
	for (const damaged of corrupted)
		expect(() => restoreMatchPlanDraft(damaged)).toThrow();
	for (const damaged of [
		...corrupted,
		Object.freeze({
			...amended.history,
			amendments: Object.freeze([
				Object.freeze({ ...fact, afterEventCount: 2 }),
			]),
		}),
	]) {
		expect(
			amendMatchRoster(damaged, matchId, amended.session, command).kind,
		).toBe("rejected");
		expect(applyMatchPlan(damaged, matchId, amended.session, draft).kind).toBe(
			"rejected",
		);
	}
	expect(reads).toBe(0);
});

it("rejects a stale in-place ready lineup and accessor or custom-prototype observation lists", () => {
	const { session, history } = fixture();
	const mutable = structuredClone(session);
	const command = prepareRosterAmendment(history, mutable, 99, 102);
	Object.assign(mutable, { lineup: [101, 9, 21, 6] });
	expect(amendMatchRoster(history, matchId, mutable, command).kind).toBe(
		"rejected",
	);
	let reads = 0;
	const accessor = Object.defineProperty({ ...session }, "events", {
		enumerable: true,
		get() {
			reads++;
			return session.events;
		},
	});
	const events = [...session.events];
	Object.setPrototypeOf(events, {
		toJSON() {
			reads++;
			return session.events;
		},
	});
	for (const malformed of [accessor, { ...session, events }]) {
		expect(amendMatchRoster(history, matchId, malformed, command).kind).toBe(
			"rejected",
		);
		expect(
			applyMatchPlan(
				history,
				matchId,
				malformed,
				restoreMatchPlanDraft(history),
			).kind,
		).toBe("rejected");
	}
	expect(reads).toBe(0);
});

it("keeps recorded observations for a player who is subsequently replaced", () => {
	const { session, history } = fixture();
	const first = amendMatchRoster(
		history,
		matchId,
		session,
		prepareRosterAmendment(history, session, 99, 102),
	);
	const arrived = applyHandballAction(
		first.session,
		availabilityObservation(
			first.session,
			[102],
			"unknown",
			"available",
			0,
			false,
		),
	);
	const second = amendMatchRoster(
		first.history,
		matchId,
		arrived,
		prepareRosterAmendment(first.history, arrived, 102, 103),
	);
	expect(second.kind).toBe("amended");
	expect(second.session.events).toEqual(arrived.events);
	expect(second.session.lineup).toEqual(session.lineup);
	expect(second.session.goalkeeper).toBe(session.goalkeeper);
	expect(second.session.players.find((p) => p.id === 103)?.availability).toBe(
		"unknown",
	);
	expect(second.session.players.some((p) => p.id === 102)).toBe(false);
	expect(second.history.amendments.map((f) => f.afterEventCount)).toEqual([
		1, 2,
	]);
});

it("does not retain mutable copies of accepted history as authoritative facts", () => {
	const { session, history } = fixture();
	const mutable = structuredClone(history);
	const command = prepareRosterAmendment(history, session, 99, 102);
	expect(amendMatchRoster(mutable, matchId, session, command).kind).toBe(
		"rejected",
	);
	expect(
		applyMatchPlan(mutable, matchId, session, {
			...restoreMatchPlanDraft(history),
			goalkeeper: 9,
		}).kind,
	).toBe("rejected");
	expect(() => prepareRosterAmendment(mutable, session, 99, 102)).toThrow();
});

it("does not start a new plan history when recorded observations conflict with the roster", () => {
	const { session, history } = fixture();
	expect(() =>
		createMatchPlanHistory(matchId, { ...session, elapsedSeconds: 1 }),
	).toThrow();
	const amended = amendMatchRoster(
		history,
		matchId,
		session,
		prepareRosterAmendment(history, session, 101, 102),
	);
	expect(() => createMatchPlanHistory(matchId, amended.session)).toThrow();
});

it("rejects frozen history that counts an identical accepted plan twice", () => {
	const { session, history } = fixture();
	const first = history.revisions[0];
	if (!first) throw new Error("Expected accepted revision");
	const duplicate = Object.freeze({ ...first, prior: 1, sequence: 2 });
	const corrupted = Object.freeze({
		...history,
		revisions: Object.freeze([first, duplicate]),
	});
	const draft = { ...restoreMatchPlanDraft(history), prior: 2, goalkeeper: 9 };
	expect(() => restoreMatchPlanDraft(corrupted)).toThrow();
	expect(applyMatchPlan(corrupted, matchId, session, draft).kind).toBe(
		"rejected",
	);
	expect(() => prepareRosterAmendment(corrupted, session, 99, 102)).toThrow();
});

it("a bench-only revision preserves the empty keeper and actual observations for an older youth profile", () => {
	const team = Array.from({ length: 16 }, (_, i) => i + 1);
	const initial = createHandballSession(
		team,
		[1, 2, 3, 4, 5, 6, 7],
		"empty",
		"handball.hf-syd-u19-2026-27.v1",
	);
	const expected = applyHandballAction(
		initial,
		availabilityObservation(initial, [16], "unknown", "expected", 0, false),
	);
	const session = applyHandballAction(
		expected,
		availabilityObservation(expected, [16], "expected", "available", 0, false),
	);
	const history = createMatchPlanHistory(matchId, session);
	const prior = applyMatchPlan(history, matchId, session, {
		...restoreMatchPlanDraft(history),
		participation: Object.fromEntries(team.map((id) => [id, "available"])),
		lineup: initial.lineup,
		goalkeeper: "empty",
	}).history;
	const result = amendMatchRoster(
		prior,
		matchId,
		session,
		prepareRosterAmendment(prior, session, 16, 17),
	);
	expect(result.kind).toBe("amended");
	expect(result.session.goalkeeper).toBe("empty");
	expect(result.session.lineup).toEqual(initial.lineup);
	expect(result.session.events).toEqual(session.events);
	expect(result.session.players).toHaveLength(16);
	const restored = restoreMatchPlanDraft(result.history);
	expect(restored.participation[17]).toBe("unknown");
	expect(restored.participation[16]).toBeUndefined();
	expect(restored.goalkeeper).toBe("empty");
	const canceled = {
		...restored,
		participation: { ...restored.participation, 17: "available" },
	};
	expect(restoreMatchPlanDraft(result.history)).toEqual(restored);
	expect(result.history.revisions).toHaveLength(1);
	const accepted = applyMatchPlan(
		result.history,
		matchId,
		result.session,
		restored,
	);
	expect(accepted.kind).toBe("accepted");
	expect(
		accepted.history.revisions.map((r) => [r.scope.rosterRevision, r.sequence]),
	).toEqual([
		[1, 1],
		[2, 2],
	]);
	expect(
		applyMatchPlan(accepted.history, matchId, result.session, restored).kind,
	).toBe("unchanged");
	expect(
		applyMatchPlan(accepted.history, matchId, result.session, canceled).kind,
	).toBe("rejected");
	expect(result.session.players.find((p) => p.id === 17)?.availability).toBe(
		"unknown",
	);
});

it("binds a prepared replacement to the accepted history, not just its revision count", () => {
	const { session, empty, history, draft } = fixture();
	const alternative = applyMatchPlan(empty, matchId, session, {
		...draft,
		goalkeeper: 9,
	}).history;
	const command = prepareRosterAmendment(history, session, 99, 102);
	expect(amendMatchRoster(alternative, matchId, session, command)).toEqual({
		kind: "rejected",
		history: alternative,
		session,
	});
	const converged = applyMatchPlan(history, matchId, session, {
		...restoreMatchPlanDraft(history),
		goalkeeper: 21,
	}).history;
	const otherConverged = applyMatchPlan(alternative, matchId, session, {
		...restoreMatchPlanDraft(alternative),
		goalkeeper: 21,
	}).history;
	const next = prepareRosterAmendment(converged, session, 99, 102);
	expect(amendMatchRoster(otherConverged, matchId, session, next)).toEqual({
		kind: "rejected",
		history: otherConverged,
		session,
	});
	expect(amendMatchRoster(converged, matchId, session, next).kind).toBe(
		"amended",
	);
});

it("reserves capacity for explicit reapplication before amending the roster", () => {
	const { session, history, draft } = fixture();
	let current = history;
	for (let prior = 1; prior < 63; prior++) {
		const result = applyMatchPlan(current, matchId, session, {
			...draft,
			prior,
			goalkeeper: prior % 2 === 0 ? 101 : 9,
		});
		expect(result.kind).toBe("accepted");
		current = result.history;
	}
	const amended = amendMatchRoster(
		current,
		matchId,
		session,
		prepareRosterAmendment(current, session, 99, 102),
	);
	expect(amended.kind).toBe("amended");
	const reapplied = applyMatchPlan(
		amended.history,
		matchId,
		amended.session,
		restoreMatchPlanDraft(amended.history),
	);
	expect(reapplied.kind).toBe("accepted");
	expect(reapplied.history.revisions).toHaveLength(64);
	const last = applyMatchPlan(current, matchId, session, {
		...draft,
		prior: 63,
		goalkeeper: 9,
	});
	expect(last.kind).toBe("accepted");
	const command = prepareRosterAmendment(last.history, session, 99, 102);
	const before = structuredClone({ history: last.history, session });
	const result = amendMatchRoster(last.history, matchId, session, command);
	expect(result).toEqual({ kind: "full", history: last.history, session });
	expect(result.history).toBe(last.history);
	expect(result.session).toBe(session);
	expect({ history: last.history, session }).toEqual(before);
});
