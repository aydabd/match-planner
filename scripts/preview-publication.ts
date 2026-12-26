import { stableVersion } from "./versions.ts";

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
export const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
export const V2_WORKFLOW = ".github/workflows/preview-build-v2.yml";
const SPORTS = ["football", "basketball", "handball"] as const;
type Sport = (typeof SPORTS)[number];

export interface PreviewPublicationExpectation {
	repositoryId: number;
	repositoryFullName: string;
	defaultBranch: string;
	workflowId: number;
	workflowPath: string;
	runId: number;
	runAttempt: number;
	headSha: string;
	baseSha: string;
}

interface VerifiedArtifact {
	id: number;
	name: string;
	sizeInBytes: number;
	digest: string;
	version: string;
	basePath: string;
}

function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

function positiveInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function record(value: unknown): Record<string, unknown> {
	if (
		!value ||
		typeof value !== "object" ||
		Object.getPrototypeOf(value) !== Object.prototype
	) {
		throw new Error("Expected a publication metadata object");
	}
	return value as Record<string, unknown>;
}

function ref(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && !/[\p{Cc}\s]/u.test(value)
	);
}

function requireMatchingRepository(
	value: unknown,
	expected: PreviewPublicationExpectation,
	fullName: boolean,
): void {
	const repository = record(value);
	if (
		repository.id !== expected.repositoryId ||
		(fullName && repository.full_name !== expected.repositoryFullName)
	) {
		throw new Error("Repository identity mismatch");
	}
}

function requireMatchingRef(
	value: unknown,
	expected: PreviewPublicationExpectation,
	branch: string,
	sha: string,
	fullName: boolean,
): void {
	const reference = record(value);
	if (reference.ref !== branch || reference.sha !== sha)
		throw new Error("PR reference mismatch");
	requireMatchingRepository(reference.repo, expected, fullName);
}

/** Validate the current source identity; the run association is not immutable history. */
export function validatePreviewSource(
	expected: PreviewPublicationExpectation,
	runValue: unknown,
	pullRequestValue: unknown,
) {
	const slug = expected.repositoryFullName.split("/")[1];
	if (
		!positiveInteger(expected.repositoryId) ||
		!positiveInteger(expected.workflowId) ||
		!positiveInteger(expected.runId) ||
		// Artifact metadata identifies the source run, not its individual attempt.
		expected.runAttempt !== 1 ||
		!exact(
			/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/,
			expected.repositoryFullName,
		) ||
		!slug ||
		slug.endsWith(".") ||
		!ref(expected.defaultBranch) ||
		expected.workflowPath !== V2_WORKFLOW ||
		!exact(SHA, expected.headSha) ||
		!exact(SHA, expected.baseSha)
	)
		throw new Error("Expected an explicit V2 publication identity");

	const run = record(runValue);
	if (
		run.id !== expected.runId ||
		run.run_attempt !== expected.runAttempt ||
		run.workflow_id !== expected.workflowId ||
		run.path !== expected.workflowPath ||
		run.event !== "pull_request" ||
		run.status !== "completed" ||
		run.conclusion !== "success" ||
		run.head_sha !== expected.headSha ||
		!ref(run.head_branch) ||
		run.head_branch.startsWith("future/")
	)
		throw new Error("Workflow run identity mismatch");
	requireMatchingRepository(run.repository, expected, true);
	requireMatchingRepository(run.head_repository, expected, true);

	const pr = record(pullRequestValue);
	if (
		pr.state !== "open" ||
		!positiveInteger(pr.id) ||
		!positiveInteger(pr.number)
	)
		throw new Error("No current open pull request");
	requireMatchingRef(
		pr.base,
		expected,
		expected.defaultBranch,
		expected.baseSha,
		true,
	);
	requireMatchingRef(
		pr.head,
		expected,
		run.head_branch,
		expected.headSha,
		true,
	);
	// The REST run association is mutable, so accept only one current exact association.
	if (!Array.isArray(run.pull_requests) || run.pull_requests.length !== 1)
		throw new Error("Missing or ambiguous current pull request association");
	const association = record(run.pull_requests[0]);
	if (association.id !== pr.id || association.number !== pr.number)
		throw new Error("Pull request association mismatch");
	requireMatchingRef(
		association.base,
		expected,
		expected.defaultBranch,
		expected.baseSha,
		false,
	);
	requireMatchingRef(
		association.head,
		expected,
		run.head_branch,
		expected.headSha,
		false,
	);

	return { number: pr.number, headBranch: run.head_branch, slug };
}

/** Validate API metadata only; the caller must compute the plan from the independently
 * fetched exact base/head Git objects, verify downloaded bytes, and recheck the
 * current PR and run attempt immediately before any publication. */
export function validatePreviewPublication(
	expected: PreviewPublicationExpectation,
	runValue: unknown,
	pullRequestValue: unknown,
	planValue: unknown,
	artifactsValue: unknown,
) {
	const { number, headBranch, slug } = validatePreviewSource(
		expected,
		runValue,
		pullRequestValue,
	);

	const plan = record(planValue);
	if (
		!exact(SHA, plan.common) ||
		plan.base !== expected.baseSha ||
		plan.commit !== expected.headSha ||
		plan.repository !== slug ||
		plan.pr !== String(number)
	) {
		throw new Error("Preview plan identity mismatch");
	}
	const selections = new Map<
		string,
		{ sport: Sport; version: string; basePath: string }
	>();
	for (const sport of SPORTS) {
		const selection = record(plan[sport]);
		if (selection.affected === false && selection.reason === "unaffected")
			continue;
		const basePath = `/${slug}/pulls/${number}/commits/sha-${expected.headSha}/${sport}/`;
		if (
			selection.affected !== true ||
			(selection.reason !== "owned-path" &&
				selection.reason !== "shared-or-unknown-path") ||
			typeof selection.version !== "string" ||
			selection.version.includes("+") ||
			!stableVersion(selection.version) ||
			selection.basePath !== basePath
		)
			throw new Error("Invalid preview plan selection");
		selections.set(`preview-v2-${number}-${expected.headSha}-${sport}`, {
			sport,
			version: selection.version,
			basePath,
		});
	}

	const artifactList = record(artifactsValue);
	if (
		!Array.isArray(artifactList.artifacts) ||
		artifactList.total_count !== selections.size ||
		artifactList.artifacts.length !== selections.size
	) {
		throw new Error("Artifact set does not match preview plan");
	}
	const verified: Record<Sport, VerifiedArtifact | null> = {
		football: null,
		basketball: null,
		handball: null,
	};
	const ids = new Set<number>();
	for (const value of artifactList.artifacts) {
		const artifact = record(value);
		const { id, name, size_in_bytes, digest, expired } = artifact;
		const selection =
			typeof name === "string" ? selections.get(name) : undefined;
		if (
			!selection ||
			typeof name !== "string" ||
			verified[selection.sport] ||
			!positiveInteger(id) ||
			ids.has(id) ||
			!positiveInteger(size_in_bytes) ||
			size_in_bytes > MAX_ARCHIVE_BYTES ||
			!exact(DIGEST, digest) ||
			expired !== false
		)
			throw new Error("Invalid or unexpected preview artifact");
		const source = record(artifact.workflow_run);
		if (
			source.id !== expected.runId ||
			source.repository_id !== expected.repositoryId ||
			source.head_repository_id !== expected.repositoryId ||
			source.head_branch !== headBranch ||
			source.head_sha !== expected.headSha
		)
			throw new Error("Preview artifact provenance mismatch");
		ids.add(id);
		verified[selection.sport] = {
			id,
			name,
			sizeInBytes: size_in_bytes,
			digest,
			version: selection.version,
			basePath: selection.basePath,
		};
	}
	return {
		pr: number,
		baseSha: expected.baseSha,
		headSha: expected.headSha,
		...verified,
	};
}
