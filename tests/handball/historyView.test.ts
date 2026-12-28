import { expect, it } from "vitest";
import { finalizeHandballMatch } from "../../src/sports/handball/handballStatistics.js";
import { summarizeHandballHistory } from "../../src/sports/handball/historyView.js";
import {
	applyHandballAction as apply,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";

it("keeps explicitly incomplete measured matches out of fully observed totals", () => {
	const scope = {
		teamId: "00000000-0000-4000-8000-000000000001",
		seasonId: "00000000-0000-4000-8000-000000000002",
		profileId: "handball.hf-syd-u11-2026-27.v1",
	} as const;
	let state = createHandballSession(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4, 5, 6, 7],
		1,
		scope.profileId,
	);
	state = apply(state, { type: "start-half", elapsedSeconds: 0 });
	state = apply(state, { type: "end-half", elapsedSeconds: 1200 });
	state = apply(state, { type: "start-half", elapsedSeconds: 0 });
	state = apply(state, { type: "end-half", elapsedSeconds: 1200 });
	const observedFacts = finalizeHandballMatch(
		state,
		scope,
		"00000000-0000-4000-8000-000000000003",
	);
	const partialFacts = finalizeHandballMatch(
		state,
		scope,
		"00000000-0000-4000-8000-000000000004",
	);
	const noTime = apply(
		apply(
			createHandballSession(
				[1, 2, 3, 4, 5, 6, 7, 8],
				[1, 2, 3, 4, 5, 6, 7],
				1,
				scope.profileId,
			),
			{ type: "start-half", elapsedSeconds: 0 },
		),
		{ type: "abandon", elapsedSeconds: 0 },
	);
	const unknownFacts = finalizeHandballMatch(
		noTime,
		scope,
		"00000000-0000-4000-8000-000000000005",
	);
	const history = summarizeHandballHistory([
		{ playedOn: "2026-12-28", coverage: "observed", facts: observedFacts },
		{ playedOn: "2026-12-28", coverage: "incomplete", facts: partialFacts },
		{ playedOn: "2026-12-28", coverage: "incomplete", facts: unknownFacts },
	]);
	expect(history.observed?.matches).toBe(1);
	expect(history.observed?.measuredSeconds).toBe(2400);
	expect(history.partial?.matches).toBe(1);
	expect(history.partial?.measuredSeconds).toBe(2400);
	expect(history.partial?.playedSeconds).toBe(16800);
	expect(history.unmeasured).toBe(1);
	expect(summarizeHandballHistory([])).toEqual({
		observed: null,
		partial: null,
		unmeasured: 0,
	});
});
