import { expect, it } from "vitest";
import {
	applyHandballAction,
	createHandballSession,
	type HandballSession,
} from "../../src/sports/handball/matchSession";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy";
import {
	createReviewSchedule,
	ignoreReview,
	reviewReminder,
} from "../../src/sports/handball/reviewReminder";

const profile = HF_SYD_U11_2026_27.id;
const ready = (roster = [9, 8, 7, 6, 5, 4, 3, 2, 1]) =>
	createHandballSession(roster, roster.slice(0, 7), 9, profile);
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
	expect(reviewReminder(depleted, schedule)).toEqual({ status: "no-outfield" });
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
