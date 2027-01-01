import { expect, it } from "vitest";
import { createEasyBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	applyBasketballAction as apply,
	type BasketballSession,
	createBasketballSession as create,
} from "../../src/sports/basketball/matchSession.js";
import {
	confirmEasyRotation,
	confirmRotation,
	projectEasyRotation,
	projectRotation,
	suggestEasyRotation,
	suggestRotation,
} from "../../src/sports/basketball/rotationSuggestion.js";

const orange = "basketball.easy-basket-orange-u11.v1";
const blue = "basketball.easy-basket-blue-u8-u9.v1";
const start = (state: BasketballSession) =>
	apply(state, { type: "start-period" });
const elapsed = (state: BasketballSession, elapsedSeconds: number) =>
	apply(state, { type: "advance-clock", elapsedSeconds });
const end = (state: BasketballSession) => apply(state, { type: "end-period" });

it("advises only at confirmed non-final period pauses and never changes the facts", () => {
	const ready = create([1, 2, 3, 4, 5, 6], [1, 2, 3, 4], orange);
	const active = start(ready);
	const atZero = elapsed(active, 240);
	for (const state of [ready, active, atZero]) {
		expect(suggestRotation(state).kind).toBe("unavailable");
	}
	const pause = end(atZero);
	const suggestion = suggestRotation(pause);
	expect(suggestion).toMatchObject({
		kind: "proposal",
		lineup: [5, 6, 1, 2],
		outgoing: [3, 4],
		incoming: [5, 6],
	});
	expect(pause.substitutions).toEqual([]);
	expect(pause.elapsedSeconds).toBe(240);
	if (suggestion.kind !== "proposal") throw new Error("Missing proposal");
	const next = apply(pause, confirmRotation(pause, suggestion));
	expect(next.elapsedSeconds).toBe(240);
	expect(next.players).toEqual(pause.players);
	expect(next.substitutions).toEqual([
		{
			period: 1,
			elapsedSeconds: 240,
			outgoing: [3, 4],
			incoming: [5, 6],
			assessment: "rule-matched",
		},
	]);
	expect(suggestRotation(next).kind).toBe("no-change");
	expect(next.substitutions).toHaveLength(1);
	const manualOverride = apply(next, {
		type: "set-lineup",
		lineup: [1, 2, 3, 5],
	});
	expect(suggestRotation(manualOverride)).toMatchObject({
		kind: "proposal",
		outgoing: [3],
		incoming: [6],
	});
	expect(() => confirmRotation(next, suggestion)).toThrow();
	expect(() => confirmRotation(start(pause), suggestion)).toThrow();
	let complete = pause;
	for (let period = 2; period <= 8; period++)
		complete = end(elapsed(start(complete), period * 240));
	expect(suggestRotation(complete).kind).toBe("unavailable");
});

it("ranks measured play time, then retained players and stable numeric identity for ties", () => {
	const active = elapsed(
		start(create([6, 5, 4, 3, 2, 1], [1, 2, 3], blue)),
		180,
	);
	const changed = apply(active, { type: "set-lineup", lineup: [1, 2, 4] });
	const pause = end(elapsed(changed, 240));
	expect(suggestRotation(pause)).toMatchObject({
		kind: "proposal",
		lineup: [5, 6, 4],
		outgoing: [1, 2],
		incoming: [5, 6],
	});
	const manual = apply(pause, { type: "set-lineup", lineup: [1, 5, 6] });
	const suggestion = suggestRotation(pause);
	if (suggestion.kind !== "proposal") throw new Error("Missing proposal");
	expect(() => confirmRotation(manual, suggestion)).toThrow();
	expect(manual.substitutions).toHaveLength(2);
	expect(
		manual.players.reduce((sum, player) => sum + player.playedSeconds, 0),
	).toBe(720);
	const noBench = end(elapsed(start(create([1, 2, 3], [3, 2, 1], blue)), 240));
	expect(suggestRotation(noBench).kind).toBe("no-change");
});

it("projects only in the last running minute of a non-final period without fabricating facts", () => {
	const ready = create([1, 2, 3, 4, 5, 6], [1, 2, 3, 4], orange);
	const active = start(ready);
	expect(projectRotation(ready).kind).toBe("unavailable");
	expect(projectRotation(elapsed(active, 179)).kind).toBe("unavailable");
	const window = elapsed(active, 180);
	expect(projectRotation(window)).toEqual({
		kind: "projection",
		outgoing: [3, 4],
		incoming: [5, 6],
	});
	expect(window.players[0]?.playedSeconds).toBe(180);
	expect(window.substitutions).toEqual([]);
	expect(suggestRotation(window).kind).toBe("unavailable");
	const stopped = apply(window, { type: "stop-clock" });
	expect(projectRotation(stopped).kind).toBe("unavailable");
	const edited = apply(window, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	expect(projectRotation(edited)).toEqual({
		kind: "projection",
		outgoing: [2, 3],
		incoming: [6, 4],
	});
	expect(edited.substitutions).toHaveLength(1);
	const boundary = elapsed(edited, 240);
	expect(projectRotation(boundary).kind).toBe("unavailable");
	const pause = end(boundary);
	expect(projectRotation(pause).kind).toBe("unavailable");
	expect(suggestRotation(pause)).toMatchObject({
		kind: "proposal",
		outgoing: [2, 3],
		incoming: [6, 4],
	});
	let final = pause;
	for (let period = 2; period < 8; period++)
		final = end(elapsed(start(final), period * 240));
	expect(projectRotation(elapsed(start(final), 8 * 240 - 30)).kind).toBe(
		"unavailable",
	);
	const noBench = elapsed(start(create([1, 2, 3], [3, 2, 1], blue)), 180);
	expect(projectRotation(noBench).kind).toBe("no-change");
});

function availabilityMatch() {
	let now = 0;
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: orange,
			selected: [1, 3, 7, 9, 12, 15],
			expectedLater: [20],
			observed: {
				1: "available",
				3: "available",
				7: "available",
				9: "available",
				12: "available",
				15: "unknown",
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

it("ranks only explicitly available players and confirms a proposal at the actual period pause", () => {
	const c = availabilityMatch();
	expect(suggestEasyRotation(c.read()).kind).toBe("unavailable");
	c.dispatch({ type: "start-period" });
	c.at(179);
	expect(projectEasyRotation(c.read()).kind).toBe("unavailable");
	c.at(180);
	expect(projectEasyRotation(c.read())).toEqual({
		kind: "projection",
		outgoing: [9],
		incoming: [12],
	});
	c.at(240);
	expect(projectEasyRotation(c.read()).kind).toBe("unavailable");
	c.dispatch({ type: "end-period" });
	const proposed = suggestEasyRotation(c.read());
	expect(proposed).toMatchObject({
		kind: "proposal",
		lineup: [12, 1, 3, 7],
		outgoing: [9],
		incoming: [12],
	});
	if (proposed.kind !== "proposal") throw Error("missing proposal");
	const next = c.dispatch(confirmEasyRotation(c.read(), proposed));
	expect(next.session.substitutions).toMatchObject([
		{
			elapsedSeconds: 240,
			outgoing: [9],
			incoming: [12],
			assessment: "rule-matched",
		},
	]);
	expect(suggestEasyRotation(c.read()).kind).toBe("no-change");
});

it("invalidates even a bench-only arrival that leaves the actual court unchanged", () => {
	const c = availabilityMatch();
	c.dispatch({ type: "start-period" });
	c.at(240);
	c.dispatch({ type: "end-period" });
	const before = c.read().session.lineup;
	const proposal = suggestEasyRotation(c.read());
	if (proposal.kind !== "proposal") throw Error("missing proposal");
	c.dispatch({ type: "observe", id: 20, status: "available" });
	expect(c.read().session.lineup).toEqual(before);
	expect(() => confirmEasyRotation(c.read(), proposal)).toThrow();
	expect(() =>
		c.dispatch({
			type: "set-lineup",
			lineup: proposal.lineup,
			expectedEligibilityRevision: proposal.expectedEligibilityRevision,
		}),
	).toThrow();
	const refreshed = suggestEasyRotation(c.read());
	expect(refreshed).toMatchObject({ kind: "proposal", incoming: [12, 20] });
	if (refreshed.kind !== "proposal") throw Error("missing refreshed proposal");
	expect(() =>
		confirmEasyRotation(c.read(), { ...refreshed, lineup: [1, 3, 7, 20] }),
	).toThrow();
	expect(() =>
		confirmEasyRotation(c.read(), { ...refreshed, incoming: [15] }),
	).toThrow();
	const next = c.dispatch(confirmEasyRotation(c.read(), refreshed));
	expect(next.session.lineup).toContain(20);
});

it("requires explicit vacancy handling and never suggests an ineligible or automatic return", () => {
	const c = availabilityMatch();
	c.dispatch({ type: "start-period" });
	c.at(180);
	c.dispatch({ type: "observe", id: 3, status: "unavailable" });
	expect(c.read().session.lineup).toEqual([1, 7, 9]);
	expect(projectEasyRotation(c.read())).toEqual({ kind: "vacancy" });
	c.dispatch({ type: "observe", id: 12, status: "unavailable" });
	expect(projectEasyRotation(c.read())).toEqual({ kind: "insufficient" });
	c.at(240);
	c.dispatch({ type: "end-period" });
	expect(suggestEasyRotation(c.read())).toEqual({ kind: "insufficient" });
	c.dispatch({ type: "observe", id: 3, status: "available" });
	expect(c.read().session.lineup).toEqual([1, 7, 9]);
	expect(suggestEasyRotation(c.read())).toEqual({ kind: "vacancy" });
	c.dispatch({ type: "set-lineup", lineup: [1, 3, 7, 9] });
	expect(suggestEasyRotation(c.read()).kind).toBe("no-change");
});
