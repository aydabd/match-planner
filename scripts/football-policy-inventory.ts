import { RULES, type RuleId } from "../src/sports/football/policy.ts";
import {
	footballSourceDocuments,
	SOURCES,
	type SourceId,
} from "../src/sports/football/policySources.ts";
import type {
	PolicyAssertion,
	PolicyDocument,
	PolicyInventory,
} from "./policy-inventory.ts";

/** Project existing football citations without inventing match-level policy applicability. */
export function footballPolicyInventory(): PolicyInventory {
	const metadata = footballSourceDocuments();
	const citations: {
		readonly source: SourceId;
		readonly documentVersion: string;
	}[] = [];
	for (const rule of RULES)
		if ("citations" in rule) citations.push(...rule.citations);
	const documents: PolicyDocument[] = (Object.keys(SOURCES) as SourceId[]).map(
		(key) => {
			const {
				id,
				kind,
				editionKind,
				editionLabel,
				checkedAt,
				authorityIndexId,
				effectiveSeason,
				lineageId,
				publicationDate,
			} = metadata[key];
			const labels = new Set(
				citations
					.filter((citation) => citation.source === key)
					.map((citation) => citation.documentVersion),
			);
			const label =
				editionLabel ?? (labels.size === 1 ? [...labels][0] : undefined);
			if (editionKind === "identified" && !label)
				throw new Error(`Missing exact football edition label: ${key}`);
			const edition =
				editionKind === "identified" && label
					? { kind: "identified" as const, label }
					: {
							kind:
								editionKind === "undated"
									? ("undated" as const)
									: ("unverified" as const),
							label: null,
						};
			return {
				id,
				lineageId: lineageId ?? `football.${key}`,
				kind,
				publisher: SOURCES[key].publisher,
				url: SOURCES[key].url,
				edition,
				publicationDate,
				effectiveSeason,
				checkedAt,
				authorityIndexId,
			};
		},
	);
	const citedKinds: Partial<Record<RuleId, PolicyAssertion["kind"]>> = {
		participation: "recommendation",
		versatility: "recommendation",
		minimumPlaytime: "recommendation",
		matchFormats: "description",
		matchLengths: "description",
		freeSubstitutions: "rule",
		limitedSubstitutions: "rule",
		skaneFreeSubstitutions2026: "rule",
		seasonPlaytimeGuidance: "recommendation",
		formatPlaytimeGuidance: "recommendation",
	};
	const assertions: PolicyAssertion[] = [];
	for (const rule of RULES) {
		for (const key of rule.sources) {
			const citation =
				"citations" in rule
					? rule.citations.find((entry) => entry.source === key)
					: undefined;
			const kind = citation ? citedKinds[rule.id] : "background";
			if (kind === undefined)
				throw new Error(`Missing football citation classification: ${rule.id}`);
			const section =
				citation && "section" in citation
					? citation.section
					: (citation?.documentVersion.match(
							/(?:\d+ kap\. )?\d+ §(?: Avbytare)?$/,
						)?.[0] ?? null);
			const scope =
				citation && "scope" in citation
					? citation.scope
					: `MatchPlanner substitution mode: ${rule.appliesTo.join(", ")}${key === "svff7v7" ? "; 7 mot 7" : key === "svff9v9" ? "; 9 mot 9" : ""}`;
			assertions.push({
				subjectId: `football.${rule.id}`,
				documentId: metadata[key].id,
				kind,
				scope,
				scopeStatus: "unassessed",
				evidenceStatus: citation ? "quoted" : "background",
				checkedAt: citation?.checked ?? null,
				quotations: citation ? [...citation.quotes] : [],
				section,
				limitation: citation
					? `Historical citation: ${citation.documentVersion}. Legacy matches have no policy edition binding; local match applicability is unassessed.${rule.id === "matchLengths" ? " Age 16+ match length differs from the legacy default (#316)." : ""}`
					: rule.origin === "decision"
						? "MatchPlanner decision; source is background only; no external rule claim."
						: "Background source only; no quoted passage or local applicability established.",
			});
		}
	}
	return { documents, assertions };
}
