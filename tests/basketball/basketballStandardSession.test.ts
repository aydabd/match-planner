import { describe, expect, it } from "vitest";
import {
	applyStandardBasketballAction as apply,
	createStandardBasketballSession,
	MAX_STANDARD_BASKETBALL_TRANSITIONS,
	type StandardBasketballSession,
} from "../../src/sports/basketball/standardSession.js";

const create = (roster: readonly number[], lineup: readonly number[]) =>
	createStandardBasketballSession(
		roster,
		lineup,
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);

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

describe("bounded explicit standard basketball corrections", () => {
	const correct = (
		state: StandardBasketballSession,
		elapsedTicks: number,
		clock: "running" | "stopped" | "unknown",
	) => apply(state, { type: "correct-clock", elapsedTicks, clock });
	const finish = (state: StandardBasketballSession) =>
		apply(state, { type: "finish-incomplete" });

	it("keeps historical recorded credits separate from forward and backward official clock offsets", () => {
		let s = observe(start(), 0, "running", "unknown");
		s = observe(s, 100, "stopped", "confirmed-lineup");
		const before = s;
		s = correct(s, 120, "stopped");
		expect(s).toMatchObject({
			periodElapsedTicks: 120,
			measuredTicks: 100,
			unmeasuredTicks: 0,
			participationQuality: "partial",
			clockCorrections: [
				{
					period: 1,
					previousElapsedTicks: 100,
					previousClock: "stopped",
					previousClockObserved: true,
					elapsedTicks: 120,
					clock: "stopped",
				},
			],
		});
		s = correct(s, 80, "running");
		expect(s).toMatchObject({
			periodElapsedTicks: 80,
			measuredTicks: 100,
			unmeasuredTicks: 0,
		});
		expect(s.players).toBe(before.players);
		expect(s.clockCorrections[1]).toMatchObject({
			previousElapsedTicks: 120,
			elapsedTicks: 80,
			clock: "running",
		});
		expect(Object.isFrozen(s.clockCorrections)).toBe(true);
		expect(Object.isFrozen(s.clockCorrections[1])).toBe(true);
		s = observe(s, 90, "stopped", "confirmed-lineup");
		expect(s).toMatchObject({
			measuredTicks: 110,
			unmeasuredTicks: 0,
			periodElapsedTicks: 90,
			participationQuality: "partial",
		});
		expect(s.players.reduce((sum, p) => sum + p.playedTicks, 0)).toBe(5 * 110);
		expect(before).toMatchObject({
			periodElapsedTicks: 100,
			participationQuality: "measured",
			clockCorrections: [],
		});
	});

	it("records status-only correction and keeps exact duplicates as no-ops", () => {
		const s = observe(start(), 10, "unknown", "unknown");
		expect(correct(s, 10, "unknown")).toBe(s);
		const stopped = correct(s, 10, "stopped");
		expect(stopped).toMatchObject({
			clock: "stopped",
			participationQuality: "partial",
			measuredTicks: 0,
			unmeasuredTicks: 10,
		});
		expect(stopped.clockCorrections).toHaveLength(1);
		expect(correct(stopped, 10, "stopped")).toBe(stopped);
		expect(observe(stopped, 10, "stopped", "unknown")).toBe(stopped);
		expect(stopped.transitionCount).toBe(3);
	});

	it("handles a backwards correction after an unknown-time lineup without inventing a current prior timestamp", () => {
		let s = observe(start(), 100, "stopped", "unknown");
		s = event(s, [1, 2, 3, 4, 6], null, "unknown");
		s = correct(s, 80, "stopped");
		expect(s.clockCorrections[0]).toMatchObject({
			previousElapsedTicks: 100,
			previousClockObserved: false,
			elapsedTicks: 80,
			clock: "stopped",
		});
		expect(s).toMatchObject({
			clockObserved: true,
			measuredTicks: 0,
			unmeasuredTicks: 100,
			participationQuality: "partial",
		});
		expect(s.substitutions[0]?.at).toBeNull();
	});

	it("reopens only the latest ended period before the next start, requiring a fresh overtime decision", () => {
		let s = create(roster, lineup);
		for (let i = 1; i <= 4; i++) {
			s = observe(start(s), 6000, "stopped", "unknown");
			s = apply(s, { type: "end-period" });
		}
		expect(s.phase).toBe("awaiting-end");
		s = apply(s, { type: "confirm-overtime" });
		s = correct(s, 5998, "stopped");
		expect(s).toMatchObject({
			phase: "active",
			period: 4,
			periodElapsedTicks: 5998,
			participationQuality: "partial",
		});
		expect(() => start(s)).toThrow();
		expect(() => apply(s, { type: "confirm-overtime" })).toThrow();
		s = observe(s, 6000, "stopped", "unknown");
		s = apply(s, { type: "end-period" });
		expect(s.phase).toBe("awaiting-end");
		s = apply(s, { type: "confirm-overtime" });
		expect(start(s)).toMatchObject({ period: 5, periodElapsedTicks: 0 });
	});

	it("rejects correction without an observed anchor or out of scope, and supports a stopped endpoint correction", () => {
		const ready = create(roster, lineup);
		const active = start(ready);
		expect(() => correct(ready, 1, "stopped")).toThrow();
		expect(() => correct(active, 1, "stopped")).toThrow();
		const observed = observe(active, 5990, "stopped", "unknown");
		const before = JSON.stringify(observed);
		for (const bad of [-1, 6001, 1.5, Number.NaN])
			expect(() => correct(observed, bad, "stopped")).toThrow();
		expect(() => correct(observed, 6000, "running")).toThrow();
		expect(() => correct(observed, 5900, "bad" as never)).toThrow();
		expect(JSON.stringify(observed)).toBe(before);
		const end = correct(observed, 6000, "stopped");
		expect(end).toMatchObject({
			periodElapsedTicks: 6000,
			measuredTicks: 0,
			unmeasuredTicks: 5990,
		});
		const interval = apply(end, { type: "end-period" });
		expect(() => correct(interval, 6000, "unknown")).toThrow();
		expect(correct(interval, 6000, "stopped")).toBe(interval);
		expect(correct(interval, 5990, "stopped")).toMatchObject({
			phase: "active",
			period: 1,
		});
		expect(() => correct(finish(observed), 100, "stopped")).toThrow();
	});

	it("can explicitly finish incomplete without filling remaining official time or inferring outcome", () => {
		const ready = create(roster, lineup);
		expect(() => finish(ready)).toThrow();
		const active = start(ready);
		const empty = finish(active);
		expect(empty).toMatchObject({
			phase: "incomplete",
			periodElapsedTicks: 0,
			clock: "unknown",
			clockObserved: false,
			measuredTicks: 0,
			unmeasuredTicks: 0,
			participationQuality: "partial",
		});
		expect(() => start(empty)).toThrow();
		expect(() => finish(empty)).toThrow();
		expect(() => observe(empty, 1, "stopped", "unknown")).toThrow();
		expect(() => event(empty, [1, 2], null, "unknown")).toThrow();
		const live = observe(
			observe(active, 0, "running", "unknown"),
			100,
			"running",
			"confirmed-lineup",
		);
		const done = finish(live);
		expect(done).toMatchObject({
			phase: "incomplete",
			clock: "running",
			periodElapsedTicks: 100,
			measuredTicks: 100,
			unmeasuredTicks: 0,
			participationQuality: "partial",
		});
		expect(done.players).toBe(live.players);
		const interval = apply(observe(active, 6000, "stopped", "unknown"), {
			type: "end-period",
		});
		expect(finish(interval)).toMatchObject({
			phase: "incomplete",
			unmeasuredTicks: 6000,
		});
		let last = ready;
		for (let i = 1; i <= 4; i++)
			last = apply(observe(start(last), 6000, "stopped", "unknown"), {
				type: "end-period",
			});
		expect(finish(last)).toMatchObject({
			phase: "incomplete",
			period: 4,
			unmeasuredTicks: 24000,
		});
		expect(() => finish(apply(last, { type: "confirm-end" }))).toThrow();
	});

	it("marks unknown positive intervals and unknown-time substitutions partial", () => {
		const active = observe(start(), 0, "running", "unknown");
		expect(active.participationQuality).toBe("measured");
		expect(observe(active, 5, "running", "unknown").participationQuality).toBe(
			"partial",
		);
		expect(
			event(active, [1, 2, 3, 4, 6], null, "unknown").participationQuality,
		).toBe("partial");
	});
});

it("bounds all accepted transitions, preserves actual event retention, and reserves a terminal action", () => {
	let s = observe(start(), 0, "running", "unknown");
	for (
		let i = s.transitionCount;
		i < MAX_STANDARD_BASKETBALL_TRANSITIONS - 1;
		i++
	) {
		s = event(s, [...lineup.slice(0, 4), i % 2 === 0 ? 6 : 5], 0, "unknown");
	}
	expect(s.transitionCount).toBe(MAX_STANDARD_BASKETBALL_TRANSITIONS - 1);
	expect(s.substitutions.length).toBe(s.transitionCount - 2);
	const before = JSON.stringify(s);
	expect(event(s, [...s.lineup], 0, "unknown")).toBe(s);
	expect(observe(s, 0, "running", "unknown")).toBe(s);
	expect(() =>
		event(
			s,
			[...lineup.slice(0, 4), s.lineup.includes(5) ? 6 : 5],
			0,
			"unknown",
		),
	).toThrow();
	expect(() => observe(s, 1, "stopped", "confirmed-lineup")).toThrow();
	expect(() =>
		apply(s, { type: "correct-clock", elapsedTicks: 1, clock: "stopped" }),
	).toThrow();
	expect(JSON.stringify(s)).toBe(before);
	const done = apply(s, { type: "finish-incomplete" });
	expect(done).toMatchObject({
		phase: "incomplete",
		transitionCount: MAX_STANDARD_BASKETBALL_TRANSITIONS,
	});
	expect(done.substitutions).toBe(s.substitutions);
});

it("bounds repeated overtime through the same technical budget and permits final confirmation", () => {
	let s = create(roster, lineup);
	for (let i = 1; i <= 4; i++)
		s = apply(observe(start(s), 6000, "stopped", "unknown"), {
			type: "end-period",
		});
	// Each explicit further overtime consumes four transitions.
	while (s.transitionCount + 4 < MAX_STANDARD_BASKETBALL_TRANSITIONS) {
		s = apply(s, { type: "confirm-overtime" });
		s = apply(observe(start(s), 3000, "stopped", "unknown"), {
			type: "end-period",
		});
	}
	expect(s.phase).toBe("awaiting-end");
	expect(s.period).toBeGreaterThan(32);
	expect(s.unmeasuredTicks).toBe(24000 + (s.period - 4) * 3000);
	s = apply(s, { type: "correct-clock", elapsedTicks: 2999, clock: "stopped" });
	s = apply(observe(s, 3000, "stopped", "unknown"), { type: "end-period" });
	expect(s.transitionCount).toBe(MAX_STANDARD_BASKETBALL_TRANSITIONS - 1);
	expect(() => apply(s, { type: "confirm-overtime" })).toThrow();
	expect(apply(s, { type: "confirm-end" })).toMatchObject({
		phase: "complete",
		transitionCount: MAX_STANDARD_BASKETBALL_TRANSITIONS,
	});
});

describe("standard basketball resynchronization", () => {
	it("retains a same-value gap even without an observed clock change", () => {
		const state = observe(start(), 0, "running", "unknown");
		const next = apply(state, {
			type: "resynchronize",
			period: 1,
			elapsedTicks: 0,
			clock: "running",
			lineup,
		});
		expect(next.participationQuality).toBe("partial");
		expect(next.transitionCount).toBe(state.transitionCount + 1);
		expect(next.recoveryGaps).toEqual([
			{
				period: 1,
				previousElapsedTicks: 0,
				previousClock: "running",
				previousClockObserved: true,
				previousLineup: lineup,
				elapsedTicks: 0,
				clock: "running",
				lineup,
				offsetTicks: 0,
			},
		]);
		expect(next.players).toBe(state.players);
		expect(next.substitutions).toBe(state.substitutions);
		expect(next.clockCorrections).toBe(state.clockCorrections);
	});

	it("records forward and backward gaps without crediting inferred time or fabricated substitutions", () => {
		const state = observe(
			observe(start(), 0, "running", "unknown"),
			100,
			"stopped",
			"confirmed-lineup",
		);
		const current = [1, 2, 6];
		const forward = apply(state, {
			type: "resynchronize",
			period: 1,
			elapsedTicks: 200,
			clock: "stopped",
			lineup: current,
		});
		current[0] = 7;
		expect(forward.lineup).toEqual([1, 2, 6]);
		expect(forward.recoveryGaps[0]).toMatchObject({
			offsetTicks: 100,
			previousLineup: lineup,
			lineup: [1, 2, 6],
		});
		expect(Object.isFrozen(forward.recoveryGaps)).toBe(true);
		expect(Object.isFrozen(forward.recoveryGaps[0])).toBe(true);
		expect(Object.isFrozen(forward.recoveryGaps[0]?.lineup)).toBe(true);
		const backward = apply(forward, {
			type: "resynchronize",
			period: 1,
			elapsedTicks: 150,
			clock: "running",
			lineup: [1, 2, 6],
		});
		expect(backward.recoveryGaps[1]).toMatchObject({
			offsetTicks: -50,
			previousElapsedTicks: 200,
		});
		expect(backward.measuredTicks).toBe(100);
		expect(backward.unmeasuredTicks).toBe(0);
		expect(backward.players).toBe(state.players);
		expect(backward.substitutions).toBe(state.substitutions);
		expect(backward.clockCorrections).toBe(state.clockCorrections);
		const later = observe(backward, 160, "stopped", "confirmed-lineup");
		expect(later.players.map((p) => p.playedTicks)).toEqual([
			110, 110, 100, 100, 100, 10, 0,
		]);
		expect(later.participationQuality).toBe("partial");
	});

	it("rejects unseen periods, malformed clock and lineup, and non-active sessions", () => {
		const state = start();
		const command = {
			type: "resynchronize",
			period: 1,
			elapsedTicks: 0,
			clock: "stopped",
			lineup,
		} as const;
		for (const change of [
			{ period: 2 },
			{ elapsedTicks: -1 },
			{ elapsedTicks: 1.5 },
			{ elapsedTicks: 6001 },
			{ elapsedTicks: 6000, clock: "running" },
			{ clock: "unknown" },
			{ lineup: [1, 1] },
			{ lineup: [99] },
			{ lineup: roster },
		])
			expect(() =>
				apply(state, { ...command, ...change } as typeof command),
			).toThrow();
		expect(() => apply(create(roster, lineup), command)).toThrow();
		expect(() =>
			apply(apply(state, { type: "finish-incomplete" }), command),
		).toThrow();
		const end = apply(apply(state, { ...command, elapsedTicks: 6000 }), {
			type: "end-period",
		});
		expect(() => apply(end, command)).toThrow();
		expect(end.recoveryGaps[0]).toMatchObject({
			previousClockObserved: false,
			previousClock: "unknown",
		});
	});

	it("reserves the terminal slot even for repeated same-value gaps", () => {
		const command = {
			type: "resynchronize",
			period: 1,
			elapsedTicks: 0,
			clock: "stopped",
			lineup,
		} as const;
		let state = start();
		while (state.transitionCount < MAX_STANDARD_BASKETBALL_TRANSITIONS - 1)
			state = apply(state, command);
		expect(state.recoveryGaps).toHaveLength(
			MAX_STANDARD_BASKETBALL_TRANSITIONS - 2,
		);
		expect(() => apply(state, command)).toThrow("observation limit");
		expect(apply(state, { type: "finish-incomplete" }).phase).toBe(
			"incomplete",
		);
	});
});
