import { createHash } from "node:crypto";
import {
	DIGEST,
	exact,
	MAX_ARCHIVE_BYTES,
	positiveInteger,
	record,
	SHA,
} from "./github-publication-metadata.ts";
import { selectSportBuildMetadata } from "./sport-build-metadata.ts";
import { stableVersion } from "./versions.ts";

const RELEASE_METADATA = {
	football: {
		workflow: ".github/workflows/release.yml",
		builder: "Check and build",
		tagPrefix: "matchplanner-v",
	},
	basketball: {
		workflow: ".github/workflows/release-basketball.yml",
		builder: "Check and build basketball",
		tagPrefix: "matchplanner-basketball-v",
	},
	handball: {
		workflow: ".github/workflows/release-handball.yml",
		builder: "Check and build handball",
		tagPrefix: "matchplanner-handball-v",
	},
} as const;

export function selectSportReleaseMetadata(requested: string) {
	const build = selectSportBuildMetadata(requested);
	return { ...build, ...RELEASE_METADATA[build.sport] };
}
const MAX_RECORDS = 100;
export const MAX_VERSION_BLOB_BYTES = 64 * 1024;
const HEX_DIGEST = /^[a-f0-9]{64}$/;
const UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** A future trusted caller supplies these independently of the artifact and
 * provider response, including the approved commit's selected version file
 * Git blob identity and direct upload-step outputs. */
export interface ReleasePublicationExpectation {
	repositoryId: number;
	repositoryFullName: string;
	workflowId: number;
	workflowPath: string;
	runId: number;
	runAttempt: number;
	sport: string;
	version: string;
	commit: string;
	tree: string;
	runtimeCommit: string;
	versionBlobPath: string;
	versionBlobSha: string;
	artifactId: number;
	artifactDigest: string;
	nowMs: number;
}

function completeList(value: unknown, key: "jobs" | "artifacts") {
	const list = record(value);
	const values = list[key];
	if (
		!Array.isArray(values) ||
		values.length > MAX_RECORDS ||
		list.total_count !== values.length
	)
		throw new Error("Incomplete or oversized release metadata list");
	const ids = new Set<number>();
	return Array.from(values, (value: unknown) => {
		const entry = record(value);
		if (!positiveInteger(entry.id) || ids.has(entry.id))
			throw new Error("Invalid or duplicated release metadata ID");
		ids.add(entry.id);
		return entry;
	});
}

type RepositoryExpectation = Pick<
	ReleasePublicationExpectation,
	"repositoryId" | "repositoryFullName"
>;

export function validReleaseRepository(expected: RepositoryExpectation) {
	return (
		positiveInteger(expected.repositoryId) &&
		exact(
			/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/,
			expected.repositoryFullName,
		) &&
		!expected.repositoryFullName.endsWith(".")
	);
}

export function matchingRepository(
	value: unknown,
	expected: RepositoryExpectation,
) {
	const repository = record(value);
	return (
		repository.id === expected.repositoryId &&
		repository.full_name === expected.repositoryFullName
	);
}

type VersionExpectation = Pick<
	ReleasePublicationExpectation,
	"sport" | "version" | "versionBlobPath" | "versionBlobSha"
>;

export function validateVersionIdentity(expected: VersionExpectation) {
	const profile = selectSportReleaseMetadata(expected.sport);
	if (
		!exact(SHA, expected.versionBlobSha) ||
		expected.versionBlobPath !== profile.versionFile ||
		typeof expected.version !== "string" ||
		expected.version.includes("+") ||
		!stableVersion(expected.version)
	)
		throw new Error("Expected explicit approved version identity");
	return profile;
}

export function validateVersionBlob(
	expected: VersionExpectation,
	contents: Uint8Array,
) {
	const profile = validateVersionIdentity(expected);
	if (
		!(contents instanceof Uint8Array) ||
		contents.length === 0 ||
		contents.length > MAX_VERSION_BLOB_BYTES
	)
		throw new Error("Expected bounded approved version blob bytes");
	// Git's existing SHA-1 object identity, not a new security digest or proof
	// of commit membership. The caller must independently resolve commit:path.
	const sha = createHash("sha1")
		.update(`blob ${contents.length}\0`)
		.update(contents)
		.digest("hex");
	if (sha !== expected.versionBlobSha)
		throw new Error("Approved version blob identity mismatch");
	const text = new TextDecoder("utf-8", {
		fatal: true,
		ignoreBOM: true,
	}).decode(contents);
	const version =
		profile.versionFormat === "json"
			? record(JSON.parse(text)).version
			: text.endsWith("\n")
				? text.slice(0, -1)
				: text;
	if (version !== expected.version)
		throw new Error("Approved version mismatch");
}

function releaseTagName(expected: ReleasePublicationExpectation): string {
	return `${selectSportReleaseMetadata(expected.sport).tagPrefix}${expected.version}`;
}

function validateTag(
	expected: ReleasePublicationExpectation,
	tagRefValue: unknown,
	tagValue: unknown,
) {
	const ref = record(tagRefValue);
	const tagName = releaseTagName(expected);
	const object = record(ref.object);
	if (ref.ref !== `refs/tags/${tagName}` || !exact(SHA, object.sha))
		throw new Error("Release tag reference mismatch");
	if (object.type === "tag") {
		const tag = record(tagValue);
		const target = record(tag.object);
		if (
			tag.sha === object.sha &&
			tag.tag === tagName &&
			target.type === "commit" &&
			target.sha === expected.commit
		)
			return;
	} else if (
		object.type === "commit" &&
		object.sha === expected.commit &&
		tagValue === undefined
	) {
		return;
	}
	throw new Error("Release tag target mismatch");
}

function unexpired(value: unknown, nowMs: number) {
	if (!exact(UTC_SECONDS, value)) return false;
	const ms = Date.parse(value);
	return (
		Number.isFinite(ms) &&
		new Date(ms).toISOString() === value.replace("Z", ".000Z") &&
		ms > nowMs
	);
}

function nativeId(value: unknown): number {
	if (!exact(/^[1-9][0-9]*$/, value))
		throw new Error("Noncanonical native release receipt ID");
	const id = Number(value);
	if (!positiveInteger(id))
		throw new Error("Noncanonical native release receipt ID");
	return id;
}

function bindNativeReceipt(
	expected: ReleasePublicationExpectation,
	value: unknown,
	workflow: string,
) {
	const receipt = record(value);
	const fields = [
		"commit",
		"tree",
		"checkRun",
		"manifestDigest",
		"artifactId",
		"artifactDigest",
		"runId",
		"attempt",
		"workflowSha",
		"workflowRef",
	];
	if (
		Reflect.ownKeys(receipt).length !== fields.length ||
		!fields.every((field) => Object.hasOwn(receipt, field)) ||
		receipt.commit !== expected.commit ||
		receipt.tree !== expected.tree ||
		receipt.workflowSha !== expected.runtimeCommit ||
		receipt.workflowRef !==
			`${expected.repositoryFullName}/${workflow}@refs/heads/main` ||
		receipt.attempt !== "1" ||
		!exact(HEX_DIGEST, receipt.manifestDigest) ||
		receipt.artifactDigest !== expected.artifactDigest ||
		nativeId(receipt.runId) !== expected.runId ||
		nativeId(receipt.artifactId) !== expected.artifactId
	)
		throw new Error("Native release receipt identity mismatch");
	return {
		checkUrl: `https://api.github.com/repos/${expected.repositoryFullName}/check-runs/${nativeId(receipt.checkRun)}`,
		manifestDigest: receipt.manifestDigest,
	};
}

function validateReleaseArtifactMetadata(
	expected: ReleasePublicationExpectation,
	runValue: unknown,
	jobsValue: unknown,
	artifactsValue: unknown,
	versionBlobContents: Uint8Array,
	receiptValue: unknown,
) {
	const profile = selectSportReleaseMetadata(expected.sport);
	const slug = expected.repositoryFullName.split("/")[1];
	if (
		!validReleaseRepository(expected) ||
		!slug ||
		!positiveInteger(expected.workflowId) ||
		// GitHub documents the @main form; the caller must select one exact
		// reviewed spelling, never normalize or accept an arbitrary suffix.
		(expected.workflowPath !== profile.workflow &&
			expected.workflowPath !== `${profile.workflow}@main`) ||
		!positiveInteger(expected.runId) ||
		expected.runAttempt !== 1 ||
		!exact(SHA, expected.commit) ||
		!exact(SHA, expected.tree) ||
		!exact(SHA, expected.runtimeCommit) ||
		!positiveInteger(expected.artifactId) ||
		!exact(HEX_DIGEST, expected.artifactDigest) ||
		!Number.isSafeInteger(expected.nowMs) ||
		expected.nowMs < 0 ||
		expected.nowMs > 8_640_000_000_000_000
	)
		throw new Error("Expected explicit approved sport release identity");
	const receipt = bindNativeReceipt(expected, receiptValue, profile.workflow);
	const run = record(runValue);
	if (
		run.id !== expected.runId ||
		run.run_attempt !== expected.runAttempt ||
		run.workflow_id !== expected.workflowId ||
		run.path !== expected.workflowPath ||
		run.event !== "push" ||
		run.head_branch !== "main" ||
		run.head_sha !== expected.commit ||
		run.status !== "in_progress" ||
		run.conclusion !== null ||
		!matchingRepository(run.repository, expected) ||
		!matchingRepository(run.head_repository, expected)
	)
		throw new Error("Release run identity mismatch");

	const jobs = completeList(jobsValue, "jobs");
	const builders = jobs.filter((job) => job.name === profile.builder);
	const build = builders[0];
	if (
		builders.length !== 1 ||
		!build ||
		build.run_id !== expected.runId ||
		build.run_attempt !== expected.runAttempt ||
		build.check_run_url !== receipt.checkUrl ||
		jobs.filter((job) => job.check_run_url === receipt.checkUrl).length !== 1 ||
		build.head_sha !== expected.commit ||
		build.head_branch !== "main" ||
		build.status !== "completed" ||
		build.conclusion !== "success"
	)
		throw new Error("Missing or unsuccessful exact release builder");

	validateVersionBlob(expected, versionBlobContents);

	const artifacts = completeList(artifactsValue, "artifacts");
	const selected = artifacts.filter(
		(artifact) =>
			artifact.name === `release-bundle-${profile.sport}-${expected.commit}`,
	);
	const artifact = selected[0];
	if (selected.length !== 1 || !artifact)
		throw new Error("Missing or ambiguous selected release artifact");
	const { id, size_in_bytes, digest, expired, expires_at } = artifact;
	if (
		id !== expected.artifactId ||
		!positiveInteger(size_in_bytes) ||
		size_in_bytes > MAX_ARCHIVE_BYTES ||
		!exact(DIGEST, digest) ||
		digest !== `sha256:${expected.artifactDigest}` ||
		expired !== false ||
		!unexpired(expires_at, expected.nowMs)
	)
		throw new Error("Invalid selected release artifact metadata");
	const source = record(artifact.workflow_run);
	if (
		source.id !== expected.runId ||
		source.repository_id !== expected.repositoryId ||
		source.head_repository_id !== expected.repositoryId ||
		source.head_branch !== "main" ||
		source.head_sha !== expected.commit
	)
		throw new Error("Release artifact source mismatch");
	return {
		sport: profile.sport,
		version: expected.version,
		commit: expected.commit,
		repository: slug,
		artifactId: expected.artifactId,
		archiveSize: size_in_bytes,
		archiveSha256: expected.artifactDigest,
		manifestDigest: receipt.manifestDigest,
	};
}

/** Validate an approved sport bundle in the first, still-running release
 * workflow. The caller must obtain the exact same-run GET, attempts/1/jobs and
 * complete artifact list, plus the same-run native producer output. Tag/blob
 * identity is not authorization. Before staging, download by returned ID, verify
 * raw bytes and recomputed manifest against the returned digest and recheck
 * run/artifact/tag. */
export function validateReleasePublication(
	expected: ReleasePublicationExpectation,
	runValue: unknown,
	jobsValue: unknown,
	artifactsValue: unknown,
	tagRefValue: unknown,
	tagValue: unknown,
	versionBlobContents: Uint8Array,
	receiptValue: unknown,
) {
	const artifact = validateReleaseArtifactMetadata(
		expected,
		runValue,
		jobsValue,
		artifactsValue,
		versionBlobContents,
		receiptValue,
	);
	validateTag(expected, tagRefValue, tagValue);
	return artifact;
}

/** Pre-tag staging only: absence must be an explicit, independently obtained
 * HTTP 404 from the exact tag-ref lookup after verifying authenticated access
 * to that repository, not an omitted value, failed request, or listing. The
 * same first-attempt provenance checks apply.
 * The caller must verify raw bytes and prior saved state, recheck provider
 * identity and tag absence, then atomically save the pending snapshot before
 * creating the tag. This result never authorizes tagging or deployment. */
export function validatePreTagReleasePublication(
	expected: ReleasePublicationExpectation,
	runValue: unknown,
	jobsValue: unknown,
	artifactsValue: unknown,
	tagAbsenceValue: unknown,
	versionBlobContents: Uint8Array,
	receiptValue: unknown,
) {
	const artifact = validateReleaseArtifactMetadata(
		expected,
		runValue,
		jobsValue,
		artifactsValue,
		versionBlobContents,
		receiptValue,
	);
	const absence = record(tagAbsenceValue);
	if (
		Reflect.ownKeys(absence).length !== 3 ||
		!Object.hasOwn(absence, "status") ||
		!Object.hasOwn(absence, "repositoryFullName") ||
		!Object.hasOwn(absence, "ref") ||
		absence.status !== 404 ||
		absence.repositoryFullName !== expected.repositoryFullName ||
		absence.ref !== `refs/tags/${releaseTagName(expected)}`
	)
		throw new Error("Expected explicit absence of the approved release tag");
	return artifact;
}
