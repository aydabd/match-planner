import { describe, expect, it } from "vitest";
import {
	applyBasketballAction as apply,
	type BasketballSession,
	createBasketballSession as create,
} from "../../src/sports/basketball/matchSession.js";

const u11 = "basketball.easy-basket-orange-u11.v1";
const roster = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const first = [1, 2, 3, 4];
const second = [5, 6, 7, 8];
const elapsed = (state: BasketballSession, elapsedSeconds: number) =>
	apply(state, { type: "advance-clock", elapsedSeconds });
const start = (state: BasketballSession) =>
	apply(state, { type: "start-period" });
const end = (state: BasketballSession) => apply(state, { type: "end-period" });
const lineup = (state: BasketballSession, players: readonly number[]) =>
	apply(state, { type: "set-lineup", lineup: players });

describe("basketball match session", () => {
	it("creates a ready session from local opaque references without aliasing the input", () => {
		const ids = [...roster];
		const onCourt = [...first];
		const state = create(ids, onCourt, u11);
		ids[0] = 100;
		onCourt[0] = 100;
		expect(state).toEqual({
			profileId: "basketball.easy-basket-orange-u11.v1",
			phase: "ready",
			period: 0,
			clockRunning: false,
			elapsedSeconds: 0,
			players: roster.map((id) => ({ id, playedSeconds: 0 })),
			lineup: first,
			substitutions: [],
		});
	});

	it.each([
		[
			[1, 2, 3],
			[1, 2, 3, 4],
		],
		[[1, 1, 2, 3, 4], first],
		[[0, 1, 2, 3, 4], first],
		[[-1, 1, 2, 3, 4], first],
		[[1.5, 1, 2, 3, 4], first],
		[[Number.NaN, 1, 2, 3, 4], first],
		[[Number.POSITIVE_INFINITY, 1, 2, 3, 4], first],
		[[Number.MAX_SAFE_INTEGER + 1, 1, 2, 3, 4], first],
		[roster, [1, 2, 3]],
		[roster, [1, 2, 3, 4, 5]],
		[roster, [1, 1, 2, 3]],
		[roster, [1, 2, 3, 99]],
	] as const)(
		"rejects an invalid roster or lineup (%j, %j)",
		(ids, players) => {
			expect(() => create(ids, players, u11)).toThrow();
		},
	);

	it("rejects a sparse roster even if its defined entries contain a full lineup", () => {
		const ids = [...roster];
		ids.length += 1;
		expect(() => create(ids, first, u11)).toThrow();
	});

	it("fails closed on an unexpected action without changing the existing session", () => {
		const state = create(roster, first, u11);
		const original = structuredClone(state);
		// @ts-expect-error Invalid runtime action is not part of the domain contract.
		expect(() => apply(state, { type: "reset-clock" })).toThrow();
		expect(state).toEqual(original);
	});

	it("allows a ready lineup edit without fabricating a match substitution", () => {
		const ready = create(roster, first, u11);
		const edited = lineup(ready, second);
		expect(edited.lineup).toEqual(second);
		expect(edited.substitutions).toEqual([]);
		expect(ready.lineup).toEqual(first);
		expect(start(edited)).toMatchObject({
			phase: "active-period",
			period: 1,
			elapsedSeconds: 0,
			clockRunning: true,
		});
	});

	it("records actual early substitutions without resetting the running clock or attributing time twice", () => {
		const state = elapsed(start(create(roster, first, u11)), 37);
		const edited = lineup(state, [1, 2, 3, 5]);
		expect(edited.substitutions).toEqual([
			{
				period: 1,
				elapsedSeconds: 37,
				outgoing: [4],
				incoming: [5],
				assessment: "deviation",
			},
		]);
		expect(edited.elapsedSeconds).toBe(37);
		expect(edited.clockRunning).toBe(true);
		const next = elapsed(edited, 55);
		expect(next.players.map(({ playedSeconds }) => playedSeconds)).toEqual([
			55, 55, 55, 37, 18, 0, 0, 0, 0,
		]);
		expect(state.lineup).toEqual(first);
		expect(state.substitutions).toEqual([]);
		expect(state.players.map(({ playedSeconds }) => playedSeconds)).toEqual([
			37, 37, 37, 37, 0, 0, 0, 0, 0,
		]);
	});

	it("distinguishes a stopped active clock from a period pause", () => {
		const stopped = apply(elapsed(start(create(roster, first, u11)), 11), {
			type: "stop-clock",
		});
		expect(stopped).toMatchObject({
			phase: "active-period",
			clockRunning: false,
			elapsedSeconds: 11,
		});
		expect(() => elapsed(stopped, 12)).toThrow();
		const edited = lineup(stopped, second);
		expect(edited.substitutions[0]).toMatchObject({
			assessment: "deviation",
			elapsedSeconds: 11,
		});
		const resumed = apply(edited, { type: "resume-clock" });
		const next = elapsed(resumed, 22);
		expect(next.players.map(({ playedSeconds }) => playedSeconds)).toEqual([
			11, 11, 11, 11, 11, 11, 11, 11, 0,
		]);
		const paused = end(elapsed(next, 240));
		expect(paused).toMatchObject({
			phase: "period-pause",
			clockRunning: false,
			elapsedSeconds: 240,
			period: 1,
		});
		expect(() => elapsed(paused, 241)).toThrow();
		const between = lineup(paused, first);
		expect(between.substitutions[1]).toMatchObject({
			assessment: "rule-matched",
			elapsedSeconds: 240,
			period: 1,
		});
		expect(start(between)).toMatchObject({
			phase: "active-period",
			period: 2,
			elapsedSeconds: 240,
			clockRunning: true,
		});
	});

	it("ignores reordered same-player lineups and records real same-time edits without extra play time", () => {
		const state = elapsed(start(create(roster, first, u11)), 25);
		expect(lineup(state, [4, 3, 2, 1])).toBe(state);
		expect(elapsed(state, 25)).toBe(state);
		const edited = lineup(lineup(state, second), first);
		expect(
			edited.substitutions.map(({ elapsedSeconds }) => elapsedSeconds),
		).toEqual([25, 25]);
		expect(edited.players).toEqual(state.players);
		expect(edited.elapsedSeconds).toBe(25);
	});

	it.each([0, 8, -1, 10.1, Number.NaN, Number.POSITIVE_INFINITY, 241])(
		"rejects invalid elapsed time %s atomically",
		(seconds) => {
			const state = elapsed(start(create(roster, first, u11)), 10);
			const original = structuredClone(state);
			expect(() => elapsed(state, seconds)).toThrow();
			expect(state).toEqual(original);
		},
	);

	it.each(
		[
			[1, 2, 3],
			[1, 2, 3, 3],
			[1, 2, 3, 100],
			[1, 2, 3, 4, 5],
		].map((players) => ({ players })),
	)("rejects invalid changes to an active lineup ($players)", ({ players }) => {
		const state = elapsed(start(create(roster, first, u11)), 15);
		const original = structuredClone(state);
		expect(() => lineup(state, players)).toThrow();
		expect(state).toEqual(original);
	});

	it("rejects invalid state transitions and never silently ends or starts a period", () => {
		const ready = create(roster, first, u11);
		expect(() => elapsed(ready, 0)).toThrow();
		expect(() => end(ready)).toThrow();
		expect(() => apply(ready, { type: "stop-clock" })).toThrow();
		expect(() => apply(ready, { type: "resume-clock" })).toThrow();
		const active = start(ready);
		expect(() => start(active)).toThrow();
		expect(() => end(active)).toThrow();
		expect(() => apply(active, { type: "resume-clock" })).toThrow();
		const stopped = apply(active, { type: "stop-clock" });
		expect(() => apply(stopped, { type: "stop-clock" })).toThrow();
		expect(() => end(stopped)).toThrow();
		const boundary = elapsed(active, 240);
		expect(boundary.phase).toBe("active-period");
		expect(() => elapsed(boundary, 241)).toThrow();
		const paused = end(apply(boundary, { type: "stop-clock" }));
		expect(() => end(paused)).toThrow();
		expect(() => apply(paused, { type: "resume-clock" })).toThrow();
		expect(() => apply(paused, { type: "stop-clock" })).toThrow();
	});

	it("conserves participation over eight explicit periods, including a zero-minute player", () => {
		let state = create(roster, first, u11);
		for (let period = 1; period <= 8; period++) {
			if (period > 1) state = lineup(state, period % 2 === 0 ? second : first);
			state = start(state);
			expect(state.period).toBe(period);
			state = end(elapsed(state, period * 240));
		}
		expect(state).toMatchObject({
			phase: "complete",
			period: 8,
			clockRunning: false,
			elapsedSeconds: 1920,
		});
		expect(state.players.map(({ playedSeconds }) => playedSeconds)).toEqual([
			960, 960, 960, 960, 960, 960, 960, 960, 0,
		]);
		expect(
			state.players.reduce((sum, player) => sum + player.playedSeconds, 0),
		).toBe(4 * 1920);
		expect(state.substitutions).toHaveLength(7);
		expect(
			state.substitutions.every(
				({ assessment }) => assessment === "rule-matched",
			),
		).toBe(true);
		expect(() => start(state)).toThrow();
		expect(() => end(state)).toThrow();
		expect(() => lineup(state, first)).toThrow();
		expect(() => elapsed(state, 1920)).toThrow();
		expect(() => apply(state, { type: "stop-clock" })).toThrow();
		expect(() => apply(state, { type: "resume-clock" })).toThrow();
	});
});
