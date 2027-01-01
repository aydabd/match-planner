import {
	exact,
	positiveInteger,
	record,
	SHA,
} from "./github-publication-metadata.ts";
import {
	MAX_VERSION_BLOB_BYTES,
	matchingRepository,
} from "./release-publication.ts";
import {
	type ReleaseSourceObservationExpectation,
	validateMergedReleasePull,
	validateReleaseSourceExpectation,
	validateReleaseSourceObservations,
	verifyBlob,
} from "./release-source-evidence.ts";

const MAX_TREE_ENTRIES = 10_000;

function commitIdentity(value: unknown, commit: string, tree: string) {
	const observed = record(value);
	if (observed.sha !== commit || record(observed.tree).sha !== tree)
		throw new Error("Release source Git commit mismatch");
	return { sha: commit, tree };
}

function sourceIdentity(
	value: unknown,
	expected: ReleaseSourceObservationExpectation,
) {
	const source = commitIdentity(value, expected.commit, expected.tree);
	const parents = record(value).parents;
	if (
		!Array.isArray(parents) ||
		parents.length !== 1 ||
		record(parents[0]).sha !== expected.pullBase
	)
		throw new Error("Merged release source sole parent mismatch");
	return { ...source, parents: [expected.pullBase] };
}

function treeEntries(value: unknown, tree: string) {
	const observed = record(value);
	if (
		observed.sha !== tree ||
		observed.truncated !== false ||
		!Array.isArray(observed.tree) ||
		observed.tree.length > MAX_TREE_ENTRIES
	)
		throw new Error("Incomplete or oversized release source Git tree");
	const entries = new Map<string, Record<string, unknown>>();
	for (const item of observed.tree as unknown[]) {
		const entry = record(item);
		if (
			typeof entry.path !== "string" ||
			!entry.path ||
			entries.has(entry.path)
		)
			throw new Error("Invalid or duplicate release source Git path");
		entries.set(entry.path, entry);
	}
	return entries;
}

function ordinaryBlob(
	entries: ReturnType<typeof treeEntries>,
	commit: string,
	path: string,
	sha: string,
) {
	const segments = path.split("/");
	for (let i = 1; i < segments.length; i++) {
		const ancestor = entries.get(segments.slice(0, i).join("/"));
		if (
			ancestor?.type !== "tree" ||
			ancestor.mode !== "040000" ||
			!exact(SHA, ancestor.sha)
		)
			throw new Error("Missing or invalid release source Git ancestor");
	}
	if (entries.keys().some((child) => child.startsWith(`${path}/`)))
		throw new Error("Contradictory descendants under release source blob");
	const entry = record(entries.get(path));
	const blob = {
		commit,
		path: entry.path,
		type: entry.type,
		mode: entry.mode,
		sha: entry.sha,
	};
	verifyBlob(blob, commit, path, sha);
	return { commit, path, type: "blob", mode: "100644", sha };
}

function versionBytes(value: unknown, sha: string) {
	const blob = record(value);
	if (
		blob.sha !== sha ||
		blob.encoding !== "base64" ||
		!positiveInteger(blob.size) ||
		blob.size > MAX_VERSION_BLOB_BYTES ||
		typeof blob.content !== "string" ||
		blob.content.length > MAX_VERSION_BLOB_BYTES * 2
	)
		throw new Error("Invalid release version Git blob metadata");
	const encoded = blob.content.replaceAll("\n", "");
	if (encoded.length !== Math.ceil(blob.size / 3) * 4)
		throw new Error("Release version Git blob size mismatch");
	const bytes = Buffer.from(encoded, "base64");
	if (bytes.length !== blob.size || bytes.toString("base64") !== encoded)
		throw new Error("Noncanonical release version Git blob bytes");
	return bytes;
}

/**
 * Retrieve only exact source observations through an independently trusted,
 * bounded GitHub GET callback. No response-supplied URLs are followed. The
 * caller must establish authentication, actual PR-check association and
 * release checkout/run receipts separately. These observations cannot
 * authorize publication.
 */
export function prepareReleaseSource(
	expected: ReleaseSourceObservationExpectation,
	get: (path: string) => unknown,
) {
	validateReleaseSourceExpectation(expected);
	const repo = `repos/${expected.repositoryFullName}`;
	const repository = record(get(repo));
	if (
		!matchingRepository(repository, expected) ||
		repository.default_branch !== "main"
	)
		throw new Error("Release repository identity mismatch");

	const pull = validateMergedReleasePull(
		expected,
		get(`${repo}/pulls/${expected.pullNumber}`),
	);
	const source = sourceIdentity(
		get(`${repo}/git/commits/${expected.commit}`),
		expected,
	);
	const runtimeCommit = commitIdentity(
		get(`${repo}/git/commits/${expected.runtimeCommit}`),
		expected.runtimeCommit,
		expected.runtimeTree,
	);
	const sourceTree = treeEntries(
		get(`${repo}/git/trees/${source.tree}?recursive=1`),
		source.tree,
	);
	const runtimeTree =
		runtimeCommit.tree === source.tree
			? sourceTree
			: treeEntries(
					get(`${repo}/git/trees/${runtimeCommit.tree}?recursive=1`),
					runtimeCommit.tree,
				);
	const sourceWorkflow = ordinaryBlob(
		sourceTree,
		source.sha,
		expected.workflowPath,
		expected.workflowBlobSha,
	);
	const workflow = ordinaryBlob(
		runtimeTree,
		runtimeCommit.sha,
		expected.workflowPath,
		expected.workflowBlobSha,
	);
	const versionBlob = ordinaryBlob(
		sourceTree,
		source.sha,
		expected.versionBlobPath,
		expected.versionBlobSha,
	);
	const versionBlobContents = versionBytes(
		get(`${repo}/git/blobs/${versionBlob.sha}`),
		versionBlob.sha,
	);
	const parent = record(get(`${repo}/git/ref/heads/pages-state`));
	if (
		parent.ref !== "refs/heads/pages-state" ||
		record(parent.object).type !== "commit" ||
		record(parent.object).sha !== expected.pagesParent
	)
		throw new Error("Expected Pages-state parent mismatch");

	const observations = {
		pull,
		source,
		sourceWorkflow,
		runtime: { commit: runtimeCommit.sha, tree: runtimeCommit.tree, workflow },
		versionBlob,
		pagesParent: expected.pagesParent,
	};
	validateReleaseSourceObservations(
		expected,
		observations,
		versionBlobContents,
	);
	return { observations, versionBlobContents };
}
