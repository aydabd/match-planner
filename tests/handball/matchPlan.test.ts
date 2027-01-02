import { expect, it } from "vitest";
import {
	applyMatchPlan,
	createMatchPlanHistory,
	editMatchPlanDraft,
	type MatchPlanDraft,
	restoreMatchPlanDraft,
} from "../../src/sports/handball/matchPlan.js";
import {
	applyHandballAction,
	availabilityObservation,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy.js";
import {
	appendHandballJournal,
	beginHandballJournal,
} from "../../src/sports/handball/recoveryJournal.js";

const matchId = "a1234567-1234-4123-8123-123456789abc";
const otherMatch = "b1234567-1234-4123-8123-123456789abc";
const roster = [101, 9, 21, 6, 4, 83, 7, 99];
const state = createHandballSession(
	roster,
	[],
	"unknown",
	HF_SYD_U11_2026_27.id,
);
const history = createMatchPlanHistory(matchId, state);
const draft: MatchPlanDraft = {
	...restoreMatchPlanDraft(history),
	participation: {
		101: "available",
		9: "available",
		21: "available",
		6: "available",
		4: "leaving-early",
		83: "uncertain",
		7: "expected-later",
		99: "unavailable",
	},
	lineup: [101, 9, 21, 6, 4],
	goalkeeper: 101,
};
const commit = (next: unknown = draft) =>
	applyMatchPlan(history, matchId, state, next);

it("starts an explicit unknown draft with stable numeric roster and match/profile scope", () => {
	expect(history.scope).toEqual({
		matchId,
		profileId: state.profileId,
		rosterRevision: 1,
		roster,
	});
	expect(restoreMatchPlanDraft(history)).toEqual({
		scope: history.scope,
		prior: 0,
		participation: Object.fromEntries(roster.map((id) => [id, "unknown"])),
		lineup: [],
		goalkeeper: "unknown",
	});
	expect(history.revisions).toEqual([]);
});

it("records intended participation and lineup only, keeping actual journal and measured facts unchanged", () => {
	const observed = availabilityObservation(
		state,
		[101],
		"unknown",
		"unavailable",
		0,
		false,
	);
	const journal = appendHandballJournal(beginHandballJournal(state), observed);
	const actual = applyHandballAction(state, observed);
	const before = structuredClone({ actual, journal });
	const planned: MatchPlanDraft = {
		...draft,
		participation: { ...draft.participation, 99: "unknown" },
	};
	const result = applyMatchPlan(history, matchId, actual, planned);
	expect(result.kind).toBe("accepted");
	expect(result.history.revisions).toEqual([{ ...planned, sequence: 1 }]);
	expect(actual.players.find((p) => p.id === 99)?.availability).toBe("unknown");
	expect({ actual, journal }).toEqual(before);
	expect(actual.players.find((p) => p.id === 101)?.availability).toBe(
		"unavailable",
	);
	expect(actual.players.find((p) => p.id === 4)?.availability).toBe("unknown");
	expect(actual.lineup).toEqual([]);
	expect(history.revisions).toEqual([]);
});

it("reapplying an eligible lineup membership change creates a new immutable revision and cancel restores the latest applied plan", () => {
	const initial: MatchPlanDraft = {
		...draft,
		participation: { ...draft.participation, 83: "available" },
	};
	const first = commit(initial);
	const edit = {
		...restoreMatchPlanDraft(first.history),
		lineup: [101, 9, 21, 6, 83],
	};
	expect(restoreMatchPlanDraft(first.history).lineup).toEqual(initial.lineup);
	const second = applyMatchPlan(first.history, matchId, state, edit);
	expect(second.kind).toBe("accepted");
	expect(second.history.revisions).toEqual([
		{ ...initial, sequence: 1 },
		{ ...edit, sequence: 2 },
	]);
	expect(first.history.revisions).toEqual([{ ...initial, sequence: 1 }]);
	expect(restoreMatchPlanDraft(second.history)).toEqual({ ...edit, prior: 2 });
});

it("identical current content and reordered lineup are no-ops", () => {
	const first = commit();
	const same = {
		...restoreMatchPlanDraft(first.history),
		lineup: [...draft.lineup].reverse(),
	};
	expect(applyMatchPlan(first.history, matchId, state, same)).toEqual({
		kind: "unchanged",
		history: first.history,
	});
});

it("a single planned bench-status change requires reapply; cancelling does not record it", () => {
	const first = commit();
	const edit: MatchPlanDraft = {
		...restoreMatchPlanDraft(first.history),
		participation: { ...draft.participation, 83: "available" },
	};
	expect(restoreMatchPlanDraft(first.history).participation[83]).toBe(
		"uncertain",
	);
	expect(first.history.revisions).toHaveLength(1);
	const second = applyMatchPlan(first.history, matchId, state, edit);
	expect(second.kind).toBe("accepted");
	expect(second.history.revisions[1]).toEqual({ ...edit, sequence: 2 });
});

it("exact accepted command replay remains a no-op even after a later accepted edit; stale different payload cannot overwrite", () => {
	const first = commit();
	const second = applyMatchPlan(first.history, matchId, state, {
		...restoreMatchPlanDraft(first.history),
		goalkeeper: 9,
	});
	expect(applyMatchPlan(second.history, matchId, state, draft)).toEqual({
		kind: "unchanged",
		history: second.history,
	});
	expect(
		applyMatchPlan(second.history, matchId, state, {
			...draft,
			lineup: [...draft.lineup].reverse(),
		}),
	).toEqual({ kind: "unchanged", history: second.history });
	expect(
		applyMatchPlan(second.history, matchId, state, {
			...draft,
			goalkeeper: 21,
		}),
	).toEqual({ kind: "rejected", history: second.history });
});

it("reverting a meaningful accepted change appends a new revision, rather than deleting history", () => {
	const first = commit();
	const second = applyMatchPlan(first.history, matchId, state, {
		...restoreMatchPlanDraft(first.history),
		goalkeeper: 9,
	});
	const reverted = applyMatchPlan(second.history, matchId, state, {
		...draft,
		prior: 2,
	});
	expect(reverted.kind).toBe("accepted");
	expect(
		reverted.history.revisions.map(({ sequence, prior, goalkeeper }) => [
			sequence,
			prior,
			goalkeeper,
		]),
	).toEqual([
		[1, 0, 101],
		[2, 1, 9],
		[3, 2, 101],
	]);
});

it.each(["unknown", "uncertain", "expected-later", "unavailable"])(
	"does not authorize a planned starter with status %s",
	(status) => {
		expect(
			commit({
				...draft,
				participation: { ...draft.participation, 101: status },
			}),
		).toEqual({ kind: "rejected", history });
	},
);

it.each(
	[
		[],
		[101, 9, 21, 6],
		[101, 9, 21, 6, 4, 4],
		[101, 9, 21, 6, 42],
		[101, 9, 21, 6, "4"],
		[101, 9, 21, 6, NaN],
		[101, 9, 21, 6, 4, 83, 7, 99],
	].map((lineup) => [lineup]),
)("rejects malformed or ineligible intended lineup %j", (lineup) => {
	expect(commit({ ...draft, lineup })).toEqual({ kind: "rejected", history });
});

it.each(["unknown", "empty", 83, 42, "101", NaN])(
	"rejects invalid keeper for the U11 profile: %s",
	(goalkeeper) => {
		expect(commit({ ...draft, goalkeeper })).toEqual({
			kind: "rejected",
			history,
		});
	},
);

it("uses explicit empty-goalkeeper policy only for a profile that allows it", () => {
	const senior = createHandballSession(
		roster,
		[],
		"unknown",
		"handball.hf-syd-u15-2026-27.v1",
	);
	const seniorHistory = createMatchPlanHistory(matchId, senior);
	expect(
		applyMatchPlan(seniorHistory, matchId, senior, {
			...draft,
			scope: seniorHistory.scope,
			goalkeeper: "empty",
		}).kind,
	).toBe("accepted");
});

it("rejects scope changes, future prior, wrong match and a different actual roster or profile", () => {
	for (const scope of [
		{ ...history.scope, matchId: otherMatch },
		{ ...history.scope, rosterRevision: 2 },
		{ ...history.scope, roster: [...roster, 8] },
		{ ...history.scope, profileId: "unknown" },
	]) {
		expect(commit({ ...draft, scope }).kind).toBe("rejected");
	}
	expect(commit({ ...draft, prior: 1 }).kind).toBe("rejected");
	expect(applyMatchPlan(history, otherMatch, state, draft).kind).toBe(
		"rejected",
	);
	expect(
		applyMatchPlan(
			history,
			matchId,
			createHandballSession([...roster, 8], [], "unknown", state.profileId),
			draft,
		).kind,
	).toBe("rejected");
	expect(
		applyMatchPlan(
			history,
			matchId,
			createHandballSession(
				roster,
				[],
				"unknown",
				"handball.hf-syd-u15-2026-27.v1",
			),
			draft,
		).kind,
	).toBe("rejected");
});

it("rejects malformed drafts, incomplete or foreign participation, extra data, and sparse lists", () => {
	for (const malformed of [
		null,
		[],
		{},
		{ ...draft, extra: "unneeded" },
		{ ...draft, participation: null },
		{ ...draft, participation: { ...draft.participation, 99: undefined } },
		{ ...draft, participation: { ...draft.participation, 55: "unknown" } },
		{ ...draft, lineup: new Array(5) },
	]) {
		expect(commit(malformed)).toEqual({ kind: "rejected", history });
	}
});

it("rejects planning after kickoff", () => {
	const prepared = applyHandballAction(state, {
		type: "set-lineup",
		lineup: draft.lineup,
		goalkeeper: draft.goalkeeper,
		elapsedSeconds: 0,
	});
	const live = applyHandballAction(prepared, {
		type: "start-half",
		elapsedSeconds: 0,
	});
	expect(applyMatchPlan(history, matchId, live, draft)).toEqual({
		kind: "rejected",
		history,
	});
});

it("copies and freezes accepted data independently of mutable caller inputs", () => {
	const lineup = [...draft.lineup];
	const participation = { ...draft.participation };
	const suppliedRoster = [...roster];
	const result = commit({
		...draft,
		scope: { ...history.scope, roster: suppliedRoster },
		lineup,
		participation,
	});
	lineup[0] = 999;
	participation[101] = "unknown";
	suppliedRoster[0] = 999;
	expect(result.kind).toBe("accepted");
	const accepted = result.history.revisions[0];
	expect(accepted).toEqual({ ...draft, sequence: 1 });
	for (const value of [
		result.history,
		result.history.revisions,
		accepted,
		accepted?.scope,
		accepted?.scope.roster,
		accepted?.participation,
		accepted?.lineup,
	])
		expect(Object.isFrozen(value)).toBe(true);
});

it("fails closed at bounded capacity without discarding history or preventing a no-op", () => {
	let current = history;
	for (let index = 0; index < 64; index++) {
		const edit = {
			...draft,
			prior: index,
			goalkeeper: index % 2 === 0 ? 101 : 9,
		};
		const result = applyMatchPlan(current, matchId, state, edit);
		expect(result.kind).toBe("accepted");
		current = result.history;
	}
	expect(
		applyMatchPlan(current, matchId, state, restoreMatchPlanDraft(current))
			.kind,
	).toBe("unchanged");
	expect(
		applyMatchPlan(current, matchId, state, { ...draft, prior: 64 }),
	).toEqual({ kind: "full", history: current });
	expect(current.revisions).toHaveLength(64);
});

it("rejects accessor-backed participation without evaluating it", () => {
	let accessed = false;
	const participation = { ...draft.participation };
	Object.defineProperty(participation, "101", {
		enumerable: true,
		get() {
			accessed = true;
			return "available";
		},
	});
	expect(commit({ ...draft, participation })).toEqual({
		kind: "rejected",
		history,
	});
	expect(accessed).toBe(false);
});

it("rejects arrays whose custom iterator could fabricate the intended lineup", () => {
	const lineup = [101, 9, 21, 6, 42];
	Object.defineProperty(lineup, Symbol.iterator, {
		value: draft.lineup[Symbol.iterator].bind(draft.lineup),
	});
	expect(commit({ ...draft, lineup })).toEqual({ kind: "rejected", history });
});

it("rejects a new history without an explicit valid match identity or ready actual session", () => {
	expect(() => createMatchPlanHistory("", state)).toThrow();
	const prepared = applyHandballAction(state, {
		type: "set-lineup",
		lineup: draft.lineup,
		goalkeeper: draft.goalkeeper,
		elapsedSeconds: 0,
	});
	const live = applyHandballAction(prepared, {
		type: "start-half",
		elapsedSeconds: 0,
	});
	expect(() => createMatchPlanHistory(matchId, live)).toThrow();
});

it("edits planned participation and replacements without changing actual attendance or accepted history", () => {
	const accepted = commit().history;
	const original = restoreMatchPlanDraft(accepted);
	const unavailable = editMatchPlanDraft(original, {
		type: "participation",
		player: 101,
		status: "unavailable",
	});
	expect(unavailable.lineup).not.toContain(101);
	expect(unavailable.goalkeeper).toBe("unknown");
	const present = editMatchPlanDraft(unavailable, {
		type: "participation",
		player: 83,
		status: "available",
	});
	const replaced = editMatchPlanDraft(present, {
		type: "lineup",
		incoming: 83,
		outgoing: 9,
	});
	expect(replaced.lineup).toEqual([21, 6, 4, 83]);
	const goalkeeper = editMatchPlanDraft(replaced, {
		type: "keeper",
		player: 83,
	});
	expect(goalkeeper.goalkeeper).toBe(83);
	expect(restoreMatchPlanDraft(accepted)).toEqual(original);
	expect(state.lineup).toEqual([]);
	expect(
		state.players.every((player) => player.availability === "unknown"),
	).toBe(true);
});

it("suggests only explicitly planned participants and preserves the chosen goalkeeper", () => {
	const suggested = editMatchPlanDraft(draft, { type: "suggest" });
	expect(suggested.lineup).toEqual([101, 9, 21, 6, 4]);
	expect(suggested.goalkeeper).toBe(101);
	expect(() =>
		editMatchPlanDraft(draft, { type: "lineup", incoming: 7 }),
	).toThrow();
	expect(() =>
		editMatchPlanDraft(draft, { type: "keeper", player: 99 }),
	).toThrow();
});
