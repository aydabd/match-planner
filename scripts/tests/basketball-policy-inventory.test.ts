import assert from "node:assert/strict";
import { test } from "node:test";
import {
	BASKETBALL_PROFILES,
	STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27,
} from "../../src/sports/basketball/policy.ts";
import {
	BASKETBALL_COACH_EVIDENCE,
	STANDARD_SENIOR_SOURCES,
} from "../../src/sports/basketball/policySources.ts";
import { basketballPolicyInventory } from "../basketball-policy-inventory.ts";
import { validatePolicyInventory } from "../policy-inventory.ts";

test("projects all assessed profiles and coach evidence source URLs with one national index", () => {
	const before = JSON.stringify(BASKETBALL_PROFILES);
	const inventory = basketballPolicyInventory();
	assert.deepEqual(validatePolicyInventory(inventory).errors, []);
	assert.equal(
		inventory.documents.filter(({ kind }) => kind === "index").length,
		1,
	);
	const existing = new Set([
		...BASKETBALL_PROFILES.flatMap(({ sources }) =>
			Object.values(sources).map(({ url }) => url),
		),
		...BASKETBALL_COACH_EVIDENCE.map(({ document }) => document.url),
		...Object.values(STANDARD_SENIOR_SOURCES).map(
			({ document }) => document.url,
		),
	]);
	assert.deepEqual(
		new Set(
			inventory.documents
				.filter(({ kind }) => kind === "document")
				.map(({ url }) => url),
		),
		existing,
	);
	for (const profile of BASKETBALL_PROFILES) {
		const claims = inventory.assertions.filter(
			({ subjectId }) => subjectId === profile.id,
		);
		assert.equal(claims.length, Object.keys(profile.sources).length + 1);
		for (const source of Object.values(profile.sources)) {
			const document = inventory.documents.find(
				({ url }) => url === source.url,
			);
			assert.ok(document);
			if ("claims" in source) continue;
			const claim = claims.find(({ documentId }) => documentId === document.id);
			assert.ok(claim);
			assert.equal(claim.scope, source.applicability);
			assert.equal(
				claim.checkedAt,
				"checkedAt" in source ? source.checkedAt : null,
			);
			assert.deepEqual(claim.quotations, [
				...("quotation" in source ? [source.quotation] : []),
				...("courtQuotation" in source ? [source.courtQuotation] : []),
				...("defenceQuotation" in source ? [source.defenceQuotation] : []),
			]);
			assert.equal(
				claim.limitation,
				"limitation" in source ? source.limitation : null,
			);
		}
	}
	assert.equal(JSON.stringify(BASKETBALL_PROFILES), before);
	assert.deepEqual(basketballPolicyInventory(), inventory);
});
test("does not upgrade historical filenames, old local citations or guidance into current rules", () => {
	const inventory = basketballPolicyInventory();
	const report = validatePolicyInventory(inventory);
	const local = inventory.documents.find(({ url }) => url.includes("/skanes/"));
	assert.ok(local);
	assert.equal(local.edition.kind, "undated");
	assert.equal(local.effectiveSeason, null);
	assert.equal(local.publicationDate, null);
	assert.equal(local.authorityIndexId, null);
	const localClaims = inventory.assertions.filter(
		({ documentId }) => documentId === local.id,
	);
	assert.equal(localClaims.length, 2);
	for (const claim of localClaims) {
		assert.equal(claim.kind, "description");
		assert.equal(claim.scopeStatus, "unassessed");
		assert.ok(report.unassessedAssertions.includes(claim));
	}
	const provisions = inventory.documents.find(({ url }) =>
		url.includes("Bestammelser-for-tavlingsverksamhet"),
	);
	assert.ok(provisions);
	assert.equal(provisions.edition.kind, "unverified");
	assert.equal(provisions.publicationDate, null);
	const guidance = inventory.assertions.filter(
		({ documentId }) => documentId === provisions.id,
	);
	assert.equal(guidance.length, 8);
	for (const profile of BASKETBALL_PROFILES) {
		const claims = guidance.filter(({ subjectId }) => subjectId === profile.id);
		assert.deepEqual(
			claims.map(({ kind, evidenceStatus, section }) => ({
				kind,
				evidenceStatus,
				section,
			})),
			[
				{
					kind: "rule",
					evidenceStatus: "section",
					section: "Sida 4 – Arrangerande av tävlingsverksamhet",
				},
				{
					kind: "recommendation",
					evidenceStatus: "section",
					section: "Sida 5 – RF:s anvisningar",
				},
			],
		);
	}
	const rules = inventory.documents.find(({ url }) =>
		url.includes("Easy-Basket-regler"),
	);
	assert.ok(rules);
	assert.deepEqual(rules.edition, { kind: "identified", label: "2025-04-11" });
	assert.equal(rules.publicationDate, null);
	const orange = inventory.assertions.find(
		({ subjectId, documentId }) =>
			subjectId === "basketball.easy-basket-orange-u11.v1" &&
			documentId === rules.id,
	);
	assert.ok(orange);
	assert.equal(orange.evidenceStatus, "quoted");
	assert.equal(orange.checkedAt, "2026-12-30");
	assert.deepEqual(orange.quotations, [
		"Spelas INTE på fullstor plan utan på tvären alt. i en mindre hall",
		"Zonpress eller zonförsvar är INTE tillåtet",
	]);
});

test("coach evidence has unique source records and never supplies competition rules", () => {
	const inventory = basketballPolicyInventory();
	assert.ok(BASKETBALL_COACH_EVIDENCE.length >= 4);
	for (const { document, kind, summary } of BASKETBALL_COACH_EVIDENCE) {
		assert.deepEqual(
			inventory.documents.filter(({ id }) => id === document.id),
			[document],
		);
		const claims = inventory.assertions.filter(
			({ documentId }) => documentId === document.id,
		);
		assert.equal(claims.length, 1);
		assert.equal(claims[0]?.kind, kind);
		assert.equal(claims[0]?.scope, summary);
		assert.ok(kind === "recommendation" || kind === "background");
	}
	assert.deepEqual(validatePolicyInventory(inventory).errors, []);
});

test("senior scope is attributed only to its exact competition and standard clock sources", () => {
	const inventory = basketballPolicyInventory();
	const claims = inventory.assertions.filter(
		({ subjectId }) =>
			subjectId === STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27.id,
	);
	assert.equal(claims.length, 3);
	assert.deepEqual(
		claims
			.map(
				({ documentId }) =>
					inventory.documents.find(({ id }) => id === documentId)?.url,
			)
			.sort(),
		Object.values(STANDARD_SENIOR_SOURCES)
			.map(({ document }) => document.url)
			.sort(),
	);
	assert.ok(
		claims.every(
			({ evidenceStatus, kind, scopeStatus }) =>
				evidenceStatus === "quoted" &&
				kind === "rule" &&
				scopeStatus === "documented",
		),
	);
});

test("FIBA standard references only the shared standard rules and competition provisions", () => {
	const inventory = basketballPolicyInventory();
	const ids = inventory.assertions
		.filter(
			({ subjectId }) =>
				subjectId === "basketball.standard-senior-fiba-2026-v1-1.v1",
		)
		.map(({ documentId }) => documentId);
	assert.deepEqual(ids, [
		"basketball.fiba.official-rules.2026-v1-1",
		"basketball.sbbf.competition-rules.2026-27.260923",
	]);
	for (const id of ids)
		assert.equal(
			inventory.documents.filter((document) => document.id === id).length,
			1,
		);
	assert.deepEqual(validatePolicyInventory(inventory).errors, []);
});
