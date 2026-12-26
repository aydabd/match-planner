import { describe, expect, it } from "vitest";
import { createBasketballController } from "../../src/sports/basketball/clockController.js";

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
