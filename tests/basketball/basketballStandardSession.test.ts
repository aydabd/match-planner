import { describe, expect, it } from "vitest";
import {
	applyStandardBasketballAction as apply,
	createStandardBasketballSession as create,
	type StandardBasketballSession,
} from "../../src/sports/basketball/standardSession.js";

const roster = [1, 2, 3, 4, 5, 6, 7];
const lineup = [1, 2, 3, 4, 5];
const start = (state = create(roster, lineup)) =>
	apply(state, { type: "start-period" });
const observe = (
	state: StandardBasketballSession,
	elapsedTicks: number,
	clock: "running" | "stopped" | "unknown",
	coverage: "confirmed-lineup" | "unknown",
) => apply(state, { type: "observe-clock", elapsedTicks, clock, coverage });
const event = (
	state: StandardBasketballSession,
	next: readonly number[],
	at: number | null,
	opportunity: "confirmed" | "denied" | "unknown",
) => apply(state, { type: "record-lineup", lineup: next, at, opportunity });

describe("standard basketball official observations", () => {
	it("requires an explicit standard starting lineup and keeps opaque references immutable", () => {
		const r = [...roster];
		const l = [...lineup];
		const s = create(r, l);
		r[0] = 100;
		l[0] = 100;
		expect(s).toMatchObject({
			phase: "ready",
			period: 0,
			clock: "unknown",
			periodElapsedTicks: 0,
			measuredTicks: 0,
			unmeasuredTicks: 0,
			lineup,
			players: roster.map((id) => ({ id, playedTicks: 0 })),
			substitutions: [],
		});
		expect(Object.isFrozen(s)).toBe(true);
		expect(Object.isFrozen(s.lineup)).toBe(true);
		expect(Object.isFrozen(s.players[0])).toBe(true);
	});

	it.each([
		[
			[1, 2, 3, 4],
			[1, 2, 3, 4],
		],
		[Array.from({ length: 13 }, (_, i) => i + 1), lineup],
		[[1, 2, 3, 4, 5, 5], lineup],
		[[1, 2, 3, 4, 5, 0], lineup],
		[[1, 2, 3, 4, 5, 1.5], lineup],
		[[1, 2, 3, 4, 5, Number.NaN], lineup],
		[[1, 2, 3, 4, 5, Number.MAX_SAFE_INTEGER + 1], lineup],
		[roster, [1, 2, 3, 4]],
		[roster, [1, 2, 3, 4, 5, 6]],
		[roster, [1, 2, 3, 4, 4]],
		[roster, [1, 2, 3, 4, 99]],
	])("rejects invalid starting groups", (r, l) => {
		expect(() => create(r, l)).toThrow();
	});

	it("rejects a sparse roster even when five defined players exist", () => {
		const sparse = [...roster];
		delete sparse[6];
		expect(() => create(sparse, lineup)).toThrow();
	});

	it("starts a period separately from observing official clock running and credits only confirmed intervals", () => {
		const s = start();
		expect(s).toMatchObject({ phase: "active", period: 1, clock: "unknown" });
		expect(() => observe(s, 10, "running", "confirmed-lineup")).toThrow();
		const live = observe(s, 0, "running", "unknown");
		const stopped = observe(live, 101, "stopped", "confirmed-lineup");
		expect(stopped.players.map((p) => p.playedTicks)).toEqual([
			101, 101, 101, 101, 101, 0, 0,
		]);
		expect(() =>
			observe(stopped, 102, "running", "confirmed-lineup"),
		).toThrow();
		const resumed = observe(stopped, 101, "running", "unknown");
		const paused = observe(resumed, 121, "stopped", "confirmed-lineup");
		expect(paused).toMatchObject({
			periodElapsedTicks: 121,
			measuredTicks: 121,
			unmeasuredTicks: 0,
		});
		expect(paused.players[0]?.playedTicks).toBe(121);
	});

	it("explicitly reports unknown coverage and records an unknown-time lineup without inventing timestamps", () => {
		let s = observe(start(), 0, "running", "unknown");
		s = observe(s, 100, "stopped", "confirmed-lineup");
		s = event(s, [1, 2, 3, 4, 6], null, "unknown");
		expect(s.substitutions[0]).toMatchObject({
			at: null,
			outgoing: [5],
			incoming: [6],
			opportunity: "unknown",
		});
		expect(() => observe(s, 110, "running", "confirmed-lineup")).toThrow();
		s = observe(s, 150, "running", "unknown");
		s = observe(s, 180, "stopped", "confirmed-lineup");
		expect(s).toMatchObject({ measuredTicks: 130, unmeasuredTicks: 50 });
		expect(s.players.map((p) => p.playedTicks)).toEqual([
			130, 130, 130, 130, 100, 30, 0,
		]);
		expect(s.players.map((p) => s.measuredTicks - p.playedTicks)).toEqual([
			0, 0, 0, 0, 30, 100, 130,
		]);
	});

	it("preserves actual under-capacity lineups and each separately observed opportunity", () => {
		let s = observe(start(), 0, "running", "unknown");
		s = observe(s, 100, "stopped", "confirmed-lineup");
		s = event(s, [1, 2, 3, 4], 100, "confirmed");
		s = observe(s, 100, "running", "unknown");
		s = observe(s, 200, "stopped", "confirmed-lineup");
		s = event(s, [1, 2, 3, 4, 6], 200, "denied");
		s = event(s, [1, 2, 3, 6, 7], 200, "unknown");
		expect(s.substitutions.map(({ opportunity }) => opportunity)).toEqual([
			"confirmed",
			"denied",
			"unknown",
		]);
		expect(s.substitutions[0]).toMatchObject({ outgoing: [5], incoming: [] });
		expect(s.substitutions[1]).toMatchObject({ outgoing: [], incoming: [6] });
		expect(s.players.reduce((sum, p) => sum + p.playedTicks, 0)).toBe(
			5 * 100 + 4 * 100,
		);
		expect(event(s, [7, 6, 3, 2, 1], 200, "unknown")).toBe(s);
	});

	it("requires explicit decisions at the end of regulation and repeated overtime", () => {
		let s = create(roster, lineup);
		for (let i = 1; i <= 6; i++) {
			s = start(s);
			expect(s.period).toBe(i);
			s = observe(s, 0, "running", "unknown");
			s = observe(s, i <= 4 ? 6000 : 3000, "stopped", "confirmed-lineup");
			s = apply(s, { type: "end-period" });
			expect(s.phase).toBe(i < 4 ? "interval" : "awaiting-end");
			if (i >= 4 && i < 6) s = apply(s, { type: "confirm-overtime" });
		}
		expect(s.measuredTicks).toBe(30000);
		expect(s.players.reduce((sum, p) => sum + p.playedTicks, 0)).toBe(150000);
		expect(() => start(s)).toThrow();
		const done = apply(s, { type: "confirm-end" });
		expect(done.phase).toBe("complete");
		expect(() => start(done)).toThrow();
	});

	it("rejects invalid clock, lineup and phase transitions without altering prior state", () => {
		const ready = create(roster, lineup);
		const s = observe(
			observe(start(), 0, "running", "unknown"),
			11,
			"stopped",
			"confirmed-lineup",
		);
		const before = JSON.stringify(s);
		for (const bad of [10, -1, 1.5, 6001, Number.NaN]) {
			expect(() => observe(s, bad, "stopped", "unknown")).toThrow();
		}
		expect(() => start(s)).toThrow();
		expect(() => observe(ready, 0, "running", "unknown")).toThrow();
		expect(() => apply(s, { type: "end-period" })).toThrow();
		expect(() => apply(s, { type: "confirm-end" })).toThrow();
		expect(() => apply(s, { type: "confirm-overtime" })).toThrow();
		for (const bad of [[1, 1], [99], [1, 2, 3, 4, 5, 6]]) {
			expect(() => event(s, bad, 11, "unknown")).toThrow();
		}
		expect(() => event(s, [1, 2], 12, "unknown")).toThrow();
		expect(JSON.stringify(s)).toBe(before);
	});

	it("allows an explicit between-period lineup observation without calling it a legal substitution", () => {
		let s = start();
		s = observe(s, 6000, "stopped", "unknown");
		s = apply(s, { type: "end-period" });
		s = event(s, [1, 2, 3, 6, 7], 6000, "unknown");
		expect(s.substitutions[0]).toMatchObject({
			opportunity: "unknown",
			at: 6000,
			period: 1,
		});
		expect(s.unmeasuredTicks).toBe(6000);
		expect(start(s)).toMatchObject({ period: 2, periodElapsedTicks: 0 });
	});
});

it("does not turn a nominal new-quarter zero into an observed substitution timestamp", () => {
	const active = start();
	expect(() => event(active, [1, 2, 3, 4, 6], 0, "unknown")).toThrow();
	const observed = observe(active, 0, "unknown", "unknown");
	const first = event(observed, [1, 2, 3, 4, 6], 0, "confirmed");
	expect(first.substitutions[0]?.at).toBe(0);
	const missing = event(first, [1, 2, 3, 4, 7], null, "unknown");
	expect(() => event(missing, [1, 2, 3, 4, 6], 0, "unknown")).toThrow();
});

it("rejects malformed action discriminants and a running clock at the official endpoint", () => {
	const s = start();
	expect(() => apply(s, { type: "unexpected" } as never)).toThrow();
	expect(() => observe(s, 6000, "running", "unknown")).toThrow();
	const unknownEnd = observe(s, 6000, "unknown", "unknown");
	expect(() => apply(unknownEnd, { type: "end-period" })).toThrow();
	expect(
		apply(observe(unknownEnd, 6000, "stopped", "unknown"), {
			type: "end-period",
		}).phase,
	).toBe("interval");
});
