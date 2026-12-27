import { expect, it } from "vitest";
import {
	applyBasketballAction as apply,
	type BasketballSession,
	createBasketballSession as create,
} from "../../src/sports/basketball/matchSession.js";
import {
	confirmRotation,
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
