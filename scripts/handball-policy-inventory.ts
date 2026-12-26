import { HANDBALL_PROFILES } from "../src/sports/handball/policy.ts";
import { handballSourceDocuments } from "../src/sports/handball/policySources.ts";
import type { PolicyAssertion, PolicyInventory } from "./policy-inventory.ts";

/** Project existing section citations, not current match compliance. */
export function handballPolicyInventory(): PolicyInventory {
	const documents = handballSourceDocuments();
	const assertions: PolicyAssertion[] = [];
	for (const profile of HANDBALL_PROFILES) {
		const { district, ageClass, season, court, competition } =
			profile.applicability;
		const scope = `${district} ${ageClass} ${season} ${court} ${competition}`;
		const { hfSyd, tbbu, playingRules } = profile.sources;
		const evidence = {
			subjectId: profile.id,
			scopeStatus: "documented",
			evidenceStatus: "section",
			quotations: [],
			limitation: null,
		} as const;
		assertions.push({
			...evidence,
			documentId: hfSyd.id,
			kind: "rule",
			scope: `${scope} / series play`,
			checkedAt: hfSyd.checked,
			section: hfSyd.section,
		});
		for (const [field, section] of Object.entries(tbbu.sections)) {
			assertions.push({
				...evidence,
				documentId: tbbu.id,
				kind:
					field === "participationRecommendation" ? "recommendation" : "rule",
				scope: `${scope} / ${field}`,
				checkedAt: tbbu.checked,
				section,
				limitation:
					field === "publicResults"
						? "Federation result rules do not authorize product publication."
						: null,
			});
		}
		assertions.push({
			...evidence,
			documentId: playingRules.id,
			kind: "rule",
			scope: `${scope} / official observations`,
			checkedAt: playingRules.checked,
			section: playingRules.section,
			limitation:
				"Referee-authorized injury exceptions to exit order are not modeled.",
		});
	}
	return { documents, assertions };
}
