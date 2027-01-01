import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { prepareReleaseSource } from "../prepare-release-source.ts";
import { selectSportReleaseMetadata } from "../release-publication.ts";

const sha = (digit: string) => digit.repeat(40);
const repository = { id: 1389752766, full_name: "aydabd/match-planner" };
const repo = `repos/${repository.full_name}`;

function entries(path: string, blob: string) {
	const segments = path.split("/");
	return [
		...segments.slice(0, -1).map((_, index) => ({
			path: segments.slice(0, index + 1).join("/"),
			mode: "040000",
			type: "tree",
			sha: sha("a"),
		})),
		{ path, mode: "100644", type: "blob", sha: blob },
	];
}

function fixture(sport = "football") {
	const profile = selectSportReleaseMetadata(sport);
	const version = "1.2.3";
	const contents = Buffer.from(
		profile.versionFormat === "json"
			? JSON.stringify({ version })
			: `${version}\n`,
	);
	const versionBlobSha = createHash("sha1")
		.update(`blob ${contents.length}\0`)
		.update(contents)
		.digest("hex");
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
		pullBase: sha("4"),
		workflowPath: profile.workflow,
		workflowBlobSha: sha("5"),
		runtimeCommit: sha("6"),
		runtimeTree: sha("7"),
		versionBlobPath: profile.versionFile,
		versionBlobSha,
		pagesParent: sha("8"),
	};
	const repoRecord = { ...repository, default_branch: "main" };
	const pull = {
		id: expected.pullId,
		number: expected.pullNumber,
		state: "closed",
		merged: true,
		merge_commit_sha: expected.commit,
		base: { ref: "main", repo: { ...repository } },
		head: { sha: expected.pullHead, repo: { ...repository } },
	};
	const source = {
		sha: expected.commit,
		tree: { sha: expected.tree },
		parents: [{ sha: expected.pullBase }],
	};
	const runtime = {
		sha: expected.runtimeCommit,
		tree: { sha: expected.runtimeTree },
		parents: [{ sha: sha("9") }],
	};
	const workflow = entries(expected.workflowPath, expected.workflowBlobSha);
	const versionEntries = entries(
		expected.versionBlobPath,
		expected.versionBlobSha,
	);
	const sourceTree = {
		sha: expected.tree,
		truncated: false,
		tree: [...workflow, ...versionEntries],
	};
	const runtimeTree = {
		sha: expected.runtimeTree,
		truncated: false,
		tree: entries(expected.workflowPath, expected.workflowBlobSha),
	};
	const blob = {
		sha: versionBlobSha,
		encoding: "base64",
		size: contents.length,
		content: `${contents.toString("base64")}\n`,
	};
	const parent = {
		ref: "refs/heads/pages-state",
		object: { type: "commit", sha: expected.pagesParent },
	};
	const responses = new Map<string, unknown>([
		[repo, repoRecord],
		[`${repo}/pulls/${expected.pullNumber}`, pull],
		[`${repo}/git/commits/${expected.commit}`, source],
		[`${repo}/git/commits/${expected.runtimeCommit}`, runtime],
		[`${repo}/git/trees/${expected.tree}?recursive=1`, sourceTree],
		[`${repo}/git/trees/${expected.runtimeTree}?recursive=1`, runtimeTree],
		[`${repo}/git/blobs/${versionBlobSha}`, blob],
		[`${repo}/git/ref/heads/pages-state`, parent],
	]);
	const calls: string[] = [];
	const get = (path: string): unknown => {
		calls.push(path);
		if (!responses.has(path)) throw new Error("Unexpected route");
		return responses.get(path);
	};
	return {
		expected,
		contents,
		repoRecord,
		pull,
		source,
		runtime,
		sourceTree,
		runtimeTree,
		blob,
		parent,
		responses,
		calls,
		get,
	};
}

for (const sport of ["football", "basketball", "handball"]) {
	test(`retrieves exact reviewed ${sport} source observations with only ordered GET routes`, () => {
		const f = fixture(sport);
		const result = prepareReleaseSource(f.expected, f.get);
		assert.deepEqual(f.calls, [...f.responses.keys()]);
		assert.deepEqual(result.versionBlobContents, f.contents);
		assert.deepEqual(result.observations.source, {
			sha: f.expected.commit,
			tree: f.expected.tree,
			parents: [f.expected.pullBase],
		});
		assert.equal(
			result.observations.sourceWorkflow.sha,
			f.expected.workflowBlobSha,
		);
		assert.equal(
			result.observations.runtime.workflow.sha,
			f.expected.workflowBlobSha,
		);
		assert.equal(
			result.observations.versionBlob.path,
			f.expected.versionBlobPath,
		);
		assert.equal(result.observations.pagesParent, f.expected.pagesParent);
		assert.equal(Object.hasOwn(result.observations, "checks"), false);
		assert.equal(Object.hasOwn(result.observations, "testedSource"), false);
	});
}

test("reuses a verified identical runtime tree and ignores response URLs", () => {
	const f = fixture();
	f.expected.runtimeTree = f.expected.tree;
	f.runtime.tree.sha = f.expected.tree;
	f.responses.delete(`${repo}/git/trees/${sha("7")}?recursive=1`);
	Object.assign(f.repoRecord, { url: "https://unrelated.invalid/repo" });
	Object.assign(f.pull, { url: "https://unrelated.invalid/pull" });
	Object.assign(f.blob, { url: "https://unrelated.invalid/blob" });
	const result = prepareReleaseSource(f.expected, f.get);
	assert.deepEqual(f.calls, [...f.responses.keys()]);
	assert.equal(Object.hasOwn(result.observations.pull, "url"), false);
});

test("rejects contradictory descendants under an ordinary selected blob", () => {
	const f = fixture();
	f.sourceTree.tree.push({
		path: `${f.expected.versionBlobPath}/unexpected`,
		mode: "100644",
		type: "blob",
		sha: sha("9"),
	});
	assert.throws(() => prepareReleaseSource(f.expected, f.get));
});

test("rejects oversized recursive tree observations", () => {
	const f = fixture();
	f.sourceTree.tree = Array.from({ length: 10_001 }, (_, index) => ({
		path: `file-${index}`,
		mode: "100644",
		type: "blob",
		sha: sha("9"),
	}));
	assert.throws(() => prepareReleaseSource(f.expected, f.get));
});

for (const [label, mutate] of [
	[
		"open release PR",
		(f) => {
			f.pull.state = "open";
			f.pull.merged = false;
		},
	],
	[
		"closed unmerged PR",
		(f) => {
			f.pull.merged = false;
		},
	],
	[
		"wrong PR head",
		(f) => {
			f.pull.head.sha = sha("9");
		},
	],
	[
		"wrong PR merge commit",
		(f) => {
			f.pull.merge_commit_sha = sha("9");
		},
	],
	[
		"wrong PR base",
		(f) => {
			f.pull.base.ref = "other";
		},
	],
	[
		"wrong PR repository",
		(f) => {
			f.pull.head.repo.id++;
		},
	],
] satisfies [string, (f: ReturnType<typeof fixture>) => void][]) {
	test(`stops after the PR lookup for ${label}`, () => {
		const f = fixture();
		mutate(f);
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
		assert.deepEqual(f.calls, [repo, `${repo}/pulls/456`]);
	});
}

test("rejects wrong repository or default branch before looking up a PR", () => {
	for (const change of [{ id: 123 }, { default_branch: "other" }]) {
		const f = fixture();
		Object.assign(f.repoRecord, change);
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
		assert.deepEqual(f.calls, [repo]);
	}
});

test("rejects invalid expectation before making any GET", () => {
	for (const change of [
		{ repositoryFullName: "../bad" },
		{ commit: "main" },
		{ versionBlobPath: "elsewhere" },
		{ versionBlobSha: "unknown" },
		{ pullNumber: 0 },
		{ testedCommit: null },
	]) {
		const f = fixture();
		Object.assign(f.expected, change);
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
		assert.deepEqual(f.calls, []);
	}
});

function entry(tree: ReturnType<typeof fixture>["sourceTree"], path: string) {
	const found = tree.tree.find((item) => item.path === path);
	assert.ok(found);
	return found;
}

for (const [label, mutate] of [
	[
		"different merged commit response",
		(f) => {
			f.source.sha = sha("9");
		},
	],
	[
		"different merged tree",
		(f) => {
			f.source.tree.sha = sha("9");
		},
	],
	[
		"different runtime tree",
		(f) => {
			f.runtime.tree.sha = sha("9");
		},
	],
	[
		"wrong tree response identity",
		(f) => {
			f.sourceTree.sha = sha("9");
		},
	],
	[
		"truncated tree",
		(f) => {
			f.sourceTree.truncated = true;
		},
	],
	[
		"duplicate tree path",
		(f) => {
			f.sourceTree.tree.push(entry(f.sourceTree, f.expected.workflowPath));
		},
	],
	[
		"omitted workflow ancestor",
		(f) => {
			f.sourceTree.tree = f.sourceTree.tree.filter(
				(item) => item.path !== ".github",
			);
		},
	],
	[
		"workflow ancestor symlink",
		(f) => {
			entry(f.sourceTree, ".github").mode = "120000";
		},
	],
	[
		"workflow mismatches in merged tree",
		(f) => {
			entry(f.sourceTree, f.expected.workflowPath).sha = sha("9");
		},
	],
	[
		"workflow mismatches in reviewed runtime",
		(f) => {
			entry(f.runtimeTree, f.expected.workflowPath).sha = sha("9");
		},
	],
	[
		"workflow ordinary mode mismatch",
		(f) => {
			entry(f.runtimeTree, f.expected.workflowPath).mode = "100755";
		},
	],
	[
		"wrong version path",
		(f) => {
			entry(f.sourceTree, f.expected.versionBlobPath).path = "other";
		},
	],
	[
		"version symlink",
		(f) => {
			entry(f.sourceTree, f.expected.versionBlobPath).mode = "120000";
		},
	],
	[
		"version not a blob",
		(f) => {
			entry(f.sourceTree, f.expected.versionBlobPath).type = "tree";
		},
	],
	[
		"wrong version blob response SHA",
		(f) => {
			f.blob.sha = sha("9");
		},
	],
	[
		"oversized blob",
		(f) => {
			f.blob.size = 65537;
		},
	],
	[
		"inaccurate declared size",
		(f) => {
			f.blob.size++;
		},
	],
	[
		"wrong encoding",
		(f) => {
			f.blob.encoding = "utf-8";
		},
	],
	[
		"noncanonical base64",
		(f) => {
			f.blob.content += "=";
		},
	],
	[
		"invalid base64 whitespace",
		(f) => {
			f.blob.content += " ";
		},
	],
	[
		"wrong version data with same size",
		(f) => {
			f.blob.content = Buffer.alloc(f.contents.length, "x").toString("base64");
		},
	],
	[
		"wrong Pages parent",
		(f) => {
			f.parent.object.sha = sha("9");
		},
	],
	[
		"wrong Pages ref",
		(f) => {
			f.parent.ref = "refs/heads/main";
		},
	],
	[
		"noncommit Pages ref",
		(f) => {
			f.parent.object.type = "tag";
		},
	],
	[
		"missing response",
		(f) => {
			f.responses.delete(`${repo}/git/commits/${f.expected.runtimeCommit}`);
		},
	],
] satisfies [string, (f: ReturnType<typeof fixture>) => void][]) {
	test(`rejects ${label}`, () => {
		const f = fixture();
		mutate(f);
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
	});
}

test("transport failure is not a successful source observation", () => {
	const f = fixture();
	assert.throws(() =>
		prepareReleaseSource(f.expected, () => {
			throw new Error("unavailable");
		}),
	);
});

test("refuses missing or invalid independently captured base before any GET", () => {
	for (const base of [undefined, "main", "9".repeat(39)]) {
		const f = fixture();
		Object.assign(f.expected, { pullBase: base });
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
		assert.deepEqual(f.calls, []);
	}
});

test("refuses any nonmatching sole source parent before subsequent GETs", () => {
	for (const parents of [
		undefined,
		[],
		[{ sha: sha("9") }],
		[{ sha: "main" }],
		[{ sha: sha("4") }, { sha: sha("4") }],
		[{ sha: sha("4") }, { sha: sha("9") }],
		[null],
		{ sha: sha("4") },
	]) {
		const f = fixture();
		Object.assign(f.source, { parents });
		assert.throws(() => prepareReleaseSource(f.expected, f.get));
		assert.deepEqual(f.calls, [
			repo,
			`${repo}/pulls/456`,
			`${repo}/git/commits/${f.expected.commit}`,
		]);
	}
});

test("does not infer the captured source parent from the mutable PR base or runtime ancestry", () => {
	const f = fixture();
	Object.assign(f.pull.base, { sha: sha("9") });
	assert.deepEqual(
		prepareReleaseSource(f.expected, f.get).observations.source.parents,
		[f.expected.pullBase],
	);
});
