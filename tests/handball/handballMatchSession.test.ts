import { describe, expect, it } from "vitest";
import {
	applyHandballAction as apply,
	createHandballSession,
	type HandballAction,
	type HandballSession,
	handballParticipation,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";

const u11 = "handball.hf-syd-u11-2026-27.v1";
const roster = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const starting = [1, 2, 3, 4, 5, 6, 7];
const own = {
	possession: "own",
	replacedPlayerExited: true,
	officialException: false,
} as const;

function run(state: HandballSession, ...actions: HandballAction[]) {
	return actions.reduce(apply, state);
}

function ready() {
	return createHandballSession(roster, starting, 1, u11);
}

function started() {
	return apply(ready(), { type: "start-half", elapsedSeconds: 0 });
}

function sumPlayed(state: HandballSession) {
	return state.players.reduce((sum, player) => sum + player.playedSeconds, 0);
}

describe("handball match observations", () => {
	it.each(
		[
			[1, 2, 3, 4],
			Array.from({ length: 17 }, (_, i) => i + 1),
			[1, 2, 3, 4, 4],
			[1, 2, 3, 4, 0],
			[1, 2, 3, 4, Number.NaN],
			[1, 2, 3, 4, 5.5],
		].map((ids) => ({ ids })),
	)("rejects invalid bounded opaque roster %j", ({ ids }) => {
		expect(() => createHandballSession(ids, [], "unknown", u11)).toThrow();
	});

	it("requires an observed keeper and at least five at the initial kickoff, not throughout play", () => {
		for (const [lineup, keeper] of [
			[[1, 2, 3, 4], 1],
			[[1, 2, 3, 4, 5], "unknown"],
			[[1, 2, 3, 4, 5], "empty"],
		] as const) {
			const state = createHandballSession(roster, lineup, keeper, u11);
			expect(() =>
				apply(state, { type: "start-half", elapsedSeconds: 0 }),
			).toThrow();
		}
		const state = createHandballSession(roster, [1, 2, 3, 4, 5], 1, u11);
		expect(apply(state, { type: "start-half", elapsedSeconds: 0 }).phase).toBe(
			"active-half",
		);
	});

	it.each([
		{ lineup: [1, 1, 2], goalkeeper: 1 },
		{ lineup: [1, 2, 99], goalkeeper: 1 },
		{ lineup: [1, 2, 3, 4, 5, 6, 7, 8], goalkeeper: 1 },
		{ lineup: [1, 2, 3], goalkeeper: 4 },
		{ lineup: [1, 2, 3], goalkeeper: Number.NaN },
	])("rejects an inconsistent lineup atomically: %j", (observation) => {
		const state = started();
		expect(() =>
			apply(state, { type: "set-lineup", elapsedSeconds: 20, ...observation }),
		).toThrow();
		expect(state.elapsedSeconds).toBe(0);
		expect(state.measuredSeconds).toBe(0);
		expect(state.lineup).toEqual(starting);
	});

	it("records actual elapsed intervals before changes, and excludes stopped-clock time", () => {
		const state = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 20,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: 1,
				observation: own,
			},
			{ type: "stop-clock", elapsedSeconds: 30, reason: "other" },
			{
				type: "set-lineup",
				elapsedSeconds: 30,
				lineup: [2, 3, 4, 5, 6, 8, 9],
				goalkeeper: 2,
				observation: own,
			},
			{ type: "resume-clock", elapsedSeconds: 30 },
			{ type: "advance-clock", elapsedSeconds: 40 },
		);
		expect(state.measuredSeconds).toBe(40);
		expect(sumPlayed(state)).toBe(7 * 40);
		expect(
			handballParticipation(state).players.find((p) => p.id === 7),
		).toEqual({
			id: 7,
			playedSeconds: 20,
			goalkeeperSeconds: 0,
			restSeconds: 20,
			availability: "unknown",
			eligibleBenchSeconds: 0,
			expectedSeconds: 0,
			unavailableSeconds: 0,
			unknownAvailabilitySeconds: 20,
		});
		expect(
			handballParticipation(state).players.find((p) => p.id === 1),
		).toEqual({
			id: 1,
			playedSeconds: 30,
			goalkeeperSeconds: 30,
			restSeconds: 10,
			availability: "unknown",
			eligibleBenchSeconds: 0,
			expectedSeconds: 0,
			unavailableSeconds: 0,
			unknownAvailabilitySeconds: 10,
		});
		expect(
			handballParticipation(state).players.find((p) => p.id === 2)
				?.goalkeeperSeconds,
		).toBe(10);
		expect(state.events.filter((e) => e.type === "substitution")).toMatchObject(
			[
				{
					half: 1,
					elapsedSeconds: 20,
					outgoing: 7,
					incoming: 8,
					substitutionAssessment: "rule-matched",
					educationTimeoutDepartureObserved: false,
					observation: own,
				},
				{
					half: 1,
					elapsedSeconds: 30,
					outgoing: 1,
					incoming: 9,
					substitutionAssessment: "rule-matched",
					educationTimeoutDepartureObserved: false,
					observation: own,
				},
			],
		);
	});

	it("rejects invalid or backward running observations and silent advances while stopped", () => {
		const state = apply(started(), {
			type: "advance-clock",
			elapsedSeconds: 12,
		});
		for (const value of [
			11,
			-1,
			1201,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			12.5,
		]) {
			expect(() =>
				apply(state, { type: "advance-clock", elapsedSeconds: value }),
			).toThrow();
		}
		expect(apply(state, { type: "advance-clock", elapsedSeconds: 12 })).toBe(
			state,
		);
		const stopped = apply(state, {
			type: "stop-clock",
			elapsedSeconds: 15,
			reason: "other",
		});
		expect(() =>
			apply(stopped, { type: "advance-clock", elapsedSeconds: 16 }),
		).toThrow();
		expect(() =>
			apply(stopped, { type: "resume-clock", elapsedSeconds: 16 }),
		).toThrow();
		expect(() =>
			apply(stopped, {
				type: "set-lineup",
				elapsedSeconds: 16,
				lineup: starting,
				goalkeeper: 1,
			}),
		).toThrow();
		expect(stopped.measuredSeconds).toBe(15);
	});

	it("does not turn a due education reminder into an automatic stop or permission", () => {
		const due = apply(started(), {
			type: "advance-clock",
			elapsedSeconds: 600,
		});
		expect(due.clock).toBe("running");
		expect(due.events.some((event) => event.type === "education-timeout")).toBe(
			false,
		);
		const stopped = apply(due, {
			type: "stop-clock",
			elapsedSeconds: 610,
			reason: "education",
		});
		expect(stopped.clock).toBe("education-timeout");
		const changed = apply(stopped, {
			type: "set-lineup",
			elapsedSeconds: 610,
			lineup: [1, 2, 3, 4, 5, 6, 8],
			goalkeeper: 1,
			observation: own,
		});
		expect(changed.measuredSeconds).toBe(610);
		expect(changed.events[changed.events.length - 1]).toMatchObject({
			type: "substitution",
			outgoing: 7,
			incoming: 8,
			elapsedSeconds: 610,
			clock: "education-timeout",
			substitutionAssessment: "rule-matched",
			educationTimeoutDepartureObserved: true,
		});
		expect(changed.events).toContainEqual({
			type: "education-timeout",
			half: 1,
			elapsedSeconds: 610,
		});
		const reduced = apply(changed, {
			type: "set-lineup",
			elapsedSeconds: 610,
			lineup: [1, 2, 3, 4, 5, 6],
			goalkeeper: 1,
		});
		expect(reduced.events[reduced.events.length - 1]).toMatchObject({
			type: "lineup",
			outgoing: [8],
			educationTimeoutDepartureObserved: true,
		});
		const changedRole = apply(reduced, {
			type: "set-lineup",
			elapsedSeconds: 610,
			lineup: [1, 2, 3, 4, 5, 6],
			goalkeeper: 2,
		});
		expect(changedRole.events[changedRole.events.length - 1]).toMatchObject({
			type: "lineup",
			outgoing: [],
			educationTimeoutDepartureObserved: false,
		});
		expect(
			apply(changedRole, { type: "resume-clock", elapsedSeconds: 610 }).clock,
		).toBe("running");
	});

	it("records education observed after an ordinary stoppage without accumulating time twice", () => {
		const stopped = apply(started(), {
			type: "stop-clock",
			elapsedSeconds: 601,
			reason: "other",
		});
		const education = apply(stopped, {
			type: "stop-clock",
			elapsedSeconds: 601,
			reason: "education",
		});
		expect(education.clock).toBe("education-timeout");
		expect(education.measuredSeconds).toBe(601);
		expect(() =>
			apply(education, {
				type: "stop-clock",
				elapsedSeconds: 601,
				reason: "education",
			}),
		).toThrow();
	});

	it("conserves actual capacity across two halves, including short-handed intervals and keeper evidence", () => {
		const first = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 300,
				lineup: [2, 3, 4, 5, 6, 7],
				goalkeeper: "unknown",
			},
			{ type: "end-half", elapsedSeconds: 1200 },
		);
		expect(first.phase).toBe("half-pause");
		expect(first.measuredSeconds).toBe(1200);
		const state = run(
			first,
			{
				type: "set-lineup",
				elapsedSeconds: 1200,
				lineup: [1, 2, 3, 4, 5],
				goalkeeper: 1,
			},
			{ type: "start-half", elapsedSeconds: 0 },
			{
				type: "set-lineup",
				elapsedSeconds: 600,
				lineup: [1, 2, 3, 4, 5, 8, 9],
				goalkeeper: "empty",
			},
			{ type: "end-half", elapsedSeconds: 1200 },
		);
		expect(state.phase).toBe("complete");
		expect(state.half).toBe(2);
		expect(state.measuredSeconds).toBe(2400);
		expect(state.participationQuality).toBe("measured");
		expect(sumPlayed(state)).toBe(7 * 300 + 6 * 900 + 5 * 600 + 7 * 600);
		expect(state.unknownGoalkeeperSeconds).toBe(900);
		expect(state.players.reduce((sum, p) => sum + p.goalkeeperSeconds, 0)).toBe(
			900,
		);
		for (const p of handballParticipation(state).players) {
			expect(p.playedSeconds + p.restSeconds).toBe(2400);
		}
		expect(
			state.events.filter((event) => event.type === "substitution"),
		).toHaveLength(0);
	});

	it("observes short-handed play and role-only changes without a false substitution", () => {
		const state = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 10,
				lineup: [1, 2, 3, 4],
				goalkeeper: 1,
			},
			{
				type: "set-lineup",
				elapsedSeconds: 20,
				lineup: [1, 2, 3, 4],
				goalkeeper: 2,
			},
			{
				type: "set-lineup",
				elapsedSeconds: 30,
				lineup: [1, 2, 3, 4, 8],
				goalkeeper: "empty",
			},
		);
		expect(state.phase).toBe("active-half");
		expect(sumPlayed(state)).toBe(70 + 40 + 40);
		expect(
			state.events.filter((event) => event.type === "lineup"),
		).toMatchObject([
			{ outgoing: [5, 6, 7], incoming: [], goalkeeper: 1 },
			{ outgoing: [], incoming: [], goalkeeper: 2 },
			{ outgoing: [], incoming: [8], goalkeeper: "empty" },
		]);
		expect(
			apply(state, {
				type: "set-lineup",
				elapsedSeconds: 30,
				lineup: [8, 4, 3, 2, 1],
				goalkeeper: "empty",
			}),
		).toBe(state);
	});

	it("accepts deviations and official exceptions, without inventing evidence or retaining extra properties", () => {
		const invalid = {
			...own,
			replacedPlayerExited: true,
			extra: "not-an-observation",
		};
		let getterCalls = 0;
		Object.defineProperty(invalid, "possession", {
			get() {
				getterCalls++;
				return "own";
			},
		});
		const state = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 1,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: 1,
				observation: { ...own, possession: "opponent" },
			},
			{
				type: "set-lineup",
				elapsedSeconds: 2,
				lineup: [1, 2, 3, 4, 5, 6, 9],
				goalkeeper: 1,
				observation: {
					...own,
					possession: "opponent",
					officialException: true,
				},
			},
			{
				type: "set-lineup",
				elapsedSeconds: 3,
				lineup: starting,
				goalkeeper: 1,
				observation: invalid,
			},
		);
		expect(getterCalls).toBe(0);
		const changes = state.events.filter(
			(event) => event.type === "substitution",
		);
		expect(changes.map((event) => event.substitutionAssessment)).toEqual([
			"deviation",
			"official-exception",
			"unassessed",
		]);
		expect(changes[changes.length - 1]?.observation).toEqual({
			possession: "unknown",
			replacedPlayerExited: "unknown",
			officialException: "unknown",
		});
	});

	it("records no observed players without inventing time or an automatic sanction", () => {
		const state = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 10,
				lineup: [],
				goalkeeper: "empty",
			},
			{
				type: "set-lineup",
				elapsedSeconds: 20,
				lineup: [],
				goalkeeper: "empty",
			},
		);
		expect(state.phase).toBe("active-half");
		expect(state.measuredSeconds).toBe(20);
		expect(sumPlayed(state)).toBe(70);
		expect(
			state.events.filter((event) => event.type === "lineup"),
		).toHaveLength(1);
		expect(
			handballParticipation(state).players.find((player) => player.id === 8)
				?.restSeconds,
		).toBe(20);
	});

	it("does not fabricate one-for-one events for compound changes", () => {
		const state = apply(started(), {
			type: "set-lineup",
			elapsedSeconds: 10,
			lineup: [1, 2, 3, 4, 5, 8, 9],
			goalkeeper: 1,
			observation: own,
		});
		expect(state.events[state.events.length - 1]).toMatchObject({
			type: "lineup",
			outgoing: [6, 7],
			incoming: [8, 9],
		});
		expect(state.events[state.events.length - 1]).not.toHaveProperty(
			"substitutionAssessment",
		);
	});

	it("records a backward or forward official correction without rewriting measured participation", () => {
		const before = run(
			started(),
			{
				type: "set-lineup",
				elapsedSeconds: 100,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: 1,
				observation: own,
			},
			{ type: "advance-clock", elapsedSeconds: 120 },
		);
		const corrected = apply(before, {
			type: "correct-clock",
			elapsedSeconds: 90,
		});
		expect(corrected.measuredSeconds).toBe(120);
		expect(corrected.players).toEqual(before.players);
		expect(corrected.participationQuality).toBe("partial");
		expect(handballParticipation(corrected)).toMatchObject({
			phase: "active-half",
			participationQuality: "partial",
			measuredSeconds: 120,
			unknownGoalkeeperSeconds: 0,
		});
		expect(corrected.events[corrected.events.length - 1]).toEqual({
			type: "clock-correction",
			half: 1,
			previousElapsedSeconds: 120,
			elapsedSeconds: 90,
		});
		const next = run(
			corrected,
			{ type: "advance-clock", elapsedSeconds: 100 },
			{ type: "stop-clock", elapsedSeconds: 110, reason: "other" },
			{ type: "correct-clock", elapsedSeconds: 130 },
		);
		expect(next.measuredSeconds).toBe(140);
		expect(next.elapsedSeconds).toBe(130);
		expect(next.clock).toBe("stopped");
		expect(next.players.find((p) => p.id === 7)?.playedSeconds).toBe(100);
		expect(next.players.find((p) => p.id === 8)?.playedSeconds).toBe(40);
		expect(apply(next, { type: "correct-clock", elapsedSeconds: 130 })).toBe(
			next,
		);
		expect(() =>
			apply(next, { type: "correct-clock", elapsedSeconds: 1300 }),
		).toThrow();
	});

	it("does not fabricate missing minutes after an early half or abandonment", () => {
		const interrupted = run(
			started(),
			{ type: "end-half", elapsedSeconds: 900 },
			{ type: "start-half", elapsedSeconds: 0 },
			{ type: "end-half", elapsedSeconds: 1200 },
		);
		expect(interrupted.phase).toBe("incomplete");
		expect(interrupted.measuredSeconds).toBe(2100);
		expect(interrupted.participationQuality).toBe("partial");
		expect(
			interrupted.events.filter((event) => event.type === "end-half"),
		).toMatchObject([{ early: true }, { early: false }]);
		const abandoned = apply(started(), { type: "abandon", elapsedSeconds: 50 });
		expect(abandoned.phase).toBe("incomplete");
		expect(abandoned.measuredSeconds).toBe(50);
		expect(abandoned.participationQuality).toBe("partial");
		const paused = apply(started(), { type: "end-half", elapsedSeconds: 1200 });
		expect(
			apply(paused, { type: "abandon", elapsedSeconds: 1200 }).measuredSeconds,
		).toBe(1200);
		expect(() =>
			apply(abandoned, { type: "start-half", elapsedSeconds: 0 }),
		).toThrow();
	});

	it("rejects invalid transitions, including an implicit half start or correction outside play", () => {
		for (const action of [
			{ type: "advance-clock", elapsedSeconds: 1 },
			{ type: "stop-clock", elapsedSeconds: 0, reason: "other" },
			{ type: "resume-clock", elapsedSeconds: 0 },
			{ type: "end-half", elapsedSeconds: 0 },
			{ type: "correct-clock", elapsedSeconds: 0 },
			{ type: "abandon", elapsedSeconds: 0 },
			{ type: "start-half", elapsedSeconds: 1 },
		] as const) {
			expect(() => apply(ready(), action)).toThrow();
		}
		expect(() =>
			apply(started(), { type: "start-half", elapsedSeconds: 0 }),
		).toThrow();
		expect(() =>
			apply(started(), { type: "resume-clock", elapsedSeconds: 0 }),
		).toThrow();
		expect(() =>
			apply(started(), { type: "unsupported" } as unknown as HandballAction),
		).toThrow();
		const ended = run(
			started(),
			{ type: "end-half", elapsedSeconds: 1200 },
			{ type: "start-half", elapsedSeconds: 0 },
			{ type: "end-half", elapsedSeconds: 1200 },
		);
		expect(() =>
			apply(ended, { type: "start-half", elapsedSeconds: 0 }),
		).toThrow();
	});

	it("edits ready lineup without a match event and never mutates prior state or input arrays", () => {
		const lineup = [...starting];
		const state = createHandballSession(roster, lineup, 1, u11);
		lineup[0] = 9;
		expect(state.lineup).toEqual(starting);
		const edited = apply(state, {
			type: "set-lineup",
			elapsedSeconds: 0,
			lineup: [1, 2, 3, 4, 5],
			goalkeeper: 1,
		});
		expect(edited.events).toEqual([]);
		expect(state.lineup).toEqual(starting);
		expect(() =>
			apply(edited, {
				type: "set-lineup",
				elapsedSeconds: 1,
				lineup: starting,
				goalkeeper: 1,
			}),
		).toThrow();
	});
});

describe("selected HF Syd full-court match profiles", () => {
	it.each(["u12", "u13", "u14"] as const)(
		"records complete %s matches under their own versioned rule identity",
		(age) => {
			const id = `handball.hf-syd-${age}-2026-27.v1` as const;
			let state = createHandballSession(roster, starting, 1, id);
			expect(state.profileId).toBe(id);
			state = run(
				state,
				{ type: "start-half", elapsedSeconds: 0 },
				{ type: "advance-clock", elapsedSeconds: 1200 },
				{ type: "stop-clock", reason: "education", elapsedSeconds: 1250 },
				{
					type: "set-lineup",
					lineup: [1, 2, 3, 4, 5, 6, 8],
					goalkeeper: 1,
					elapsedSeconds: 1250,
					observation: own,
				},
				{ type: "resume-clock", elapsedSeconds: 1250 },
				{ type: "end-half", elapsedSeconds: 1500 },
				{ type: "start-half", elapsedSeconds: 0 },
				{ type: "end-half", elapsedSeconds: 1500 },
			);
			expect(state.phase).toBe("complete");
			expect(sumPlayed(state)).toBe(21000);
			expect(
				state.events.find((event) => event.type === "substitution"),
			).toMatchObject({
				elapsedSeconds: 1250,
				substitutionAssessment: "rule-matched",
				educationTimeoutDepartureObserved: true,
			});
			expect(handballParticipation(state)).toMatchObject({
				profileId: id,
				measuredSeconds: 3000,
				participationQuality: "measured",
				players: expect.arrayContaining([
					{
						id: 7,
						playedSeconds: 1250,
						restSeconds: 1750,
						availability: "unknown",
						eligibleBenchSeconds: 0,
						expectedSeconds: 0,
						unavailableSeconds: 0,
						unknownAvailabilitySeconds: 1750,
						goalkeeperSeconds: 0,
					},
					{
						id: 8,
						playedSeconds: 1750,
						restSeconds: 1250,
						availability: "unknown",
						eligibleBenchSeconds: 0,
						expectedSeconds: 0,
						unavailableSeconds: 0,
						unknownAvailabilitySeconds: 1250,
						goalkeeperSeconds: 0,
					},
				]),
			});
		},
	);
	it("preserves explicit U11 and rejects a U12-only observation atomically", () => {
		const state = started();
		expect(state.profileId).toBe("handball.hf-syd-u11-2026-27.v1");
		expect(() =>
			apply(state, { type: "advance-clock", elapsedSeconds: 1201 }),
		).toThrow();
		expect(state.elapsedSeconds).toBe(0);
	});
	it("rejects explicitly undefined and omitted selection", () => {
		expect(() =>
			Reflect.apply(createHandballSession, undefined, [roster, starting, 1]),
		).toThrow("Unknown handball profile");
		expect(() =>
			createHandballSession(roster, starting, 1, undefined as never),
		).toThrow("Unknown handball profile");
	});
	it("rejects unsupported catalogue IDs instead of falling back", () => {
		expect(() =>
			createHandballSession(
				roster,
				starting,
				1,
				"handball.hf-syd-u18-2026-27.v1" as never,
			),
		).toThrow("Unknown handball profile");
	});
	it("rejects beyond the selected 25-minute half without fabricating facts", () => {
		const state = apply(
			createHandballSession(
				roster,
				starting,
				1,
				"handball.hf-syd-u12-2026-27.v1",
			),
			{ type: "start-half", elapsedSeconds: 0 },
		);
		expect(() =>
			apply(state, { type: "advance-clock", elapsedSeconds: 1501 }),
		).toThrow();
		expect(state.measuredSeconds).toBe(0);
	});
});

describe("live selected profile identity", () => {
	it("cannot reassign the profile on a returned session or later transition", () => {
		const u12 = "handball.hf-syd-u12-2026-27.v1";
		const initial = createHandballSession(roster, starting, 1, u11);
		expect(Reflect.set(initial, "profileId", u12)).toBe(false);
		const active = apply(initial, { type: "start-half", elapsedSeconds: 0 });
		expect(Reflect.set(active, "profileId", u12)).toBe(false);
		const observed = apply(active, {
			type: "advance-clock",
			elapsedSeconds: 1200,
		});
		expect(Reflect.set(observed, "profileId", u12)).toBe(false);
		expect(() =>
			apply(observed, { type: "advance-clock", elapsedSeconds: 1201 }),
		).toThrow();
		expect(handballParticipation(observed).profileId).toBe(u11);
	});
});

describe("U15 and U16 senior substitution observations", () => {
	const profile = "handball.hf-syd-u15-2026-27.v1" as const;
	const begin = () =>
		apply(createHandballSession(roster, starting, "empty", profile), {
			type: "start-half",
			elapsedSeconds: 0,
		});
	it("allows explicit empty goal, not an unknown starting goalkeeper, and conserves 50 minutes", () => {
		expect(() =>
			apply(createHandballSession(roster, starting, "unknown", profile), {
				type: "start-half",
				elapsedSeconds: 0,
			}),
		).toThrow();
		const state = run(
			begin(),
			{ type: "end-half", elapsedSeconds: 1500 },
			{ type: "start-half", elapsedSeconds: 0 },
			{ type: "end-half", elapsedSeconds: 1500 },
		);
		expect(state.phase).toBe("complete");
		expect(state.measuredSeconds).toBe(3000);
		expect(sumPlayed(state)).toBe(21000);
		expect(state.unknownGoalkeeperSeconds).toBe(0);
		expect(
			state.players.every((player) => player.goalkeeperSeconds === 0),
		).toBe(true);
	});
	it("accepts five starters and sixteen roster members in U16, not four or seventeen", () => {
		const profile = "handball.hf-syd-u16-2026-27.v1";
		const ids = Array.from({ length: 16 }, (_, i) => i + 1);
		expect(
			apply(createHandballSession(ids, ids.slice(0, 5), "empty", profile), {
				type: "start-half",
				elapsedSeconds: 0,
			}).phase,
		).toBe("active-half");
		expect(() =>
			apply(createHandballSession(ids, ids.slice(0, 4), "empty", profile), {
				type: "start-half",
				elapsedSeconds: 0,
			}),
		).toThrow();
		expect(() =>
			createHandballSession([...ids, 17], ids.slice(0, 7), 1, profile),
		).toThrow();
	});
	it.each([
		["own", true, "rule-matched"],
		["opponent", true, "rule-matched"],
		["unknown", true, "rule-matched"],
		["opponent", false, "deviation"],
		["own", "unknown", "unassessed"],
	] as const)(
		"assesses only exit evidence %s %s",
		(possession, replacedPlayerExited, assessment) => {
			const state = apply(begin(), {
				type: "set-lineup",
				elapsedSeconds: 10,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: "empty",
				observation: {
					possession,
					replacedPlayerExited,
					officialException: true,
				},
			});
			expect(state.events[state.events.length - 1]).toMatchObject({
				type: "substitution",
				substitutionAssessment: assessment,
				observation: {
					possession: "unknown",
					replacedPlayerExited,
					officialException: "unknown",
				},
			});
		},
	);
	it("keeps generic stopped and final-signal changes unassessed", () => {
		const stopped = run(
			begin(),
			{ type: "stop-clock", reason: "other", elapsedSeconds: 10 },
			{
				type: "set-lineup",
				elapsedSeconds: 10,
				lineup: [1, 2, 3, 4, 5, 6, 8],
				goalkeeper: "empty",
				observation: own,
			},
		);
		expect(stopped.events[stopped.events.length - 1]).toMatchObject({
			substitutionAssessment: "unassessed",
		});
		for (const observedTime of [1490, 1500]) {
			const boundary = run(
				begin(),
				{ type: "advance-clock", elapsedSeconds: observedTime },
				{
					type: "set-lineup",
					elapsedSeconds: 1500,
					lineup: [1, 2, 3, 4, 5, 6, 8],
					goalkeeper: "empty",
					observation: own,
				},
			);
			expect(boundary.events[boundary.events.length - 1]).toMatchObject({
				substitutionAssessment: "unassessed",
			});
		}
	});
	it("records older halftime substitutions as unassessed without measuring time, preserving younger lineup semantics", () => {
		const paused = apply(begin(), { type: "end-half", elapsedSeconds: 1500 });
		const action = {
			type: "set-lineup",
			elapsedSeconds: 1500,
			lineup: [1, 2, 3, 4, 5, 6, 8],
			goalkeeper: "empty",
			observation: own,
		} as const;
		const swapped = apply(paused, action);
		expect(swapped.events[swapped.events.length - 1]).toMatchObject({
			type: "substitution",
			half: 1,
			elapsedSeconds: 1500,
			outgoing: 7,
			incoming: 8,
			substitutionAssessment: "unassessed",
		});
		expect(swapped.measuredSeconds).toBe(1500);
		const younger = apply(
			apply(started(), { type: "end-half", elapsedSeconds: 1200 }),
			{ ...action, elapsedSeconds: 1200, goalkeeper: 1 },
		);
		expect(younger.events[younger.events.length - 1]).toMatchObject({
			type: "lineup",
			half: 1,
			elapsedSeconds: 1200,
		});
		expect(younger.measuredSeconds).toBe(1200);
	});
	it("rejects education stops and forged recovery education", () => {
		const state = begin();
		expect(() =>
			apply(state, {
				type: "stop-clock",
				elapsedSeconds: 750,
				reason: "education",
			}),
		).toThrow();
		expect(() =>
			apply(markHandballSessionRecovered(state), {
				type: "recover-sync",
				half: 1,
				phase: "active-half",
				clock: "education-timeout",
				elapsedSeconds: 750,
				lineup: starting,
				goalkeeper: "empty",
			}),
		).toThrow();
	});
});
