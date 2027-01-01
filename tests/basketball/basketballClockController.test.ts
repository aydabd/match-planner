import { describe, expect, it } from "vitest";
import {
	createBasketballController,
	createEasyBasketballController,
	restoreBasketballController,
	restoreEasyBasketballController,
} from "../../src/sports/basketball/clockController.js";

import {
	type EasyAvailabilityBaseline,
	EasyAvailabilityCapacityError,
	MAX_EASY_AVAILABILITY_EVENTS,
	readEasyAvailability,
} from "../../src/sports/basketball/easyAvailability.js";

function setup() {
	let now = 0;
	const controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => now,
		"basketball.easy-basket-orange-u11.v1",
	);
	return {
		...controller,
		at: (ms: number) => {
			now = ms;
		},
	};
}

describe("basketball observed clock", () => {
	it("does not run before an explicit start, and handles delayed ticks", () => {
		const c = setup();
		c.at(12000);
		expect(c.read().elapsedSeconds).toBe(0);
		c.dispatch({ type: "start-period" });
		c.at(25100);
		expect(c.read().elapsedSeconds).toBe(13);
		expect(c.read().players.map((p) => p.playedSeconds)).toEqual([
			13, 13, 13, 13, 0,
		]);
	});
	it("observes time before substitutions without resetting the wall-clock anchor", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(10300);
		const s = c.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
		expect(s.substitutions[0]).toMatchObject({
			elapsedSeconds: 10,
			assessment: "deviation",
		});
		c.at(20500);
		expect(c.read().players.map((p) => p.playedSeconds)).toEqual([
			10, 20, 20, 20, 10,
		]);
	});
	it("preserves partial elapsed seconds through stop/resume and ignores stopped wall time", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(600);
		c.dispatch({ type: "stop-clock" });
		c.at(10600);
		expect(c.read().elapsedSeconds).toBe(0);
		c.dispatch({ type: "resume-clock" });
		c.at(11000);
		expect(c.read().elapsedSeconds).toBe(1);
	});
	it("clamps to the period end without automatically starting the next period", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(400000);
		expect(c.read()).toMatchObject({
			phase: "active-period",
			period: 1,
			elapsedSeconds: 240,
		});
		c.dispatch({ type: "end-period" });
		c.at(500000);
		expect(c.read()).toMatchObject({
			phase: "period-pause",
			elapsedSeconds: 240,
		});
		c.dispatch({ type: "start-period" });
		c.at(505000);
		expect(c.read()).toMatchObject({
			phase: "active-period",
			period: 2,
			elapsedSeconds: 245,
		});
	});
	it("does not move time or apply invalid actions", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(2000);
		const before = c.read();
		c.at(3000);
		expect(() =>
			c.dispatch({ type: "set-lineup", lineup: [1, 1, 2, 3] }),
		).toThrow();
		c.at(2000);
		expect(c.read()).toEqual(before);
		for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1000]) {
			c.at(invalid);
			expect(() => c.read()).toThrow();
		}
		c.at(3000);
		expect(c.read().elapsedSeconds).toBe(3);
	});
	it("sustains all eight explicit periods and completes without extra elapsed time", () => {
		const c = setup();
		for (let period = 0; period < 8; period++) {
			c.at(period * 300000);
			c.dispatch({ type: "start-period" });
			c.at(period * 300000 + 240000);
			c.dispatch({ type: "end-period" });
		}
		c.at(9999999);
		expect(c.read()).toMatchObject({ phase: "complete", elapsedSeconds: 1920 });
		expect(c.read().players.map((p) => p.playedSeconds)).toEqual([
			1920, 1920, 1920, 1920, 0,
		]);
		expect(() => c.dispatch({ type: "start-period" })).toThrow();
	});
});

const restore = (
	value: unknown,
	wall: number,
	mono = 0,
	continuity: "confirmed" | "unconfirmed" = "confirmed",
) => restoreBasketballController(value, () => mono, wall, continuity);
describe("basketball clock checkpoints", () => {
	it("catches up fractional running time and credits only the confirmed current lineup", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(10001);
		c.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
		c.at(10999);
		const cp = c.checkpoint(100000);
		expect(cp.elapsedMs).toBe(10999);
		expect(cp.state.elapsedSeconds).toBe(10);
		let mono = 500;
		const r = restoreBasketballController(
			JSON.parse(JSON.stringify(cp)),
			() => mono,
			100002,
			"confirmed",
		);
		expect(r.kind).toBe("restored");
		if (r.kind !== "restored") throw Error("restore failed");
		expect(r.caughtUpSeconds).toBe(1);
		expect(r.controller.read().elapsedSeconds).toBe(11);
		expect(r.controller.read().players.map((p) => p.playedSeconds)).toEqual([
			10, 11, 11, 11, 1,
		]);
		expect(r.controller.read().substitutions).toEqual(cp.state.substitutions);
		mono = 1499;
		expect(r.controller.read().elapsedSeconds).toBe(12);
	});
	it("restores a stopped fractional clock without crediting away time", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(600);
		c.dispatch({ type: "stop-clock" });
		let mono = 100;
		const r = restoreBasketballController(
			c.checkpoint(100000),
			() => mono,
			140000,
			"unconfirmed",
		);
		expect(r.kind).toBe("restored");
		if (r.kind !== "restored") throw Error("restore failed");
		expect(r.caughtUpSeconds).toBe(0);
		expect(r.controller.read().elapsedSeconds).toBe(0);
		r.controller.dispatch({ type: "resume-clock" });
		mono = 500;
		expect(r.controller.read().elapsedSeconds).toBe(1);
	});
	it("never advances beyond the current period or automatically ends it", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(239500);
		const r = restore(c.checkpoint(100000), 110000);
		expect(r.kind).toBe("restored");
		if (r.kind !== "restored") throw Error("restore failed");
		expect(r.controller.read()).toMatchObject({
			phase: "active-period",
			period: 1,
			elapsedSeconds: 240,
			clockRunning: true,
		});
		const ended = r.controller.dispatch({ type: "end-period" });
		expect(ended.phase).toBe("period-pause");
		const br = restore(r.controller.checkpoint(110000), 120000);
		expect(br.kind).toBe("restored");
		if (br.kind !== "restored") throw Error("restore failed");
		expect(br.controller.read()).toEqual(ended);
	});
	it("restores ready and complete without advancing either", () => {
		const c = setup();
		for (const phase of ["ready", "complete"]) {
			if (phase === "complete")
				for (let i = 0; i < 8; i++) {
					c.at(i * 300000);
					c.dispatch({ type: "start-period" });
					c.at(i * 300000 + 240000);
					c.dispatch({ type: "end-period" });
				}
			const cp = c.checkpoint(100000);
			const r = restore(cp, 120000);
			expect(r.kind).toBe("restored");
			if (r.kind !== "restored") throw Error("restore failed");
			expect(r.controller.read()).toEqual(cp.state);
		}
	});
	it("rejects clock rollback, expiry, invalid current wall or monotonic samples", () => {
		const c = setup();
		const cp = c.checkpoint(100000);
		expect(restore(cp, 99999)).toEqual({ kind: "clock-rollback" });
		expect(restore(cp, 100000 + 86400001)).toEqual({ kind: "expired" });
		expect(restore(cp, NaN)).toEqual({ kind: "invalid" });
		expect(restore(cp, 100000, -1)).toEqual({ kind: "invalid" });
		expect(() => c.checkpoint(NaN)).toThrow();
	});
	it("rejects corrupt versions, time, profile, phase, lineup, player totals and event facts", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(1000);
		c.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
		c.at(2000);
		const cp = c.checkpoint(100000);
		for (const value of [
			null,
			{ ...cp, state: { ...cp.state, lineup: Array(4) } },
			{ ...cp, state: { ...cp.state, players: Array(21) } },
			{ ...cp, state: { ...cp.state, substitutions: Array(4097) } },
			{ ...cp, state: { ...cp.state, substitutions: Array(1) } },
			{},
			{ ...cp, schemaVersion: 2 },
			{ ...cp, savedWallMs: -1 },
			{ ...cp, elapsedMs: 3001.1 },
			{ ...cp, state: { ...cp.state, profileId: "unknown" } },
			{ ...cp, state: { ...cp.state, phase: "complete" } },
			{ ...cp, state: { ...cp.state, lineup: [1, 1, 2, 3] } },
			{
				...cp,
				state: {
					...cp.state,
					players: cp.state.players.map((p) => ({ ...p, playedSeconds: 0 })),
				},
			},
			{
				...cp,
				state: {
					...cp.state,
					substitutions: [{ ...cp.state.substitutions[0], incoming: [1] }],
				},
			},
			{
				...cp,
				state: {
					...cp.state,
					substitutions: [
						{ ...cp.state.substitutions[0], assessment: "rule-matched" },
					],
				},
			},
		])
			expect(restore(value, 100000)).toEqual({ kind: "invalid" });
	});
	it("does not credit away time until coach confirms the same lineup and running clock", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(1000);
		const cp = c.checkpoint(100000);
		expect(restore(cp, 110000, 0, "unconfirmed")).toEqual({
			kind: "needs-sync",
		});
		expect(cp.state.elapsedSeconds).toBe(1);
		expect(restore(cp, 100000, 0, "unconfirmed").kind).toBe("restored");
		c.dispatch({ type: "stop-clock" });
		expect(restore(c.checkpoint(100000), 110000, 0, "unconfirmed").kind).toBe(
			"restored",
		);
	});

	it("validates ordered pause and active events at a shared period boundary", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(240000);
		c.dispatch({ type: "end-period" });
		c.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
		c.dispatch({ type: "start-period" });
		c.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 4] });
		const cp = c.checkpoint(100000);
		expect(restore(cp, 100000).kind).toBe("restored");
		expect(
			restore(
				{
					...cp,
					state: {
						...cp.state,
						substitutions: [...cp.state.substitutions].reverse(),
					},
				},
				100000,
			),
		).toEqual({ kind: "invalid" });
	});

	it("rejects an active substitution after a pause in the same period", () => {
		const c = setup();
		c.dispatch({ type: "start-period" });
		c.at(240000);
		c.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
		c.dispatch({ type: "end-period" });
		c.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 4] });
		const cp = c.checkpoint(100000);
		expect(restore(cp, 100000).kind).toBe("restored");
		const substitutions = cp.state.substitutions.map((event) => ({
			...event,
			assessment:
				event.assessment === "rule-matched" ? "deviation" : "rule-matched",
		}));
		expect(
			restore({ ...cp, state: { ...cp.state, substitutions } }, 100000),
		).toEqual({ kind: "invalid" });
	});
});

function setupEasy() {
	let now = 100;
	const baseline: EasyAvailabilityBaseline = {
		kind: "fresh",
		profileId: "basketball.easy-basket-orange-u11.v1",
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
	};
	const controller = createEasyBasketballController(baseline, () => now);
	return {
		...controller,
		baseline,
		at: (ms: number) => {
			now = 100 + ms;
		},
	};
}

describe("Easy Basket availability-aware clock", () => {
	it("credits actual time across observed arrivals and coalesces only adjacent advances", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		const startRevision = c.read().eligibility.revision;
		for (let seconds = 1; seconds <= 10; seconds++) {
			c.at(seconds * 1000);
			expect(c.read().eligibility.revision).toBe(startRevision);
		}
		c.dispatch({ type: "observe", id: 20, status: "available" });
		for (let seconds = 11; seconds <= 20; seconds++) {
			c.at(seconds * 1000);
			c.read();
		}
		const current = c.read();
		expect(current.session.lineup).toEqual([1, 3, 7, 9]);
		expect(current.seconds[20]).toEqual({
			played: 0,
			rest: 10,
			notArrived: 10,
			unavailable: 0,
			unknown: 0,
		});
		expect(current.eligibility.revision).toBe(startRevision + 1);
		const cp = c.checkpoint(100000);
		expect(cp.elapsedMs).toBe(20000);
		expect(cp.events).toMatchObject([
			{ type: "clock", action: { type: "start-period" }, revision: 0 },
			{
				type: "clock",
				action: { type: "advance-clock", elapsedSeconds: 10 },
				revision: 1,
			},
			{ type: "observed", id: 20, status: "available", revision: 2 },
			{
				type: "clock",
				action: { type: "advance-clock", elapsedSeconds: 20 },
				revision: 3,
			},
		]);
		const { baseline, events } = cp;
		expect(
			readEasyAvailability(JSON.parse(JSON.stringify({ baseline, events })))
				?.projection,
		).toEqual(current);
		expect(Object.keys(cp).sort()).toEqual([
			"baseline",
			"elapsedMs",
			"events",
			"savedWallMs",
		]);
	});

	it("rejects stale assignment proposals even when a bench-only observation leaves lineup unchanged", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		const expectedEligibilityRevision = c.read().eligibility.revision;
		c.at(1000);
		c.dispatch({ type: "observe", id: 20, status: "available" });
		const before = c.checkpoint(100000);
		c.at(2000);
		expect(() =>
			c.dispatch({
				type: "set-lineup",
				lineup: [1, 12, 7, 9],
				expectedEligibilityRevision,
			}),
		).toThrow();
		c.at(1000);
		expect(c.checkpoint(100000)).toEqual(before);
	});

	it("keeps a withdrawn player out until an explicit return and vacancy assignment", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(10000);
		c.dispatch({ type: "observe", id: 3, status: "unavailable" });
		expect(c.read().session.lineup).toEqual([1, 7, 9]);
		c.at(15000);
		c.dispatch({ type: "set-lineup", lineup: [1, 12, 7, 9] });
		c.at(20000);
		c.dispatch({ type: "observe", id: 3, status: "available" });
		expect(c.read().session.lineup).toEqual([1, 12, 7, 9]);
		expect(c.read().seconds[3]).toMatchObject({ played: 10, unavailable: 10 });
		expect(c.read().seconds[12]).toMatchObject({ played: 5, rest: 15 });
		expect(c.read().session.substitutions).toEqual([]);
		expect(c.observedActions()).toEqual([
			{
				type: "observed",
				id: 3,
				status: "unavailable",
				lineup: [1, 7, 9],
				at: 10,
				period: 1,
				revision: 2,
			},
			{
				type: "assignment",
				lineup: [1, 12, 7, 9],
				at: 15,
				period: 1,
				revision: 4,
			},
			{
				type: "observed",
				id: 3,
				status: "available",
				lineup: [1, 12, 7, 9],
				at: 20,
				period: 1,
				revision: 6,
			},
		]);
	});

	it("preserves fractional stopped time and requires explicit period progression", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(600);
		c.dispatch({ type: "stop-clock" });
		c.at(10_600);
		c.dispatch({ type: "observe", id: 20, status: "available" });
		expect(c.read().session.elapsedSeconds).toBe(0);
		c.dispatch({ type: "resume-clock" });
		c.at(11_000);
		expect(c.read().seconds[20]?.rest).toBe(1);
		c.at(400_000);
		expect(c.read().session).toMatchObject({
			period: 1,
			elapsedSeconds: 240,
			phase: "active-period",
		});
		c.dispatch({ type: "end-period" });
		c.at(500_000);
		expect(c.read().session.elapsedSeconds).toBe(240);
		c.dispatch({ type: "start-period" });
		c.at(505_000);
		expect(c.read().session.elapsedSeconds).toBe(245);
	});
	it("records only known clock command facts, never extra caller data", () => {
		const c = setupEasy();
		const action = { type: "start-period" as const, extra: "synthetic" };
		c.dispatch(action);
		const { baseline, events } = c.checkpoint(100000);
		expect(readEasyAvailability({ baseline, events })?.events).toEqual([
			{
				type: "clock",
				action: { type: "start-period" },
				at: 0,
				period: 1,
				revision: 0,
			},
		]);
	});

	it("validates an explicit cover as part of the one observed withdrawal", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(10000);
		const before = c.checkpoint(100000);
		for (const coverId of [1, 3, 20, 99])
			expect(() =>
				c.dispatch({ type: "observe", id: 3, status: "unavailable", coverId }),
			).toThrow();
		expect(() =>
			c.dispatch({ type: "observe", id: 20, status: "available", coverId: 12 }),
		).toThrow();
		expect(c.checkpoint(100000)).toEqual(before);
		c.dispatch({ type: "observe", id: 3, status: "unavailable", coverId: 12 });
		expect(c.read().session).toMatchObject({
			lineup: [1, 12, 7, 9],
			substitutions: [
				{
					elapsedSeconds: 10,
					outgoing: [3],
					incoming: [12],
					assessment: "deviation",
				},
			],
		});
	});

	it("isolates constructor inputs, reads and checkpoint snapshots from later accepted actions", () => {
		const c = setupEasy();
		c.baseline.observed[20] = "available";
		c.dispatch({ type: "start-period" });
		c.at(1000);
		const current = c.read();
		const checkpoint = c.checkpoint(100000);
		current.observed[20] = "available";
		checkpoint.baseline.observed[20] = "available";
		c.at(3000);
		expect(c.read().observed[20]).toBe("notArrived");
		expect(c.checkpoint(100000).baseline.observed[20]).toBe("notArrived");
		expect(current.seconds[20]?.notArrived).toBe(1);
		expect(checkpoint.events[1]).toMatchObject({ at: 1 });
	});

	it("continues actual clock, observed availability and period progression beyond the durable recording limit", () => {
		const c = setupEasy();
		for (let index = 0; index < MAX_EASY_AVAILABILITY_EVENTS - 1; index++)
			c.dispatch({
				type: "observe",
				id: 12,
				status: index % 2 === 0 ? "unavailable" : "available",
			});
		c.dispatch({ type: "start-period" });
		const prior = c.checkpoint(100000);
		expect(prior.events).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		c.at(240000);
		expect(c.read().session.elapsedSeconds).toBe(240);
		c.dispatch({ type: "observe", id: 12, status: "available" });
		c.dispatch({ type: "end-period" });
		c.at(300000);
		c.dispatch({ type: "start-period" });
		c.at(305000);
		expect(c.read().session).toMatchObject({ period: 2, elapsedSeconds: 245 });
		expect(c.read().seconds[12]).toMatchObject({ unavailable: 240, rest: 5 });
		expect(c.read().revision).toBeGreaterThan(MAX_EASY_AVAILABILITY_EVENTS);
		expect(() => c.checkpoint(100000)).toThrow(EasyAvailabilityCapacityError);
		const observed = c.observedActions();
		expect(observed).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		expect(observed[observed.length - 1]).toMatchObject({
			type: "observed",
			id: 12,
			status: "available",
			at: 240,
		});
		observed.pop();
		expect(c.observedActions()).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		expect(prior.events).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		expect(
			readEasyAvailability({ baseline: prior.baseline, events: prior.events })
				?.projection.session.elapsedSeconds,
		).toBe(0);
	});

	it("retains a confirmed legacy checkpoint fraction and historical unknown time without wall-gap inference", () => {
		const previous = setup();
		previous.dispatch({ type: "start-period" });
		previous.at(10_600);
		const checkpoint = previous.checkpoint(100000);
		let now = 400;
		const c = createEasyBasketballController(
			{
				kind: "legacy",
				profileId: checkpoint.state.profileId,
				selected: [1, 2, 3, 4, 5],
				expectedLater: [],
				observed: {
					1: "available",
					2: "available",
					3: "available",
					4: "available",
					5: "available",
				},
				lineup: [1, 2, 3, 4],
				checkpoint,
			},
			() => now,
		);
		expect(c.read().seconds[5]).toMatchObject({ unknown: 10, rest: 0 });
		now = 800;
		expect(c.read().seconds[5]).toMatchObject({ unknown: 10, rest: 1 });
		expect(c.checkpoint(200000).elapsedMs).toBe(11000);
	});
	it("accepts a current assignment proposal despite elapsed ticks and records its actual time", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		const expectedEligibilityRevision = c.read().eligibility.revision;
		c.at(1000);
		c.read();
		c.at(2000);
		const current = c.dispatch({
			type: "set-lineup",
			lineup: [1, 12, 7, 9],
			expectedEligibilityRevision,
		});
		expect(current.session.substitutions).toMatchObject([
			{ elapsedSeconds: 2, outgoing: [3], incoming: [12] },
		]);
		expect(current.eligibility.revision).toBe(expectedEligibilityRevision + 1);
	});

	it("coalesces an existing elapsed tail at capacity without displacing another observation", () => {
		const c = setupEasy();
		for (let index = 0; index < MAX_EASY_AVAILABILITY_EVENTS - 2; index++)
			c.dispatch({
				type: "observe",
				id: 12,
				status: index % 2 === 0 ? "unavailable" : "available",
			});
		c.dispatch({ type: "start-period" });
		c.at(1000);
		const first = c.checkpoint(100000);
		expect(first.events).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		c.at(5000);
		const later = c.checkpoint(100000);
		expect(later.events).toHaveLength(MAX_EASY_AVAILABILITY_EVENTS);
		expect(later.events.slice(0, -1)).toEqual(first.events.slice(0, -1));
		expect(later.events[MAX_EASY_AVAILABILITY_EVENTS - 1]).toMatchObject({
			at: 5,
		});
		expect(
			readEasyAvailability({ baseline: later.baseline, events: later.events })
				?.projection,
		).toEqual(c.read());
	});

	it("rejects invalid baseline and clock samples without committing an observation", () => {
		const c = setupEasy();
		expect(() =>
			createEasyBasketballController({ ...c.baseline, lineup: [20] }, () => 0),
		).toThrow();
		expect(() =>
			createEasyBasketballController(c.baseline, () => NaN),
		).toThrow();
		expect(() => c.checkpoint(-1)).toThrow();
		c.dispatch({ type: "start-period" });
		c.at(2000);
		const before = c.checkpoint(100000);
		for (const invalid of [-1, 1000, NaN, Number.POSITIVE_INFINITY]) {
			c.at(invalid);
			expect(() => c.read()).toThrow();
		}
		c.at(2000);
		expect(c.checkpoint(100000)).toEqual(before);
	});
	it("restores sparse observed time only after explicit unchanged lineup and eligibility continuity", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(10_600);
		c.dispatch({ type: "observe", id: 3, status: "unavailable" });
		const cp = c.checkpoint(100000);
		let mono = 200;
		expect(
			restoreEasyBasketballController(cp, () => mono, 100400, "unconfirmed"),
		).toEqual({ kind: "needs-sync" });
		const restored = restoreEasyBasketballController(
			cp,
			() => mono,
			100400,
			"confirmed",
		);
		expect(restored.kind).toBe("restored");
		if (restored.kind !== "restored") throw Error("restore failed");
		expect(restored.caughtUpSeconds).toBe(1);
		expect(restored.controller.read().seconds[3]).toMatchObject({
			played: 10,
			unavailable: 1,
		});
		expect(restored.controller.read().seconds[20]).toMatchObject({
			notArrived: 11,
		});
		expect(restored.controller.read().session.lineup).toEqual([1, 7, 9]);
		expect(restored.controller.read().eligibility.revision).toBe(
			c.read().eligibility.revision,
		);
		mono = 1200;
		expect(restored.controller.read().session.elapsedSeconds).toBe(12);
		const replayed = restored.controller.checkpoint(101400);
		expect(
			readEasyAvailability({
				baseline: replayed.baseline,
				events: replayed.events,
			})?.projection,
		).toEqual(restored.controller.read());
		expect(cp.events).toHaveLength(3);
	});
	it("restores the fractional stopped clock without attributing away time", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(600);
		c.dispatch({ type: "stop-clock" });
		let mono = 10;
		const restored = restoreEasyBasketballController(
			c.checkpoint(100000),
			() => mono,
			200000,
			"unconfirmed",
		);
		expect(restored.kind).toBe("restored");
		if (restored.kind !== "restored") throw Error("restore failed");
		expect(restored.caughtUpSeconds).toBe(0);
		restored.controller.dispatch({ type: "resume-clock" });
		mono = 410;
		expect(restored.controller.read().session.elapsedSeconds).toBe(1);
	});
	it("clamps confirmed catch-up at the same period without starting or ending it", () => {
		const c = setupEasy();
		c.dispatch({ type: "start-period" });
		c.at(239_500);
		const restored = restoreEasyBasketballController(
			c.checkpoint(100000),
			() => 0,
			200000,
			"confirmed",
		);
		expect(restored.kind).toBe("restored");
		if (restored.kind !== "restored") throw Error("restore failed");
		expect(restored.controller.read().session).toMatchObject({
			phase: "active-period",
			period: 1,
			elapsedSeconds: 240,
			clockRunning: true,
		});
		expect(restored.caughtUpSeconds).toBe(1);
		const ended = restored.controller.dispatch({ type: "end-period" });
		expect(ended.session.phase).toBe("period-pause");
	});
	it("refuses malformed checkpoint, rollback, expired and invalid monotonic values", () => {
		const c = setupEasy();
		const cp = c.checkpoint(100000);
		const restore = (value: unknown, wall = 100000, mono = 0) =>
			restoreEasyBasketballController(value, () => mono, wall, "confirmed");
		for (const value of [
			null,
			{ ...cp, elapsedMs: 1 },
			{ ...cp, elapsedMs: NaN },
			{ ...cp, savedWallMs: -1 },
			{ ...cp, projection: c.read() },
			{ ...cp, events: [null] },
		])
			expect(restore(value)).toEqual({ kind: "invalid" });
		expect(restore(cp, 99999)).toEqual({ kind: "clock-rollback" });
		expect(restore(cp, 100000 + 86400001)).toEqual({ kind: "expired" });
		expect(restore(cp, NaN)).toEqual({ kind: "invalid" });
		expect(restore(cp, 100000, -1)).toEqual({ kind: "invalid" });
	});
	it("confirmed catch-up at durable capacity continues live and never claims the extra facts are saved", () => {
		const c = setupEasy();
		for (let index = 0; index < MAX_EASY_AVAILABILITY_EVENTS - 1; index++)
			c.dispatch({
				type: "observe",
				id: 12,
				status: index % 2 === 0 ? "unavailable" : "available",
			});
		c.dispatch({ type: "start-period" });
		const cp = c.checkpoint(100000);
		const restored = restoreEasyBasketballController(
			cp,
			() => 0,
			101000,
			"confirmed",
		);
		expect(restored.kind).toBe("restored");
		if (restored.kind !== "restored") throw Error("restore failed");
		expect(restored.caughtUpSeconds).toBe(1);
		expect(restored.controller.read().session.elapsedSeconds).toBe(1);
		expect(() => restored.controller.checkpoint(101000)).toThrow(
			EasyAvailabilityCapacityError,
		);
		expect(c.checkpoint(100000)).toEqual(cp);
	});
});
