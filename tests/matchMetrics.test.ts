import { describe, expect, it } from "vitest";
import { footballFactsFromFile } from "../src/application/facts/footballFacts.js";
import { calculateMatchMetrics } from "../src/application/facts/matchMetrics.js";
import {
	bindPlayer,
	createPlayerRef,
	emptyPlayerMapping,
	resolvePlayer,
} from "../src/application/identity/scopedPlayers.js";
import { assessPlaytime } from "../src/core/playtimeAssessment.js";
import { secondsPlayed } from "../src/core/timeline.js";
import { A, B, C, factsFor, MATCH, SCOPE } from "./support/matchFacts.js";
import { makeMatchFile } from "./support/matchFiles.js";

describe("versioned match metrics", () => {
	it.each([
		"football-7v7",
		"basketball-fixture-5v5",
		"handball-fixture-7v7",
	] as const)("measures actual registered play and rest for %s", (profile) => {
		const facts = factsFor(profile);
		const result = calculateMatchMetrics(facts);
		expect(result.version).toBe(1);
		expect(result.unit).toBe("seconds");
		expect(result.evidence).toBe("complete");
		const players = new Map(result.players.map((p) => [p.id, p]));
		const role = profile.startsWith("basketball")
			? "guard"
			: profile.startsWith("handball")
				? "wing"
				: "back";
		expect(players.get(A)).toMatchObject({
			eligibility: "eligible",
			playedSeconds: 200,
			positionSeconds: { [role]: 200 },
			restSeconds: 100,
			longestRestSeconds: 100,
			started: true,
		});
		expect(players.get(B)).toMatchObject({
			playedSeconds: 100,
			restSeconds: 200,
			longestRestSeconds: 100,
			started: false,
		});
		expect(players.get(C)).toMatchObject({
			eligibility: "excluded",
			playedSeconds: 0,
			restSeconds: null,
			longestRestSeconds: null,
		});
		expect(result.recommendation.status).toBe("unsupported");
		expect(result.planDeltas).toEqual([
			{ seq: 4, outcome: "executed", delaySeconds: -20 },
			{ seq: 6, outcome: "missed", delaySeconds: null },
		]);
	});
	it("does not mistake stopped wall time or same game-second lineup changes for played time", () => {
		const f = factsFor("basketball-fixture-5v5");
		f.events.splice(
			3,
			0,
			{ seq: 0, type: "lineup", at: 100, active: [{ id: A, role: "forward" }] },
			{ seq: 0, type: "lineup", at: 100, active: [{ id: B, role: "guard" }] },
		);
		f.events.forEach((event, i) => {
			event.seq = i + 1;
		});
		const a = calculateMatchMetrics(f).players.find((p) => p.id === A);
		expect(a?.playedSeconds).toBe(200);
		expect(a?.positionSeconds).toEqual({ guard: 200 });
	});
	it("does not interrupt a recorded rest with a zero-game-time lineup edit", () => {
		const f = factsFor("basketball-fixture-5v5");
		f.events.splice(
			4,
			0,
			{ seq: 0, type: "lineup", at: 150, active: [{ id: A, role: "guard" }] },
			{ seq: 0, type: "lineup", at: 150, active: [{ id: B, role: "guard" }] },
		);
		f.events.forEach((event, i) => {
			event.seq = i + 1;
		});
		expect(
			calculateMatchMetrics(f).players.find((p) => p.id === A)
				?.longestRestSeconds,
		).toBe(100);
	});
	it("keeps incomplete evidence and unknown availability distinct from zero or failure", () => {
		const f = factsFor("football-7v7");
		f.evidence = "partial";
		f.events.pop();
		const result = calculateMatchMetrics(f);
		expect(
			result.players.every(
				(p) =>
					p.playedSeconds === null &&
					p.restSeconds === null &&
					p.started === null,
			),
		).toBe(true);
		expect(result.recommendation.status).toBe("missing");
		const complete = factsFor("handball-fixture-7v7");
		complete.participants = complete.participants.map((p) =>
			p.id === A ? { ...p, eligibility: "unknown" } : p,
		);
		expect(calculateMatchMetrics(complete).players[0]).toMatchObject({
			eligibility: "unknown",
			playedSeconds: 200,
			restSeconds: null,
		});
	});
	it("matches football's legacy playtime and sourced recommendation on golden match evidence", () => {
		const file = makeMatchFile({ periods: 3, periodMinutes: 20 });
		let mapping = emptyPlayerMapping(SCOPE);
		for (const p of file.squad.players)
			mapping = bindPlayer(
				mapping,
				{ matchId: file.audit.matchId, slotId: p.id },
				createPlayerRef(SCOPE),
			);
		const result = calculateMatchMetrics(
			footballFactsFromFile(file, mapping, MATCH),
		);
		const old = secondsPlayed(file.timeline, file.endedAt);
		for (const p of file.squad.players) {
			const ref = resolvePlayer(mapping, {
				matchId: file.audit.matchId,
				slotId: p.id,
			});
			const row = result.players.find((m) => m.id === ref?.playerId);
			expect(row?.playedSeconds).toBe(old[p.id]?.total ?? 0);
			expect(row?.positionSeconds).toEqual(old[p.id]?.byZone ?? {});
		}
		const assessment = assessPlaytime(file);
		expect(assessment.status).toBe("assessed");
		if (assessment.status !== "assessed")
			throw new Error("expected assessed fixture");
		expect(result.recommendation).toMatchObject({
			status: "assessed",
			eligible: assessment.eligible,
			reached: assessment.reached,
			targetSeconds: assessment.targetSeconds,
			excluded: assessment.excluded,
			unknown: 0,
		});
		const allExcluded = footballFactsFromFile(file, mapping, MATCH);
		allExcluded.participants.forEach((p) => {
			p.eligibility = "excluded";
		});
		expect(calculateMatchMetrics(allExcluded).recommendation.status).toBe(
			"missing",
		);
	});
	it("refuses an unvalidated or malformed facts object", () => {
		expect(() =>
			calculateMatchMetrics({
				...factsFor("football-7v7"),
				matchId: "PRIVATE_SENTINEL",
			}),
		).toThrow("invalid match facts");
	});
});
