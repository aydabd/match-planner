import { expect, it } from "vitest";
import { createEasyBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	basketballMatchReport,
	easyBasketballMatchReport,
} from "../../src/sports/basketball/matchReport.js";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";

const ready = createBasketballSession(
	[1, 2, 3, 4, 5, 6],
	[1, 2, 3, 4],
	"basketball.easy-basket-orange-u11.v1",
);

it("distinguishes no recorded time from measured zero and incomplete match data", () => {
	expect(basketballMatchReport(ready)).toEqual({
		status: "not-started",
		participation: null,
		substitutions: null,
	});
	const active = act(ready, { type: "start-period" });
	expect(basketballMatchReport(active)).toEqual({
		status: "partial",
		participation: null,
		substitutions: { matched: 0, deviation: 0, unassessed: 0 },
	});
	const measured = act(active, { type: "advance-clock", elapsedSeconds: 10 });
	expect(basketballMatchReport(measured)).toEqual({
		status: "partial",
		participation: { played: 4, roster: 6, spreadSeconds: 10 },
		substitutions: { matched: 0, deviation: 0, unassessed: 0 },
	});
});

it("summarizes actual events only and reports completion only after the final period ends", () => {
	const active = act(ready, { type: "start-period" });
	const measured = act(active, { type: "advance-clock", elapsedSeconds: 10 });
	const early = act(measured, { type: "set-lineup", lineup: [5, 2, 3, 4] });
	const boundary = act(early, { type: "advance-clock", elapsedSeconds: 240 });
	const pause = act(boundary, { type: "end-period" });
	const legal = act(pause, { type: "set-lineup", lineup: [5, 6, 3, 4] });
	expect(basketballMatchReport(legal)).toEqual({
		status: "partial",
		participation: { played: 5, roster: 6, spreadSeconds: 240 },
		substitutions: { matched: 1, deviation: 1, unassessed: 0 },
	});
	let state = legal;
	for (let period = 2; period <= 8; period++) {
		state = act(state, { type: "start-period" });
		state = act(state, { type: "advance-clock", elapsedSeconds: period * 240 });
		if (period === 8)
			expect(basketballMatchReport(state).status).toBe("partial");
		state = act(state, { type: "end-period" });
	}
	expect(basketballMatchReport(state)).toEqual({
		status: "complete",
		participation: { played: 6, roster: 6, spreadSeconds: 1910 },
		substitutions: { matched: 1, deviation: 1, unassessed: 0 },
	});
	const unassessed = {
		...legal,
		substitutions: legal.substitutions.map((event) => ({
			...event,
			assessment: "unassessed" as const,
		})),
	};
	expect(basketballMatchReport(unassessed).substitutions).toEqual({
		matched: 0,
		deviation: 0,
		unassessed: 2,
	});
});

function availabilityReportMatch() {
	let now = 0;
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: ready.profileId,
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
		},
		() => now,
	);
	return {
		...controller,
		at: (seconds: number) => {
			now = seconds * 1000;
		},
	};
}

it("reports exact observed play, known bench rest, late arrival, withdrawal and measured court vacancy without inferring comparable spread", () => {
	const c = availabilityReportMatch();
	expect(easyBasketballMatchReport(c.read())).toMatchObject({
		status: "not-started",
		participation: null,
		comparable: false,
		measuredPlayerSeconds: 0,
	});
	c.dispatch({ type: "start-period" });
	c.at(10);
	c.dispatch({ type: "observe", id: 3, status: "unavailable" });
	c.at(15);
	c.dispatch({ type: "set-lineup", lineup: [1, 12, 7, 9] });
	c.at(20);
	c.dispatch({ type: "observe", id: 20, status: "available" });
	c.at(25);
	c.dispatch({ type: "observe", id: 3, status: "available" });
	c.at(30);
	const report = easyBasketballMatchReport(c.read());
	expect(report).toMatchObject({
		status: "partial",
		participation: { played: 5, roster: 6, spreadSeconds: null },
		comparable: false,
		measuredPlayerSeconds: 115,
	});
	expect(report.players.find((player) => player.id === 3)).toEqual({
		id: 3,
		played: 10,
		rest: 5,
		notArrived: 0,
		unavailable: 15,
		unknown: 0,
	});
	expect(report.players.find((player) => player.id === 12)).toEqual({
		id: 12,
		played: 15,
		rest: 15,
		notArrived: 0,
		unavailable: 0,
		unknown: 0,
	});
	expect(report.players.find((player) => player.id === 20)).toEqual({
		id: 20,
		played: 0,
		rest: 10,
		notArrived: 20,
		unavailable: 0,
		unknown: 0,
	});
	for (const { id, ...buckets } of report.players) {
		expect(id).toBeGreaterThan(0);
		expect(Object.values(buckets).reduce((sum, time) => sum + time, 0)).toBe(
			30,
		);
	}
});

it("only reports a comparable measured spread when full court time and every roster opportunity were known", () => {
	const c = availabilityReportMatch();
	c.dispatch({ type: "observe", id: 20, status: "available" });
	c.dispatch({ type: "start-period" });
	c.at(10);
	const report = easyBasketballMatchReport(c.read());
	expect(report).toMatchObject({
		participation: { played: 4, roster: 6, spreadSeconds: 10 },
		comparable: true,
		measuredPlayerSeconds: 40,
	});
	c.dispatch({ type: "observe", id: 3, status: "unavailable" });
	c.dispatch({ type: "observe", id: 3, status: "available" });
	c.at(15);
	expect(easyBasketballMatchReport(c.read())).toMatchObject({
		participation: { spreadSeconds: null },
		comparable: false,
		measuredPlayerSeconds: 55,
	});
});

it("does not turn a legacy non-played prefix into observed rest", () => {
	const state = act(act(ready, { type: "start-period" }), {
		type: "advance-clock",
		elapsedSeconds: 10,
	});
	const checkpoint = {
		schemaVersion: 1 as const,
		state,
		elapsedMs: 10000,
		savedWallMs: 10000,
	};
	const controller = createEasyBasketballController(
		{
			kind: "legacy",
			profileId: ready.profileId,
			selected: [1, 2, 3, 4, 5, 6],
			expectedLater: [],
			observed: {
				1: "available",
				2: "available",
				3: "available",
				4: "available",
				5: "available",
				6: "available",
			},
			lineup: state.lineup,
			checkpoint,
		},
		() => 0,
	);
	const report = easyBasketballMatchReport(controller.read());
	expect(report.players.find((player) => player.id === 5)).toEqual({
		id: 5,
		played: 0,
		rest: 0,
		notArrived: 0,
		unavailable: 0,
		unknown: 10,
	});
	expect(report.participation?.spreadSeconds).toBeNull();
	expect(report.comparable).toBe(false);
});
