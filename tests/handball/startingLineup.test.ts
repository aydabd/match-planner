import { expect, it } from "vitest";
import {
	applyHandballAction,
	availabilityObservation,
	createHandballSession,
	suggestStartingLineup,
} from "../../src/sports/handball/matchSession";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy";

const session = (roster: number[]) => {
	const state = createHandballSession(
		roster,
		[],
		"unknown",
		HF_SYD_U11_2026_27.id,
	);
	return applyHandballAction(
		state,
		availabilityObservation(state, roster, "unknown", "available", 0, false),
	);
};

it.each([5, 6, 7, 16])(
	"suggests a valid starting lineup for %i players",
	(size) => {
		const roster = Array.from({ length: size }, (_, i) => i + 1);
		const state = session(roster);
		const draft = suggestStartingLineup(state, size);
		expect(draft).toEqual({
			lineup: [...roster.slice(0, Math.min(7, size) - 1), size],
			goalkeeper: size,
		});
		expect(new Set(draft.lineup).size).toBe(draft.lineup.length);
		expect(state.lineup).toEqual([]);
		expect(state.events).toHaveLength(1);
		expect(state.measuredSeconds).toBe(0);
	},
);

it("retains roster ordering with explicitly selected keeper and records no event before kickoff", () => {
	const state = session([101, 9, 21, 6, 4, 83, 7, 99]);
	const draft = suggestStartingLineup(state, 9);
	expect(draft.lineup).toEqual([101, 9, 21, 6, 4, 83, 7]);
	const prepared = applyHandballAction(state, {
		type: "set-lineup",
		elapsedSeconds: 0,
		...draft,
	});
	expect(prepared.events).toEqual(state.events);
	expect(prepared.elapsedSeconds).toBe(0);
	expect(prepared.players).toEqual(state.players);
	const started = applyHandballAction(prepared, {
		type: "start-half",
		elapsedSeconds: 0,
	});
	expect(started.events).toEqual([
		...state.events,
		{
			type: "start-half",
			half: 1,
			elapsedSeconds: 0,
			eligibilityAssessment: "confirmed-at-time",
		},
	]);
	expect(() => suggestStartingLineup(started, 9)).toThrow();
});

it("rejects a keeper outside the roster", () => {
	expect(() => suggestStartingLineup(session([1, 2, 3, 4, 5]), 0)).toThrow();
});
