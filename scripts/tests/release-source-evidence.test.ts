import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { selectSportReleaseMetadata } from "../release-publication.ts";
import { validateReleaseSourceEvidence } from "../release-source-evidence.ts";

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
		source: { sha: expected.commit, tree: expected.tree },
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
	return validateReleaseSourceEvidence(f.expected, f.evidence, f.contents);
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
