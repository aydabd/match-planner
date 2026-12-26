import assert from "node:assert/strict";
import { test } from "node:test";
import type { previewPlan } from "../preview-plan.ts";
import { validatePreviewPublication } from "../preview-publication.ts";

const repository = { id: 1389752766, full_name: "aydabd/match-planner" };
const head = "8ff34080d54135b452761811ece3c6ac97cfca05";
const base = "6c736d3320ec758054ce444c6869642354f5b405";
const branch = "feat/333-explicit-sport-impact";
const workflowPath = ".github/workflows/preview-build-v2.yml";
const sports = ["football", "basketball", "handball"] as const;
type Sport = (typeof sports)[number];
const versions = { football: "0.28.0", basketball: "0.1.0", handball: "0.2.0" };
const sha256 = `sha256:${"a".repeat(64)}`;
const byteLimit = 20 * 1024 * 1024;

function name(sport: Sport) {
	return `preview-v2-337-${head}-${sport}`;
}

function fixture(selected: readonly Sport[] = sports) {
	const expected = {
		repositoryId: repository.id,
		repositoryFullName: repository.full_name,
		defaultBranch: "main",
		workflowId: 464118795,
		workflowPath,
		runId: 51950880331,
		runAttempt: 1,
		headSha: head,
		baseSha: base,
	};
	const headRef = { ref: branch, sha: head, repo: repository };
	const baseRef = { ref: "main", sha: base, repo: repository };
	const pullRequest = {
		id: 6063850762,
		number: 337,
		state: "open",
		head: headRef,
		base: baseRef,
	};
	const run = {
		id: expected.runId,
		run_attempt: expected.runAttempt,
		workflow_id: expected.workflowId,
		path: workflowPath,
		event: "pull_request",
		status: "completed",
		conclusion: "success",
		head_sha: head,
		head_branch: branch,
		repository,
		head_repository: repository,
		pull_requests: [
			{
				id: pullRequest.id,
				number: pullRequest.number,
				head: {
					...headRef,
					repo: {
						id: repository.id,
						name: "match-planner",
						url: "https://api.github.com/repos/aydabd/match-planner",
					},
				},
				base: {
					...baseRef,
					repo: {
						id: repository.id,
						name: "match-planner",
						url: "https://api.github.com/repos/aydabd/match-planner",
					},
				},
			},
		],
	};
	function selection(sport: Sport): ReturnType<typeof previewPlan>[Sport] {
		return selected.includes(sport)
			? {
					affected: true,
					reason: "owned-path",
					version: versions[sport],
					basePath: `/match-planner/pulls/337/commits/sha-${head}/${sport}/`,
				}
			: { affected: false, reason: "unaffected" };
	}
	const plan = {
		common: base,
		base,
		commit: head,
		repository: "match-planner",
		pr: "337",
		football: selection("football"),
		basketball: selection("basketball"),
		handball: selection("handball"),
	};
	const artifacts = {
		total_count: selected.length,
		artifacts: sports
			.filter((sport) => selected.includes(sport))
			.map((sport) => ({
				id: 17912518576 + sports.indexOf(sport),
				name: name(sport),
				size_in_bytes: 105198,
				digest: sha256,
				expired: false,
				workflow_run: {
					id: expected.runId,
					repository_id: repository.id,
					head_repository_id: repository.id,
					head_branch: branch,
					head_sha: head,
				},
			})),
	};
	return structuredClone({ expected, run, pullRequest, plan, artifacts });
}

type Fixture = ReturnType<typeof fixture>;

function at<T>(values: readonly T[], index = 0): T {
	const value = values[index];
	assert.ok(value);
	return value;
}
function validate(f: Fixture) {
	return validatePreviewPublication(
		f.expected,
		f.run,
		f.pullRequest,
		f.plan,
		f.artifacts,
	);
}

function expectedArtifact(sport: Sport) {
	return {
		id: 17912518576 + sports.indexOf(sport),
		name: name(sport),
		sizeInBytes: 105198,
		digest: sha256,
		version: versions[sport],
		basePath: `/match-planner/pulls/337/commits/sha-${head}/${sport}/`,
	};
}

test("returns explicit records for each independently selected sport, never inferred from artifact order", () => {
	const selections: readonly (readonly Sport[])[] = [
		[],
		["handball"],
		["football", "basketball"],
		sports,
	];
	for (const selected of selections) {
		const f = fixture(selected);
		f.artifacts.artifacts.reverse();
		assert.deepEqual(validate(f), {
			pr: 337,
			baseSha: base,
			headSha: head,
			football: selected.includes("football")
				? expectedArtifact("football")
				: null,
			basketball: selected.includes("basketball")
				? expectedArtifact("basketball")
				: null,
			handball: selected.includes("handball")
				? expectedArtifact("handball")
				: null,
		});
	}
});

test("rejects a stale, closed, forked or otherwise mismatched PR and run association", () => {
	const cases: ((f: Fixture) => void)[] = [
		(f) => {
			f.pullRequest.state = "closed";
		},
		(f) => {
			f.run.pull_requests = [];
		},
		(f) => {
			f.run.pull_requests.push(structuredClone(at(f.run.pull_requests)));
		},
		(f) => {
			at(f.run.pull_requests).id -= 1;
		},
		(f) => {
			at(f.run.pull_requests).number -= 1;
		},
		(f) => {
			at(f.run.pull_requests).head.sha = "b".repeat(40);
		},
		(f) => {
			at(f.run.pull_requests).base.sha = "b".repeat(40);
		},
		(f) => {
			at(f.run.pull_requests).head.ref = "other";
		},
		(f) => {
			at(f.run.pull_requests).base.ref = "other";
		},
		(f) => {
			at(f.run.pull_requests).head.repo.id -= 1;
		},
		(f) => {
			at(f.run.pull_requests).base.repo.id -= 1;
		},
		(f) => {
			f.pullRequest.number -= 1;
		},
		(f) => {
			f.pullRequest.head.sha = "b".repeat(40);
		},
		(f) => {
			f.pullRequest.base.sha = "b".repeat(40);
		},
		(f) => {
			f.pullRequest.base.ref = "other";
		},
		(f) => {
			f.pullRequest.head.repo = { ...repository, id: 1 };
		},
		(f) => {
			f.pullRequest.base.repo = { ...repository, full_name: "another/repo" };
		},
		(f) => {
			f.run.head_branch =
				f.pullRequest.head.ref =
				at(f.run.pull_requests).head.ref =
					"future/invalid";
		},
	];
	for (const mutate of cases) {
		const f = fixture();
		mutate(f);
		assert.throws(() => validate(f));
	}
});

test("requires independently verified V2 workflow, event run and repository identities", () => {
	const cases: ((f: Fixture) => void)[] = [
		(f) => {
			f.run.id -= 1;
		},
		(f) => {
			f.run.run_attempt -= 1;
		},
		(f) => {
			f.run.workflow_id -= 1;
		},
		(f) => {
			f.run.path = ".github/workflows/preview-build.yml";
		},
		(f) => {
			f.run.path = f.expected.workflowPath =
				".github/workflows/preview-build.yml";
		},
		(f) => {
			f.run.event = "workflow_dispatch";
		},
		(f) => {
			f.run.status = "in_progress";
		},
		(f) => {
			f.run.conclusion = "failure";
		},
		(f) => {
			f.run.head_sha = "b".repeat(40);
		},
		(f) => {
			f.run.repository = { ...repository, full_name: "another/repo" };
		},
		(f) => {
			f.run.head_repository = { ...repository, id: 1 };
		},
		(f) => {
			f.expected.runId = 0;
			f.run.id = 0;
		},
		(f) => {
			f.expected.runAttempt = 0;
			f.run.run_attempt = 0;
		},
		(f) => {
			f.expected.runAttempt = 2;
			f.run.run_attempt = 2;
		},
	];
	for (const mutate of cases) {
		const f = fixture();
		mutate(f);
		assert.throws(() => validate(f));
	}
});

test("binds the independently computed plan to exact PR, repository, commit and selected versions", () => {
	const cases: ((f: Fixture) => void)[] = [
		(f) => {
			f.plan.commit = "b".repeat(40);
		},
		(f) => {
			f.plan.base = "b".repeat(40);
		},
		(f) => {
			Reflect.deleteProperty(f.plan, "base");
		},
		(f) => {
			f.plan.common = "main";
		},
		(f) => {
			f.plan.repository = "other";
		},
		(f) => {
			f.plan.pr = "0337";
		},
		(f) => {
			f.plan.pr = "338";
		},
		(f) => {
			f.plan.football = {
				affected: true,
				reason: "owned-path",
				version: "0.28.0-rc",
				basePath: expectedArtifact("football").basePath,
			};
		},
		(f) => {
			f.plan.football = {
				affected: true,
				reason: "owned-path",
				version: "0.28.0",
				basePath: "/wrong/",
			};
		},
		(f) => {
			Reflect.deleteProperty(f.plan, "handball");
		},
	];
	for (const mutate of cases) {
		const f = fixture();
		mutate(f);
		assert.throws(() => validate(f));
	}
});

test("requires the complete exact artifact set, including genuinely empty scope", () => {
	const omitted = fixture();
	omitted.artifacts.artifacts.pop();
	assert.throws(() => validate(omitted));
	omitted.artifacts.total_count -= 1;
	assert.throws(() => validate(omitted));
	const extra = fixture(["handball"]);
	extra.artifacts.artifacts.push(at(fixture(["football"]).artifacts.artifacts));
	extra.artifacts.total_count += 1;
	assert.throws(() => validate(extra));
	const duplicate = fixture();
	at(duplicate.artifacts.artifacts, 1).name = at(
		duplicate.artifacts.artifacts,
	).name;
	assert.throws(() => validate(duplicate));
	const sameId = fixture();
	at(sameId.artifacts.artifacts, 1).id = at(sameId.artifacts.artifacts).id;
	assert.throws(() => validate(sameId));
	const legacy = fixture();
	at(legacy.artifacts.artifacts).name = `preview-337-${head}`;
	assert.throws(() => validate(legacy));
	const empty = fixture([]);
	empty.artifacts.artifacts = fixture(["football"]).artifacts.artifacts;
	empty.artifacts.total_count = 1;
	assert.throws(() => validate(empty));
});

test("rejects invalid artifact IDs, sizes, digests, expiry and provenance", () => {
	const cases: ((
		artifact: Fixture["artifacts"]["artifacts"][number],
	) => void)[] = [
		(a) => {
			a.id = 0;
		},
		(a) => {
			a.id = Number.MAX_SAFE_INTEGER + 1;
		},
		(a) => {
			a.size_in_bytes = 0;
		},
		(a) => {
			a.size_in_bytes = byteLimit + 1;
		},
		(a) => {
			a.size_in_bytes = 1.5;
		},
		(a) => {
			a.digest = "sha256:abc";
		},
		(a) => {
			a.digest = `${sha256}\n`;
		},
		(a) => {
			a.expired = true;
		},
		(a) => {
			Reflect.deleteProperty(a, "expired");
		},
		(a) => {
			a.workflow_run.id -= 1;
		},
		(a) => {
			a.workflow_run.repository_id -= 1;
		},
		(a) => {
			a.workflow_run.head_repository_id -= 1;
		},
		(a) => {
			a.workflow_run.head_branch = "other";
		},
		(a) => {
			a.workflow_run.head_sha = "b".repeat(40);
		},
	];
	for (const mutate of cases) {
		const f = fixture();
		mutate(at(f.artifacts.artifacts));
		assert.throws(() => validate(f));
	}
	const maximum = fixture(["handball"]);
	at(maximum.artifacts.artifacts).size_in_bytes = byteLimit;
	assert.equal(validate(maximum).handball?.sizeInBytes, byteLimit);
});
