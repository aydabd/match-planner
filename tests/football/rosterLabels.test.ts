import { describe, expect, it } from "vitest";
import { rosterLabels } from "../../src/sports/football/rosterLabels.js";

describe("Football roster labels", () => {
	it("qualifies identical names by their original squad ordinal only", () => {
		const roster = [
			{ id: "p9", name: "Alex" },
			{ id: "p3", name: "Kim" },
			{ id: "p1", name: "Alex" },
		];
		expect([...rosterLabels(roster)]).toEqual([
			["p9", "Alex (1)"],
			["p3", "Kim"],
			["p1", "Alex (3)"],
		]);
		expect(roster.map((p) => p.name)).toEqual(["Alex", "Kim", "Alex"]);
	});

	it("detects NFC-equivalent names while preserving the original spelling and case", () => {
		expect([
			...rosterLabels([
				{ id: "a", name: "Åsa" },
				{ id: "b", name: "A\u030asa" },
				{ id: "c", name: "åsa" },
			]),
		]).toEqual([
			["a", "Åsa (1)"],
			["b", "A\u030asa (2)"],
			["c", "åsa"],
		]);
	});

	it("reserves all raw names and generated labels", () => {
		expect([
			...rosterLabels([
				{ id: "a", name: "Alex" },
				{ id: "b", name: "Alex" },
				{ id: "c", name: "Alex (1)" },
				{ id: "d", name: "Alex (1) (1)" },
			]),
		]).toEqual([
			["a", "Alex (1) (1) (1)"],
			["b", "Alex (2)"],
			["c", "Alex (1)"],
			["d", "Alex (1) (1)"],
		]);
	});

	it("keeps existing colliding ordinals when a late player is appended", () => {
		const roster = [
			{ id: "a", name: "Alex" },
			{ id: "b", name: "Kim" },
			{ id: "c", name: "Alex" },
		];
		expect([
			...rosterLabels([...roster, { id: "late", name: "Alex" }]),
		]).toEqual([
			["a", "Alex (1)"],
			["b", "Kim"],
			["c", "Alex (3)"],
			["late", "Alex (4)"],
		]);
	});
});
