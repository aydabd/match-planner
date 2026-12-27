import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { basketballPolicyInventory } from "../basketball-policy-inventory.ts";
import { footballPolicyInventory } from "../football-policy-inventory.ts";
import { handballPolicyInventory } from "../handball-policy-inventory.ts";
import { buildPolicyControlReport } from "../policy-control.ts";
import {
	type PolicyInventory,
	validatePolicyInventory,
} from "../policy-inventory.ts";

const cli = fileURLToPath(new URL("../policy-control.ts", import.meta.url));
function inventories() {
	return {
		football: footballPolicyInventory(),
		basketball: basketballPolicyInventory(),
		handball: handballPolicyInventory(),
	};
}
function run(...args: string[]) {
	return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

test("exports all three owned inventories and their explicit evidence gaps deterministically", () => {
	const { football, basketball, handball } = inventories();
	const expected = {
		schemaVersion: 1,
		football: {
			inventory: football,
			validation: validatePolicyInventory(football),
		},
		basketball: {
			inventory: basketball,
			validation: validatePolicyInventory(basketball),
		},
		handball: {
			inventory: handball,
			validation: validatePolicyInventory(handball),
		},
		aggregateErrors: [],
	};
	const result = run();
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");
	assert.deepEqual(JSON.parse(result.stdout), expected);
	assert.equal(result.stdout, run().stdout);
});

const empty: PolicyInventory = { documents: [], assertions: [] };

test("rejects duplicate document identity and URL across individually valid inventories", () => {
	const source = inventories().football.documents[0];
	assert.ok(source);
	const football = { documents: [source], assertions: [] };
	const basketball = {
		documents: [{ ...source, url: "https://example.test/other" }],
		assertions: [],
	};
	const handball = {
		documents: [{ ...source, id: "distinct", lineageId: "distinct" }],
		assertions: [],
	};
	const report = buildPolicyControlReport({ football, basketball, handball });
	assert.deepEqual(report.football.validation.errors, []);
	assert.deepEqual(report.basketball.validation.errors, []);
	assert.deepEqual(report.handball.validation.errors, []);
	assert.deepEqual(report.aggregateErrors, [
		`Duplicate document id: ${source.id}`,
		"Duplicate source URL: distinct",
	]);
});

test("global inventory cannot rescue an assertion without its owned source", () => {
	const football = inventories().football;
	const assertion = football.assertions[0];
	assert.ok(assertion);
	const report = buildPolicyControlReport({
		football: { documents: football.documents, assertions: [] },
		basketball: { documents: [], assertions: [assertion] },
		handball: empty,
	});
	assert.deepEqual(report.aggregateErrors, []);
	assert.deepEqual(report.basketball.validation.errors, [
		`Invalid assertion document: ${assertion.subjectId}/${assertion.documentId}`,
	]);
});

test("rejects unexpected arguments instead of silently choosing a mode", () => {
	const result = run("unexpected");
	assert.equal(result.status, 1);
	assert.equal(result.stdout, "");
	assert.match(result.stderr, /Usage:/);
});
