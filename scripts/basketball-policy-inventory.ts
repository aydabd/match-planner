import {
	BASKETBALL_PROFILES,
	STANDARD_BASKETBALL_PROFILES,
} from "../src/sports/basketball/policy.ts";
import {
	BASKETBALL_COACH_EVIDENCE,
	basketballSourceDocuments,
	COMPETITION_RULES_SECTION,
} from "../src/sports/basketball/policySources.ts";
import type { PolicyAssertion, PolicyInventory } from "./policy-inventory.ts";

/** Project existing immutable basketball citations into the offline inventory. */
export function basketballPolicyInventory(): PolicyInventory {
	const sourceDocuments = basketballSourceDocuments();
	const documents = [
		...Object.values(sourceDocuments),
		...BASKETBALL_COACH_EVIDENCE.map(({ document }) => document),
	];
	const assertions: PolicyAssertion[] = [];
	for (const profile of BASKETBALL_PROFILES) {
		for (const source of Object.values(profile.sources)) {
			const document = documents.find(({ url }) => url === source.url);
			if (document?.kind !== "document")
				throw new Error(`Missing basketball source metadata: ${profile.id}`);
			if ("claims" in source) {
				for (const claim of source.claims) {
					assertions.push({
						subjectId: profile.id,
						documentId: document.id,
						kind: claim.kind,
						scope: claim.scope,
						scopeStatus: "documented",
						evidenceStatus: "section",
						checkedAt: source.checkedAt,
						quotations: [],
						section: claim.section,
						limitation: null,
					});
				}
				continue;
			}
			const checkedAt = source.checkedAt;
			const quotations: string[] =
				"quotation" in source ? [source.quotation] : [];
			if ("courtQuotation" in source) quotations.push(source.courtQuotation);
			if ("defenceQuotation" in source)
				quotations.push(source.defenceQuotation);
			const section =
				document === sourceDocuments.competitionRules
					? COMPETITION_RULES_SECTION
					: null;
			const local = source.kind === "description";
			assertions.push({
				subjectId: profile.id,
				documentId: document.id,
				kind: source.kind,
				scope: source.applicability,
				scopeStatus: local ? "unassessed" : "documented",
				evidenceStatus:
					quotations.length > 0
						? "quoted"
						: section !== null
							? "section"
							: "unverified",
				checkedAt,
				quotations,
				section,
				limitation: "limitation" in source ? source.limitation : null,
			});
		}
	}
	for (const {
		document,
		kind,
		section,
		summary,
	} of BASKETBALL_COACH_EVIDENCE) {
		assertions.push({
			subjectId: "basketball.coach-guidance",
			documentId: document.id,
			kind,
			scope: summary,
			scopeStatus: "documented",
			evidenceStatus: kind === "background" ? "background" : "section",
			checkedAt: document.checkedAt,
			quotations: [],
			section,
			limitation: null,
		});
	}
	for (const profile of STANDARD_BASKETBALL_PROFILES) {
		for (const {
			document,
			applicability,
			section,
			quotations,
		} of Object.values(profile.sources)) {
			if (!documents.some(({ id }) => id === document.id))
				documents.push(document);
			assertions.push({
				subjectId: profile.id,
				documentId: document.id,
				kind: "rule",
				scope: applicability,
				scopeStatus: "documented",
				evidenceStatus: quotations.length ? "quoted" : "section",
				checkedAt: document.checkedAt,
				quotations,
				section,
				limitation: null,
			});
		}
	}
	return { documents, assertions };
}
