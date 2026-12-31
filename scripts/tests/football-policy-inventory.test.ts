import assert from "node:assert/strict";
import { test } from "node:test";
import { FOOTBALL_COMPETITION_REFERENCES } from "../../src/sports/football/competitionReferences.ts";
import { RULES, SOURCES } from "../../src/sports/football/policy.ts";
import { footballPolicyInventory } from "../football-policy-inventory.ts";
import { validatePolicyInventory } from "../policy-inventory.ts";

test("projects all owned source associations and historical passages without changing the catalogue", () => {
	const before = JSON.stringify({ SOURCES, RULES });
	const inventory = footballPolicyInventory();
	const report = validatePolicyInventory(inventory);
	assert.deepEqual(report.errors, []);
	assert.equal(inventory.documents.length, 23);
	assert.equal(inventory.assertions.length, 35);
	assert.equal(
		inventory.assertions.filter((c) => c.evidenceStatus === "quoted").length,
		14,
	);
	assert.equal(inventory.assertions.flatMap((c) => c.quotations).length, 24);
	assert.equal(
		inventory.assertions.filter((c) => c.evidenceStatus === "background")
			.length,
		21,
	);
	assert.deepEqual(
		new Set(inventory.documents.map((d) => d.url)),
		new Set(Object.values(SOURCES).map((s) => s.url)),
	);
	for (const rule of RULES) {
		const assertions = inventory.assertions.filter(
			(c) => c.subjectId === `football.${rule.id}`,
		);
		assert.equal(assertions.length, rule.sources.length);
		for (const key of rule.sources) {
			const document = inventory.documents.find(
				(d) => d.url === SOURCES[key].url,
			);
			assert.ok(document);
			const claim = assertions.find((c) => c.documentId === document.id);
			assert.ok(claim);
			assert.equal(claim.scopeStatus, "unassessed");
			assert.ok(report.unassessedAssertions.includes(claim));
			const citation =
				"citations" in rule
					? rule.citations.find((c) => c.source === key)
					: undefined;
			if (citation) {
				assert.deepEqual(claim.quotations, citation.quotes);
				assert.notEqual(claim.quotations, citation.quotes);
				assert.equal(claim.checkedAt, citation.checked);
				assert.equal(claim.evidenceStatus, "quoted");
				assert.ok(
					claim.limitation?.includes(
						`Historical citation: ${citation.documentVersion}.`,
					),
				);
				assert.ok(
					claim.limitation?.includes(
						"Legacy matches have no policy edition binding",
					),
				);
			} else {
				assert.equal(claim.kind, "background");
				assert.equal(claim.evidenceStatus, "background");
				assert.equal(claim.checkedAt, null);
				assert.deepEqual(claim.quotations, []);
				if (rule.origin === "decision")
					assert.ok(claim.limitation?.includes("MatchPlanner decision"));
			}
		}
	}
	assert.equal(JSON.stringify({ SOURCES, RULES }), before);
	const second = footballPolicyInventory();
	assert.deepEqual(second, inventory);
	for (const [index, claim] of inventory.assertions.entries()) {
		assert.notEqual(claim.quotations, second.assertions[index]?.quotations);
	}
});

test("keeps RF's cited index role unique and does not infer editions or applicability", () => {
	const { documents, assertions } = footballPolicyInventory();
	const rf = documents.find((d) => d.url === SOURCES.rfGuidelines.url);
	const print = documents.find(
		(d) => d.url === SOURCES.rfGuidelinesShortPdf.url,
	);
	assert.ok(rf && print);
	assert.equal(rf.kind, "document-index");
	assert.equal(rf.edition.kind, "undated");
	assert.equal(print.authorityIndexId, rf.id);
	assert.equal(documents.filter((d) => d.authorityIndexId === rf.id).length, 1);
	assert.equal(
		assertions.filter(
			(a) => a.documentId === rf.id && a.evidenceStatus === "quoted",
		).length,
		2,
	);
	const playFormats = documents.find(
		(d) => d.url === SOURCES.svffPlayFormats.url,
	);
	assert.ok(playFormats);
	assert.equal(playFormats.edition.kind, "undated");
	assert.equal(playFormats.publicationDate, null);
	assert.equal(playFormats.authorityIndexId, null);
	const matchLengths = assertions.find(
		(a) =>
			a.subjectId === "football.matchLengths" && a.evidenceStatus === "quoted",
	);
	assert.ok(matchLengths?.limitation?.includes("#316"));
	assert.deepEqual(
		Object.fromEntries(
			assertions
				.filter((a) => a.evidenceStatus === "quoted")
				.map((a) => [a.subjectId, a.kind]),
		),
		{
			"football.participation": "recommendation",
			"football.versatility": "recommendation",
			"football.matchFormats": "description",
			"football.matchLengths": "description",
			"football.freeSubstitutions": "rule",
			"football.limitedSubstitutions": "rule",
			"football.minimumPlaytime": "recommendation",
			"football.skaneFreeSubstitutions2026": "rule",
			"football.seasonPlaytimeGuidance": "recommendation",
			"football.formatPlaytimeGuidance": "recommendation",
		},
	);
	const minimum = assertions.filter(
		(a) => a.subjectId === "football.minimumPlaytime",
	);
	assert.equal(minimum.length, 2);
	assert.ok(minimum.every((a) => a.kind === "recommendation"));
	assert.ok(minimum.some((a) => a.scope.endsWith("7 mot 7")));
	assert.ok(minimum.some((a) => a.scope.endsWith("9 mot 9")));
	assert.deepEqual(
		documents
			.filter((d) => d.publicationDate !== null)
			.map((d) => [d.id, d.publicationDate]),
		[["football.svffDevelopmentGuidelinesIndex.2026-12-03", "2026-12-03"]],
	);
});

test("records the official schematic pitch source as a dated document, not a match rule", () => {
	const { documents, assertions } = footballPolicyInventory();
	const pitch = documents.find(
		(document) => document.id === "football.svffPitchMarkings.2025",
	);
	assert.ok(pitch);
	assert.deepEqual(pitch.edition, { kind: "identified", label: "2025" });
	assert.equal(pitch.checkedAt, "2026-12-26");
	assert.ok(!assertions.some((assertion) => assertion.documentId === pitch.id));
});

test("keeps season and format guidance distinct from the existing scheduler decision", () => {
	const { documents, assertions } = footballPolicyInventory();
	const claims = assertions.filter((a) =>
		[
			"football.seasonPlaytimeGuidance",
			"football.formatPlaytimeGuidance",
		].includes(a.subjectId),
	);
	assert.equal(claims.length, 3);
	assert.ok(
		claims.every(
			(a) => a.kind === "recommendation" && a.scopeStatus === "unassessed",
		),
	);
	assert.ok(
		claims.some(
			(a) => a.section === "5.6" && a.scope.includes("upp till och med 12"),
		),
	);
	assert.ok(
		claims.some(
			(a) =>
				a.scope.includes("5 mot 5") &&
				a.quotations.includes("Lika speltid för alla."),
		),
	);
	assert.ok(
		claims.some(
			(a) =>
				a.scope.includes("11 mot 11") &&
				a.quotations.includes("Alla spelar minst halva matchtiden."),
		),
	);
	const guide = documents.find(
		(d) => d.id === "football.svffDevelopmentGuidelines.2026-12-03",
	);
	assert.equal(
		guide?.authorityIndexId,
		"football.svffDevelopmentGuidelinesIndex.2026-12-03",
	);
	assert.ok(
		assertions
			.filter((a) => a.subjectId === "football.equalPlaytime")
			.every((a) => a.kind === "background"),
	);
});

test("identifies competition documents by season and keeps local eligibility unassessed", () => {
	const { documents, assertions } = footballPolicyInventory();
	const tb2026 = documents.find(
		(d) => d.id === "football.svffCompetitionRules.2026-v2",
	);
	const tb2027 = documents.find(
		(d) => d.id === "football.svffCompetitionRules.2027-v1",
	);
	const youth = documents.find(
		(d) => d.id === "football.svffYouthCompetitionRules.2018",
	);
	const skane2026 = documents.find(
		(d) => d.id === "football.skaneCompetitionRules.2026",
	);
	assert.ok(tb2026 && tb2027 && youth && skane2026);
	assert.equal(tb2026.effectiveSeason, "2026");
	assert.equal(
		tb2026.url,
		"https://www.svenskfotboll.se/49e87f/globalassets/svff/dokumentdokumentblock/tavling/tavlingsforeskrifter/2026/tb-2026-v2-202603242.pdf",
	);
	assert.equal(tb2027.effectiveSeason, "2027");
	assert.equal(tb2026.lineageId, tb2027.lineageId);
	assert.equal(tb2026.authorityIndexId, "football.svffCompetitionIndex.web");
	assert.equal(tb2027.authorityIndexId, tb2026.authorityIndexId);
	assert.equal(youth.authorityIndexId, tb2026.authorityIndexId);
	assert.equal(youth.effectiveSeason, null);
	assert.equal(skane2026.effectiveSeason, "2026");
	assert.equal(
		skane2026.url,
		"https://www.svenskfotboll.se/48f45b/globalassets/distrikt/skane/dokument/tavling/tavlingsbestammelser/tb-2026-inkl.skanes-ff.pdf",
	);
	assert.equal(skane2026.authorityIndexId, "football.skaneRegulations.web");
	assert.ok(
		!documents.some(
			(d) =>
				d.lineageId === skane2026.lineageId && d.effectiveSeason === "2027",
		),
	);
	const local = assertions.find(
		(a) => a.subjectId === "football.skaneFreeSubstitutions2026",
	);
	assert.equal(local?.documentId, skane2026.id);
	assert.equal(local?.kind, "rule");
	assert.equal(local?.section, "4 kap. 5–6 §§");
	assert.equal(local?.scopeStatus, "unassessed");
	assert.ok(
		local?.quotations.includes(
			"Avbytare ska inte markeras på spelarförteckningen.",
		),
	);
	assert.ok(
		assertions.some(
			(a) =>
				a.subjectId === "football.limitedSubstitutions" &&
				a.documentId === tb2026.id &&
				a.section === "4 kap. 5 §" &&
				a.scopeStatus === "unassessed",
		),
	);
});

test("binds the five dated competition comparisons to exact quoted rule evidence without claiming match eligibility", () => {
	const { documents, assertions } = footballPolicyInventory();
	const expected = [
		[
			"svff-youth-11v11-2026",
			"2026",
			"football.svffYouthCompetitionRules.2018",
			"freeSubstitutions",
		],
		[
			"svff-youth-11v11-2027",
			"2027",
			"football.svffYouthCompetitionRules.2018",
			"freeSubstitutions",
		],
		[
			"svff-standard-11v11-2026",
			"2026",
			"football.svffCompetitionRules.2026-v2",
			"limitedSubstitutions",
		],
		[
			"svff-standard-11v11-2027",
			"2027",
			"football.svffCompetitionRules.2027-v1",
			"limitedSubstitutions",
		],
		[
			"skane-district-11v11-2026",
			"2026",
			"football.skaneCompetitionRules.2026",
			"skaneFreeSubstitutions2026",
		],
	] as const;
	for (const [id, season, documentId, ruleId] of expected) {
		const reference = FOOTBALL_COMPETITION_REFERENCES[id];
		assert.ok(reference);
		assert.equal(reference.season, season);
		assert.equal(reference.documentId, documentId);
		assert.equal(reference.ruleId, ruleId);
		const doc = documents.find((d) => d.id === documentId);
		assert.ok(doc);
		assert.equal(doc.edition.kind, "identified");
		assert.equal(
			doc.effectiveSeason,
			ruleId === "freeSubstitutions" ? null : season,
		);
		const assertion = assertions.find(
			(a) =>
				a.documentId === documentId && a.subjectId === `football.${ruleId}`,
		);
		assert.ok(assertion);
		assert.equal(assertion.kind, "rule");
		assert.equal(assertion.evidenceStatus, "quoted");
		assert.equal(assertion.scopeStatus, "unassessed");
	}
	assert.equal(
		Object.keys(FOOTBALL_COMPETITION_REFERENCES).length,
		expected.length,
	);
});
