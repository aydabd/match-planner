import { expect, test } from "vitest";
import {
	applyHandballAction,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy.js";
import * as recoveryJournal from "../../src/sports/handball/recoveryJournal.js";

const initial = () =>
	createHandballSession(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[],
		"unknown",
		HF_SYD_U11_2026_27.id,
	);
test("accepted official actions replay exactly; rejected actions leave journal unchanged", () => {
	const session = initial();
	const journal = recoveryJournal.beginHandballJournal(session);
	const action = {
		type: "set-lineup",
		elapsedSeconds: 0,
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: 1,
	} as const;
	const next = applyHandballAction(session, action);
	const recorded = recoveryJournal.appendHandballJournal(journal, action);
	expect(
		recoveryJournal.readHandballJournal(JSON.stringify(recorded)),
	).toMatchObject({ status: "valid", session: next });
	expect(() =>
		applyHandballAction(next, { type: "advance-clock", elapsedSeconds: 30 }),
	).toThrow();
	expect(journal.actions).toEqual([]);
	expect(recorded.actions).toEqual([action]);
});
