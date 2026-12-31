import { describe, expect, it } from "vitest";
import { handballReport } from "../../src/sports/handball/handballReport.js";
import {
	applyHandballAction as apply,
	createHandballSession,
	type HandballAction,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";
import {
	coachClock,
	handballView,
} from "../../src/sports/handball/matchView.js";
import {
	createReviewSchedule,
	reviewReminder,
} from "../../src/sports/handball/reviewReminder.js";

const profile = "handball.hf-syd-u11-2026-27.v1";
const roster = [1, 2, 3, 4, 5, 6, 7, 8];
const starting = [1, 2, 3, 4, 5, 6, 7];
const ready = () => createHandballSession(roster, starting, 1, profile);
const active = () =>
	apply(apply(ready(), { type: "start-half", elapsedSeconds: 0 }), {
		type: "advance-clock",
		elapsedSeconds: 30,
	});
const sync = {
	type: "recover-sync",
	half: 1,
	phase: "active-half",
	clock: "running",
	elapsedSeconds: 90,
	lineup: [1, 2, 3, 4, 5, 6, 8],
	goalkeeper: 2,
} as const satisfies HandballAction;

describe("handball recovery gap", () => {
	it("requires synchronization after reopening without changing any observed facts", () => {
		const saved = active();
		const schedule = createReviewSchedule(saved, 1);
		const restored = markHandballSessionRecovered(saved);
		expect(restored).toEqual({ ...saved, recoveryPending: true });
		expect(saved.recoveryPending).toBe(false);
		expect(markHandballSessionRecovered(restored)).toBe(restored);
		expect(handballReport(restored)).toMatchObject({
			recoveryPending: true,
			measuredSeconds: 30,
		});
		expect(handballView(restored, roster.length, profile)).toMatchObject({
			recoveryPending: true,
			primaryClockAction: "sync",
			canEdit: false,
			canObserve: false,
			canStop: false,
			canResume: false,
			canEducation: false,
			canAbandon: true,
			reportQuality: "Väntar på synk efter avbrott",
		});
		expect(coachClock(restored, 1000, 5000)).toEqual({
			elapsed: "—",
			status: "sync",
		});
		expect(reviewReminder(restored, schedule)).toEqual({ status: "partial" });
	});

	it.each<HandballAction>([
		{ type: "start-half", elapsedSeconds: 0 },
		{ type: "advance-clock", elapsedSeconds: 90 },
		{ type: "stop-clock", reason: "other", elapsedSeconds: 90 },
		{ type: "stop-clock", reason: "education", elapsedSeconds: 90 },
		{ type: "resume-clock", elapsedSeconds: 30 },
		{ type: "end-half", elapsedSeconds: 1200 },
		{ type: "correct-clock", elapsedSeconds: 90 },
		{
			type: "set-lineup",
			elapsedSeconds: 90,
			lineup: sync.lineup,
			goalkeeper: 2,
		},
		{ type: "abandon", elapsedSeconds: 90 },
	])("rejects $type before explicit recovery synchronization", (action) => {
		const restored = markHandballSessionRecovered(active());
		expect(() => apply(restored, action)).toThrow();
		expect(restored.measuredSeconds).toBe(30);
		expect(restored.events).toHaveLength(1);
	});

	it("records the observed current lineup and time without crediting the missing interval", () => {
		const saved = active();
		const restored = markHandballSessionRecovered(saved);
		const state = apply(restored, sync);
		expect(state).toMatchObject({
			recoveryPending: false,
			phase: "active-half",
			half: 1,
			elapsedSeconds: 90,
			clock: "running",
			lineup: sync.lineup,
			goalkeeper: 2,
			participationQuality: "partial",
			measuredSeconds: 30,
			unknownGoalkeeperSeconds: 0,
			players: saved.players,
		});
		expect(state.events).toEqual([
			...saved.events,
			{
				type: "recovery-gap",
				previousPhase: "active-half",
				previousHalf: 1,
				previousElapsedSeconds: 30,
				half: 1,
				elapsedSeconds: 90,
				phase: "active-half",
				clock: "running",
				lineup: sync.lineup,
				goalkeeper: 2,
			},
		]);
		expect(handballReport(state)).toMatchObject({
			recoveryPending: false,
			measuredSeconds: 30,
			participationQuality: "partial",
			substitutionCount: 0,
			otherLineupChanges: 0,
		});
		expect(handballView(state, roster.length, profile).events).toContain(
			"Halvlek 1 · 01:30 · Synkad efter avbrott från halvlek 1 · 00:30 (ingen ny mätt tid)",
		);
	});

	it("measures only explicitly observed time following synchronization", () => {
		const state = apply(markHandballSessionRecovered(active()), sync);
		const observed = apply(state, {
			type: "advance-clock",
			elapsedSeconds: 120,
		});
		expect(handballReport(observed)).toMatchObject({
			measuredSeconds: 60,
			participationQuality: "partial",
			players: expect.arrayContaining([
				{
					id: 1,
					playedSeconds: 60,
					goalkeeperSeconds: 30,
					restSeconds: 0,
					availability: "unknown",
					eligibleBenchSeconds: 0,
					expectedSeconds: 0,
					unavailableSeconds: 0,
					unknownAvailabilitySeconds: 0,
				},
				{
					id: 2,
					playedSeconds: 60,
					goalkeeperSeconds: 30,
					restSeconds: 0,
					availability: "unknown",
					eligibleBenchSeconds: 0,
					expectedSeconds: 0,
					unavailableSeconds: 0,
					unknownAvailabilitySeconds: 0,
				},
				{
					id: 7,
					playedSeconds: 30,
					goalkeeperSeconds: 0,
					restSeconds: 30,
					availability: "unknown",
					eligibleBenchSeconds: 0,
					expectedSeconds: 0,
					unavailableSeconds: 0,
					unknownAvailabilitySeconds: 30,
				},
				{
					id: 8,
					playedSeconds: 30,
					goalkeeperSeconds: 0,
					restSeconds: 30,
					availability: "unknown",
					eligibleBenchSeconds: 0,
					expectedSeconds: 0,
					unavailableSeconds: 0,
					unknownAvailabilitySeconds: 30,
				},
			]),
		});
	});

	it.each([
		{ half: 0 },
		{ half: 3 },
		{ half: 1.5 },
		{ elapsedSeconds: -1 },
		{ elapsedSeconds: 1201 },
		{ elapsedSeconds: Number.NaN },
		{ clock: "unknown" },
		{ phase: "complete" },
		{ half: 2, phase: "half-pause", clock: "stopped" },
		{ phase: "half-pause", clock: "running" },
		{ lineup: [1, 1, 2] },
		{ lineup: [1, 2, 99] },
		{ goalkeeper: 7 },
	])("rejects invalid current observations %j atomically", (override) => {
		const restored = markHandballSessionRecovered(active());
		expect(() =>
			apply(restored, { ...sync, ...override } as HandballAction),
		).toThrow();
		expect(restored.recoveryPending).toBe(true);
		expect(restored.measuredSeconds).toBe(30);
		expect(restored.events).toHaveLength(1);
	});

	it("does not allow synchronization of a match that has not entered recovery", () => {
		expect(() => apply(active(), sync)).toThrow();
		const setup = ready();
		expect(markHandballSessionRecovered(setup)).toBe(setup);
		expect(() => apply(setup, sync)).toThrow();
	});

	it("keeps a recovered stopped official clock paused until explicit resume", () => {
		const stopped = apply(active(), {
			type: "stop-clock",
			reason: "other",
			elapsedSeconds: 30,
		});
		const restored = markHandballSessionRecovered(stopped);
		expect(coachClock(restored, 1, 10000)).toEqual({
			elapsed: "00:30",
			status: "waiting",
		});
		const state = apply(restored, { ...sync, clock: "stopped" });
		expect(state.clock).toBe("stopped");
		expect(state.measuredSeconds).toBe(30);
		expect(() =>
			apply(state, { type: "advance-clock", elapsedSeconds: 100 }),
		).toThrow();
		const resumed = apply(state, { type: "resume-clock", elapsedSeconds: 90 });
		expect(
			apply(resumed, { type: "advance-clock", elapsedSeconds: 100 })
				.measuredSeconds,
		).toBe(40);
	});

	it("does not invent a missed half end or kickoff when synchronizing the next half", () => {
		const state = apply(markHandballSessionRecovered(active()), {
			...sync,
			half: 2,
		});
		expect(state.events.map(({ type }) => type)).toEqual([
			"start-half",
			"recovery-gap",
		]);
		expect(state.half).toBe(2);
		expect(state.measuredSeconds).toBe(30);
		const finished = apply(state, { type: "end-half", elapsedSeconds: 1200 });
		expect(finished.phase).toBe("incomplete");
		expect(finished.participationQuality).toBe("partial");
		expect(
			finished.events.filter(({ type }) => type === "end-half"),
		).toHaveLength(1);
		expect(markHandballSessionRecovered(finished)).toBe(finished);
	});

	it("requires the actual lineup before a next kickoff, even after a known half-pause", () => {
		const pause = apply(active(), { type: "end-half", elapsedSeconds: 1200 });
		const restored = markHandballSessionRecovered(pause);
		expect(restored.recoveryPending).toBe(true);
		expect(handballView(restored, roster.length, profile).canStart).toBe(false);
		expect(() =>
			apply(restored, { type: "start-half", elapsedSeconds: 0 }),
		).toThrow();
		const synced = apply(restored, {
			...sync,
			phase: "half-pause",
			clock: "stopped",
			elapsedSeconds: 1200,
		});
		expect(synced.recoveryPending).toBe(false);
		expect(synced.phase).toBe("half-pause");
		expect(synced.lineup).toEqual(sync.lineup);
		expect(synced.participationQuality).toBe("measured");
		const next = apply(synced, { type: "start-half", elapsedSeconds: 0 });
		expect(next.phase).toBe("active-half");
		expect(next.half).toBe(2);
		expect(next.measuredSeconds).toBe(1200);
		expect(next.participationQuality).toBe("measured");
	});

	it("preserves measured participation when explicitly syncing the next half at kickoff", () => {
		const paused = apply(active(), { type: "end-half", elapsedSeconds: 1200 });
		const state = apply(markHandballSessionRecovered(paused), {
			...sync,
			half: 2,
			elapsedSeconds: 0,
		});
		expect(state.phase).toBe("active-half");
		expect(state.participationQuality).toBe("measured");
		expect(state.measuredSeconds).toBe(1200);
		expect(state.events.map(({ type }) => type)).toEqual([
			"start-half",
			"end-half",
			"recovery-gap",
		]);
	});

	it("can abandon unresolved recovery only at the last recorded time", () => {
		const saved = active();
		const state = apply(markHandballSessionRecovered(saved), {
			type: "abandon",
			elapsedSeconds: 30,
		});
		expect(state).toMatchObject({
			phase: "incomplete",
			recoveryPending: false,
			measuredSeconds: 30,
			participationQuality: "partial",
			players: saved.players,
		});
	});
});
