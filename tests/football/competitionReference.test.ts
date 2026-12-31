import { describe, expect, it } from "vitest";
import type { SubstitutionRules } from "../../src/core/substitutionRules.js";
import { compareFootballCompetitionReference } from "../../src/sports/football/competitionReference.js";
import {
	FOOTBALL_COMPETITION_REFERENCES,
	type FootballCompetitionReferenceId,
	isFootballCompetitionReferenceId,
} from "../../src/sports/football/competitionReferences.js";

const free = Object.freeze({ kind: "free" } as const);
const limited = Object.freeze({
	kind: "limited",
	substitutesIn: 5,
	occasions: 3,
	reEntry: false,
} as const);
const cases = [
	["svff-youth-11v11-2026", free],
	["svff-youth-11v11-2027", free],
	["svff-standard-11v11-2026", limited],
	["svff-standard-11v11-2027", limited],
	["skane-district-11v11-2026", free],
] as const satisfies readonly (readonly [
	FootballCompetitionReferenceId,
	Readonly<SubstitutionRules>,
])[];

describe("11v11 configured substitution comparison", () => {
	it("has exactly the supported dated reference IDs", () => {
		expect(Object.keys(FOOTBALL_COMPETITION_REFERENCES).sort()).toEqual(
			cases.map(([id]) => id).sort(),
		);
	});
	it.each(cases)(
		"%s compares only its explicit expected configuration",
		(referenceId, rules) => {
			expect(isFootballCompetitionReferenceId(referenceId)).toBe(true);
			expect(
				FOOTBALL_COMPETITION_REFERENCES[referenceId].expectedRules,
			).toEqual(rules);
			expect(
				compareFootballCompetitionReference("11v11", referenceId, rules),
			).toEqual({ status: "matches-configured", referenceId });
			expect(
				compareFootballCompetitionReference(
					"11v11",
					referenceId,
					rules.kind === "free" ? limited : free,
				),
			).toEqual({ status: "differs", referenceId });
		},
	);
	it.each([
		{ ...limited, substitutesIn: 4 },
		{ ...limited, occasions: 2 },
		{ ...limited, occasions: null },
		{ ...limited, reEntry: true },
	])("does not match an altered federal field: %o", (rules) => {
		for (const referenceId of [
			"svff-standard-11v11-2026",
			"svff-standard-11v11-2027",
		] as const) {
			expect(
				compareFootballCompetitionReference(
					"11v11",
					referenceId,
					Object.freeze(rules),
				),
			).toEqual({ status: "differs", referenceId });
		}
	});
	it.each([
		undefined,
		null,
		"",
		"custom",
		"svff-standard-11v11-2028",
		"skane-district-11v11-2027",
		"constructor",
		"__proto__",
		{},
	])("leaves unknown or absent reference %o unassessed", (value) => {
		expect(isFootballCompetitionReferenceId(value)).toBe(false);
		expect(
			compareFootballCompetitionReference("11v11", value, limited),
		).toEqual({ status: "unassessed" });
	});
	it.each(["5v5", "7v7", "9v9"] as const)("does not assess %s", (format) => {
		expect(
			compareFootballCompetitionReference(
				format,
				"svff-youth-11v11-2026",
				free,
			),
		).toEqual({ status: "unassessed" });
	});
	it("keeps historical reference baselines immutable", () => {
		expect(Object.isFrozen(FOOTBALL_COMPETITION_REFERENCES)).toBe(true);
		for (const reference of Object.values(FOOTBALL_COMPETITION_REFERENCES)) {
			expect(Object.isFrozen(reference)).toBe(true);
			expect(Object.isFrozen(reference.expectedRules)).toBe(true);
		}
	});
});
