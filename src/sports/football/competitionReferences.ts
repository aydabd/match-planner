import type { SubstitutionRules } from "../../core/substitutionRules.ts";
import { type RuleId, STANDARD_ERSATTARE_2026_2027 } from "./policy.ts";
import { FOOTBALL_COMPETITION_DOCUMENT_IDS } from "./policySources.ts";

const free = Object.freeze({ kind: "free" } as const);
const standard2026_2027 = Object.freeze({
	kind: "limited",
	...STANDARD_ERSATTARE_2026_2027,
} as const);

interface FootballCompetitionReference {
	readonly season: string;
	readonly documentId: (typeof FOOTBALL_COMPETITION_DOCUMENT_IDS)[keyof typeof FOOTBALL_COMPETITION_DOCUMENT_IDS];
	readonly ruleId: RuleId;
	readonly expectedRules: Readonly<SubstitutionRules>;
}

export const FOOTBALL_COMPETITION_REFERENCES = Object.freeze({
	"svff-youth-11v11-2026": Object.freeze({
		season: "2026",
		documentId: FOOTBALL_COMPETITION_DOCUMENT_IDS.youth2018,
		ruleId: "freeSubstitutions",
		expectedRules: free,
	}),
	"svff-youth-11v11-2027": Object.freeze({
		season: "2027",
		documentId: FOOTBALL_COMPETITION_DOCUMENT_IDS.youth2018,
		ruleId: "freeSubstitutions",
		expectedRules: free,
	}),
	"svff-standard-11v11-2026": Object.freeze({
		season: "2026",
		documentId: FOOTBALL_COMPETITION_DOCUMENT_IDS.standard2026,
		ruleId: "limitedSubstitutions",
		expectedRules: standard2026_2027,
	}),
	"svff-standard-11v11-2027": Object.freeze({
		season: "2027",
		documentId: FOOTBALL_COMPETITION_DOCUMENT_IDS.standard2027,
		ruleId: "limitedSubstitutions",
		expectedRules: standard2026_2027,
	}),
	"skane-district-11v11-2026": Object.freeze({
		season: "2026",
		documentId: FOOTBALL_COMPETITION_DOCUMENT_IDS.skane2026,
		ruleId: "skaneFreeSubstitutions2026",
		expectedRules: free,
	}),
} as const satisfies Record<string, FootballCompetitionReference>);

export type FootballCompetitionReferenceId =
	keyof typeof FOOTBALL_COMPETITION_REFERENCES;

export function isFootballCompetitionReferenceId(
	value: unknown,
): value is FootballCompetitionReferenceId {
	return (
		typeof value === "string" &&
		Object.keys(FOOTBALL_COMPETITION_REFERENCES).includes(value)
	);
}
