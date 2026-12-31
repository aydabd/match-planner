import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	validatePreTagReleasePublication,
	validateReleasePublication,
} from "../release-publication.ts";

const repository = { id: 1389752766, full_name: "aydabd/match-planner" };
const commit = "2a3676a1a0b3a2e694ee2c659212f6f4dd72577b";
const blob = Buffer.from('{"version":"0.29.0"}\n');
// Independent `git hash-object --stdin` identity of the fixture.
const blobSha = "d77858609228cb7c93cee8840cd68ffe139219c1";
const digest = "a".repeat(64);
const manifestDigest = "d".repeat(64);
const tree = "c".repeat(40);
const runtimeCommit = "e".repeat(40);
const checkRun = "399444566";
const tagRef = "refs/tags/matchplanner-v0.29.0";
const tagSha = "b".repeat(40);
const archive = `release-bundle-football-${commit}`;
const expires = "2027-01-25T10:00:00Z";
const nowMs = Date.parse("2026-12-26T10:00:00Z");
const path = ".github/workflows/release.yml";
const limit = 20 * 1024 * 1024;

function fixture() {
	const expected = {
		repositoryId: repository.id,
		repositoryFullName: repository.full_name,
		workflowId: 368925157,
		workflowPath: path,
		runId: 52000703737,
		runAttempt: 1,
		sport: "football",
		version: "0.29.0",
		commit,
		tree,
		runtimeCommit,
		versionBlobSha: blobSha,
		versionBlobPath: "package.json",
		artifactId: 17912518576,
		artifactDigest: digest,
		nowMs,
	};
	const receipt = {
		commit,
		tree,
		checkRun,
		manifestDigest,
		artifactId: String(expected.artifactId),
		artifactDigest: digest,
		runId: String(expected.runId),
		attempt: "1",
		workflowSha: runtimeCommit,
		workflowRef: `${repository.full_name}/${path}@refs/heads/main`,
	};
	const run = {
		id: expected.runId,
		workflow_id: expected.workflowId,
		path,
		event: "push",
		head_branch: "main",
		head_sha: commit,
		run_attempt: 1,
		status: "in_progress",
		conclusion: null,
		repository: { ...repository },
		head_repository: { ...repository },
	};
	const builder = {
		id: 399444496,
		name: "Check and build",
		run_id: expected.runId,
		run_attempt: 1,
		check_run_url: `https://api.github.com/repos/${repository.full_name}/check-runs/${checkRun}`,
		head_sha: commit,
		head_branch: "main",
		status: "completed",
		conclusion: "success",
	};
	const jobs = {
		total_count: 2,
		jobs: [
			builder,
			{
				...builder,
				id: 399444497,
				check_run_url: `https://api.github.com/repos/${repository.full_name}/check-runs/399444567`,
				name: "Publish release and active previews",
				status: "in_progress",
				conclusion: null,
			},
		],
	};
	const artifact = {
		id: expected.artifactId,
		name: archive,
		size_in_bytes: limit,
		digest: `sha256:${digest}`,
		expired: false,
		expires_at: expires,
		workflow_run: {
			id: expected.runId,
			repository_id: repository.id,
			head_repository_id: repository.id,
			head_branch: "main",
			head_sha: commit,
		},
	};
	const artifacts = { total_count: 1, artifacts: [artifact] };
	const ref = { ref: tagRef, object: { type: "commit", sha: commit } };
	const annotated = {
		sha: tagSha,
		tag: "matchplanner-v0.29.0",
		object: { type: "commit", sha: commit },
	};
	return {
		expected,
		receipt,
		run,
		jobs,
		builder,
		artifacts,
		artifact,
		ref,
		annotated,
	};
}

type Fixture = ReturnType<typeof fixture>;
function validate(
	f: Fixture,
	tag: unknown = undefined,
	contents: Uint8Array = blob,
) {
	return validateReleasePublication(
		f.expected,
		f.run,
		f.jobs,
		f.artifacts,
		f.ref,
		tag,
		contents,
		f.receipt,
	);
}
const result = {
	sport: "football",
	version: "0.29.0",
	commit,
	repository: "match-planner",
	artifactId: 17912518576,
	archiveSize: limit,
	archiveSha256: digest,
	manifestDigest,
};

test("same first-attempt push run with independent approved tag/blob and native receipt returns archive identity and independently bound manifest digest", () => {
	assert.deepEqual(validate(fixture()), result);
});
test("accepts one exact annotated tag object targeting the approved commit", () => {
	const f = fixture();
	f.ref.object = { type: "tag", sha: tagSha };
	assert.deepEqual(validate(f, f.annotated), result);
});
test("matches an explicitly selected canonical main-ref workflow path, not an arbitrary suffix", () => {
	const f = fixture();
	f.expected.workflowPath = f.run.path = `${path}@main`;
	assert.deepEqual(validate(f), result);
});
test("unrelated artifacts cannot satisfy the exact selected archive identity", () => {
	const f = fixture();
	f.artifacts.artifacts.push({
		...f.artifact,
		id: 17912518577,
		name: "unrelated",
	});
	f.artifacts.total_count++;
	assert.deepEqual(validate(f), result);
});
function rejects(label: string, mutate: (f: Fixture) => void) {
	test(`rejects ${label}`, () => {
		const f = fixture();
		mutate(f);
		assert.throws(() => validate(f));
	});
}
for (const [label, mutate] of [
	[
		"unknown sport",
		(f) => {
			f.expected.sport = "unknown";
		},
	],
	[
		"handball without its own release identity",
		(f) => {
			f.expected.sport = "handball";
		},
	],
	[
		"invalid expected repo ID",
		(f) => {
			f.expected.repositoryId = 0;
		},
	],
	[
		"invalid expected repo slug",
		(f) => {
			f.expected.repositoryFullName = "one/../two";
		},
	],
	[
		"invalid expected workflow ID",
		(f) => {
			f.expected.workflowId = -1;
		},
	],
	[
		"invalid expected run ID",
		(f) => {
			f.expected.runId = Number.MAX_SAFE_INTEGER + 1;
		},
	],
	[
		"wrong expected attempt",
		(f) => {
			f.expected.runAttempt = f.run.run_attempt = 2;
		},
	],
	[
		"wrong actual attempt",
		(f) => {
			f.run.run_attempt = 2;
		},
	],
	[
		"wrong actual run",
		(f) => {
			f.run.id++;
		},
	],
	[
		"wrong workflow ID",
		(f) => {
			f.run.workflow_id++;
		},
	],
	[
		"wrong workflow path",
		(f) => {
			f.run.path = ".github/workflows/preview-build-v2.yml";
		},
	],
	[
		"unapproved main-ref spelling",
		(f) => {
			f.run.path = `${path}@main`;
		},
	],
	[
		"arbitrary path suffix even if expectations match",
		(f) => {
			f.run.path = f.expected.workflowPath = `${path}@refs/heads/evil`;
		},
	],
	[
		"wrong event",
		(f) => {
			f.run.event = "pull_request";
		},
	],
	[
		"wrong branch",
		(f) => {
			f.run.head_branch = "feature";
		},
	],
	[
		"wrong commit",
		(f) => {
			f.run.head_sha = "f".repeat(40);
		},
	],
	[
		"wrong run status",
		(f) => {
			f.run.status = "completed";
		},
	],
	[
		"non-null run conclusion",
		(f) => {
			Object.assign(f.run, { conclusion: "success" });
		},
	],
	[
		"wrong source repo ID",
		(f) => {
			f.run.repository.id++;
		},
	],
	[
		"wrong source repo name",
		(f) => {
			f.run.repository.full_name = "other/repo";
		},
	],
	[
		"wrong head repo ID",
		(f) => {
			f.run.head_repository.id++;
		},
	],
	[
		"wrong head repo name",
		(f) => {
			f.run.head_repository.full_name = "other/repo";
		},
	],
	[
		"invalid expected commit",
		(f) => {
			f.expected.commit = "xyz";
		},
	],
	[
		"unstable version",
		(f) => {
			f.expected.version = "0.29.0-rc.1";
		},
	],
	[
		"build metadata version",
		(f) => {
			f.expected.version = "0.29.0+build";
		},
	],
	[
		"wrong tag ref",
		(f) => {
			f.ref.ref += "-evil";
		},
	],
	[
		"wrong tag commit",
		(f) => {
			f.ref.object.sha = "f".repeat(40);
		},
	],
	[
		"wrong tag object type",
		(f) => {
			f.ref.object.type = "tree";
		},
	],
	[
		"missing annotated object",
		(f) => {
			f.ref.object.type = "tag";
		},
	],
	[
		"wrong independently resolved blob SHA",
		(f) => {
			f.expected.versionBlobSha = "e".repeat(40);
		},
	],
	[
		"incomplete jobs page",
		(f) => {
			f.jobs.total_count++;
		},
	],
	[
		"jobs page beyond bound",
		(f) => {
			f.jobs.jobs = Array.from({ length: 101 }, (_, i) => ({
				...f.builder,
				id: i + 1,
			}));
			f.jobs.total_count = 101;
		},
	],
	[
		"missing builder",
		(f) => {
			f.builder.name = "Other";
		},
	],
	[
		"ambiguous builder",
		(f) => {
			f.jobs.jobs.push({ ...f.builder, id: 399444498 });
			f.jobs.total_count++;
		},
	],
	[
		"duplicate job ID",
		(f) => {
			f.jobs.jobs.push({ ...f.builder, name: "Other" });
			f.jobs.total_count++;
		},
	],
	[
		"wrong builder run",
		(f) => {
			f.builder.run_id++;
		},
	],
	[
		"wrong builder SHA",
		(f) => {
			f.builder.head_sha = "f".repeat(40);
		},
	],
	[
		"wrong builder branch",
		(f) => {
			f.builder.head_branch = "other";
		},
	],
	[
		"unfinished builder",
		(f) => {
			f.builder.status = "in_progress";
		},
	],
	[
		"unsuccessful builder",
		(f) => {
			f.builder.conclusion = "failure";
		},
	],
	[
		"incomplete artifact page",
		(f) => {
			f.artifacts.total_count++;
		},
	],
	[
		"legacy split archive",
		(f) => {
			f.artifact.name = `release-site-${commit}`;
		},
	],
	[
		"preview archive",
		(f) => {
			f.artifact.name = `preview-v2-373-${commit}-football`;
		},
	],
	[
		"ambiguous selected artifact",
		(f) => {
			f.artifacts.artifacts.push({ ...f.artifact, id: 17912518577 });
			f.artifacts.total_count++;
		},
	],
	[
		"duplicate artifact ID",
		(f) => {
			f.artifacts.artifacts.push({ ...f.artifact, name: "other" });
			f.artifacts.total_count++;
		},
	],
	[
		"mismatched uploader ID",
		(f) => {
			f.artifact.id++;
		},
	],
	[
		"invalid uploader ID",
		(f) => {
			f.expected.artifactId = f.artifact.id = 0;
		},
	],
	[
		"mismatched uploader digest",
		(f) => {
			f.artifact.digest = `sha256:${"f".repeat(64)}`;
		},
	],
	[
		"noncanonical uploader digest",
		(f) => {
			f.expected.artifactDigest = `sha256:${digest}`;
		},
	],
	[
		"noncanonical REST digest",
		(f) => {
			f.artifact.digest = digest;
		},
	],
	[
		"wrong artifact source run",
		(f) => {
			f.artifact.workflow_run.id++;
		},
	],
	[
		"wrong artifact source repo",
		(f) => {
			f.artifact.workflow_run.repository_id++;
		},
	],
	[
		"wrong artifact source head repo",
		(f) => {
			f.artifact.workflow_run.head_repository_id++;
		},
	],
	[
		"wrong artifact source branch",
		(f) => {
			f.artifact.workflow_run.head_branch = "other";
		},
	],
	[
		"wrong artifact source SHA",
		(f) => {
			f.artifact.workflow_run.head_sha = "f".repeat(40);
		},
	],
	[
		"empty archive",
		(f) => {
			f.artifact.size_in_bytes = 0;
		},
	],
	[
		"fractional archive bytes",
		(f) => {
			f.artifact.size_in_bytes = 1.5;
		},
	],
	[
		"oversized archive",
		(f) => {
			f.artifact.size_in_bytes = limit + 1;
		},
	],
	[
		"expired artifact flag",
		(f) => {
			f.artifact.expired = true;
		},
	],
	[
		"expired timestamp",
		(f) => {
			f.artifact.expires_at = "2026-12-25T10:00:00Z";
		},
	],
	[
		"expiry equal to clock",
		(f) => {
			f.artifact.expires_at = "2026-12-26T10:00:00Z";
		},
	],
	[
		"noncanonical expiry offset",
		(f) => {
			f.artifact.expires_at = "2027-01-25T10:00:00+00:00";
		},
	],
	[
		"invalid calendar expiry",
		(f) => {
			f.artifact.expires_at = "2027-02-31T10:00:00Z";
		},
	],
	[
		"invalid clock",
		(f) => {
			f.expected.nowMs = Number.NaN;
		},
	],
] satisfies [string, (f: Fixture) => void][])
	rejects(label, mutate);

test("rejects tag object substitutions and unexpected annotations", () => {
	const direct = fixture();
	assert.throws(() => validate(direct, direct.annotated));
	for (const tag of [
		{ ...direct.annotated, sha: "f".repeat(40) },
		{ ...direct.annotated, tag: "other" },
		{ ...direct.annotated, object: { type: "tag", sha: commit } },
		{ ...direct.annotated, object: { type: "commit", sha: "f".repeat(40) } },
	]) {
		const f = fixture();
		f.ref.object = { type: "tag", sha: tagSha };
		assert.throws(() => validate(f, tag));
	}
});
test("rejects changed bytes even when version still matches, or wrong version in an independently resolved blob", () => {
	const f = fixture();
	assert.throws(() =>
		validate(f, undefined, Buffer.from('{"version":"0.29.0"}')),
	);
	const wrong = Buffer.from('{"version":"0.30.0"}');
	f.expected.versionBlobSha = createHash("sha1")
		.update(`blob ${wrong.length}\0`)
		.update(wrong)
		.digest("hex");
	assert.throws(() => validate(f, undefined, wrong));
});

test("rejects sparse or incomplete job and artifact lists", () => {
	const jobs = fixture();
	jobs.jobs.jobs.length++;
	jobs.jobs.total_count++;
	assert.throws(() => validate(jobs));
	const artifacts = fixture();
	artifacts.artifacts.artifacts.length++;
	artifacts.artifacts.total_count++;
	assert.throws(() => validate(artifacts));
});

const absent = {
	status: 404,
	repositoryFullName: repository.full_name,
	ref: tagRef,
};
function preTag(
	f: Fixture,
	observation: unknown = absent,
	contents: Uint8Array = blob,
) {
	return validatePreTagReleasePublication(
		f.expected,
		f.run,
		f.jobs,
		f.artifacts,
		observation,
		contents,
		f.receipt,
	);
}

test("pre-tag validates an approved first-attempt build only with exact authoritative tag absence", () => {
	assert.deepEqual(preTag(fixture()), result);
});
test("the existing tagged path cannot accept the pre-tag absence observation", () => {
	const f = fixture();
	assert.throws(() =>
		validateReleasePublication(
			f.expected,
			f.run,
			f.jobs,
			f.artifacts,
			absent,
			undefined,
			blob,
			f.receipt,
		),
	);
});
test("pre-tag rejects present, ambiguous, wrong-repository and wrong-ref observations", () => {
	for (const observation of [
		null,
		{},
		false,
		404,
		fixture().ref,
		{ ...absent, status: 200 },
		{ ...absent, status: 403 },
		{ ...absent, status: 500 },
		{ ...absent, status: "404" },
		{ ...absent, repositoryFullName: "other/repo" },
		{ ...absent, ref: `${tagRef}-other` },
		{ ...absent, object: fixture().ref.object },
	]) {
		assert.throws(() => preTag(fixture(), observation));
	}
	assert.throws(() =>
		validatePreTagReleasePublication(
			fixture().expected,
			fixture().run,
			fixture().jobs,
			fixture().artifacts,
			undefined,
			blob,
			fixture().receipt,
		),
	);
});
test("pre-tag does not accept a generic rerun, completed run or mismatched retained artifact", () => {
	for (const mutate of [
		(f: Fixture) => {
			f.expected.runAttempt = f.run.run_attempt = 2;
		},
		(f: Fixture) => {
			f.run.status = "completed";
			Object.assign(f.run, { conclusion: "failure" });
		},
		(f: Fixture) => {
			f.run.repository.id++;
		},
		(f: Fixture) => {
			f.builder.conclusion = "failure";
		},
		(f: Fixture) => {
			f.artifact.id++;
		},
		(f: Fixture) => {
			f.artifact.digest = `sha256:${"f".repeat(64)}`;
		},
		(f: Fixture) => {
			f.artifact.workflow_run.head_sha = "f".repeat(40);
		},
		(f: Fixture) => {
			f.artifact.expired = true;
		},
		(f: Fixture) => {
			f.artifact.expires_at = "2026-12-26T10:00:00Z";
		},
	]) {
		const f = fixture();
		mutate(f);
		assert.throws(() => preTag(f));
	}
	assert.throws(() =>
		preTag(fixture(), absent, Buffer.from('{"version":"0.30.0"}')),
	);
});

function childFixture(sport: "basketball" | "handball") {
	const f = fixture();
	const contents = Buffer.from("0.29.0\n");
	f.expected.sport = sport;
	f.expected.workflowPath =
		f.run.path = `.github/workflows/release-${sport}.yml`;
	f.builder.name = `Check and build ${sport}`;
	f.receipt.workflowRef = `${repository.full_name}/${f.expected.workflowPath}@refs/heads/main`;
	f.expected.versionBlobPath = `src/sports/${sport}/version.txt`;
	f.expected.versionBlobSha = createHash("sha1")
		.update(`blob ${contents.length}\0`)
		.update(contents)
		.digest("hex");
	f.artifact.name = `release-bundle-${sport}-${commit}`;
	f.ref.ref = `refs/tags/matchplanner-${sport}-v0.29.0`;
	f.annotated.tag = `matchplanner-${sport}-v0.29.0`;
	return { f, contents, absence: { ...absent, ref: f.ref.ref } };
}

for (const sport of ["basketball", "handball"] as const) {
	test(`${sport} independently selects its exact builder, artifact, version and tag`, () => {
		const { f, contents, absence } = childFixture(sport);
		assert.deepEqual(validate(f, undefined, contents), { ...result, sport });
		assert.deepEqual(preTag(f, absence, contents), { ...result, sport });
		f.ref.object = { type: "tag", sha: tagSha };
		assert.deepEqual(validate(f, f.annotated, contents), { ...result, sport });
	});
	test(`${sport} rejects mismatched release scope`, () => {
		for (const mutate of [
			(f: Fixture) => {
				f.expected.workflowPath = f.run.path = path;
			},
			(f: Fixture) => {
				f.builder.name = "Check and build";
			},
			(f: Fixture) => {
				f.expected.versionBlobPath = "package.json";
			},
			(f: Fixture) => {
				f.artifact.name = archive;
			},
			(f: Fixture) => {
				f.ref.ref = tagRef;
			},
			(f: Fixture) => {
				f.run.run_attempt++;
			},
			(f: Fixture) => {
				f.artifact.workflow_run.id++;
			},
			(f: Fixture) => {
				f.run.head_sha = "f".repeat(40);
			},
			(f: Fixture) => {
				f.artifact.digest = `sha256:${"f".repeat(64)}`;
			},
		]) {
			const { f, contents } = childFixture(sport);
			mutate(f);
			assert.throws(() => validate(f, undefined, contents));
		}
		const { f, contents } = childFixture(sport);
		assert.throws(() => preTag(f, absent, contents));
		f.expected.version = "0.30.0";
		assert.throws(() => validate(f, undefined, contents));
	});
}

test("native receipt requires exactly ten canonical own string fields", () => {
	const f = fixture();
	const receipt = f.receipt;
	function withReceipt(value: unknown) {
		return validateReleasePublication(
			f.expected,
			f.run,
			f.jobs,
			f.artifacts,
			f.ref,
			undefined,
			blob,
			value,
		);
	}
	for (const key of Object.keys(receipt)) {
		const { [key as keyof typeof receipt]: _, ...missing } = receipt;
		assert.throws(() => withReceipt(missing), key);
	}
	for (const value of [
		undefined,
		null,
		[],
		{},
		{ ...receipt, checkout: commit },
		{ ...receipt, [Symbol("extra")]: 1 },
		{ ...receipt, checkRun: Number(checkRun) },
		{ ...receipt, checkRun: "0" },
		{ ...receipt, checkRun: "-1" },
		{ ...receipt, checkRun: "0399444566" },
		{ ...receipt, checkRun: "9007199254740992" },
		{ ...receipt, artifactId: `${receipt.artifactId}\n` },
		{ ...receipt, runId: "5e10" },
		{ ...receipt, attempt: 1 },
		{ ...receipt, manifestDigest: manifestDigest.toUpperCase() },
		{ ...receipt, manifestDigest: `${manifestDigest}\n` },
		{ ...receipt, artifactDigest: `sha256:${digest}` },
	])
		assert.throws(() => withReceipt(value));
});

for (const [label, mutate] of [
	[
		"receipt commit mismatch",
		(f) => {
			f.receipt.commit = "f".repeat(40);
		},
	],
	[
		"receipt tree mismatch",
		(f) => {
			f.receipt.tree = "f".repeat(40);
		},
	],
	[
		"invalid expected tree",
		(f) => {
			f.expected.tree = "unknown";
		},
	],
	[
		"receipt run mismatch",
		(f) => {
			f.receipt.runId = "52000703738";
		},
	],
	[
		"receipt attempt mismatch",
		(f) => {
			f.receipt.attempt = "2";
		},
	],
	[
		"receipt workflow SHA mismatch",
		(f) => {
			f.receipt.workflowSha = "f".repeat(40);
		},
	],
	[
		"invalid expected runtime SHA",
		(f) => {
			f.expected.runtimeCommit = "unknown";
		},
	],
	[
		"rehearsal workflow ref",
		(f) => {
			f.receipt.workflowRef = `${repository.full_name}/.github/workflows/release-evidence-rehearsal.yml@refs/heads/rehearsal`;
		},
	],
	[
		"receipt artifact ID mismatch",
		(f) => {
			f.receipt.artifactId = "17912518577";
		},
	],
	[
		"receipt artifact digest mismatch",
		(f) => {
			f.receipt.artifactDigest = "f".repeat(64);
		},
	],
	[
		"different producer check ID",
		(f) => {
			f.receipt.checkRun = "399444567";
		},
	],
	[
		"wrong builder attempt",
		(f) => {
			f.builder.run_attempt = 2;
		},
	],
	[
		"legacy builder without attempt",
		(f) => {
			Reflect.deleteProperty(f.builder, "run_attempt");
		},
	],
	[
		"legacy builder without check URL",
		(f) => {
			Reflect.deleteProperty(f.builder, "check_run_url");
		},
	],
	[
		"noncanonical check URL",
		(f) => {
			f.builder.check_run_url += "?ignored=1";
		},
	],
	[
		"unrelated check URL",
		(f) => {
			f.builder.check_run_url = `https://api.github.com/repos/other/repo/check-runs/${checkRun}`;
		},
	],
	[
		"duplicate check-run association",
		(f) => {
			const other = f.jobs.jobs[1];
			assert.ok(other);
			other.check_run_url = f.builder.check_run_url;
		},
	],
] satisfies [string, (f: Fixture) => void][])
	rejects(label, mutate);
