import {
	DIGEST,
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
	pullBase: string;
	pullHead: string;
	workflowBlobSha: string;
	runtimeCommit: string;
	runtimeTree: string;
	pagesParent: string;
}

export interface ReleaseSourceExpectation
	extends ReleaseSourceObservationExpectation {
	pullCheckCommit: string;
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
	expected: Pick<
		ReleaseSourceExpectation,
		"requiredChecks" | "pullHead" | "pullCheckCommit"
	>,
	value: unknown,
) {
	const policy = expected.requiredChecks;
	if (!Array.isArray(policy) || !policy.length || policy.length > 100)
		throw new Error("Expected explicit required check policy");
	const required = new Map<string, RequiredCheck>();
	for (const check of policy) {
		if (
			typeof check.name !== "string" ||
			check.name.length === 0 ||
			!positiveInteger(check.appId) ||
			"checkout" in record(check) ||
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
				check.headSha !== expected.pullCheckCommit) ||
			"checkout" in check ||
			check.status !== "completed" ||
			check.conclusion !== "success"
		)
			throw new Error("Missing, ambiguous or unsuccessful required check");
		ids.add(check.id);
		required.delete(rule.name);
	}
}

export function validateReleaseSourceExpectation(
	expected: ReleaseSourceObservationExpectation,
) {
	const profile = validateVersionIdentity(expected);
	if (
		"testedCommit" in expected ||
		!validReleaseRepository(expected) ||
		!positiveInteger(expected.pullId) ||
		!positiveInteger(expected.pullNumber) ||
		expected.workflowPath !== profile.workflow ||
		expected.commit === expected.pullBase ||
		![
			expected.commit,
			expected.tree,
			expected.pullHead,
			expected.pullBase,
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
	if (
		source.sha !== expected.commit ||
		source.tree !== expected.tree ||
		!Array.isArray(source.parents) ||
		source.parents.length !== 1 ||
		source.parents[0] !== expected.pullBase ||
		"testedSource" in evidence ||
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
 * observations and associated check commit to the exact PR, and establish
 * applicable required policy, completeness, CodeQL, up-to-date branch and
 * resolved review threads independently from provider responses.
 * Required check metadata never proves the tested checkout. */
export function validateReleaseSourceEvidence(
	expected: ReleaseSourceExpectation,
	evidenceValue: unknown,
	versionBlobContents: Uint8Array,
	premergeExpected: unknown,
	premergeObserved: unknown,
) {
	if (
		!exact(SHA, expected.pullCheckCommit) ||
		expected.commit === expected.pullCheckCommit ||
		expected.commit === expected.pullHead
	)
		throw new Error(
			"Expected distinct explicit PR-associated check and merged commits",
		);
	const premerge = validatePremergeReleaseEvidence(
		premergeExpected,
		premergeObserved,
	);
	if (!IDENTITY_KEYS.every((key) => premerge[key] === expected[key]))
		throw new Error(
			"Premerge evidence does not match reviewed release source identity",
		);
	const source = validateReleaseSourceObservations(
		expected,
		evidenceValue,
		versionBlobContents,
	);
	verifyRequiredChecks(expected, record(evidenceValue).checks);
	return source;
}

const IDENTITY_KEYS = [
	"repositoryId",
	"repositoryFullName",
	"pullId",
	"pullNumber",
	"pullBase",
	"pullHead",
	"pullCheckCommit",
] as const;
const CHECK_KEYS = ["name", "appId"] as const;
const MAX_ENTRIES = 100;

function closed(value: unknown, keys: readonly string[]) {
	const item = record(value);
	if (
		Object.keys(item).length !== keys.length ||
		!keys.every((key) => Object.hasOwn(item, key))
	)
		throw new Error("Unexpected or incomplete premerge evidence record");
	return item;
}

function boundedText(value: unknown, max = 256): value is string {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= max &&
		value.trim() === value
	);
}

function entries(value: unknown, allowEmpty = false): unknown[] {
	if (
		!Array.isArray(value) ||
		value.length > MAX_ENTRIES ||
		(!allowEmpty && !value.length)
	)
		throw new Error("Expected bounded explicit evidence inventory");
	return value;
}

function countedEntries(value: unknown, allowEmpty = false) {
	const list = closed(value, ["totalCount", "entries"]);
	const rows = entries(list.entries, allowEmpty);
	if (list.totalCount !== rows.length)
		throw new Error("Incomplete evidence inventory");
	return rows;
}

function premergeIdentity(value: Record<string, unknown>) {
	const {
		repositoryId,
		repositoryFullName,
		pullId,
		pullNumber,
		pullBase,
		pullHead,
		pullCheckCommit,
	} = value;
	if (
		!positiveInteger(repositoryId) ||
		!boundedText(repositoryFullName) ||
		!validReleaseRepository({ repositoryId, repositoryFullName }) ||
		!positiveInteger(pullId) ||
		!positiveInteger(pullNumber) ||
		!exact(SHA, pullBase) ||
		!exact(SHA, pullHead) ||
		!exact(SHA, pullCheckCommit)
	)
		throw new Error("Expected exact premerge association");
	return {
		repositoryId,
		repositoryFullName,
		pullId,
		pullNumber,
		pullBase,
		pullHead,
		pullCheckCommit,
	};
}

type PremergeIdentity = ReturnType<typeof premergeIdentity>;

function matches(
	actual: Record<string, unknown>,
	expected: Record<string, unknown>,
) {
	return Object.entries(expected).every(
		([key, value]) => actual[key] === value,
	);
}

function checkPair(value: unknown): RequiredCheck {
	const { name, appId } = closed(value, CHECK_KEYS);
	if (!boundedText(name) || !positiveInteger(appId))
		throw new Error("Invalid explicit check identity");
	return { name, appId };
}

function checkPairs(value: unknown) {
	const pairs = new Map<string, RequiredCheck>();
	for (const raw of entries(value)) {
		const pair = checkPair(raw);
		if (pairs.has(pair.name))
			throw new Error("Duplicate explicit check identity");
		pairs.set(pair.name, pair);
	}
	return pairs;
}

function sameCheckPairs(
	expected: Map<string, RequiredCheck>,
	observed: Map<string, RequiredCheck>,
) {
	return (
		expected.size === observed.size &&
		[...expected].every(
			([name, pair]) => observed.get(name)?.appId === pair.appId,
		)
	);
}

function policyInventory(values: unknown, identity: PremergeIdentity) {
	const inventory = new Map<string, Record<string, unknown>>();
	for (const raw of entries(values)) {
		const source = closed(raw, [
			"scope",
			"scopeId",
			"sourceId",
			"sourceRevision",
			"conditionDigest",
			"repositoryId",
			"repositoryFullName",
			"ref",
			"active",
			"applies",
			"applicabilityReason",
		]);
		if (
			(source.scope !== "repository" && source.scope !== "organization") ||
			!positiveInteger(source.scopeId) ||
			(source.scope === "repository" &&
				source.scopeId !== identity.repositoryId) ||
			!boundedText(source.sourceId, 128) ||
			!exact(DIGEST, source.sourceRevision) ||
			!exact(DIGEST, source.conditionDigest) ||
			source.repositoryId !== identity.repositoryId ||
			source.repositoryFullName !== identity.repositoryFullName ||
			source.ref !== "refs/heads/main" ||
			typeof source.active !== "boolean" ||
			typeof source.applies !== "boolean" ||
			(!source.active && source.applies) ||
			!boundedText(source.applicabilityReason)
		)
			throw new Error("Invalid explicit policy source");
		const key = JSON.stringify([source.scope, source.scopeId, source.sourceId]);
		if (inventory.has(key)) throw new Error("Duplicate policy source identity");
		inventory.set(key, source);
	}
	if (
		![...inventory.values()].some(
			(source) => source.active === true && source.applies === true,
		)
	)
		throw new Error("Missing applicable active policy source");
	return inventory;
}

function verifyPremergePolicy(
	expected: unknown,
	observed: unknown,
	identity: PremergeIdentity,
	required: Map<string, RequiredCheck>,
) {
	const policy = closed(observed, [
		"strict",
		"totalCount",
		"entries",
		"requiredChecks",
	]);
	const intended = policyInventory(expected, identity);
	const actual = policyInventory(policy.entries, identity);
	if (
		policy.strict !== true ||
		policy.totalCount !== actual.size ||
		intended.size !== actual.size ||
		![...intended].every(([key, source]) => {
			const row = actual.get(key);
			return row !== undefined && matches(row, source);
		}) ||
		!sameCheckPairs(required, checkPairs(policy.requiredChecks))
	)
		throw new Error("Strict applicable policy inventory mismatch");
}

function verifyCodeqlRun(
	value: unknown,
	expected: RequiredCheck,
	checks: Map<string, Record<string, unknown>>,
	identity: PremergeIdentity,
) {
	const row = closed(value, ["name", "appId", "checkId"]);
	const check = checks.get(expected.name);
	if (
		row.name !== expected.name ||
		row.appId !== expected.appId ||
		!check ||
		row.checkId !== check.id ||
		check.headSha !== identity.pullCheckCommit
	)
		throw new Error("CodeQL check association mismatch");
}

/** Compare normalized independent expectations and observations, not provider authenticity or release authorization. */
export function validatePremergeReleaseEvidence(
	expectedValue: unknown,
	observedValue: unknown,
) {
	const expected = closed(expectedValue, [
		...IDENTITY_KEYS,
		"requiredChecks",
		"policySources",
		"codeql",
	]);
	const identity = premergeIdentity(expected);
	const observed = closed(observedValue, [
		...IDENTITY_KEYS,
		"state",
		"merged",
		"baseRef",
		"currentMain",
		"mergeBase",
		"policy",
		"checks",
		"codeql",
		"threads",
	]);
	if (
		!matches(observed, identity) ||
		observed.state !== "open" ||
		observed.merged !== false ||
		observed.baseRef !== "main" ||
		observed.currentMain !== identity.pullBase ||
		observed.mergeBase !== identity.pullBase
	)
		throw new Error("Premerge pull or ancestry mismatch");
	const required = checkPairs(expected.requiredChecks);
	verifyPremergePolicy(
		expected.policySources,
		observed.policy,
		identity,
		required,
	);
	const expectedCodeql = closed(expected.codeql, ["aggregate", "analyses"]);
	const aggregate = checkPair(expectedCodeql.aggregate);
	const analyses = checkPairs(expectedCodeql.analyses);
	if (analyses.has(aggregate.name))
		throw new Error("Ambiguous CodeQL aggregate and analysis identity");
	const union = new Map(required);
	for (const pair of [aggregate, ...analyses.values()]) {
		const prior = union.get(pair.name);
		if (prior && prior.appId !== pair.appId)
			throw new Error("Ambiguous required and CodeQL check identity");
		union.set(pair.name, pair);
	}
	const checks = new Map<string, Record<string, unknown>>();
	for (const raw of countedEntries(observed.checks)) {
		const row = closed(raw, [
			...IDENTITY_KEYS,
			...CHECK_KEYS,
			"id",
			"headSha",
			"status",
			"conclusion",
		]);
		if (
			!matches(row, identity) ||
			!boundedText(row.name) ||
			checks.has(row.name)
		)
			throw new Error("Check association mismatch");
		checks.set(row.name, row);
	}
	verifyRequiredChecks(
		{ ...identity, requiredChecks: [...union.values()] },
		observed.checks,
	);
	const codeql = closed(observed.codeql, ["aggregate", "analyses"]);
	verifyCodeqlRun(codeql.aggregate, aggregate, checks, identity);
	const seenAnalyses = new Set<string>();
	for (const raw of entries(codeql.analyses)) {
		const row = record(raw);
		const analysis =
			typeof row.name === "string" ? analyses.get(row.name) : undefined;
		if (!analysis || seenAnalyses.has(analysis.name))
			throw new Error("Unknown or duplicate CodeQL analysis");
		verifyCodeqlRun(row, analysis, checks, identity);
		seenAnalyses.add(analysis.name);
	}
	if (seenAnalyses.size !== analyses.size)
		throw new Error("Incomplete CodeQL analysis inventory");
	const threads = new Set<string>();
	for (const raw of countedEntries(observed.threads, true)) {
		const thread = closed(raw, ["id", "resolved"]);
		if (
			!boundedText(thread.id) ||
			threads.has(thread.id) ||
			thread.resolved !== true
		)
			throw new Error("Unknown, duplicate or unresolved review thread");
		threads.add(thread.id);
	}
	return identity;
}
