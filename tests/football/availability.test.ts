import { describe, expect, it } from "vitest";
import type { MatchClock, MatchPlan } from "../../src/core/matchClock.js";
import { createSchedulerState } from "../../src/core/scheduler.js";
import { secondsPlayed } from "../../src/core/timeline.js";
import {
	type ActualPlacement,
	type AvailabilityBaseline,
	type AvailabilityObservation,
	type AvailabilityTimelineEvent,
	type ObservedAvailability,
	replayAvailability,
} from "../../src/sports/football/availability.js";
import { getFormat } from "../../src/sports/football/formations.js";

const plan: MatchPlan = { periods: 2, periodSeconds: 60, rotationSeconds: 20 };
const ids = ["a", "b", "k", "late", "excluded", "unknown"];
const state = () => createSchedulerState(getFormat("7v7"), 20, ids, "k");
const placement = (): ActualPlacement => ({
	assignment: { zones: { back: ["a"] }, bench: ["b"] },
	keeperId: "k",
});
const baseline = (): AvailabilityBaseline => ({
	type: "availabilityBaseline",
	at: 0,
	period: 1,
	revision: 0,
	observed: {
		a: "available",
		b: "available",
		k: "available",
		late: "notArrived",
		excluded: "available",
		unknown: "unknown",
	},
	actual: placement(),
});
const clock = (
	at: number,
	phase: MatchClock["phase"] = "playing",
	period = 1,
): MatchClock => ({
	phase,
	period,
	periodElapsed: at - (period - 1) * 60,
	rotationElapsed: 0,
});
const start = { type: "periodStart", at: 0, period: 1 } as const;
const observe = (
	playerId: string,
	observed: ObservedAvailability,
	actual: ActualPlacement,
	at = 10,
	revision = 2,
): AvailabilityObservation => ({
	type: "availabilityObserved",
	playerId,
	observed,
	actual,
	at,
	period: 1,
	revision,
});
const run = (events: AvailabilityTimelineEvent[], end = clock(20)) =>
	replayAvailability(state(), ["excluded"], plan, events, end);

describe("Football availability replay", () => {
	it("accounts only explicitly observed pitch, bench, absence, exclusion and unknown", () => {
		const result = run([baseline(), start]);
		expect(result?.seconds).toEqual({
			a: {
				played: 20,
				rest: 0,
				notArrived: 0,
				unavailable: 0,
				excluded: 0,
				unknown: 0,
			},
			b: {
				played: 0,
				rest: 20,
				notArrived: 0,
				unavailable: 0,
				excluded: 0,
				unknown: 0,
			},
			k: {
				played: 20,
				rest: 0,
				notArrived: 0,
				unavailable: 0,
				excluded: 0,
				unknown: 0,
			},
			late: {
				played: 0,
				rest: 0,
				notArrived: 20,
				unavailable: 0,
				excluded: 0,
				unknown: 0,
			},
			excluded: {
				played: 0,
				rest: 0,
				notArrived: 0,
				unavailable: 0,
				excluded: 20,
				unknown: 0,
			},
			unknown: {
				played: 0,
				rest: 0,
				notArrived: 0,
				unavailable: 0,
				excluded: 0,
				unknown: 20,
			},
		});
		expect(result?.played).toEqual(
			secondsPlayed(
				[
					start,
					{
						type: "lineup",
						at: 0,
						zones: placement().assignment.zones,
						keeperId: "k",
					},
				],
				20,
			),
		);
	});
	it("retains positive bench rest on withdrawal and returns explicitly to bench", () => {
		const removed = placement();
		removed.assignment.bench = [];
		const result = run([
			baseline(),
			start,
			observe("b", "unavailable", removed),
			observe("b", "available", placement(), 15, 3),
		]);
		expect(result?.seconds.b).toEqual({
			played: 0,
			rest: 15,
			notArrived: 0,
			unavailable: 5,
			excluded: 0,
			unknown: 0,
		});
	});
	it("allows explicit outfield cover or sparse removal but not unrelated edits", () => {
		const covered = {
			assignment: { zones: { back: ["b"] }, bench: [] },
			keeperId: "k",
		};
		expect(
			run([baseline(), start, observe("a", "unavailable", covered)])?.seconds.a
				?.played,
		).toBe(10);
		const sparse = {
			assignment: { zones: { back: [] }, bench: ["b"] },
			keeperId: "k",
		};
		expect(
			run([baseline(), start, observe("a", "unavailable", sparse)])?.actual,
		).toEqual(sparse);
		const unrelated = {
			assignment: { zones: { mid: ["b"] }, bench: [] },
			keeperId: "k",
		};
		expect(
			run([baseline(), start, observe("a", "unavailable", unrelated)]),
		).toBeNull();
	});
	it("rejects tracked keeper vacancy and accepts an explicit available bench replacement", () => {
		const replacement = {
			assignment: { zones: { back: ["a"] }, bench: [] },
			keeperId: "b",
		};
		expect(
			run([baseline(), start, observe("k", "unavailable", replacement)])
				?.actual,
		).toEqual(replacement);
		expect(
			run([
				baseline(),
				start,
				observe("k", "unavailable", { ...placement(), keeperId: null }),
			]),
		).toBeNull();
	});
	it("rejects stale revisions and repeated or retracting observations", () => {
		for (const event of [
			observe("late", "notArrived", placement()),
			observe("a", "unknown", placement()),
			observe("a", "notArrived", placement()),
			observe("late", "available", placement(), 10, 1),
		])
			expect(run([baseline(), start, event])).toBeNull();
	});
	it("keeps expected absence distinct from actual late arrival", () => {
		const actual = placement();
		actual.assignment.bench.push("late");
		const result = run([
			baseline(),
			start,
			observe("late", "available", actual),
		]);
		expect(result?.seconds.late).toMatchObject({ notArrived: 10, rest: 10 });
		expect(
			run([
				baseline(),
				start,
				observe("late", "available", {
					assignment: { zones: { back: ["late"] }, bench: ["b", "a"] },
					keeperId: "k",
				}),
			]),
		).toBeNull();
	});
	it("accounts legacy played time and leaves unproven nonplayed prefix unknown", () => {
		const checkpoint = { ...baseline(), at: 10, revision: 2 };
		const result = run([
			start,
			{ type: "lineup", at: 0, zones: { back: ["a"] }, keeperId: "k" },
			checkpoint,
		]);
		expect(result?.seconds.a).toMatchObject({ played: 20, unknown: 0 });
		expect(result?.seconds.b).toMatchObject({ unknown: 10, rest: 10 });
		expect(result?.seconds.late).toMatchObject({ unknown: 10, notArrived: 10 });
	});
	it("counts no time during breaks and preserves same-second ordering", () => {
		const actual = placement();
		actual.assignment.bench.push("late");
		const arrived = {
			...observe("late", "available", actual, 60, 3),
			period: 1,
		};
		const result = run(
			[
				baseline(),
				start,
				{ type: "periodEnd", at: 60, period: 1 },
				arrived,
				{ type: "periodStart", at: 60, period: 2 },
			],
			clock(70, "playing", 2),
		);
		expect(result?.seconds.late).toMatchObject({ notArrived: 60, rest: 10 });
		for (const totals of Object.values(result?.seconds ?? {}))
			expect(Object.values(totals).reduce((a, b) => a + b, 0)).toBe(70);
	});
	it("rejects malformed pairing, duplicate ids, excluded placement, out-of-order time and invalid period", () => {
		const duplicate = placement();
		duplicate.assignment.bench.push("a");
		const excluded = placement();
		excluded.assignment.bench.push("excluded");
		for (const initial of [
			{ ...baseline(), actual: duplicate },
			{ ...baseline(), actual: excluded },
			{
				...baseline(),
				observed: { ...baseline().observed, extra: "unknown" as const },
			},
		])
			expect(run([initial, start])).toBeNull();
		for (const event of [
			observe("late", "available", placement(), -1),
			observe("late", "available", placement(), 1.5),
			observe("late", "available", placement(), 21),
			{ ...observe("late", "available", placement()), period: 2 },
		])
			expect(run([baseline(), start, event])).toBeNull();
	});
	it("replays explicit ordinary assignment snapshots without crediting inferred bench", () => {
		const actual = {
			assignment: { zones: { back: ["b"] }, bench: [] },
			keeperId: "k",
		};
		const result = run([
			baseline(),
			start,
			{
				type: "availabilityAssignment",
				at: 10,
				period: 1,
				revision: 2,
				actual,
			},
		]);
		expect(result?.seconds.a).toMatchObject({ played: 10, unknown: 10 });
		expect(result?.seconds.b).toMatchObject({ played: 10, rest: 10 });
	});
});

describe("availability boundaries", () => {
	it("rejects sparse arrays rather than treating holes as slots", () => {
		const actual = placement();
		actual.assignment.bench.length = 2;
		expect(run([{ ...baseline(), actual }, start])).toBeNull();
	});
	it("rejects a baseline which rewrites legacy actual placement", () => {
		const initial = { ...baseline(), revision: 2, at: 10 };
		expect(
			run([
				start,
				{ type: "lineup", at: 0, zones: { back: ["b"] }, keeperId: "k" },
				initial,
			]),
		).toBeNull();
	});
	it("rejects duplicated and out-of-order period boundaries", () => {
		expect(run([baseline(), start, start])).toBeNull();
		expect(
			run([baseline(), start, { type: "periodEnd", period: 1, at: 10 }]),
		).toBeNull();
		expect(
			run([baseline(), start, { type: "periodStart", period: 2, at: 10 }]),
		).toBeNull();
	});
	it("accepts actual shortened match end without retrocredit", () => {
		const result = run(
			[baseline(), start, { type: "periodEnd", period: 1, at: 12 }],
			clock(12, "finished"),
		);
		expect(result?.seconds.a?.played).toBe(12);
		expect(result?.seconds.b?.rest).toBe(12);
	});
	it("rejects invalid clock elapsed and revision even when assignment is valid", () => {
		expect(
			run([baseline(), start], { ...clock(20), rotationElapsed: 21 }),
		).toBeNull();
		expect(
			run([
				baseline(),
				start,
				observe("late", "available", placement(), 10, 2.1),
			]),
		).toBeNull();
	});
	it("rejects prototype-colliding roster ids unsupported by legacy played projection", () => {
		const roster = createSchedulerState(getFormat("7v7"), 20, ["constructor"]);
		const initial: AvailabilityBaseline = {
			type: "availabilityBaseline",
			at: 0,
			period: 1,
			revision: 0,
			observed: { constructor: "available" as const },
			actual: {
				keeperId: null,
				assignment: { zones: { back: ["constructor"] }, bench: [] },
			},
		};
		expect(
			replayAvailability(roster, [], plan, [initial, start], clock(10)),
		).toBeNull();
	});
	it("does not mutate the source timeline or scheduler", () => {
		const roster = state();
		const events = [baseline(), start];
		const prior = structuredClone({ roster, events });
		const result = replayAvailability(
			roster,
			["excluded"],
			plan,
			events,
			clock(10),
		);
		result?.actual.assignment.bench.push("late");
		expect({ roster, events }).toEqual(prior);
	});
	it("accepts every allowed status transition and rejects every other transition", () => {
		const statuses: ObservedAvailability[] = [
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
				const initial = baseline();
				initial.observed.unknown = from;
				expect(
					run([initial, start, observe("unknown", to, placement())]) !== null,
					`${from}:${to}`,
				).toBe(allowed.includes(`${from}:${to}`));
			}
	});
});

it("withdraws the tracked keeper with explicit field replacement, without inferring a third cover", () => {
	const replacement = {
		keeperId: "a",
		assignment: { zones: { back: [] }, bench: ["b"] },
	};
	expect(
		run([baseline(), start, observe("k", "unavailable", replacement)])?.actual,
	).toEqual(replacement);
	expect(
		run([
			baseline(),
			start,
			observe("k", "unavailable", {
				keeperId: "a",
				assignment: { zones: { back: ["b"] }, bench: [] },
			}),
		]),
	).toBeNull();
});

it("uses only explicit post-baseline assignment while retaining non-mutating coach timeline notes", () => {
	const note = {
		type: "coachChange",
		kind: "manual",
		at: 10,
		period: 1,
	} as const;
	expect(run([baseline(), start, note])?.seconds.b?.rest).toBe(20);
	expect(
		run([
			baseline(),
			start,
			{ type: "lateArrival", at: 10, period: 1, playerId: "late" },
		]),
	).toBeNull();
	expect(
		run([
			baseline(),
			start,
			{ type: "outForMatch", at: 10, period: 1, playerId: "a" },
		]),
	).toBeNull();
	expect(
		run([
			baseline(),
			start,
			{ type: "lineup", at: 10, zones: { back: ["b"] }, keeperId: "k" },
		]),
	).toBeNull();
});

it("requires exactly one baseline and exact roster and policy exclusion identities", () => {
	expect(run([start])).toBeNull();
	expect(
		run([baseline(), start, { ...baseline(), at: 10, revision: 2 }]),
	).toBeNull();
	const duplicated = state();
	duplicated.order.push("a");
	expect(
		replayAvailability(
			duplicated,
			["excluded"],
			plan,
			[baseline(), start],
			clock(10),
		),
	).toBeNull();
	expect(
		replayAvailability(
			state(),
			["missing"],
			plan,
			[baseline(), start],
			clock(10),
		),
	).toBeNull();
});

it("rejects unsupported event discriminator at the replay boundary", () => {
	const malformed = {
		type: "unexpected",
		at: 10,
		period: 1,
	} as unknown as AvailabilityTimelineEvent;
	expect(run([baseline(), start, malformed])).toBeNull();
});

it("records no ticks during preparation or a paused period break", () => {
	const prepared = run([baseline()], clock(0, "beforeKickoff"));
	expect(prepared?.seconds.b?.rest).toBe(0);
	const paused = run(
		[baseline(), start, { type: "periodEnd", at: 60, period: 1 }],
		clock(60, "periodBreak"),
	);
	expect(paused?.seconds.b?.rest).toBe(60);
	expect(
		run(
			[baseline(), start, { type: "periodEnd", at: 60, period: 1 }],
			clock(60, "finished"),
		)?.seconds.b?.rest,
	).toBe(60);
});

it("distinguishes observed absence and unknown time from policy exclusion", () => {
	const initial = baseline();
	initial.observed.excluded = "unknown";
	const timeline: AvailabilityTimelineEvent[] = [
		initial,
		start,
		observe("excluded", "notArrived", placement(), 5, 2),
		observe("excluded", "unavailable", placement(), 10, 3),
		observe("excluded", "available", placement(), 15, 4),
	];
	expect(run(timeline)?.seconds.excluded).toEqual({
		played: 0,
		rest: 0,
		unknown: 5,
		notArrived: 5,
		unavailable: 5,
		excluded: 5,
	});
});
