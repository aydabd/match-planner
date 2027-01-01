import { describe, expect, it } from "vitest";
import {
	type EasyAvailabilityBaseline,
	type EasyAvailabilityEvent,
	MAX_EASY_AVAILABILITY_EVENTS,
	type ObservedEligibility,
	readEasyAvailability,
	replayEasyAvailability,
} from "../../src/sports/basketball/easyAvailability.js";
import {
	applyBasketballAction as apply,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";

const profileId = "basketball.easy-basket-orange-u11.v1";
const initial = (): EasyAvailabilityBaseline => ({
	kind: "fresh",
	profileId,
	selected: [1, 3, 7, 9, 12],
	expectedLater: [20],
	observed: {
		1: "available",
		3: "available",
		7: "available",
		9: "available",
		12: "available",
		20: "notArrived",
	},
	lineup: [1, 3, 7, 9],
});
const start: EasyAvailabilityEvent = {
	type: "clock",
	action: { type: "start-period" },
	revision: 0,
	at: 0,
	period: 1,
};
const advance = (
	at: number,
	revision: number,
	period = 1,
): EasyAvailabilityEvent => ({
	type: "clock",
	action: { type: "advance-clock", elapsedSeconds: at },
	revision,
	at,
	period,
});
const observe = (
	id: number,
	status: ObservedEligibility,
	lineup: readonly number[],
	at: number,
	revision: number,
	period = 1,
): EasyAvailabilityEvent => ({
	type: "observed",
	id,
	status,
	lineup,
	at,
	revision,
	period,
});
const placement = (
	lineup: readonly number[],
	at: number,
	revision: number,
	period = 1,
): EasyAvailabilityEvent => ({
	type: "assignment",
	lineup,
	at,
	revision,
	period,
});
const replay = (events: EasyAvailabilityEvent[], baseline = initial()) =>
	replayEasyAvailability(baseline, events);

describe("Easy Basket observed eligibility", () => {
	it("preserves stable selected and explicitly opted-in numeric IDs, with existing played projection", () => {
		const result = replay([start, advance(20, 1)]);
		expect(result?.seconds).toEqual({
			1: { played: 20, rest: 0, notArrived: 0, unavailable: 0, unknown: 0 },
			3: { played: 20, rest: 0, notArrived: 0, unavailable: 0, unknown: 0 },
			7: { played: 20, rest: 0, notArrived: 0, unavailable: 0, unknown: 0 },
			9: { played: 20, rest: 0, notArrived: 0, unavailable: 0, unknown: 0 },
			12: { played: 0, rest: 20, notArrived: 0, unavailable: 0, unknown: 0 },
			20: { played: 0, rest: 0, notArrived: 20, unavailable: 0, unknown: 0 },
		});
		const old = apply(
			apply(
				createBasketballSession([1, 3, 7, 9, 12], [1, 3, 7, 9], profileId),
				{ type: "start-period" },
			),
			{ type: "advance-clock", elapsedSeconds: 20 },
		);
		expect(old.players.map((p) => result?.seconds[p.id]?.played)).toEqual(
			old.players.map((p) => p.playedSeconds),
		);
		expect(result?.eligibility).toMatchObject({
			kind: "eligible",
			ids: [1, 3, 7, 9, 12],
			revision: 1,
		});
	});
	it("records explicit arrival and return on bench, not court and not retroactively", () => {
		const events = [
			start,
			advance(10, 1),
			observe(20, "available", [1, 3, 7, 9], 10, 2),
			advance(20, 3),
			observe(12, "unavailable", [1, 3, 7, 9], 20, 4),
			advance(25, 5),
			observe(12, "available", [1, 3, 7, 9], 25, 6),
			advance(30, 7),
		];
		const result = replay(events);
		expect(result?.seconds[20]).toEqual({
			played: 0,
			rest: 20,
			notArrived: 10,
			unavailable: 0,
			unknown: 0,
		});
		expect(result?.seconds[12]).toEqual({
			played: 0,
			rest: 25,
			notArrived: 0,
			unavailable: 5,
			unknown: 0,
		});
		expect(
			replay([start, observe(20, "available", [1, 3, 7, 20], 0, 1)]),
		).toBeNull();
		expect(
			replay([start, observe(2, "available", [1, 3, 7, 9], 0, 1)]),
		).toBeNull();
	});
	it("preserves accepted full-lineup substitutions and timing assessments in actual order", () => {
		const events = [
			start,
			advance(10, 1),
			placement([1, 12, 7, 9], 10, 2),
			observe(3, "unavailable", [1, 12, 7, 9], 10, 3),
			observe(20, "available", [1, 12, 7, 9], 10, 4),
			observe(7, "unavailable", [1, 12, 20, 9], 10, 5),
		];
		const original = apply(
			apply(
				createBasketballSession([1, 3, 7, 9, 12, 20], [1, 3, 7, 9], profileId),
				{ type: "start-period" },
			),
			{ type: "advance-clock", elapsedSeconds: 10 },
		);
		const first = apply(original, {
			type: "set-lineup",
			lineup: [1, 12, 7, 9],
		});
		const final = apply(first, { type: "set-lineup", lineup: [1, 12, 20, 9] });
		expect(replay(events)?.session).toEqual(final);
	});
	it("supports explicit sparse withdrawal and fill, conserving actual player-seconds", () => {
		const events = [
			start,
			advance(10, 1),
			observe(3, "unavailable", [1, 7, 9], 10, 2),
			advance(15, 3),
			placement([1, 12, 7, 9], 15, 4),
			advance(20, 5),
		];
		const result = replay(events);
		expect(result?.seconds[3]).toMatchObject({ played: 10, unavailable: 10 });
		expect(result?.seconds[12]).toMatchObject({ played: 5, rest: 15 });
		expect(
			Object.values(result?.seconds ?? {}).reduce(
				(sum, row) => sum + row.played,
				0,
			),
		).toBe(75);
		for (const row of Object.values(result?.seconds ?? {}))
			expect(Object.values(row).reduce((a, b) => a + b, 0)).toBe(20);
	});
	it("requires a recorded withdrawal before vacancy and permits only filling a vacant place", () => {
		expect(replay([start, placement([1, 7, 9], 0, 1)])).toBeNull();
		const sparse = [start, observe(3, "unavailable", [1, 7, 9], 0, 1)];
		expect(replay([...sparse, placement([1, 12, 9], 0, 2)])).toBeNull();
		expect(replay([...sparse, placement([12, 7, 9, 1], 0, 2)])).toBeNull();
		const filled = replay([...sparse, placement([1, 12, 7, 9], 0, 2)]);
		expect(filled?.session.lineup).toEqual([1, 12, 7, 9]);
		expect(filled?.session.substitutions).toEqual([]);
	});
	it("permits an exact eligible bench cover and rejects unrelated edits", () => {
		expect(
			replay([start, observe(3, "unavailable", [1, 12, 7, 9], 0, 1)])?.session
				.lineup,
		).toEqual([1, 12, 7, 9]);
		for (const next of [
			[1, 20, 7, 9],
			[12, 7, 9, 1],
			[1, 12, 7],
			[1, 12, 7, 7],
		])
			expect(replay([start, observe(3, "unavailable", next, 0, 1)])).toBeNull();
	});
	it("reports insufficient eligible membership without automatically changing the court", () => {
		const result = replay([
			start,
			observe(3, "unavailable", [1, 7, 9], 0, 1),
			observe(12, "unavailable", [1, 7, 9], 0, 2),
		]);
		expect(result?.eligibility).toEqual({
			kind: "insufficient",
			ids: [1, 7, 9],
			required: 4,
			revision: 3,
		});
		expect(result?.session.lineup).toEqual([1, 7, 9]);
		expect(
			replay([
				start,
				observe(3, "unavailable", [1, 7, 9], 0, 1),
				placement([1, 12, 7, 9], 0, 1),
			]),
		).toBeNull();
	});
	it("checks the full observed status transition matrix", () => {
		const statuses: ObservedEligibility[] = [
			"unknown",
			"notArrived",
			"available",
			"unavailable",
		];
		const allowed = [
			"unknown:notArrived",
			"unknown:available",
			"unknown:unavailable",
			"notArrived:available",
			"notArrived:unavailable",
			"available:unavailable",
			"unavailable:available",
		];
		for (const from of statuses)
			for (const to of statuses) {
				const base = initial();
				base.observed[20] = from;
				expect(
					replay([start, observe(20, to, [1, 3, 7, 9], 0, 1)], base) !== null,
					`${from}:${to}`,
				).toBe(allowed.includes(`${from}:${to}`));
			}
	});
	it("rejects malformed, duplicate, or over-capacity match membership without renumbering", () => {
		for (const base of [
			{ ...initial(), selected: [1, 3, 7, 9, 12, 20] },
			{ ...initial(), expectedLater: [20, 20] },
			{ ...initial(), expectedLater: [0] },
			{ ...initial(), expectedLater: [1.5] },
			{
				...initial(),
				selected: Array.from({ length: 20 }, (_, i) => i + 1),
				expectedLater: [21],
			},
			{
				...initial(),
				observed: { ...initial().observed, 2: "available" as const },
			},
			{ ...initial(), lineup: [1, 3, 7, 20] },
		])
			expect(replay([], base)).toBeNull();
	});
	it("credits no stopped or break time, and accepts observations in deterministic same-second order", () => {
		const stop: EasyAvailabilityEvent = {
			type: "clock",
			action: { type: "stop-clock" },
			at: 10,
			period: 1,
			revision: 2,
		};
		const resume: EasyAvailabilityEvent = {
			type: "clock",
			action: { type: "resume-clock" },
			at: 10,
			period: 1,
			revision: 4,
		};
		const end: EasyAvailabilityEvent = {
			type: "clock",
			action: { type: "end-period" },
			at: 240,
			period: 1,
			revision: 6,
		};
		const startTwo: EasyAvailabilityEvent = {
			type: "clock",
			action: { type: "start-period" },
			at: 240,
			period: 2,
			revision: 8,
		};
		const events = [
			start,
			advance(10, 1),
			stop,
			observe(20, "available", [1, 3, 7, 9], 10, 3),
			resume,
			advance(240, 5),
			end,
			placement([1, 20, 7, 9], 240, 7),
			startTwo,
			advance(250, 9, 2),
		];
		expect(replay(events)?.seconds[20]).toEqual({
			played: 10,
			rest: 230,
			notArrived: 10,
			unavailable: 0,
			unknown: 0,
		});
		expect(replay([start, advance(10, 1), stop, advance(11, 3)])).toBeNull();
		expect(
			replay([
				start,
				advance(240, 1),
				{ ...end, revision: 2 },
				advance(241, 3),
			]),
		).toBeNull();
	});
	it("rejects stale/repeated and invalid clock or actual events", () => {
		for (const event of [
			advance(-1, 1),
			advance(241, 1),
			advance(1.5, 1),
			advance(10, 0),
			advance(10, 1, 2),
			advance(0, 1),
			placement([1, 3, 7, 9], 0, 1),
			placement([1, 3, 7, 9, 12], 0, 1),
			placement([1, 3, 7, 20], 0, 1),
		])
			expect(replay([start, event])).toBeNull();
	});
	it("legacy accepted played facts persist, nonplayed prefix remains unknown for the exact prior roster", () => {
		const legacy = apply(
			apply(
				createBasketballSession([1, 3, 7, 9, 12], [1, 3, 7, 9], profileId),
				{ type: "start-period" },
			),
			{ type: "advance-clock", elapsedSeconds: 10 },
		);
		const base: EasyAvailabilityBaseline = {
			...initial(),
			kind: "legacy",
			expectedLater: [],
			observed: {
				1: "available",
				3: "available",
				7: "available",
				9: "available",
				12: "available",
			},
			checkpoint: {
				schemaVersion: 1,
				savedWallMs: 10_000,
				elapsedMs: 10_000,
				state: legacy,
			},
		};
		const result = replay([advance(20, 0)], base);
		expect(result?.seconds[1]).toMatchObject({ played: 20, unknown: 0 });
		expect(result?.seconds[12]).toMatchObject({ unknown: 10, rest: 10 });
		expect(result?.seconds[20]).toBeUndefined();
		expect(replay([], { ...base, lineup: [1, 3, 7] })).toBeNull();
	});
});

it("rejects malformed or extra JSON fields instead of throwing or accepting payloads", () => {
	const cases: [unknown, unknown][] = [
		[null, []],
		[[], []],
		[{ ...initial(), kind: "unsupported" }, []],
		[{ ...initial(), checkpoint: null }, []],
		[
			{
				...initial(),
				profileId: "basketball.standard-senior-fiba-2026-v1-1.v1",
			},
			[],
		],
		[{ ...initial(), selected: null }, []],
		[{ ...initial(), selected: ["1", 3, 7, 9] }, []],
		[{ ...initial(), expectedLater: {} }, []],
		[{ ...initial(), lineup: null }, []],
		[{ ...initial(), observed: null }, []],
		[{ ...initial(), observed: { ...initial().observed, 20: "arriving" } }, []],
		[
			{
				...initial(),
				observed: { ...initial().observed, 20: { name: "synthetic" } },
			},
			[],
		],
		[{ ...initial(), note: "synthetic" }, []],
		[initial(), null],
		[initial(), {}],
		[initial(), [null]],
		[initial(), [{ ...start, action: null }]],
		[initial(), [{ ...start, action: [] }]],
		[initial(), [{ ...start, action: { type: "unsupported" } }]],
		[initial(), [{ ...start, action: { ...start.action, note: "synthetic" } }]],
		[initial(), [{ ...start, note: "synthetic" }]],
		[
			initial(),
			[
				start,
				{
					...advance(10, 1),
					action: { type: "advance-clock", elapsedSeconds: "10" },
				},
			],
		],
		[
			initial(),
			[
				start,
				{ ...observe(20, "available", [1, 3, 7, 9], 0, 1), status: "arriving" },
			],
		],
		[
			initial(),
			[start, { ...observe(20, "available", [1, 3, 7, 9], 0, 1), id: "20" }],
		],
		[
			initial(),
			[
				start,
				{ ...observe(20, "available", [1, 3, 7, 9], 0, 1), lineup: null },
			],
		],
		[initial(), [start, { ...placement([1, 12, 7, 9], 0, 1), lineup: {} }]],
		[
			initial(),
			[start, { ...placement([1, 12, 7, 9], 0, 1), note: "synthetic" }],
		],
	];
	for (const [baseline, events] of cases)
		expect(replayEasyAvailability(baseline, events)).toBeNull();
});

it("returns a copied numeric recording and its derived projection from parsed JSON", () => {
	const baseline = initial();
	const events = [
		start,
		advance(10, 1),
		observe(3, "unavailable", [1, 7, 9], 10, 2),
	];
	const raw: unknown = JSON.parse(JSON.stringify({ baseline, events }));
	const recorded = readEasyAvailability(raw);
	expect(recorded).toEqual({
		baseline,
		events,
		projection: replay(events, baseline),
	});
	const copied = readEasyAvailability({ baseline, events });
	expect(copied?.baseline).not.toBe(baseline);
	expect(copied?.baseline.selected).not.toBe(baseline.selected);
	expect(copied?.baseline.observed).not.toBe(baseline.observed);
	expect(copied?.events[1]).not.toBe(events[1]);
	expect(copied?.events).not.toBe(events);
	expect(readEasyAvailability(null)).toBeNull();
	expect(
		readEasyAvailability({
			baseline,
			events,
			projection: recorded?.projection,
		}),
	).toBeNull();
	expect(readEasyAvailability({ baseline })).toBeNull();
	expect(
		readEasyAvailability({
			baseline,
			events: Object.assign([...events], { note: "synthetic" }),
		}),
	).toBeNull();
	expect(
		readEasyAvailability({
			baseline: {
				...baseline,
				observed: { ...baseline.observed, "01": "available" },
			},
			events,
		}),
	).toBeNull();
});

it("accepts the exact legacy checkpoint through the same recording boundary without inventing prefix rest", () => {
	const checkpointState = apply(
		apply(createBasketballSession([1, 3, 7, 9, 12], [1, 3, 7, 9], profileId), {
			type: "start-period",
		}),
		{ type: "advance-clock", elapsedSeconds: 10 },
	);
	const baseline: EasyAvailabilityBaseline = {
		kind: "legacy",
		profileId,
		selected: [1, 3, 7, 9, 12],
		expectedLater: [],
		observed: {
			1: "available",
			3: "available",
			7: "available",
			9: "available",
			12: "available",
		},
		lineup: [1, 3, 7, 9],
		checkpoint: {
			schemaVersion: 1,
			elapsedMs: 10_000,
			savedWallMs: 10_000,
			state: checkpointState,
		},
	};
	const events = [advance(20, 0)];
	const raw: unknown = JSON.parse(JSON.stringify({ baseline, events }));
	const recording = readEasyAvailability(raw);
	expect(recording?.baseline).toEqual(baseline);
	expect(recording?.events).toEqual(events);
	expect(recording?.projection.seconds[12]).toEqual({
		played: 0,
		rest: 10,
		notArrived: 0,
		unavailable: 0,
		unknown: 10,
	});
	expect(
		readEasyAvailability({
			baseline: { ...baseline, checkpoint: null },
			events,
		}),
	).toBeNull();
	expect(
		readEasyAvailability({
			baseline: {
				...baseline,
				checkpoint: { ...baseline.checkpoint, name: "synthetic" },
			},
			events,
		}),
	).toBeNull();
});

it("bounds accepted events without silently truncating the recorded actions", () => {
	const baseline = initial();
	const events = Array.from(
		{ length: MAX_EASY_AVAILABILITY_EVENTS },
		(_, revision) =>
			observe(
				12,
				revision % 2 === 0 ? "unavailable" : "available",
				baseline.lineup,
				0,
				revision,
				0,
			),
	);
	const recording = readEasyAvailability({ baseline, events });
	expect(recording?.projection.revision).toBe(MAX_EASY_AVAILABILITY_EVENTS);
	expect(recording?.events).toEqual(events);
	expect(
		readEasyAvailability({
			baseline,
			events: [
				...events,
				observe(12, "unavailable", baseline.lineup, 0, events.length, 0),
			],
		}),
	).toBeNull();
});

it("uses explicit Easy capacity at twenty total IDs and preserves all nonconsecutive identifiers", () => {
	const selected = Array.from({ length: 19 }, (_, i) => (i + 1) * 3);
	const expectedLater = [100];
	const observed = Object.fromEntries(
		[...selected, ...expectedLater].map(
			(id) => [id, id === 100 ? "notArrived" : "available"] as const,
		),
	);
	const result = replay([], {
		kind: "fresh",
		profileId,
		selected,
		expectedLater,
		observed,
		lineup: selected.slice(0, 4),
	});
	expect(Object.keys(result?.seconds ?? {})).toHaveLength(20);
	expect(result?.eligibility.ids).toEqual(selected);
});

it("uses the selected three-player Easy profile rather than hardcoding four", () => {
	const base: EasyAvailabilityBaseline = {
		...initial(),
		profileId: "basketball.easy-basket-blue-u8-u9.v1",
		lineup: [1, 3, 7],
	};
	expect(replay([start, advance(20, 1)], base)?.eligibility.required).toBe(3);
	expect(replay([], { ...base, lineup: [1, 3, 7, 9] })).toBeNull();
});

it("records explicit ready-phase eligibility and does not infer a future observation", () => {
	const base = initial();
	base.observed[20] = "unknown";
	const result = replay(
		[
			observe(20, "available", [1, 3, 7, 9], 0, 0, 0),
			{ ...start, revision: 1 },
			advance(12, 2),
		],
		base,
	);
	expect(result?.seconds[20]).toEqual({
		played: 0,
		rest: 12,
		notArrived: 0,
		unavailable: 0,
		unknown: 0,
	});
});

it("refuses an unsupported profile, unknown event, and legacy clock lineup command", () => {
	const wrong = {
		...initial(),
		profileId: "unsupported",
	} as unknown as EasyAvailabilityBaseline;
	const event = {
		type: "unsupported",
		at: 0,
		period: 0,
		revision: 0,
	} as unknown as EasyAvailabilityEvent;
	const badClock = {
		type: "clock",
		action: { type: "set-lineup", lineup: [1, 3, 7, 12] },
		at: 0,
		period: 1,
		revision: 1,
	} as unknown as EasyAvailabilityEvent;
	expect(replay([], wrong)).toBeNull();
	expect(replay([event])).toBeNull();
	expect(replay([start, badClock])).toBeNull();
});

it("rejects corrupted legacy accepted played totals and does not mutate input", () => {
	const state = apply(
		apply(createBasketballSession([1, 3, 7, 9, 12], [1, 3, 7, 9], profileId), {
			type: "start-period",
		}),
		{ type: "advance-clock", elapsedSeconds: 10 },
	);
	const checkpoint = {
		schemaVersion: 1 as const,
		savedWallMs: 10_000,
		elapsedMs: 10_000,
		state,
	};
	const base: EasyAvailabilityBaseline = {
		...initial(),
		kind: "legacy",
		expectedLater: [],
		observed: {
			1: "available",
			3: "available",
			7: "available",
			9: "available",
			12: "available",
		},
		checkpoint,
	};
	const events = [advance(20, 0)];
	const before = structuredClone({ base, events });
	const result = replay(events, base);
	expect(result?.seconds[1]?.played).toBe(20);
	if (result) result.observed[12] = "unavailable";
	expect({ base, events }).toEqual(before);
	expect(
		replay([], {
			...base,
			checkpoint: {
				...checkpoint,
				state: {
					...state,
					players: state.players.map((p) => ({ ...p, playedSeconds: 0 })),
				},
			},
		}),
	).toBeNull();
});

it("keeps final complete observation immutable and rejects additional changes", () => {
	const events: EasyAvailabilityEvent[] = [];
	for (let period = 1; period <= 8; period++) {
		events.push({
			type: "clock",
			action: { type: "start-period" },
			revision: events.length,
			at: (period - 1) * 240,
			period,
		});
		events.push(advance(period * 240, events.length, period));
		events.push({
			type: "clock",
			action: { type: "end-period" },
			revision: events.length,
			at: period * 240,
			period,
		});
	}
	const result = replay(events);
	expect(result?.session.phase).toBe("complete");
	expect(result?.seconds[12]?.rest).toBe(1920);
	expect(
		replay([
			...events,
			observe(20, "available", [1, 3, 7, 9], 1920, events.length, 8),
		]),
	).toBeNull();
});

it("refuses kickoff with a sparse court until the coach explicitly fills the vacancy", () => {
	const base = { ...initial(), lineup: [1, 3, 7] };
	expect(replay([start], base)).toBeNull();
	const filled = replay(
		[placement([1, 3, 7, 9], 0, 0, 0), { ...start, revision: 1 }],
		base,
	);
	expect(filled?.session.phase).toBe("active-period");
});

it("measures sparse active play, but refuses starting the next period until explicit fill", () => {
	const periodEnd: EasyAvailabilityEvent = {
		type: "clock",
		action: { type: "end-period" },
		revision: 4,
		at: 240,
		period: 1,
	};
	const nextStart: EasyAvailabilityEvent = {
		type: "clock",
		action: { type: "start-period" },
		revision: 5,
		at: 240,
		period: 2,
	};
	const events = [
		start,
		advance(10, 1),
		observe(3, "unavailable", [1, 7, 9], 10, 2),
		advance(240, 3),
		periodEnd,
	];
	expect(replay(events)?.seconds[7]?.played).toBe(240);
	expect(replay(events)?.seconds[3]?.played).toBe(10);
	expect(replay([...events, nextStart])).toBeNull();
	expect(
		replay([
			...events,
			placement([1, 12, 7, 9], 240, 5),
			{ ...nextStart, revision: 6 },
		])?.session.period,
	).toBe(2);
});

it("rejects new expected-later identities when adopting the exact legacy roster", () => {
	const state = apply(
		apply(createBasketballSession([1, 3, 7, 9, 12], [1, 3, 7, 9], profileId), {
			type: "start-period",
		}),
		{ type: "advance-clock", elapsedSeconds: 10 },
	);
	const base: EasyAvailabilityBaseline = {
		...initial(),
		kind: "legacy",
		checkpoint: {
			schemaVersion: 1,
			savedWallMs: 10_000,
			elapsedMs: 10_000,
			state,
		},
	};
	expect(replay([], base)).toBeNull();
});

it("refuses adopting a fresh eligibility baseline from a completed legacy checkpoint", () => {
	let state = createBasketballSession(
		[1, 3, 7, 9, 12],
		[1, 3, 7, 9],
		profileId,
	);
	for (let period = 1; period <= 8; period++) {
		state = apply(state, { type: "start-period" });
		state = apply(state, {
			type: "advance-clock",
			elapsedSeconds: period * 240,
		});
		state = apply(state, { type: "end-period" });
	}
	const base: EasyAvailabilityBaseline = {
		...initial(),
		kind: "legacy",
		expectedLater: [],
		observed: {
			1: "available",
			3: "available",
			7: "available",
			9: "available",
			12: "available",
		},
		checkpoint: {
			schemaVersion: 1,
			savedWallMs: 1_920_000,
			elapsedMs: 1_920_000,
			state,
		},
	};
	expect(replay([], base)).toBeNull();
});
