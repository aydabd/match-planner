import { expect, it } from "vitest";
import {
	applyHandballAction as apply,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";
import {
	MAX_HANDBALL_JOURNAL_ACTIONS,
	MAX_HANDBALL_JOURNAL_BYTES,
	readHandballJournal,
} from "../../src/sports/handball/recoveryJournal.js";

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

it.each([
	[[], { version: 2 }],
	[[], { version: 999 }],
])("explicitly rejects unsupported versions", (actions, extra) => {
	expect(read(actions as unknown[], extra)).toEqual({ status: "unsupported" });
});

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
