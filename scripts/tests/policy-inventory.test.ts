import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type PolicyAssertion,
	type PolicyDocument,
	type PolicyInventory,
	validatePolicyInventory,
} from "../policy-inventory.ts";

const index: PolicyDocument = {
	id: "index",
	lineageId: "index",
	kind: "index",
	publisher: "Federation",
	url: "https://example.test/rules",
	edition: { kind: "undated", label: null },
	publicationDate: null,
	effectiveSeason: null,
	checkedAt: "2026-12-26",
	authorityIndexId: null,
};
const document: PolicyDocument = {
	id: "rules-2026",
	lineageId: "rules",
	kind: "document",
	publisher: "Federation",
	url: "https://example.test/rules-2026.pdf#page=1",
	edition: { kind: "identified", label: "2026–27" },
	publicationDate: null,
	effectiveSeason: "2026–27",
	checkedAt: "2026-12-26",
	authorityIndexId: index.id,
};
const assertion: PolicyAssertion = {
	subjectId: "sport.profile.v1",
	documentId: document.id,
	kind: "rule",
	scope: "National youth default",
	scopeStatus: "documented",
	evidenceStatus: "quoted",
	checkedAt: "2026-12-26",
	quotations: ["Exact passage"],
	section: null,
	limitation: null,
};
const inventory: PolicyInventory = {
	documents: [index, document],
	assertions: [assertion],
};
test("unknown metadata and unassessed applicability are reported separately from invariant failures", () => {
	const observed: PolicyAssertion = { ...assertion, scopeStatus: "unassessed" };
	const background: PolicyAssertion = {
		...assertion,
		subjectId: "background",
		kind: "background",
		evidenceStatus: "background",
	};
	const unverified: PolicyAssertion = {
		...assertion,
		subjectId: "missing-proof",
		evidenceStatus: "unverified",
		checkedAt: null,
		quotations: [],
	};
	const report = validatePolicyInventory({
		...inventory,
		assertions: [observed, background, unverified],
	});
	assert.deepEqual(report.errors, []);
	assert.deepEqual(report.unassessedDocumentIds, [document.id]);
	assert.deepEqual(report.unassessedAssertions, [
		observed,
		background,
		unverified,
	]);
	assert.deepEqual(validatePolicyInventory(inventory).unassessedAssertions, []);
	assert.deepEqual(
		validatePolicyInventory({
			...inventory,
			assertions: [observed, background, unverified],
		}),
		report,
	);
});
test("rejects duplicate document identity, URL and citation association", () => {
	for (const duplicate of [
		{ ...document, url: "https://example.test/other.pdf" },
		{ ...document, id: "second", lineageId: "distinct" },
	])
		assert.notEqual(
			validatePolicyInventory({
				...inventory,
				documents: [...inventory.documents, duplicate],
			}).errors.length,
			0,
		);
	assert.notEqual(
		validatePolicyInventory({
			...inventory,
			assertions: [assertion, assertion],
		}).errors.length,
		0,
	);
});
test("allows distinct exact revisions of one lineage with the same edition display label", () => {
	const revision = {
		...document,
		id: "rules-2026-revised",
		url: "https://example.test/rules-2026-revised.pdf",
	};
	assert.deepEqual(
		validatePolicyInventory({
			...inventory,
			documents: [...inventory.documents, revision],
		}).errors,
		[],
	);
});

test("retains multiple independently quoted passages in a single assertion", () => {
	const multiple = {
		...assertion,
		quotations: ["First exact passage", "Second exact passage"],
	};
	assert.deepEqual(
		validatePolicyInventory({ ...inventory, assertions: [multiple] }).errors,
		[],
	);
	assert.deepEqual(
		validatePolicyInventory({ ...inventory, assertions: [multiple] })
			.unassessedAssertions,
		[],
	);
	assert.notEqual(
		validatePolicyInventory({
			...inventory,
			assertions: [{ ...multiple, quotations: ["First exact passage", " "] }],
		}).errors.length,
		0,
	);
});

test("reports absent official index relationship as unassessed even with known edition and dates", () => {
	const unlinked = {
		...document,
		publicationDate: "2026-09-01",
		authorityIndexId: null,
	};
	assert.deepEqual(
		validatePolicyInventory({ ...inventory, documents: [index, unlinked] })
			.unassessedDocumentIds,
		[document.id],
	);
});

test("reports unchecked publisher index and its linked document as unassessed", () => {
	const unchecked = { ...index, checkedAt: null };
	const otherwiseKnown = { ...document, publicationDate: "2026-09-01" };
	assert.deepEqual(
		validatePolicyInventory({
			...inventory,
			documents: [unchecked, otherwiseKnown],
		}).unassessedDocumentIds,
		[index.id, document.id],
	);
});

test("a quoted publisher page can also be the authority index for a document", () => {
	const dual = { ...index, kind: "document-index" as const };
	const citedPage = { ...assertion, documentId: dual.id };
	const report = validatePolicyInventory({
		documents: [dual, { ...document, publicationDate: "2026-09-01" }],
		assertions: [assertion, citedPage],
	});
	assert.deepEqual(report.errors, []);
	assert.deepEqual(report.unassessedDocumentIds, [dual.id]);
	assert.notEqual(
		validatePolicyInventory({
			documents: [{ ...dual, authorityIndexId: dual.id }],
			assertions: [citedPage],
		}).errors.length,
		0,
	);
});

test("rejects missing document/index references and incorrect index relationships", () => {
	for (const authorityIndexId of ["absent", document.id])
		assert.notEqual(
			validatePolicyInventory({
				...inventory,
				documents: [index, { ...document, authorityIndexId }],
			}).errors.length,
			0,
		);
	assert.notEqual(
		validatePolicyInventory({
			...inventory,
			documents: [{ ...index, authorityIndexId: document.id }, document],
		}).errors.length,
		0,
	);
	for (const documentId of ["absent", index.id])
		assert.notEqual(
			validatePolicyInventory({
				...inventory,
				assertions: [{ ...assertion, documentId }],
			}).errors.length,
			0,
		);
});
test("rejects blank IDs, unsupported URL, blank scope and impossible calendar dates", () => {
	for (const invalid of [
		{ ...document, id: " " },
		{ ...document, lineageId: "" },
		{ ...document, url: "invalid" },
		{ ...document, url: "https://example.test/rules?" },
		{ ...document, url: "https://@example.test/rules" },
		{ ...document, url: "https://:@example.test/rules" },
		{ ...document, url: "https://example.test/rules\u0000" },
		{ ...document, publicationDate: "2025-02-29" },
		{ ...document, checkedAt: "2026-13-01" },
	])
		assert.notEqual(
			validatePolicyInventory({ ...inventory, documents: [index, invalid] })
				.errors.length,
			0,
		);
	for (const invalid of [
		{ ...assertion, subjectId: "" },
		{ ...assertion, scope: " " },
		{ ...assertion, checkedAt: "2026-02-30" },
	])
		assert.notEqual(
			validatePolicyInventory({ ...inventory, assertions: [invalid] }).errors
				.length,
			0,
		);
});
test("quoted or section evidence needs its exact passage or section and actual checked date", () => {
	for (const invalid of [
		{ ...assertion, quotations: [] },
		{ ...assertion, quotations: [" "] },
		{ ...assertion, checkedAt: null },
		{ ...assertion, evidenceStatus: "section" as const, quotations: [] },
		{ ...assertion, evidenceStatus: "background" as const },
	])
		assert.notEqual(
			validatePolicyInventory({ ...inventory, assertions: [invalid] }).errors
				.length,
			0,
		);
	assert.deepEqual(
		validatePolicyInventory({
			...inventory,
			assertions: [
				{
					...assertion,
					evidenceStatus: "section",
					quotations: [],
					section: "1 §",
				},
			],
		}).errors,
		[],
	);
});
