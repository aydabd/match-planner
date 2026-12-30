import { HANDBALL_PROFILES } from "../src/sports/handball/policy.ts";
import {
	emptyGoalKickoffLimitation,
	HANDBALL_COACH_EVIDENCE,
	HANDBALL_POLICY_SOURCES,
	handballSourceDocuments,
} from "../src/sports/handball/policySources.ts";
import type { PolicyAssertion, PolicyInventory } from "./policy-inventory.ts";

/** Project existing section citations, not current match compliance. */
export function handballPolicyInventory(): PolicyInventory {
	const documents = [
		...handballSourceDocuments(),
		...HANDBALL_COACH_EVIDENCE.map(({ document }) => document),
	];
	const background = HANDBALL_POLICY_SOURCES.attackingBackground;
	const assertions: PolicyAssertion[] = [
		{
			subjectId: "handball.optional-attacking-plan",
			documentId: background.id,
			kind: "background",
			scope: "Conventional attacking roles",
			scopeStatus: "unassessed",
			evidenceStatus: "background",
			checkedAt: background.checked,
			quotations: [],
			section: background.section,
			limitation:
				"Illustrative attacking roles, not a local youth competition rule or observed positioning.",
		},
	];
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
				profile.substitutions === "exit-order"
					? "Only observed exit order before the final signal while the clock runs is assessed. Team timeouts and referee-authorized injury exceptions to exit order are not modeled."
					: "Referee-authorized injury exceptions to exit order are not modeled.",
		});
		if (profile.kickoffGoalkeeper === "explicit-empty-allowed")
			assertions.push({
				...evidence,
				documentId: tbbu.id,
				kind: "rule",
				scope: `${scope} / empty-goal kickoff applicability`,
				scopeStatus: "unassessed",
				checkedAt: tbbu.checked,
				section: tbbu.sections.minimumStartingPlayers,
				limitation: emptyGoalKickoffLimitation,
			});
		if (!profile.publicResults) {
			const results = HANDBALL_POLICY_SOURCES.hfSydResults;
			assertions.push({
				...evidence,
				documentId: results.id,
				kind: "rule",
				scope: `${scope} / local result registration and hall display`,
				checkedAt: results.checked,
				section: results.section,
			});
		}
	}
	for (const {
		document,
		kind,
		section,
		summary,
		limitation,
	} of HANDBALL_COACH_EVIDENCE) {
		assertions.push({
			subjectId: "handball.coach-guidance",
			documentId: document.id,
			kind,
			scope: summary,
			scopeStatus: "documented",
			evidenceStatus: kind === "background" ? "background" : "section",
			checkedAt: document.checkedAt,
			quotations: [],
			section,
			limitation,
		});
	}
	return { documents, assertions };
}
