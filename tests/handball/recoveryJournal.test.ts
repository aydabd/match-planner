import { expect, it } from "vitest";
import {
	applyHandballAction as apply,
	availabilityObservation,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";
import {
	appendOrderedHandballAction,
	beginOrderedHandballJournal,
	MAX_HANDBALL_JOURNAL_ACTIONS,
	MAX_HANDBALL_JOURNAL_BYTES,
	prepareOrderedHandballAction,
	readHandballJournal,
	readOrderedHandballJournal,
} from "../../src/sports/handball/recoveryJournal.js";
import { readHandballSnapshot } from "../../src/sports/handball/recoverySnapshot.js";

const setup = {
	version: 1,
	profileId: "handball.hf-syd-u11-2026-27.v1",
	roster: [1, 2, 3, 4, 5, 6, 7, 8],
	lineup: [1, 2, 3, 4, 5, 6, 7],
	goalkeeper: 1,
} as const;
const initial = () =>
	createHandballSession(
		setup.roster,
		setup.lineup,
		setup.goalkeeper,
		setup.profileId,
	);
const start = { type: "start-half", elapsedSeconds: 0 } as const;
const advance = { type: "advance-clock", elapsedSeconds: 30 } as const;
const substitution = {
	type: "set-lineup",
	elapsedSeconds: 30,
	lineup: [1, 2, 3, 4, 5, 6, 8],
	goalkeeper: 1,
	observation: {
		possession: "own",
		replacedPlayerExited: true,
		officialException: "unknown",
	},
} as const;
const recovery = {
	type: "recover-sync",
	elapsedSeconds: 90,
	half: 1,
	phase: "active-half",
	clock: "running",
	lineup: [1, 2, 3, 4, 5, 6, 7],
	goalkeeper: "unknown",
} as const;
const mark = { type: "mark-recovered" } as const;
const read = (actions: readonly unknown[], extra = {}) =>
	readHandballJournal(JSON.stringify({ ...setup, actions, ...extra }));

it("replays ready numeric roster and observed facts exactly, not clock projections", () => {
	const session = initial();
	expect(read([])).toMatchObject({ status: "valid", session });
	const stop = {
		type: "stop-clock",
		elapsedSeconds: 40,
		reason: "education",
	} as const;
	const resume = { type: "resume-clock", elapsedSeconds: 40 } as const;
	const correction = { type: "correct-clock", elapsedSeconds: 20 } as const;
	const ending = { type: "end-half", elapsedSeconds: 1200 } as const;
	const actions = [
		start,
		advance,
		substitution,
		stop,
		resume,
		correction,
		ending,
		start,
		ending,
	];
	const raw = JSON.stringify({ ...setup, actions });
	expect(readHandballJournal(raw)).toEqual({
		status: "valid",
		journal: JSON.parse(raw),
		session: actions.reduce((state, action) => apply(state, action), session),
	});
});

it("preserves explicit recovery markers and observed gaps without fabricated play or substitutions", () => {
	const before = apply(apply(initial(), start), advance);
	const pending = markHandballSessionRecovered(before);
	expect(read([start, advance, mark])).toMatchObject({
		status: "valid",
		session: pending,
	});
	const synced = apply(pending, recovery);
	const after = { type: "advance-clock", elapsedSeconds: 120 } as const;
	const abandoned = { type: "abandon", elapsedSeconds: 120 } as const;
	const restored = read([start, advance, mark, recovery, after, abandoned]);
	expect(restored).toMatchObject({
		status: "valid",
		session: apply(apply(synced, after), abandoned),
	});
	expect(restored).toMatchObject({
		session: {
			measuredSeconds: 60,
			unknownGoalkeeperSeconds: 30,
			participationQuality: "partial",
		},
	});
});

it.each([[[], { version: 999 }]])(
	"explicitly rejects unsupported versions",
	(actions, extra) => {
		expect(read(actions as unknown[], extra)).toEqual({
			status: "unsupported",
		});
	},
);

it.each(["null", "[]", "{}", "{invalid", '{"version":1,"version":1}', " "])(
	"rejects malformed or duplicate-key JSON: %s",
	(raw) => {
		expect(readHandballJournal(raw)).toEqual({ status: "invalid" });
	},
);
it("requires a compact canonical journal and rejects oversize before decoding", () => {
	const raw = JSON.stringify({ ...setup, actions: [] });
	expect(readHandballJournal(` ${raw}`)).toEqual({ status: "invalid" });
	expect(
		readHandballJournal(raw.replace('"version":1', '"version":1,"version":1')),
	).toEqual({ status: "invalid" });
	expect(
		readHandballJournal("x".repeat(MAX_HANDBALL_JOURNAL_BYTES + 1)),
	).toEqual({ status: "invalid" });
	expect(
		readHandballJournal("å".repeat(MAX_HANDBALL_JOURNAL_BYTES / 2 + 1)),
	).toEqual({ status: "invalid" });
	expect(read(Array(MAX_HANDBALL_JOURNAL_ACTIONS + 1).fill(start))).toEqual({
		status: "invalid",
	});
});
it.each([
	{ profileId: "unknown" },
	{ roster: [...setup.roster, 1] },
	{ roster: [1] },
	{ roster: ["name"] },
	{ roster: [1, 2, 3, 4, 5, 6, 7, 0] },
	{ lineup: [1, 2, 3, 4, 5, 6, 9] },
	{ lineup: [1, 1] },
	{ goalkeeper: 8 },
	{ goalkeeper: "player name" },
	{ extra: "untrusted" },
	{ version: "1" },
	{ actions: "not-an-array" },
	{ lineup: null },
])("rejects invalid setup %j", (extra) => {
	expect(read([], extra)).toEqual({ status: "invalid" });
});
it.each([
	[null],
	[{ type: "unknown", elapsedSeconds: 0 }],
	[{ ...start, name: "untrusted" }],
	[{ ...start, elapsedSeconds: "0" }],
	[{ ...start, elapsedSeconds: -1 }],
	[{ type: "stop-clock", elapsedSeconds: 30, reason: "unknown" }],
	[
		{
			...substitution,
			observation: { ...substitution.observation, extra: true },
		},
	],
	[
		{
			...substitution,
			observation: {
				possession: "bad",
				replacedPlayerExited: true,
				officialException: "unknown",
			},
		},
	],
	[{ ...substitution, lineup: [1, 2, 3, 4, 5, 6, "person"] }],
	[{ ...substitution, goalkeeper: true }],
	[{ ...recovery, extra: true }],
	[{ ...recovery, phase: "complete" }],
	[{ ...recovery, clock: "estimated" }],
	[{ ...recovery, half: "1" }],
	[{ ...mark, elapsedSeconds: 1 }],
	[advance],
	[mark],
	[start, start],
	[start, mark, mark],
	[start, mark, advance],
	[start, recovery],
	[start, mark, { ...recovery, half: 3 }],
	[start, { type: "abandon", elapsedSeconds: 0 }, advance],
])("rejects invalid action variant or impossible replay: %j", (...actions) => {
	expect(read(actions)).toEqual({ status: "invalid" });
});
it("replays an explicitly observed lineup without an assessment and pending abandon", () => {
	const lineup = {
		type: "set-lineup",
		elapsedSeconds: 30,
		lineup: substitution.lineup,
		goalkeeper: substitution.goalkeeper,
	} as const;
	const before = apply(apply(initial(), start), lineup);
	const pending = markHandballSessionRecovered(before);
	const abandon = { type: "abandon", elapsedSeconds: 30 } as const;
	expect(read([start, lineup, mark, abandon])).toMatchObject({
		status: "valid",
		session: apply(pending, abandon),
	});
});
it("accepts only sequential session-local roster slots, never externally supplied numeric identifiers", () => {
	const externalId = 900000000000;
	expect(
		read([], {
			roster: [1, 2, 3, 4, 5, 6, 7, externalId],
		}),
	).toEqual({ status: "invalid" });
	expect(
		read([], {
			roster: [2, 1, 3, 4, 5, 6, 7, 8],
		}),
	).toEqual({ status: "invalid" });
	expect(
		read([], {
			roster: [1, 2, 3, 4, 5, 6, 7, 9],
		}),
	).toEqual({ status: "invalid" });
	expect(
		read([
			start,
			{
				...substitution,
				lineup: [1, 2, 3, 4, 5, 6, externalId],
			},
		]),
	).toEqual({ status: "invalid" });
	expect(
		read([
			start,
			{
				...substitution,
				goalkeeper: externalId,
			},
		]),
	).toEqual({ status: "invalid" });
});

it("replays older known-empty sessions but rejects education observations including after recovery", () => {
	const older = {
		profileId: "handball.hf-syd-u16-2026-27.v1",
		goalkeeper: "empty",
	};
	expect(read([start, advance], older)).toMatchObject({
		status: "valid",
		session: { goalkeeper: "empty", measuredSeconds: 30 },
	});
	expect(read([start, advance, mark, recovery], older)).toMatchObject({
		status: "valid",
		session: {
			goalkeeper: "unknown",
			measuredSeconds: 30,
			participationQuality: "partial",
		},
	});
	expect(
		read(
			[start, { type: "stop-clock", elapsedSeconds: 30, reason: "education" }],
			older,
		),
	).toEqual({ status: "invalid" });
	expect(
		read(
			[start, advance, mark, { ...recovery, clock: "education-timeout" }],
			older,
		),
	).toEqual({ status: "invalid" });
});

it("runs guarded roster replacement at the exact action position without changing observed facts", () => {
	const before = apply(initial(), {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: 2,
	});
	const observed = availabilityObservation(
		before,
		[2],
		"unknown",
		"available",
		0,
		false,
	);
	const legacy = JSON.stringify({
		...setup,
		version: 2,
		actions: [
			{
				type: "set-lineup",
				elapsedSeconds: 0,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: 2,
			},
			observed,
		],
	});
	const matchId = "a1234567-1234-4123-8123-123456789abc";
	const raw = beginOrderedHandballJournal(matchId, legacy);
	const first = appendOrderedHandballAction(
		raw,
		prepareOrderedHandballAction(raw, {
			type: "roster-amendment",
			outgoing: 2,
			incoming: 9,
		}),
	);
	const firstState = readOrderedHandballJournal(first);
	expect(firstState).toMatchObject({
		status: "valid",
		rosterRevision: 2,
		amendments: [
			{ actionIndex: 2, afterEventCount: 1, outgoing: 2, incoming: 9 },
		],
		session: {
			goalkeeper: "unknown",
			lineup: [1, 3, 4, 5, 6, 8],
			events: apply(before, observed).events,
		},
	});
	if (firstState.status !== "valid") throw new Error("Expected valid journal");
	expect(firstState.session.players.find((p) => p.id === 9)).toMatchObject({
		availability: "unknown",
		playedSeconds: 0,
	});
	const edit = {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 3, 4, 5, 6, 8],
		goalkeeper: 1,
	} as const;
	const edited = appendOrderedHandballAction(
		first,
		prepareOrderedHandballAction(first, edit),
	);
	const second = appendOrderedHandballAction(
		edited,
		prepareOrderedHandballAction(edited, {
			type: "roster-amendment",
			outgoing: 7,
			incoming: 10,
		}),
	);
	expect(readOrderedHandballJournal(second)).toMatchObject({
		status: "valid",
		rosterRevision: 3,
		amendments: [
			{ actionIndex: 2, afterEventCount: 1, outgoing: 2, incoming: 9 },
			{ actionIndex: 4, afterEventCount: 1, outgoing: 7, incoming: 10 },
		],
		session: { goalkeeper: 1, events: apply(before, observed).events },
	});
	expect(readHandballJournal(second)).toEqual({ status: "unsupported" });
	expect(readHandballJournal(legacy)).toMatchObject({
		status: "valid",
		journal: JSON.parse(legacy),
	});
});

const orderedMatch = "a1234567-1234-4123-8123-123456789abc";
const ordered = (extra = {}) =>
	beginOrderedHandballJournal(
		orderedMatch,
		JSON.stringify({ ...setup, actions: [], ...extra }),
	);
function append(
	raw: string,
	action: Parameters<typeof prepareOrderedHandballAction>[1],
): string {
	return appendOrderedHandballAction(
		raw,
		prepareOrderedHandballAction(raw, action),
	);
}
const replacement = {
	type: "roster-amendment",
	outgoing: 8,
	incoming: 9,
} as const;
const readyKeeper = (goalkeeper: number) =>
	({
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: setup.lineup,
		goalkeeper,
	}) as const;
it("binds prepared controls to the exact actual journal even with identical lineup and event count", () => {
	const raw = ordered();
	const prepared = prepareOrderedHandballAction(raw, start);
	const edited = append(append(raw, readyKeeper(2)), readyKeeper(1));
	const original = readOrderedHandballJournal(raw),
		later = readOrderedHandballJournal(edited);
	if (original.status !== "valid" || later.status !== "valid")
		throw new Error("Expected valid journal");
	expect(later.session).toEqual(original.session);
	expect(() => appendOrderedHandballAction(edited, prepared)).toThrow();
	const replaced = append(raw, replacement);
	expect(readOrderedHandballJournal(replaced)).toMatchObject({
		status: "valid",
		session: { lineup: setup.lineup, events: [] },
	});
	expect(() => appendOrderedHandballAction(replaced, prepared)).toThrow();
	expect(() =>
		appendOrderedHandballAction(
			ordered({ profileId: "handball.hf-syd-u16-2026-27.v1" }),
			prepared,
		),
	).toThrow();
	expect(() =>
		appendOrderedHandballAction(
			beginOrderedHandballJournal(
				"b1234567-1234-4123-8123-123456789abc",
				JSON.stringify({ ...setup, actions: [] }),
			),
			prepared,
		),
	).toThrow();
	const left = append(raw, readyKeeper(2)),
		right = append(raw, readyKeeper(3));
	expect(() =>
		appendOrderedHandballAction(
			right,
			prepareOrderedHandballAction(left, start),
		),
	).toThrow();
	expect(readOrderedHandballJournal(append(left, start))).toMatchObject({
		status: "valid",
		session: { phase: "active-half", goalkeeper: 2 },
	});
});
it("refuses invalid, reused and post-kickoff replacement membership without inferred recovery", () => {
	const raw = ordered();
	for (const action of [
		{ ...replacement, incoming: 1 },
		{ ...replacement, incoming: 0 },
		{ ...replacement, outgoing: 99 },
		{ ...replacement, incoming: Number.MAX_SAFE_INTEGER + 1 },
	])
		expect(() => append(raw, action)).toThrow();
	const replaced = append(raw, replacement);
	expect(() =>
		append(replaced, { ...replacement, outgoing: 9, incoming: 8 }),
	).toThrow();
	const active = append(replaced, start);
	for (const later of [
		active,
		append(active, mark),
		append(active, { type: "end-half", elapsedSeconds: 0 }),
	])
		expect(() =>
			append(later, { ...replacement, outgoing: 9, incoming: 10 }),
		).toThrow();
	expect(readOrderedHandballJournal(replaced)).toMatchObject({
		status: "valid",
		rosterRevision: 2,
	});
});
it("rejects malformed or unguarded ordered entries and unsupported legacy prefixes", () => {
	const raw = append(ordered(), replacement),
		state = readOrderedHandballJournal(raw);
	if (state.status !== "valid") throw new Error("Expected valid journal");
	const entry = state.journal.actions[0];
	if (!entry) throw new Error("Expected replacement");
	for (const invalid of [
		{ ...entry, matchId: "b1234567-1234-4123-8123-123456789abc" },
		{ ...entry, profileId: "handball.hf-syd-u16-2026-27.v1" },
		{ ...entry, actionIndex: 1 },
		{ ...entry, rosterRevision: 2 },
		{ ...entry, extra: 1 },
		{ ...entry, action: { ...replacement, afterEventCount: 0 } },
		replacement,
	])
		expect(
			readOrderedHandballJournal(
				JSON.stringify({ ...state.journal, actions: [invalid] }),
			),
		).toEqual({ status: "invalid" });
	expect(
		readOrderedHandballJournal(
			JSON.stringify({
				...state.journal,
				legacy: { ...state.journal.legacy, actions: [replacement] },
			}),
		),
	).toEqual({ status: "invalid" });
	expect(
		readOrderedHandballJournal(
			JSON.stringify({ ...state.journal, actions: [entry, start] }),
		),
	).toEqual({ status: "invalid" });
	expect(
		readOrderedHandballJournal(
			raw.replace('"actionIndex":0', '"actionIndex":0,"actionIndex":0'),
		),
	).toEqual({ status: "invalid" });
	expect(
		readOrderedHandballJournal(
			JSON.stringify({ ...state.journal, version: 4 }),
		),
	).toEqual({ status: "unsupported" });
	expect(
		readOrderedHandballJournal(
			JSON.stringify({ ...state.journal, unknown: true }),
		),
	).toEqual({ status: "invalid" });
	const prepared = prepareOrderedHandballAction(ordered(), replacement);
	expect(() =>
		appendOrderedHandballAction(ordered(), {
			...prepared,
			entry: JSON.stringify({
				...entry,
				extra: "å".repeat(MAX_HANDBALL_JOURNAL_BYTES),
			}),
		}),
	).toThrow();
	expect(() =>
		appendOrderedHandballAction(ordered(), {
			...prepared,
			entry: prepared.entry.replace(
				'"actionIndex":0',
				'"actionIndex":0,"actionIndex":0',
			),
		}),
	).toThrow();
});
it("preserves exact legacy prefix serialization across guarded appends and leaves the runtime snapshot decoder unsupported", () => {
	const legacy = JSON.stringify({ actions: [], ...setup }),
		raw = beginOrderedHandballJournal(orderedMatch, legacy),
		result = readOrderedHandballJournal(append(raw, replacement));
	if (result.status !== "valid")
		throw new Error("Expected valid ordered journal");
	expect(JSON.stringify(result.journal.legacy)).toBe(legacy);
	const snapshot = {
		confirmed: true,
		journal: result.journal,
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
	};
	for (const identity of [
		{ version: 1 },
		{ version: 2, matchId: orderedMatch },
		{ version: 3, identity: { version: 2, matchId: orderedMatch } },
	])
		expect(
			readHandballSnapshot(JSON.stringify({ ...identity, ...snapshot })),
		).toEqual({ status: "unsupported" });
});
it("keeps actual official play and recovery accounting independent of any planning record", () => {
	const raw = append(ordered(), replacement),
		swap = { ...substitution, lineup: [1, 2, 3, 4, 5, 6, 9] },
		synchronize = { ...recovery, lineup: [1, 2, 3, 4, 5, 6, 9] };
	const ending = { type: "end-half", elapsedSeconds: 1200 } as const;
	const beforeRecovery = [start, advance, swap] as const,
		afterRecovery = [
			synchronize,
			{ type: "advance-clock", elapsedSeconds: 120 },
			ending,
			start,
			ending,
		] as const;
	const complete = [...beforeRecovery, mark, ...afterRecovery].reduce(
		(source, action) => append(source, action),
		raw,
	);
	const independent = createHandballSession(
			[1, 2, 3, 4, 5, 6, 7, 9],
			setup.lineup,
			1,
			setup.profileId,
		),
		actual = beforeRecovery.reduce(
			(session, action) => apply(session, action),
			independent,
		),
		expected = afterRecovery.reduce(
			(session, action) => apply(session, action),
			markHandballSessionRecovered(actual),
		);
	expect(readOrderedHandballJournal(complete)).toMatchObject({
		status: "valid",
		session: expected,
	});
	expect(expected).toMatchObject({
		measuredSeconds: 2340,
		participationQuality: "partial",
		phase: "complete",
	});
});
it("fails closed at ordered journal action, membership and encoded byte bounds", () => {
	const raw = ordered(),
		original = readOrderedHandballJournal(raw);
	if (original.status !== "valid") throw new Error("Expected valid journal");
	const entries = Array.from({ length: 64 }, (_, i) => ({
		matchId: orderedMatch,
		profileId: setup.profileId,
		actionIndex: i,
		rosterRevision: i + 1,
		action: { type: "roster-amendment", outgoing: 8 + i, incoming: 9 + i },
	}));
	const full = JSON.stringify({ ...original.journal, actions: entries });
	expect(readOrderedHandballJournal(full)).toMatchObject({
		status: "valid",
		rosterRevision: 65,
	});
	expect(() =>
		append(full, { type: "roster-amendment", outgoing: 72, incoming: 73 }),
	).toThrow();
	const actions = Array.from({ length: MAX_HANDBALL_JOURNAL_ACTIONS }, () =>
			readyKeeper(1),
		),
		largePrefix = beginOrderedHandballJournal(
			orderedMatch,
			JSON.stringify({ ...setup, actions }),
		);
	expect(readOrderedHandballJournal(largePrefix)).toMatchObject({
		status: "valid",
	});
	expect(() => append(largePrefix, replacement)).toThrow();
	const envelope = (padding: string) => JSON.stringify({ version: 4, padding });
	const overhead = new TextEncoder().encode(envelope("")).length;
	const bounded = "å".repeat(
		Math.floor((MAX_HANDBALL_JOURNAL_BYTES - overhead) / 2),
	);
	expect(readOrderedHandballJournal(envelope(bounded))).toEqual({
		status: "unsupported",
	});
	expect(readOrderedHandballJournal(envelope(`${bounded}å`))).toEqual({
		status: "invalid",
	});
});

it("rejects an otherwise valid ordered journal at the encoded byte limit", () => {
	const original = readOrderedHandballJournal(ordered());
	if (original.status !== "valid") throw new Error("Expected valid journal");
	let session = original.session;
	let raw = ordered();
	let previous = raw;
	const actions: {
		matchId: string;
		profileId: typeof setup.profileId;
		actionIndex: number;
		rosterRevision: number;
		action: ReturnType<typeof availabilityObservation>;
	}[] = [];
	for (
		let index = 0;
		index < MAX_HANDBALL_JOURNAL_ACTIONS &&
		raw.length <= MAX_HANDBALL_JOURNAL_BYTES;
		index++
	) {
		const from =
			index === 0 ? "unknown" : index % 2 === 0 ? "expected" : "available";
		const to = index % 2 === 0 ? "available" : "expected";
		const action = availabilityObservation(session, [8], from, to, 0, false);
		session = apply(session, action);
		actions.push({
			matchId: orderedMatch,
			profileId: setup.profileId,
			actionIndex: index,
			rosterRevision: 1,
			action,
		});
		previous = raw;
		raw = JSON.stringify({ ...original.journal, actions });
	}
	expect(actions.length).toBeLessThan(MAX_HANDBALL_JOURNAL_ACTIONS);
	expect(new TextEncoder().encode(previous).length).toBeLessThanOrEqual(
		MAX_HANDBALL_JOURNAL_BYTES,
	);
	expect(new TextEncoder().encode(raw).length).toBeGreaterThan(
		MAX_HANDBALL_JOURNAL_BYTES,
	);
	expect(readOrderedHandballJournal(previous)).toMatchObject({
		status: "valid",
	});
	expect(readOrderedHandballJournal(raw)).toEqual({ status: "invalid" });
});
