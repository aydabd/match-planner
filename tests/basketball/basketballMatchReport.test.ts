import { expect, it } from "vitest";
import { basketballMatchReport } from "../../src/sports/basketball/matchReport.js";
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
