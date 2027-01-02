import { expect, it } from "vitest";
import {
	applyHandballAction,
	availabilityObservation,
	createHandballSession,
	type HandballSession,
} from "../../src/sports/handball/matchSession";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy";
import {
	createReviewSchedule,
	estimateReviewCountdown,
	ignoreReview,
	reviewReminder,
} from "../../src/sports/handball/reviewReminder";

const profile = HF_SYD_U11_2026_27.id;
const confirm = (state: HandballSession) =>
	applyHandballAction(
		state,
		availabilityObservation(
			state,
			state.players.map((p) => p.id),
			"unknown",
			"available",
			0,
			false,
		),
	);
const ready = (roster = [9, 8, 7, 6, 5, 4, 3, 2, 1]) =>
	confirm(createHandballSession(roster, roster.slice(0, 7), 9, profile));
const kickoff = (state = ready()) =>
	applyHandballAction(state, { type: "start-half", elapsedSeconds: 0 });
const observe = (state: HandballSession, elapsedSeconds: number) =>
	applyHandballAction(state, { type: "advance-clock", elapsedSeconds });
const swap = (
	state: HandballSession,
	outgoing: number,
	incoming: number,
	elapsedSeconds: number,
) =>
	applyHandballAction(state, {
		type: "set-lineup",
		lineup: state.lineup.map((id) => (id === outgoing ? incoming : id)),
		goalkeeper: state.goalkeeper,
		elapsedSeconds,
	});

it("requires explicit valid coach interval and never proposes when off or before kickoff", () => {
	const state = ready();
	expect(reviewReminder(kickoff(state), undefined)).toEqual({ status: "off" });
	for (const interval of [0, -1, 21, 1.5, Number.NaN]) {
		expect(() => createReviewSchedule(state, interval)).toThrow();
	}
	expect(reviewReminder(state, createReviewSchedule(state, 20))).toEqual({
		status: "inactive",
	});
});

it("counts down from acknowledged time, leads by 60 seconds and never measures a suggestion", () => {
	const state = kickoff();
	const schedule = createReviewSchedule(state, 3);
	expect(reviewReminder(observe(state, 119), schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 61,
	});
	const soon = observe(state, 120);
	expect(reviewReminder(soon, schedule)).toEqual({
		status: "soon",
		remainingSeconds: 60,
		outgoing: 8,
		incoming: 2,
	});
	const due = observe(state, 180);
	expect(reviewReminder(due, schedule)).toEqual({
		status: "due",
		remainingSeconds: 0,
		outgoing: 8,
		incoming: 2,
	});
	expect(reviewReminder(observe(state, 200), schedule)).toEqual({
		status: "due",
		remainingSeconds: 0,
		outgoing: 8,
		incoming: 2,
	});
	expect(due.events).toEqual(state.events);
	expect(due.measuredSeconds).toBe(180);
});

it("anchors to enabling, actual lineup changes, and explicit ignore", () => {
	const state = observe(kickoff(), 60);
	const schedule = createReviewSchedule(state, 3);
	expect(reviewReminder(state, schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 180,
	});
	const changed = swap(state, 8, 2, 90);
	expect(reviewReminder(changed, schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 180,
	});
	const soon = observe(changed, 210);
	expect(reviewReminder(soon, schedule)).toEqual({
		status: "soon",
		remainingSeconds: 60,
		outgoing: 7,
		incoming: 1,
	});
	const ignored = ignoreReview(soon, schedule);
	expect(reviewReminder(soon, ignored)).toEqual({
		status: "waiting",
		remainingSeconds: 180,
	});
	expect(soon.events).toEqual(changed.events);
	expect(reviewReminder(observe(soon, 330), ignored)).toEqual({
		status: "soon",
		remainingSeconds: 60,
		outgoing: 7,
		incoming: 1,
	});
});

it("prefers measured playing time instead of roster ties after actual substitutions", () => {
	const state = kickoff();
	const schedule = createReviewSchedule(state, 2);
	const changed = swap(state, 8, 2, 90);
	const changedAgain = swap(changed, 7, 1, 120);
	const due = observe(changedAgain, 240);
	expect(reviewReminder(due, schedule)).toEqual({
		status: "due",
		remainingSeconds: 0,
		outgoing: 6,
		incoming: 8,
	});
	const actual = swap(due, 6, 8, 240);
	expect(actual.events[actual.events.length - 1]).toMatchObject({
		type: "substitution",
		outgoing: 6,
		incoming: 8,
		elapsedSeconds: 240,
		substitutionAssessment: "unassessed",
	});
	expect(actual.measuredSeconds).toBe(240);
	expect(reviewReminder(actual, schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 120,
	});
});

it("suppresses suggestions on stopped or education clock, partial evidence and at half end", () => {
	const state = observe(kickoff(), 120);
	const schedule = createReviewSchedule(kickoff(), 2);
	for (const reason of ["other", "education"] as const) {
		const stopped = applyHandballAction(state, {
			type: "stop-clock",
			reason,
			elapsedSeconds: 120,
		});
		expect(reviewReminder(stopped, schedule)).toEqual({ status: "paused" });
		const resumed = applyHandballAction(stopped, {
			type: "resume-clock",
			elapsedSeconds: 120,
		});
		expect(reviewReminder(resumed, schedule)).toMatchObject({ status: "due" });
	}
	const corrected = applyHandballAction(state, {
		type: "correct-clock",
		elapsedSeconds: 119,
	});
	expect(reviewReminder(corrected, schedule)).toEqual({ status: "partial" });
	expect(reviewReminder(observe(state, 1200), schedule)).toEqual({
		status: "inactive",
	});
	const ended = applyHandballAction(state, {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	expect(reviewReminder(ended, schedule)).toEqual({ status: "inactive" });
	expect(reviewReminder(kickoff(ended), schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 120,
	});
	expect(reviewReminder(state, createReviewSchedule(state, 20))).toEqual({
		status: "no-time",
	});
});

it("requires a bench player, a known keeper and an outgoing eligible player", () => {
	const short = kickoff(ready([9, 8, 7, 6, 5, 4, 3]));
	expect(reviewReminder(short, createReviewSchedule(short, 2))).toEqual({
		status: "no-bench",
	});
	const state = kickoff();
	const schedule = createReviewSchedule(state, 2);
	const unknown = applyHandballAction(state, {
		type: "set-lineup",
		lineup: state.lineup,
		goalkeeper: "unknown",
		elapsedSeconds: 0,
	});
	expect(reviewReminder(unknown, schedule)).toEqual({ status: "no-keeper" });
	const depleted = applyHandballAction(state, {
		type: "set-lineup",
		lineup: [9],
		goalkeeper: 9,
		elapsedSeconds: 0,
	});
	expect(reviewReminder(depleted, schedule)).toEqual({
		status: "lineup-reduced",
	});
});

it("a one-minute review cannot reappear immediately after an explicit ignore", () => {
	const state = kickoff();
	const schedule = createReviewSchedule(state, 1);
	expect(reviewReminder(state, schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 60,
	});
	const soon = observe(state, 30);
	expect(reviewReminder(soon, schedule)).toMatchObject({
		status: "soon",
		remainingSeconds: 30,
	});
	expect(reviewReminder(soon, ignoreReview(soon, schedule))).toEqual({
		status: "waiting",
		remainingSeconds: 60,
	});
});

it("estimates only from an explicitly synced acknowledged waiting reminder, never from wall time alone", () => {
	const state = kickoff();
	const schedule = createReviewSchedule(state, 3);
	const decision = reviewReminder(state, schedule);
	expect(estimateReviewCountdown(decision, schedule, undefined, 1000)).toEqual({
		status: "resync",
	});
	expect(estimateReviewCountdown(decision, schedule, 1000, 1000)).toEqual({
		status: "countdown",
		remainingSeconds: 180,
	});
	expect(estimateReviewCountdown(decision, schedule, 1000, 120999)).toEqual({
		status: "countdown",
		remainingSeconds: 61,
	});
	expect(estimateReviewCountdown(decision, schedule, 1000, 121000)).toEqual({
		status: "check-official",
	});
	expect(estimateReviewCountdown(decision, schedule, 1000, 400000)).toEqual({
		status: "check-official",
	});
	expect(estimateReviewCountdown(decision, schedule, 1000, 999)).toEqual({
		status: "resync",
	});
	expect(reviewReminder(state, schedule)).toEqual({
		status: "waiting",
		remainingSeconds: 180,
	});
	expect(state.measuredSeconds).toBe(0);
	expect(state.elapsedSeconds).toBe(0);
	expect(state.events).toHaveLength(2);
});

it("the advisory uses the same shorter lead, and is inactive once official time is near review or paused", () => {
	const state = kickoff();
	const schedule = createReviewSchedule(state, 1);
	expect(
		estimateReviewCountdown(
			reviewReminder(state, schedule),
			schedule,
			0,
			29000,
		),
	).toEqual({ status: "countdown", remainingSeconds: 31 });
	expect(
		estimateReviewCountdown(
			reviewReminder(state, schedule),
			schedule,
			0,
			30000,
		),
	).toEqual({ status: "check-official" });
	const observed = observe(state, 30);
	expect(reviewReminder(observed, schedule)).toMatchObject({ status: "soon" });
	expect(
		estimateReviewCountdown(
			reviewReminder(observed, schedule),
			schedule,
			0,
			30000,
		),
	).toEqual({ status: "inactive" });
	const stopped = applyHandballAction(state, {
		type: "stop-clock",
		reason: "education",
		elapsedSeconds: 0,
	});
	expect(
		estimateReviewCountdown(
			reviewReminder(stopped, schedule),
			schedule,
			0,
			30000,
		),
	).toEqual({ status: "inactive" });
	expect(
		estimateReviewCountdown(
			reviewReminder(state, undefined),
			undefined,
			0,
			30000,
		),
	).toEqual({ status: "inactive" });
});

it("offers optional outfield review with an explicit empty goal in U16", () => {
	const state = kickoff(
		confirm(
			createHandballSession(
				[1, 2, 3, 4, 5, 6, 7, 8],
				[1, 2, 3, 4, 5, 6, 7],
				"empty",
				"handball.hf-syd-u16-2026-27.v1",
			),
		),
	);
	expect(
		reviewReminder(observe(state, 60), createReviewSchedule(state, 1)),
	).toMatchObject({ status: "due", outgoing: 1, incoming: 8 });
});

const suggestion = (state: HandballSession) => {
	const reminder = reviewReminder(state, createReviewSchedule(kickoff(), 3));
	if (reminder.status !== "due" && reminder.status !== "soon")
		throw new Error(`No suggestion: ${reminder.status}`);
	return { outgoing: reminder.outgoing, incoming: reminder.incoming };
};

it("never proposes to reverse the latest substitution while others can swap", () => {
	const first = swap(observe(kickoff(), 180), 8, 2, 180);
	const proposal = suggestion(observe(first, 360));
	expect(proposal.outgoing).not.toBe(2);
	expect(proposal.incoming).not.toBe(8);
});

it("still proposes the only possible exchange on a one-player bench", () => {
	const state = kickoff(ready([9, 8, 7, 6, 5, 4, 3, 2]));
	const first = swap(observe(state, 180), 8, 2, 180);
	expect(suggestion(observe(first, 360)).incoming).toBe(8);
});

it("ranks by share of measured presence so a late arrival is not owed time", () => {
	const roster = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
	const initial = createHandballSession(
		roster,
		roster.slice(0, 7),
		10,
		profile,
	);
	const early = applyHandballAction(
		initial,
		availabilityObservation(
			initial,
			roster.filter((id) => id !== 1),
			"unknown",
			"available",
			0,
			false,
		),
	);
	const first = observe(swap(observe(kickoff(early), 100), 9, 3, 100), 600);
	const arrived = applyHandballAction(
		first,
		availabilityObservation(first, [1], "unknown", "available", 600, false),
	);
	const played = swap(observe(swap(arrived, 8, 1, 600), 690), 1, 8, 690);
	const cleared = swap(observe(played, 695), 7, 2, 695);
	// Player 9 played 100 s of 875 present; player 1 played 90 s of 275 present.
	expect(suggestion(observe(cleared, 875)).incoming).toBe(9);
});

it("does not propose a player at the moment of arrival over those waiting", () => {
	const roster = [8, 9, 10, 1, 2, 3, 4, 5, 6, 7];
	const initial = createHandballSession(roster, roster.slice(3), 7, profile);
	const early = applyHandballAction(
		initial,
		availabilityObservation(
			initial,
			roster.filter((id) => id !== 8),
			"unknown",
			"available",
			0,
			false,
		),
	);
	const later = observe(kickoff(early), 900);
	const arrived = applyHandballAction(
		later,
		availabilityObservation(later, [8], "unknown", "available", 900, false),
	);
	expect(suggestion(arrived).incoming).toBe(9);
});

it("keeps starters ahead of a late player who has only just come on", () => {
	const roster = [9, 8, 7, 6, 5, 4, 3, 2, 1];
	const initial = createHandballSession(roster, roster.slice(0, 7), 9, profile);
	const early = applyHandballAction(
		initial,
		availabilityObservation(
			initial,
			roster.filter((id) => id !== 1),
			"unknown",
			"available",
			0,
			false,
		),
	);
	const later = observe(kickoff(early), 600);
	const arrived = applyHandballAction(
		later,
		availabilityObservation(later, [1], "unknown", "available", 600, false),
	);
	const entered = swap(arrived, 8, 1, 600);
	const again = swap(observe(entered, 610), 7, 2, 610);
	expect(suggestion(observe(again, 790)).outgoing).not.toBe(1);
});

/** Record a whole lineup change, as removing or adding players does. */
const change = (
	state: HandballSession,
	outgoing: readonly number[],
	incoming: readonly number[],
	elapsedSeconds: number,
) =>
	applyHandballAction(state, {
		type: "set-lineup",
		lineup: [
			...state.lineup.filter((id) => !outgoing.includes(id)),
			...incoming,
		],
		goalkeeper: state.goalkeeper,
		elapsedSeconds,
	});
const proposal = (state: HandballSession, elapsedSeconds: number) =>
	reviewReminder(
		observe(state, elapsedSeconds),
		createReviewSchedule(state, 3),
	);

it("lets a newer removal and addition replace an older swap", () => {
	let state = swap(kickoff(), 8, 2, 180);
	state = change(change(state, [7], [], 360), [], [1], 360);
	// Player 8 has the least time; player 7 has only just left.
	expect(proposal(state, 540)).toMatchObject({ status: "due", incoming: 8 });
});

it("does not propose back either side of a registered batch change", () => {
	const state = change(
		kickoff(ready([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])),
		[8, 7],
		[3, 2],
		180,
	);
	const next = proposal(state, 360);
	expect(next).toMatchObject({ status: "due", incoming: 1 });
	expect([3, 2]).not.toContain("outgoing" in next ? next.outgoing : undefined);
});

it("ignores a swap that is undone at the same moment", () => {
	const mistaken = swap(kickoff(), 8, 2, 180);
	const undone = swap(mistaken, 2, 8, 180);
	expect(proposal(undone, 360)).toEqual(proposal(observe(kickoff(), 180), 360));
	const later = swap(swap(swap(kickoff(), 8, 1, 180), 7, 2, 300), 2, 7, 300);
	// Player 2 has not played at all and is still next.
	expect(proposal(later, 480)).toMatchObject({ incoming: 2 });
});
