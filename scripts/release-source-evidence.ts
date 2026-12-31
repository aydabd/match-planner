import {
	exact,
	positiveInteger,
	record,
	SHA,
} from "./github-publication-metadata.ts";
import {
	matchingRepository,
	type ReleasePublicationExpectation,
	validateVersionBlob,
	validateVersionIdentity,
	validReleaseRepository,
} from "./release-publication.ts";

interface RequiredCheck {
	name: string;
	appId: number;
	checkout: boolean;
}

export interface ReleaseSourceObservationExpectation
	extends Pick<
		ReleasePublicationExpectation,
		| "repositoryId"
		| "repositoryFullName"
		| "sport"
		| "version"
		| "commit"
		| "workflowPath"
		| "versionBlobPath"
		| "versionBlobSha"
	> {
	tree: string;
	pullId: number;
	pullNumber: number;
	pullHead: string;
	testedCommit: string;
	workflowBlobSha: string;
	runtimeCommit: string;
	runtimeTree: string;
	pagesParent: string;
}

export interface ReleaseSourceExpectation
	extends ReleaseSourceObservationExpectation {
	requiredChecks: readonly RequiredCheck[];
}

export function verifyBlob(
	value: unknown,
	commit: string,
	path: string,
	sha: string,
) {
	const blob = record(value);
	if (
		blob.commit !== commit ||
		blob.path !== path ||
		blob.type !== "blob" ||
		blob.mode !== "100644" ||
		blob.sha !== sha
	)
		throw new Error("Release source blob membership mismatch");
}

function verifyRequiredChecks(
	expected: ReleaseSourceExpectation,
	value: unknown,
) {
	const policy = expected.requiredChecks;
	if (
		!Array.isArray(policy) ||
		!policy.length ||
		policy.length > 100 ||
		!policy.some((check) => check.checkout === true)
	)
		throw new Error(
			"Expected explicit required check policy including source verification",
		);
	const required = new Map<string, RequiredCheck>();
	for (const check of policy) {
		if (
			typeof check.name !== "string" ||
			check.name.length === 0 ||
			!positiveInteger(check.appId) ||
			typeof check.checkout !== "boolean" ||
			required.has(check.name)
		)
			throw new Error("Invalid or duplicated required check policy");
		required.set(check.name, check);
	}

	const list = record(value);
	if (
		!Array.isArray(list.entries) ||
		list.totalCount !== policy.length ||
		list.entries.length !== policy.length
	)
		throw new Error("Incomplete required check evidence");
	const ids = new Set<number>();
	for (const raw of list.entries as unknown[]) {
		const check = record(raw);
		const rule =
			typeof check.name === "string" ? required.get(check.name) : undefined;
		if (
			!rule ||
			!positiveInteger(check.id) ||
			ids.has(check.id) ||
			check.appId !== rule.appId ||
			check.pullHead !== expected.pullHead ||
			(check.headSha !== expected.pullHead &&
				check.headSha !== expected.testedCommit) ||
			check.status !== "completed" ||
			check.conclusion !== "success"
		)
			throw new Error("Missing, ambiguous or unsuccessful required check");
		ids.add(check.id);
		required.delete(rule.name);
		if (rule.checkout) {
			const checkout = record(check.checkout);
			if (
				checkout.commit !== expected.testedCommit ||
				checkout.tree !== expected.tree
			)
				throw new Error("Required check tested a different source tree");
		} else if (check.checkout !== null) {
			throw new Error("Unexpected checkout evidence for non-source check");
		}
	}
}

export function validateReleaseSourceExpectation(
	expected: ReleaseSourceObservationExpectation,
) {
	const profile = validateVersionIdentity(expected);
	if (
		!validReleaseRepository(expected) ||
		!positiveInteger(expected.pullId) ||
		!positiveInteger(expected.pullNumber) ||
		expected.workflowPath !== profile.workflow ||
		![
			expected.commit,
			expected.tree,
			expected.pullHead,
			expected.testedCommit,
			expected.workflowBlobSha,
			expected.runtimeCommit,
			expected.runtimeTree,
			expected.pagesParent,
		].every((sha) => exact(SHA, sha))
	)
		throw new Error("Expected explicit reviewed release source identity");
	return profile;
}

export function validateMergedReleasePull(
	expected: ReleaseSourceObservationExpectation,
	value: unknown,
) {
	const pull = record(value);
	const base = record(pull.base);
	const head = record(pull.head);
	if (
		pull.id !== expected.pullId ||
		pull.number !== expected.pullNumber ||
		pull.state !== "closed" ||
		pull.merged !== true ||
		pull.merge_commit_sha !== expected.commit ||
		base.ref !== "main" ||
		!matchingRepository(base.repo, expected) ||
		head.sha !== expected.pullHead ||
		!matchingRepository(head.repo, expected)
	)
		throw new Error("Merged release pull request mismatch");
	const repository = {
		id: expected.repositoryId,
		full_name: expected.repositoryFullName,
	};
	return {
		id: expected.pullId,
		number: expected.pullNumber,
		state: "closed",
		merged: true,
		merge_commit_sha: expected.commit,
		base: { ref: "main", repo: repository },
		head: { sha: expected.pullHead, repo: repository },
	};
}

/** Source observations are not authenticated checkout receipts or release authorization. */
export function validateReleaseSourceObservations(
	expected: ReleaseSourceObservationExpectation,
	evidenceValue: unknown,
	versionBlobContents: Uint8Array,
) {
	const profile = validateReleaseSourceExpectation(expected);
	const evidence = record(evidenceValue);
	validateMergedReleasePull(expected, evidence.pull);
	const source = record(evidence.source);
	const testedSource = record(evidence.testedSource);
	if (
		source.sha !== expected.commit ||
		source.tree !== expected.tree ||
		testedSource.sha !== expected.testedCommit ||
		testedSource.tree !== expected.tree ||
		evidence.pagesParent !== expected.pagesParent
	)
		throw new Error("Merged release source or expected parent mismatch");
	const runtime = record(evidence.runtime);
	if (
		runtime.commit !== expected.runtimeCommit ||
		runtime.tree !== expected.runtimeTree
	)
		throw new Error("Reviewed release runtime mismatch");
	verifyBlob(
		evidence.sourceWorkflow,
		expected.commit,
		expected.workflowPath,
		expected.workflowBlobSha,
	);
	verifyBlob(
		runtime.workflow,
		expected.runtimeCommit,
		expected.workflowPath,
		expected.workflowBlobSha,
	);
	verifyBlob(
		evidence.versionBlob,
		expected.commit,
		expected.versionBlobPath,
		expected.versionBlobSha,
	);
	validateVersionBlob(expected, versionBlobContents);
	return {
		sport: profile.sport,
		version: expected.version,
		commit: expected.commit,
		tree: expected.tree,
		pullNumber: expected.pullNumber,
		pagesParent: expected.pagesParent,
	};
}

/** Compare independently reviewed expectations with independently retrieved,
 * normalized evidence. This does not authenticate provider data, establish
 * Git object membership, or authorize release. The future trusted caller must
 * resolve immutable commit/tree/path identities, bind the required check
 * observations to the exact PR and actual tested checkouts, and establish
 * completeness from provider responses, not from caller-provided assertions.
 * A PR's head SHA or green status alone never proves the tested checkout. */
export function validateReleaseSourceEvidence(
	expected: ReleaseSourceExpectation,
	evidenceValue: unknown,
	versionBlobContents: Uint8Array,
) {
	const source = validateReleaseSourceObservations(
		expected,
		evidenceValue,
		versionBlobContents,
	);
	verifyRequiredChecks(expected, record(evidenceValue).checks);
	return source;
}
