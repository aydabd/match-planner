import { expect, it } from "vitest";
import { handballReport } from "../../src/sports/handball/handballReport";
import {
	applyHandballAction,
	createHandballSession,
	type HandballSession,
} from "../../src/sports/handball/matchSession";
import {
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27,
} from "../../src/sports/handball/policy";

const ready = (rosterSize = 8) =>
	createHandballSession(
		Array.from({ length: rosterSize }, (_, i) => i + 1),
		[1, 2, 3, 4, 5, 6, 7],
		1,
		HF_SYD_U11_2026_27.id,
	);
const kickoff = (state = ready()) =>
	applyHandballAction(state, { type: "start-half", elapsedSeconds: 0 });
const observe = (state: HandballSession, elapsedSeconds: number) =>
	applyHandballAction(state, { type: "advance-clock", elapsedSeconds });
const swap = (
	state: HandballSession,
	outgoing: number,
	incoming: number,
	elapsedSeconds: number,
	observation?: HandballSubstitutionObservation,
) =>
	applyHandballAction(state, {
		type: "set-lineup",
		lineup: state.lineup.map((id) => (id === outgoing ? incoming : id)),
		goalkeeper: state.goalkeeper,
		elapsedSeconds,
		...(observation === undefined ? {} : { observation }),
	});

it("does not interpret a drafted lineup or zero observed time as even participation", () => {
	const state = ready();
	expect(handballReport(state)).toMatchObject({
		phase: "ready",
		measuredSeconds: 0,
		nominalSeconds: 2400,
		playersWithTime: 0,
		spreadSeconds: undefined,
		substitutionCount: 0,
		substitutionAssessments: {
			"rule-matched": 0,
			"official-exception": 0,
			deviation: 0,
			unassessed: 0,
		},
	});
	expect(handballReport(kickoff(state)).spreadSeconds).toBeUndefined();
	expect(state.events).toEqual([]);
});

it("derives measured play and bench rest, with descriptive spread across the confirmed roster", () => {
	const state = observe(swap(kickoff(), 2, 8, 30), 50);
	const report = handballReport(state);
	expect(report).toMatchObject({
		phase: "active-half",
		measuredSeconds: 50,
		nominalSeconds: 2400,
		playersWithTime: 8,
		spreadSeconds: 30,
		players: expect.arrayContaining([
			{
				id: 1,
				playedSeconds: 50,
				restSeconds: 0,
				availability: "unknown",
				eligibleBenchSeconds: 0,
				expectedSeconds: 0,
				unavailableSeconds: 0,
				unknownAvailabilitySeconds: 0,
				goalkeeperSeconds: 50,
			},
			{
				id: 2,
				playedSeconds: 30,
				restSeconds: 20,
				availability: "unknown",
				eligibleBenchSeconds: 0,
				expectedSeconds: 0,
				unavailableSeconds: 0,
				unknownAvailabilitySeconds: 20,
				goalkeeperSeconds: 0,
			},
			{
				id: 8,
				playedSeconds: 20,
				restSeconds: 30,
				availability: "unknown",
				eligibleBenchSeconds: 0,
				expectedSeconds: 0,
				unavailableSeconds: 0,
				unknownAvailabilitySeconds: 30,
				goalkeeperSeconds: 0,
			},
		]),
	});
	expect(handballReport(observe(kickoff(), 50))).toMatchObject({
		playersWithTime: 7,
		spreadSeconds: 50,
	});
	expect(report).toEqual(handballReport(state));
	expect(state.measuredSeconds).toBe(50);
});

it("keeps measured time and unknown keeper distinct after a backward correction", () => {
	let state = kickoff();
	state = applyHandballAction(state, {
		type: "set-lineup",
		lineup: state.lineup,
		goalkeeper: "unknown",
		elapsedSeconds: 60,
	});
	state = observe(state, 120);
	state = applyHandballAction(state, {
		type: "correct-clock",
		elapsedSeconds: 60,
	});
	state = observe(state, 120);
	expect(handballReport(state)).toMatchObject({
		phase: "active-half",
		measuredSeconds: 180,
		unknownGoalkeeperSeconds: 120,
		participationQuality: "partial",
		playersWithTime: 7,
		spreadSeconds: 180,
	});
	state = applyHandballAction(state, { type: "abandon", elapsedSeconds: 120 });
	expect(handballReport(state)).toMatchObject({
		phase: "incomplete",
		measuredSeconds: 180,
		participationQuality: "partial",
	});
});

it("keeps nominal duration separate from measured intervals after early ends or corrections", () => {
	let state = applyHandballAction(kickoff(), {
		type: "end-half",
		elapsedSeconds: 500,
	});
	expect(handballReport(state)).toMatchObject({
		phase: "half-pause",
		measuredSeconds: 500,
		nominalSeconds: 2400,
		participationQuality: "partial",
	});
	state = applyHandballAction(kickoff(state), {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	expect(handballReport(state)).toMatchObject({
		phase: "incomplete",
		measuredSeconds: 1700,
		nominalSeconds: 2400,
		participationQuality: "partial",
	});
	const complete = applyHandballAction(
		kickoff(
			applyHandballAction(kickoff(), {
				type: "end-half",
				elapsedSeconds: 1200,
			}),
		),
		{ type: "end-half", elapsedSeconds: 1200 },
	);
	expect(handballReport(complete)).toMatchObject({
		phase: "complete",
		measuredSeconds: 2400,
		nominalSeconds: 2400,
		participationQuality: "measured",
	});
});

it("counts actual single swaps by narrow evidence independently of lineup and education observations", () => {
	let state = kickoff(ready(10));
	state = swap(state, 2, 8, 30, {
		possession: "own",
		replacedPlayerExited: true,
		officialException: "unknown",
	});
	state = swap(state, 3, 2, 40, {
		possession: "opponent",
		replacedPlayerExited: true,
		officialException: true,
	});
	state = swap(state, 4, 3, 45, {
		possession: "opponent",
		replacedPlayerExited: true,
		officialException: false,
	});
	state = swap(state, 5, 4, 55);
	state = applyHandballAction(state, {
		type: "stop-clock",
		reason: "education",
		elapsedSeconds: 60,
	});
	state = applyHandballAction(state, {
		type: "set-lineup",
		lineup: [1, 8, 2, 3, 4, 9, 10],
		goalkeeper: 1,
		elapsedSeconds: 60,
	});
	state = applyHandballAction(state, {
		type: "set-lineup",
		lineup: state.lineup,
		goalkeeper: 8,
		elapsedSeconds: 60,
	});
	state = applyHandballAction(state, {
		type: "resume-clock",
		elapsedSeconds: 60,
	});
	state = applyHandballAction(state, {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	state = applyHandballAction(state, {
		type: "set-lineup",
		lineup: [1, 6, 2, 3, 4, 9, 10],
		goalkeeper: 1,
		elapsedSeconds: 1200,
	});
	const before = structuredClone(state);
	expect(handballReport(state)).toMatchObject({
		substitutionCount: 4,
		substitutionAssessments: {
			"rule-matched": 1,
			"official-exception": 1,
			deviation: 1,
			unassessed: 1,
		},
		otherLineupChanges: 3,
		educationTimeouts: 1,
		educationDepartureEvents: 1,
	});
	expect(state).toEqual(before);
});

it("does not cap measured intervals at nominal match duration after a clock correction", () => {
	let state = observe(kickoff(), 1200);
	state = applyHandballAction(state, {
		type: "correct-clock",
		elapsedSeconds: 0,
	});
	state = applyHandballAction(state, {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	state = applyHandballAction(kickoff(state), {
		type: "end-half",
		elapsedSeconds: 1200,
	});
	expect(handballReport(state)).toMatchObject({
		phase: "complete",
		nominalSeconds: 2400,
		measuredSeconds: 3600,
		participationQuality: "partial",
	});
});
