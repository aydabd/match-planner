import assert from "node:assert/strict";
import { test } from "node:test";
import { RULES, SOURCES } from "../../src/sports/football/policy.ts";
import { footballPolicyInventory } from "../football-policy-inventory.ts";
import { validatePolicyInventory } from "../policy-inventory.ts";

test("projects all owned source associations and historical passages without changing the catalogue", () => {
	const before = JSON.stringify({ SOURCES, RULES });
	const inventory = footballPolicyInventory();
	const report = validatePolicyInventory(inventory);
	assert.deepEqual(report.errors, []);
	assert.equal(inventory.documents.length, 16);
	assert.equal(inventory.assertions.length, 30);
	assert.equal(
		inventory.assertions.filter((c) => c.evidenceStatus === "quoted").length,
		9,
	);
	assert.equal(inventory.assertions.flatMap((c) => c.quotations).length, 15);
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
	assert.equal(documents.filter((d) => d.authorityIndexId !== null).length, 1);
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
		},
	);
	const minimum = assertions.filter(
		(a) => a.subjectId === "football.minimumPlaytime",
	);
	assert.equal(minimum.length, 2);
	assert.ok(minimum.every((a) => a.kind === "recommendation"));
	assert.ok(minimum.some((a) => a.scope.endsWith("7 mot 7")));
	assert.ok(minimum.some((a) => a.scope.endsWith("9 mot 9")));
	assert.ok(documents.every((d) => d.publicationDate === null));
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
