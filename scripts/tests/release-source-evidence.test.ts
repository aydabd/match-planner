import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { selectSportReleaseMetadata } from "../release-publication.ts";
import {
	validatePremergeReleaseEvidence,
	validateReleaseSourceEvidence,
} from "../release-source-evidence.ts";

const sha = (digit: string) => digit.repeat(40);
const repository = { id: 1389752766, full_name: "aydabd/match-planner" };
const version = "1.2.3";

function fixture(sport = "football") {
	const profile = selectSportReleaseMetadata(sport);
	const contents = Buffer.from(
		profile.versionFormat === "json"
			? JSON.stringify({ version })
			: `${version}\n`,
	);
	const versionBlobSha = createHash("sha1")
		.update(`blob ${contents.length}\0`)
		.update(contents)
		.digest("hex");
	const buildRequirement = { name: "Build", appId: 101 };
	const metadataRequirement = { name: "DCO", appId: 102 };
	const expected = {
		repositoryId: repository.id,
		repositoryFullName: repository.full_name,
		sport,
		version,
		commit: sha("1"),
		tree: sha("2"),
		pullId: 123,
		pullNumber: 456,
		pullHead: sha("3"),
		pullBase: sha("a"),
		pullCheckCommit: sha("4"),
		workflowPath: profile.workflow,
		workflowBlobSha: sha("5"),
		runtimeCommit: sha("6"),
		runtimeTree: sha("7"),
		versionBlobPath: profile.versionFile,
		versionBlobSha,
		pagesParent: sha("8"),
		requiredChecks: [buildRequirement, metadataRequirement],
	};
	const buildCheck = {
		id: 1001,
		name: "Build",
		appId: 101,
		pullHead: expected.pullHead,
		headSha: expected.pullCheckCommit,
		status: "completed",
		conclusion: "success",
	};
	const metadataCheck = {
		id: 1002,
		name: "DCO",
		appId: 102,
		pullHead: expected.pullHead,
		headSha: expected.pullHead,
		status: "completed",
		conclusion: "success",
	};
	const evidence = {
		pull: {
			id: expected.pullId,
			number: expected.pullNumber,
			state: "closed",
			merged: true,
			merge_commit_sha: expected.commit,
			base: { ref: "main", repo: { ...repository } },
			head: { sha: expected.pullHead, repo: { ...repository } },
		},
		source: {
			sha: expected.commit,
			tree: expected.tree,
			parents: [expected.pullBase],
		},
		sourceWorkflow: {
			commit: expected.commit,
			path: expected.workflowPath,
			type: "blob",
			mode: "100644",
			sha: expected.workflowBlobSha,
		},
		runtime: {
			commit: expected.runtimeCommit,
			tree: expected.runtimeTree,
			workflow: {
				commit: expected.runtimeCommit,
				path: expected.workflowPath,
				type: "blob",
				mode: "100644",
				sha: expected.workflowBlobSha,
			},
		},
		versionBlob: {
			commit: expected.commit,
			path: expected.versionBlobPath,
			type: "blob",
			mode: "100644",
			sha: expected.versionBlobSha,
		},
		pagesParent: expected.pagesParent,
		checks: {
			totalCount: 2,
			entries: [buildCheck, metadataCheck],
		},
	};
	return {
		expected,
		evidence,
		contents,
		buildRequirement,
		metadataRequirement,
		buildCheck,
		metadataCheck,
	};
}

function validate(f: ReturnType<typeof fixture>) {
	const premerge = sourcePremergeFixture(f.expected);
	return validateReleaseSourceEvidence(
		f.expected,
		f.evidence,
		f.contents,
		premerge.expected,
		premerge.observed,
	);
}

for (const sport of ["football", "basketball", "handball"]) {
	test(`binds reviewed merged ${sport} source and exact required evidence`, () => {
		const f = fixture(sport);
		assert.deepEqual(validate(f), {
			sport,
			version,
			commit: f.expected.commit,
			tree: f.expected.tree,
			pullNumber: f.expected.pullNumber,
			pagesParent: f.expected.pagesParent,
		});
	});
}

test("accepts required checks on the explicitly associated PR head only", () => {
	const f = fixture();
	f.expected.pullCheckCommit = f.expected.pullHead;
	f.buildCheck.headSha = f.expected.pullHead;
	assert.equal(validate(f).commit, f.expected.commit);
});

test("accepts required checks on the explicitly associated alternate SHA", () => {
	const f = fixture();
	f.metadataCheck.headSha = f.expected.pullCheckCommit;
	assert.equal(validate(f).commit, f.expected.commit);
});

test("rejects required check associated with an unrelated immutable head", () => {
	const f = fixture();
	f.buildCheck.headSha = sha("9");
	assert.throws(() => validate(f));
});

test("rejects a different workflow in the merged source even when the reviewed runtime matches", () => {
	const f = fixture();
	f.evidence.sourceWorkflow.sha = sha("9");
	assert.throws(() => validate(f));
});

type Fixture = ReturnType<typeof fixture>;
for (const [label, mutate] of [
	["open PR", (f) => Object.assign(f.evidence.pull, { state: "open" })],
	["unmerged PR", (f) => Object.assign(f.evidence.pull, { merged: false })],
	[
		"different PR number",
		(f) => {
			f.evidence.pull.number++;
		},
	],
	[
		"different PR ID",
		(f) => {
			f.evidence.pull.id++;
		},
	],
	[
		"different PR head",
		(f) => Object.assign(f.evidence.pull.head, { sha: sha("9") }),
	],
	[
		"different base branch",
		(f) => Object.assign(f.evidence.pull.base, { ref: "other" }),
	],
	[
		"different repository",
		(f) => {
			f.evidence.pull.base.repo.id++;
		},
	],
	[
		"fork head",
		(f) =>
			Object.assign(f.evidence.pull.head.repo, {
				full_name: "other/match-planner",
			}),
	],
	[
		"different merge commit",
		(f) => Object.assign(f.evidence.pull, { merge_commit_sha: sha("9") }),
	],
	[
		"later source commit",
		(f) => Object.assign(f.evidence.source, { sha: sha("9") }),
	],
	[
		"different source tree",
		(f) => Object.assign(f.evidence.source, { tree: sha("9") }),
	],
	[
		"different runtime tree",
		(f) => Object.assign(f.evidence.runtime, { tree: sha("9") }),
	],
	[
		"different runtime commit",
		(f) => Object.assign(f.evidence.runtime, { commit: sha("9") }),
	],
	[
		"workflow blob from another commit",
		(f) => Object.assign(f.evidence.runtime.workflow, { commit: sha("9") }),
	],
	[
		"wrong workflow path",
		(f) =>
			Object.assign(f.evidence.runtime.workflow, {
				path: ".github/workflows/other.yml",
			}),
	],
	[
		"wrong workflow blob",
		(f) => Object.assign(f.evidence.runtime.workflow, { sha: sha("9") }),
	],
	[
		"wrong version path",
		(f) => Object.assign(f.evidence.versionBlob, { path: "version.txt" }),
	],
	[
		"version blob from another commit",
		(f) => Object.assign(f.evidence.versionBlob, { commit: sha("9") }),
	],
	[
		"version symlink",
		(f) => Object.assign(f.evidence.versionBlob, { mode: "120000" }),
	],
	[
		"version directory",
		(f) => Object.assign(f.evidence.versionBlob, { type: "tree" }),
	],
	[
		"wrong version blob",
		(f) => Object.assign(f.evidence.versionBlob, { sha: sha("9") }),
	],
	[
		"wrong version bytes",
		(f) => Object.assign(f, { contents: Buffer.from("2.0.0") }),
	],
	["wrong version", (f) => Object.assign(f.expected, { version: "2.0.0" })],
	[
		"wrong selected sport",
		(f) => Object.assign(f.expected, { sport: "basketball" }),
	],
	[
		"wrong Pages parent",
		(f) => Object.assign(f.evidence, { pagesParent: sha("9") }),
	],
	[
		"partial check list",
		(f) => {
			f.evidence.checks.totalCount++;
		},
	],
	[
		"missing check",
		(f) => {
			f.evidence.checks.entries.pop();
			f.evidence.checks.totalCount--;
		},
	],
	[
		"duplicate check ID",
		(f) => Object.assign(f.metadataCheck, { id: f.buildCheck.id }),
	],
	[
		"duplicate check name",
		(f) => Object.assign(f.metadataCheck, { name: "Build" }),
	],
	[
		"wrong check app",
		(f) => {
			f.buildCheck.appId++;
		},
	],
	[
		"check from different PR head",
		(f) => Object.assign(f.buildCheck, { pullHead: sha("9") }),
	],
	["queued check", (f) => Object.assign(f.buildCheck, { status: "queued" })],
	[
		"failed check",
		(f) => Object.assign(f.buildCheck, { conclusion: "failure" }),
	],
	[
		"skipped check",
		(f) => Object.assign(f.buildCheck, { conclusion: "skipped" }),
	],
	[
		"missing associated SHA despite checks on the PR head",
		(f) => {
			f.buildCheck.headSha = f.expected.pullHead;
			Reflect.deleteProperty(f.expected, "pullCheckCommit");
		},
	],
	[
		"malformed associated SHA despite checks on the PR head",
		(f) => {
			f.buildCheck.headSha = f.expected.pullHead;
			f.expected.pullCheckCommit = "main";
		},
	],
	[
		"obsolete tested commit expectation",
		(f) => Object.assign(f.expected, { testedCommit: null }),
	],
	[
		"obsolete tested source observation",
		(f) => Object.assign(f.evidence, { testedSource: null }),
	],
	[
		"obsolete checkout evidence for the build check",
		(f) => Object.assign(f.buildCheck, { checkout: null }),
	],
	[
		"obsolete checkout evidence for the metadata check",
		(f) => Object.assign(f.metadataCheck, { checkout: null }),
	],
	[
		"obsolete checkout requirement",
		(f) => Object.assign(f.buildRequirement, { checkout: null }),
	],
	[
		"empty expected check policy",
		(f) => Object.assign(f.expected, { requiredChecks: [] }),
	],
	[
		"duplicate expected context",
		(f) => Object.assign(f.metadataRequirement, { name: "Build" }),
	],
] satisfies [string, (f: Fixture) => void][]) {
	test(`rejects ${label}`, () => {
		const f = fixture();
		mutate(f);
		assert.throws(() => validate(f));
	});
}

function at<T>(values: readonly T[], index: number): T {
	const value = values[index];
	assert.ok(value);
	return value;
}

function premergeFixture(
	identity = {
		repositoryId: repository.id,
		repositoryFullName: repository.full_name,
		pullId: 123,
		pullNumber: 456,
		pullBase: sha("1"),
		pullHead: sha("2"),
		pullCheckCommit: sha("3"),
	},
) {
	const requiredChecks = [
		{ name: "Build", appId: 101 },
		{ name: "CodeQL", appId: 102 },
	];
	const aggregate = { name: "CodeQL", appId: 102 };
	const analysis = { name: "Analyze (typescript)", appId: 102 };
	const sources = [
		{
			scope: "repository",
			scopeId: repository.id,
			sourceId: "branch-protection:main",
			sourceRevision: `sha256:${"a".repeat(64)}`,
			conditionDigest: `sha256:${"b".repeat(64)}`,
			repositoryId: repository.id,
			repositoryFullName: repository.full_name,
			ref: "refs/heads/main",
			active: true,
			applies: true,
			applicabilityReason: "exact main branch",
		},
		{
			scope: "organization",
			scopeId: 42,
			sourceId: "ruleset:7",
			sourceRevision: `sha256:${"c".repeat(64)}`,
			conditionDigest: `sha256:${"d".repeat(64)}`,
			repositoryId: repository.id,
			repositoryFullName: repository.full_name,
			ref: "refs/heads/main",
			active: false,
			applies: false,
			applicabilityReason: "disabled",
		},
	];
	const expected = {
		...identity,
		requiredChecks,
		policySources: sources,
		codeql: { aggregate, analyses: [analysis] },
	};
	const observed = {
		...identity,
		state: "open",
		merged: false,
		baseRef: "main",
		currentMain: identity.pullBase,
		mergeBase: identity.pullBase,
		policy: {
			strict: true,
			totalCount: 2,
			entries: structuredClone(sources),
			requiredChecks: structuredClone(requiredChecks),
		},
		checks: {
			totalCount: 3,
			entries: [
				{
					...identity,
					...at(requiredChecks, 0),
					id: 1001,
					headSha: identity.pullHead,
					status: "completed",
					conclusion: "success",
				},
				{
					...identity,
					...aggregate,
					id: 1002,
					headSha: identity.pullCheckCommit,
					status: "completed",
					conclusion: "success",
				},
				{
					...identity,
					...analysis,
					id: 1003,
					headSha: identity.pullCheckCommit,
					status: "completed",
					conclusion: "success",
				},
			],
		},
		codeql: {
			aggregate: { ...aggregate, checkId: 1002 },
			analyses: [{ ...analysis, checkId: 1003 }],
		},
		threads: { totalCount: 1, entries: [{ id: "thread-1", resolved: true }] },
	};
	return { expected, observed, identity };
}

test("compares strict premerge evidence, exact check union and resolved threads without asserting eligibility", () => {
	const f = premergeFixture();
	assert.deepEqual(
		validatePremergeReleaseEvidence(f.expected, f.observed),
		f.identity,
	);
	f.observed.threads = { totalCount: 0, entries: [] };
	assert.deepEqual(
		validatePremergeReleaseEvidence(f.expected, f.observed),
		f.identity,
	);
	f.observed.checks.entries.reverse();
	f.observed.policy.entries.reverse();
	f.observed.policy.requiredChecks.reverse();
	assert.deepEqual(
		validatePremergeReleaseEvidence(f.expected, f.observed),
		f.identity,
	);
});

type PremergeFixture = ReturnType<typeof premergeFixture>;
for (const [label, mutate] of [
	["repository", (f) => f.observed.repositoryId++],
	["repository name", (f) => (f.observed.repositoryFullName = "other/repo")],
	["PR ID", (f) => f.observed.pullId++],
	["PR number", (f) => f.observed.pullNumber++],
	["base", (f) => (f.observed.pullBase = sha("9"))],
	["head", (f) => (f.observed.pullHead = sha("9"))],
	["check association", (f) => (f.observed.pullCheckCommit = sha("9"))],
	["current main", (f) => (f.observed.currentMain = sha("9"))],
	["merge base", (f) => (f.observed.mergeBase = sha("9"))],
	["base ref", (f) => (f.observed.baseRef = "other")],
	["closed", (f) => (f.observed.state = "closed")],
	["merged", (f) => (f.observed.merged = true)],
	[
		"loose up-to-date flag",
		(f) => Object.assign(f.observed, { upToDate: true }),
	],
	[
		"obsolete checkout",
		(f) =>
			Object.assign(at(f.observed.checks.entries, 0), { checkout: sha("2") }),
	],
	[
		"unknown expected field",
		(f) => Object.assign(f.expected, { approved: true }),
	],
	[
		"unknown policy field",
		(f) => Object.assign(at(f.observed.policy.entries, 0), { effective: true }),
	],
	[
		"missing strict policy flag",
		(f) => Reflect.deleteProperty(f.observed.policy, "strict"),
	],
	["malformed expected identity", (f) => (f.expected.pullCheckCommit = "main")],
	["empty expected checks", (f) => (f.expected.requiredChecks.length = 0)],
	[
		"duplicate expected check",
		(f) =>
			f.expected.requiredChecks.push(
				structuredClone(at(f.expected.requiredChecks, 0)),
			),
	],
	[
		"unknown policy scope on both sides",
		(f) => {
			at(f.expected.policySources, 0).scope = "unknown";
			at(f.observed.policy.entries, 0).scope = "unknown";
		},
	],
	[
		"uppercase snapshot digest on both sides",
		(f) => {
			at(f.expected.policySources, 0).sourceRevision =
				`sha256:${"A".repeat(64)}`;
			at(f.observed.policy.entries, 0).sourceRevision =
				`sha256:${"A".repeat(64)}`;
		},
	],
	[
		"overbounded review thread inventory",
		(f) => {
			f.observed.threads.entries = Array.from({ length: 101 }, (_, i) => ({
				id: `thread-${i}`,
				resolved: true,
			}));
			f.observed.threads.totalCount = 101;
		},
	],
	[
		"missing review thread record",
		(f) => {
			Reflect.deleteProperty(f.observed.threads.entries, "0");
		},
	],

	["non-strict", (f) => (f.observed.policy.strict = false)],
	["policy count", (f) => f.observed.policy.totalCount++],
	["missing policy source", (f) => f.observed.policy.entries.pop()],
	[
		"duplicated policy source",
		(f) =>
			(f.observed.policy.entries[1] = structuredClone(
				at(f.observed.policy.entries, 0),
			)),
	],
	[
		"extra policy source",
		(f) => {
			f.observed.policy.entries.push({
				...at(f.observed.policy.entries, 0),
				sourceId: "ruleset:8",
			});
			f.observed.policy.totalCount++;
		},
	],
	["policy scope", (f) => at(f.observed.policy.entries, 0).scopeId++],
	[
		"policy ref",
		(f) => (at(f.observed.policy.entries, 0).ref = "refs/heads/other"),
	],
	[
		"policy revision",
		(f) =>
			(at(f.observed.policy.entries, 0).sourceRevision =
				`sha256:${"e".repeat(64)}`),
	],
	[
		"noncanonical revision on both sides",
		(f) => {
			at(f.expected.policySources, 0).sourceRevision = "revision-1";
			at(f.observed.policy.entries, 0).sourceRevision = "revision-1";
		},
	],
	[
		"policy condition",
		(f) =>
			(at(f.observed.policy.entries, 0).conditionDigest =
				`sha256:${"e".repeat(64)}`),
	],
	[
		"policy applicability reason",
		(f) => (at(f.observed.policy.entries, 0).applicabilityReason = "other"),
	],
	[
		"policy applicability",
		(f) => (at(f.observed.policy.entries, 0).applies = false),
	],
	[
		"no active applicable source",
		(f) => {
			at(f.expected.policySources, 0).applies = false;
			at(f.observed.policy.entries, 0).applies = false;
		},
	],
	[
		"effective required policy mismatch",
		(f) => f.observed.policy.requiredChecks.pop(),
	],
	[
		"wrong check repository",
		(f) => at(f.observed.checks.entries, 0).repositoryId++,
	],
	["wrong check PR", (f) => at(f.observed.checks.entries, 0).pullId++],
	[
		"wrong check base",
		(f) => (at(f.observed.checks.entries, 0).pullBase = sha("9")),
	],
	[
		"wrong check pull head",
		(f) => (at(f.observed.checks.entries, 0).pullHead = sha("9")),
	],
	[
		"wrong check association",
		(f) => (at(f.observed.checks.entries, 0).pullCheckCommit = sha("9")),
	],
	["wrong check app", (f) => at(f.observed.checks.entries, 0).appId++],
	[
		"duplicate check ID",
		(f) =>
			(at(f.observed.checks.entries, 1).id = at(
				f.observed.checks.entries,
				0,
			).id),
	],
	[
		"duplicate check name",
		(f) =>
			(at(f.observed.checks.entries, 1).name = at(
				f.observed.checks.entries,
				0,
			).name),
	],
	[
		"extra check",
		(f) => {
			f.observed.checks.entries.push({
				...at(f.observed.checks.entries, 0),
				name: "Extra",
				id: 9001,
			});
			f.observed.checks.totalCount++;
		},
	],
	[
		"missing check",
		(f) => {
			f.observed.checks.entries.pop();
			f.observed.checks.totalCount--;
		},
	],
	["stale check", (f) => (at(f.observed.checks.entries, 0).headSha = sha("9"))],
	[
		"neutral check",
		(f) => (at(f.observed.checks.entries, 0).conclusion = "neutral"),
	],
	[
		"skipped check",
		(f) => (at(f.observed.checks.entries, 0).conclusion = "skipped"),
	],
	[
		"uncompleted check",
		(f) => (at(f.observed.checks.entries, 0).status = "queued"),
	],
	[
		"CodeQL aggregate wrong run",
		(f) => (f.observed.codeql.aggregate.checkId = 1001),
	],
	["CodeQL analysis missing", (f) => f.observed.codeql.analyses.pop()],
	[
		"CodeQL duplicate analysis",
		(f) =>
			f.observed.codeql.analyses.push(
				structuredClone(at(f.observed.codeql.analyses, 0)),
			),
	],
	[
		"CodeQL wrong associated commit",
		(f) => (at(f.observed.checks.entries, 2).headSha = f.expected.pullHead),
	],
	[
		"CodeQL ambiguous same name different app",
		(f) => f.expected.codeql.aggregate.appId++,
	],
	[
		"CodeQL duplicate expected analysis",
		(f) =>
			f.expected.codeql.analyses.push(
				structuredClone(at(f.expected.codeql.analyses, 0)),
			),
	],
	[
		"unresolved thread",
		(f) => (at(f.observed.threads.entries, 0).resolved = false),
	],
	[
		"duplicate thread",
		(f) => {
			f.observed.threads.entries.push(
				structuredClone(at(f.observed.threads.entries, 0)),
			);
			f.observed.threads.totalCount++;
		},
	],
	["truncated threads", (f) => f.observed.threads.totalCount++],
	[
		"implicit thread count",
		(f) => Reflect.deleteProperty(f.observed.threads, "totalCount"),
	],
] satisfies [string, (f: PremergeFixture) => void][]) {
	test(`rejects premerge ${label} mismatch`, () => {
		const f = premergeFixture();
		mutate(f);
		assert.throws(() =>
			validatePremergeReleaseEvidence(f.expected, f.observed),
		);
	});
}

function sourcePremergeFixture(expected: Fixture["expected"]) {
	const {
		repositoryId,
		repositoryFullName,
		pullId,
		pullNumber,
		pullBase,
		pullHead,
		pullCheckCommit,
	} = expected;
	return premergeFixture({
		repositoryId,
		repositoryFullName,
		pullId,
		pullNumber,
		pullBase,
		pullHead,
		pullCheckCommit,
	});
}

test("revalidates normalized source sole parent and independent captured base", () => {
	for (const parents of [
		undefined,
		[],
		[sha("9")],
		["main"],
		[sha("a"), sha("a")],
		[sha("a"), sha("9")],
		[null],
		{ sha: sha("a") },
	]) {
		const f = fixture();
		Object.assign(f.evidence.source, { parents });
		assert.throws(() => validate(f));
	}
	const f = fixture();
	f.expected.pullBase = sha("9");
	assert.throws(() => validate(f));
});

test("requires original successful premerge expectation and observation, not an asserted identity or receipt", () => {
	const f = fixture();
	const p = sourcePremergeFixture(f.expected);
	for (const [expected, observed] of [
		[undefined, undefined],
		[p.identity, p.identity],
		[p.expected, { ...p.identity, approved: true }],
		[p.expected, undefined],
	]) {
		assert.throws(() =>
			validateReleaseSourceEvidence(
				f.expected,
				f.evidence,
				f.contents,
				expected,
				observed,
			),
		);
	}
	at(p.observed.checks.entries, 0).conclusion = "failure";
	assert.throws(() =>
		validateReleaseSourceEvidence(
			f.expected,
			f.evidence,
			f.contents,
			p.expected,
			p.observed,
		),
	);
});

for (const changes of [
	{ repositoryId: 99 },
	{ repositoryFullName: "another/match-planner" },
	{ pullId: 99 },
	{ pullNumber: 99 },
	{ pullBase: sha("9") },
	{ pullHead: sha("9") },
	{ pullCheckCommit: sha("9") },
]) {
	test(`rejects independently validated premerge identity mismatch: ${Object.keys(changes)[0]}`, () => {
		const f = fixture();
		const p = sourcePremergeFixture(f.expected);
		const identity = { ...p.identity, ...changes };
		const wrong = premergeFixture(identity);
		// Update the policy source repository association when changing repository identity.
		for (const source of [
			...wrong.expected.policySources,
			...wrong.observed.policy.entries,
		])
			Object.assign(source, {
				repositoryId: identity.repositoryId,
				repositoryFullName: identity.repositoryFullName,
				...(source.scope === "repository"
					? { scopeId: identity.repositoryId }
					: {}),
			});
		assert.deepEqual(
			validatePremergeReleaseEvidence(wrong.expected, wrong.observed),
			identity,
		);
		assert.throws(() =>
			validateReleaseSourceEvidence(
				f.expected,
				f.evidence,
				f.contents,
				wrong.expected,
				wrong.observed,
			),
		);
	});
}

test("refuses aliasing historical associated check commit as actual merged checkout", () => {
	const f = fixture();
	f.expected.pullCheckCommit = f.expected.commit;
	f.buildCheck.headSha = f.expected.commit;
	assert.throws(() => validate(f));
});
