import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
	auditErrors,
	integrityOk,
	lockErrors,
	workflowErrors,
} from "../check-dependencies.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
const severities = ["info", "low", "moderate", "high", "critical", "total"];

function auditReport() {
	return {
		auditReportVersion: 2,
		vulnerabilities: {},
		metadata: {
			vulnerabilities: Object.fromEntries(
				severities.map((level) => [level, 0]),
			),
		},
	};
}

function lockFixture() {
	return {
		manifest: { devDependencies: { tool: "1.2.3" } },
		lock: {
			lockfileVersion: 3,
			packages: {
				"": { devDependencies: { tool: "1.2.3" } },
				"node_modules/tool": {
					version: "1.2.3",
					resolved: "https://registry.npmjs.org/tool/-/tool-1.2.3.tgz",
					integrity,
				},
			},
		},
	};
}

test("complete all-severity audit is required", () => {
	assert.deepEqual(auditErrors(0, auditReport()), []);
	for (const level of severities) {
		const report = auditReport();
		report.metadata.vulnerabilities[level] = 1;
		assert.notEqual(auditErrors(0, report).length, 0, level);
	}
	const missing = auditReport();
	delete missing.metadata.vulnerabilities.low;
	for (const report of [
		null,
		{},
		[],
		missing,
		{ ...auditReport(), vulnerabilities: [] },
		{ ...auditReport(), vulnerabilities: { example: {} } },
	]) {
		assert.notEqual(auditErrors(0, report).length, 0);
	}
	assert.notEqual(auditErrors(1, auditReport()).length, 0);
	assert.notEqual(auditErrors(null, auditReport()).length, 0);
});

test("canonical SHA512 integrity rejects permissive base64 and whitespace", () => {
	assert.equal(integrityOk(integrity), true);
	for (const bad of [
		null,
		"sha1-bad",
		`${integrity}\n`,
		integrity.replace("==", ""),
		integrity.replace(/A(?===)/, "B"),
		`sha512-${Buffer.alloc(63).toString("base64")}`,
	]) {
		assert.equal(integrityOk(bad), false, String(bad));
	}
});

test("only exact stable lock, expected direct versions and canonical registry sources pass", () => {
	const { manifest, lock } = lockFixture();
	assert.deepEqual(lockErrors(manifest, lock), []);
	for (const change of [
		{ integrity: null },
		{ integrity: "sha1-deadbeef" },
		{ version: "1.2.4" },
		{ version: "1.2.3-rc.1" },
		{ version: "1.2.3\n" },
		{ link: true },
		{ name: "alias" },
		{ resolved: "https://untrusted.invalid/tool.tgz" },
		{ resolved: "https://registry.npmjs.org/other/-/other-1.2.3.tgz" },
		{ resolved: "https://registry.npmjs.org/tool/-/tool-1.2.4.tgz" },
	]) {
		const fixture = lockFixture();
		Object.assign(fixture.lock.packages["node_modules/tool"], change);
		assert.notEqual(
			lockErrors(fixture.manifest, fixture.lock).length,
			0,
			JSON.stringify(change),
		);
	}
	for (const version of ["^1.2.3", "1.2.4", "1.2.3\n"]) {
		assert.notEqual(
			lockErrors({ devDependencies: { tool: version } }, lock).length,
			0,
		);
	}
});

test("malformed objects and non-package paths fail closed", () => {
	const { manifest, lock } = lockFixture();
	for (const invalid of [
		null,
		[],
		{},
		{ ...lock, packages: null },
		{ ...lock, packages: { "": [] } },
		{
			...lock,
			packages: {
				...lock.packages,
				"outside/tool": lock.packages["node_modules/tool"],
			},
		},
		{
			...lock,
			packages: {
				...lock.packages,
				"node_modules/../node_modules/tool": lock.packages["node_modules/tool"],
			},
		},
	]) {
		assert.notEqual(lockErrors(manifest, invalid).length, 0);
	}
	assert.notEqual(lockErrors({ devDependencies: null }, lock).length, 0);
});

test("transitive dependency specifications cannot escape the canonical registry", () => {
	for (const spec of [
		"git+https://bad.invalid/repo",
		"file:../project",
		"https://bad.invalid/pkg.tgz",
		"npm:alias@1.2.3",
		"workspace:*",
		"^1.2.3\n",
	]) {
		const fixture = lockFixture();
		Object.assign(fixture.lock.packages["node_modules/tool"], {
			dependencies: { helper: spec },
		});
		assert.notEqual(lockErrors(fixture.manifest, fixture.lock).length, 0, spec);
	}
});

test("immutable external refs and allowed local workflows", () => {
	const sha = "a".repeat(40);
	assert.deepEqual(
		workflowErrors(`      - uses: actions/checkout@${sha} # v7.0.1`, ROOT),
		[],
	);
	assert.deepEqual(
		workflowErrors(
			"    uses: ./.github/workflows/football-e2e-device.yml",
			ROOT,
		),
		[],
	);
	for (const invalid of [
		"      - uses: actions/checkout@v7",
		"      - uses: actions/checkout@abcdefg",
		"      - uses: docker://example:latest",
		'      - "uses": actions/checkout@v7',
		"      - {uses: actions/checkout@v7}",
		"      - uses: ./../../outside",
		"      - uses: ./.github/workflows/missing.yml",
		String.raw`      - "\u0075ses": actions/checkout@v7`,
	]) {
		assert.notEqual(workflowErrors(invalid, ROOT).length, 0, invalid);
	}
});

test("workflow key inspection finishes on long malformed escaped input", () => {
	const script = [
		'import { workflowErrors } from "./scripts/check-dependencies.ts";',
		'const line = \'"\' + "\\\\!".repeat(64);',
		"workflowErrors(line);",
		"if (!workflowErrors('- \"uses\": actions/checkout@v7').length) process.exit(1);",
	].join("\n");
	const result = spawnSync(
		process.execPath,
		["--input-type=module", "-e", script],
		{
			cwd: ROOT,
			timeout: 10_000,
			encoding: "utf8",
		},
	);
	assert.equal(result.error, undefined);
	assert.equal(result.status, 0, result.stderr);
	for (const line of [
		String.raw`- "\u0075ses": actions/checkout@v7`,
		`{ 'uses': actions/checkout@v7 }`,
		String.raw`- "a\\b": value`,
		String.raw`- 'a\': value`,
		`- 'a''b': value`,
		`- "a'b": value`,
	])
		assert.notEqual(workflowErrors(line, ROOT).length, 0);
});

test("active workflows run native gate before any dependency install", () => {
	for (const name of readdirSync(resolve(ROOT, ".github/workflows")).filter(
		(name) => /\.ya?ml$/.test(name),
	)) {
		const content = readFileSync(
			resolve(ROOT, ".github/workflows", name),
			"utf8",
		);
		assert.deepEqual(workflowErrors(content, ROOT), [], name);
		if (content.includes("- run: npm ci")) {
			assert.ok(
				content.includes("- run: node scripts/check-dependencies.ts"),
				name,
			);
			assert.ok(
				content.indexOf("- run: node scripts/check-dependencies.ts") <
					content.indexOf("- run: npm ci"),
				name,
			);
			assert.ok(content.includes("- run: npm ci --ignore-scripts"), name);
		}
	}
});
