import { describe, expect, it } from "vitest";
import { footballFactsFromFile } from "../src/application/facts/footballFacts.js";
import {
	type MatchFacts,
	parseMatchFacts,
} from "../src/application/facts/matchFacts.js";
import {
	bindPlayer,
	createPlayerRef,
	emptyPlayerMapping,
} from "../src/application/identity/scopedPlayers.js";
import { A, B, factsFor, MATCH, SCOPE } from "./support/matchFacts.js";
import { makeMatchFile, withSwap } from "./support/matchFiles.js";

const profiles = [
	"football-7v7",
	"basketball-fixture-5v5",
	"handball-fixture-7v7",
] as const;

describe("minimized match facts", () => {
	it.each(profiles)("accepts the shared contract for %s", (profile) => {
		const facts = factsFor(profile);
		expect(parseMatchFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
	});
	it("accepts a running-clock youth basketball fixture without assigning a football policy", () => {
		const input = {
			...factsFor("basketball-fixture-4v4"),
			progression: "running-clock",
		};
		expect(parseMatchFacts(input).progression).toBe("running-clock");
	});
	it("rejects unknown fields at the top or nested level without echoing their contents", () => {
		const valid = factsFor("football-7v7");
		expect(() =>
			parseMatchFacts({ ...valid, childName: "PRIVATE_SENTINEL" }),
		).toThrow("invalid match facts");
		expect(() =>
			parseMatchFacts({
				...valid,
				participants: [
					{ id: A, eligibility: "eligible", notes: "PRIVATE_SENTINEL" },
				],
			}),
		).toThrow("invalid match facts");
		expect(() =>
			parseMatchFacts({
				...valid,
				events: [
					{
						seq: 1,
						type: "periodStart",
						at: 0,
						period: 1,
						wallTime: "PRIVATE_SENTINEL",
					},
				],
			}),
		).toThrow("invalid match facts");
		try {
			parseMatchFacts({ ...valid, raw: "PRIVATE_SENTINEL" });
		} catch (error) {
			expect(String(error)).not.toContain("PRIVATE_SENTINEL");
		}
	});
	it("rejects unknown profiles, wrong role, duplicate players, sequence collisions and invalid time", () => {
		const f = factsFor("basketball-fixture-5v5");
		const bad = [
			{ ...f, profile: "PRIVATE_SENTINEL" },
			{ ...f, participants: [f.participants[0], f.participants[0]] },
			{ ...f, ruleEvidence: "football-free" },
			{
				...f,
				events: [
					f.events[0],
					{ seq: 2, type: "lineup", at: 0, active: [{ id: A, role: "goal" }] },
				],
			},
			{
				...f,
				events: [
					f.events[0],
					{
						seq: 2,
						type: "lineup",
						at: 0,
						active: [
							{ id: A, role: "guard" },
							{ id: A, role: "guard" },
						],
					},
				],
			},
			{
				...f,
				events: [
					f.events[0],
					{
						seq: 2,
						type: "lineup",
						at: 0,
						active: [{ id: MATCH, role: "guard" }],
					},
				],
			},
			{ ...f, events: [f.events[0], f.events[0]] },
			{
				...f,
				events: [
					f.events[0],
					{
						seq: 2,
						type: "lineup",
						at: 301,
						active: [{ id: B, role: "guard" }],
					},
				],
			},
			{
				...f,
				events: [
					f.events[0],
					{ seq: 2, type: "lineup", at: 100, active: [] },
					{ seq: 3, type: "lineup", at: 50, active: [] },
				],
			},
		];
		for (const item of bad)
			expect(() => parseMatchFacts(item)).toThrow("invalid match facts");
	});
	it("rejects two goalkeepers in one recorded lineup", () => {
		const f = factsFor("football-7v7");
		f.events[1] = {
			seq: 2,
			type: "lineup",
			at: 0,
			active: [
				{ id: A, role: "goal" },
				{ id: B, role: "goal" },
			],
		};
		expect(() => parseMatchFacts(f)).toThrow("invalid match facts");
	});
	it("will not call incomplete evidence complete", () => {
		const f = factsFor("football-7v7");
		const partial = { ...f, events: f.events.slice(0, -1) };
		expect(() => parseMatchFacts(partial)).toThrow("invalid match facts");
		expect(parseMatchFacts({ ...partial, evidence: "partial" }).evidence).toBe(
			"partial",
		);
	});
	it("rejects non-opaque ids, huge arrays and invalid scalar inputs", () => {
		const f = factsFor("football-7v7");
		for (const item of [
			null,
			[],
			{ ...f, matchId: "name" },
			{ ...f, scope: { ...SCOPE, teamId: "name" } },
			{ ...f, endedAt: -1 },
			{ ...f, events: Array.from({ length: 5001 }, () => f.events[0]) },
			{ ...f, periods: 0 },
		]) {
			expect(() => parseMatchFacts(item)).toThrow("invalid match facts");
		}
	});
	it("projects validated legacy football using only explicit local mappings", () => {
		const file = withSwap(
			makeMatchFile({
				names: ["PRIVATE_SENTINEL", "B", "C", "D", "E", "F", "G", "H", "I"],
			}),
		);
		let mapping = emptyPlayerMapping(SCOPE);
		expect(() => footballFactsFromFile(file, mapping, MATCH)).toThrow(
			"identity mapping",
		);
		for (const player of file.squad.players)
			mapping = bindPlayer(
				mapping,
				{ matchId: file.audit.matchId, slotId: player.id },
				createPlayerRef(SCOPE),
			);
		const result: MatchFacts = footballFactsFromFile(file, mapping, MATCH);
		expect(parseMatchFacts(result)).toEqual(result);
		expect(JSON.stringify(result)).not.toContain("PRIVATE_SENTINEL");
		expect(result.participants).toHaveLength(file.squad.players.length);
		expect(result.events.some((event) => event.type === "plan")).toBe(true);
	});
});
