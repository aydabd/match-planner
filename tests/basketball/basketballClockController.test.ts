import { describe, expect, it } from "vitest";
import {
	createBasketballController,
	restoreBasketballController,
} from "../../src/sports/basketball/clockController.js";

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
