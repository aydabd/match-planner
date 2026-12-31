import {
	type SubstitutionRules,
	sameRules,
} from "../../core/substitutionRules.js";
import {
	FOOTBALL_COMPETITION_REFERENCES,
	type FootballCompetitionReferenceId,
	isFootballCompetitionReferenceId,
} from "./competitionReferences.js";
import type { TeamSizeId } from "./formations.js";

export type FootballCompetitionComparison =
	| { status: "unassessed" }
	| {
			status: "matches-configured" | "differs";
			referenceId: FootballCompetitionReferenceId;
	  };

/** Compares configured substitution mechanics only, not match eligibility, roster limits or observed events. */
export function compareFootballCompetitionReference(
	format: TeamSizeId,
	referenceId: unknown,
	configured: Readonly<SubstitutionRules>,
): FootballCompetitionComparison {
	if (format !== "11v11" || !isFootballCompetitionReferenceId(referenceId))
		return { status: "unassessed" };

	return {
		status: sameRules(
			configured,
			FOOTBALL_COMPETITION_REFERENCES[referenceId].expectedRules,
		)
			? "matches-configured"
			: "differs",
		referenceId,
	};
}
