import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import * as artifact from "../sport-artifact.ts";

const commit = "a".repeat(40);
function identity(sport: artifact.SportArtifactIdentity["sport"]) {
	return {
		sport,
		version: "0.28.0",
		commit,
		basePath: `/match-planner/pulls/12/commits/sha-${commit}/${sport}/`,
	};
}

function fixture(t: TestContext): string {
	const root = mkdtempSync(join(tmpdir(), "mp-preview-artifact-"));
	t.after(() => rmSync(root, { force: true, recursive: true }));
	writeFileSync(join(root, "index.html"), "<html>");
	return root;
}

// Independent SHA-256 fixtures from Python compact JSON, not the implementation.
const expectedDigests = {
	football: "194701a3aa407768e9bc5a1492ee0b2469dbf0d4fbdd290f5c59a027f2927be4",
	basketball:
		"1b2a355d601fb4c922bcc90f61a68bff213fba2321af379fe5d4a72ab22e014e",
	handball: "76474f457f5406f8ae84698634d528de4c8193aa5fd949b251e23db77e47bf69",
} as const;

test("all explicit sports use a deterministic preview-only manifest", (t) => {
	const root = fixture(t);
	for (const sport of ["football", "basketball", "handball"] as const) {
		const expected = identity(sport);
		const manifest = artifact.createPreviewSportArtifactManifest(
			root,
			expected,
		);
		assert.equal(manifest.schemaVersion, 2);
		assert.equal(manifest.mode, "preview");
		assert.equal(manifest.digest, expectedDigests[sport]);
		assert.deepEqual(manifest.files, [
			{
				path: "index.html",
				bytes: 6,
				sha256:
					"b7d082ee12e91b756ea22e8513b8594eebcf5d39fab813da3cb55794dc888ad7",
			},
		]);
		assert.deepEqual(
			artifact.verifyPreviewSportArtifactManifest(
				root,
				expected,
				JSON.parse(artifact.serializeSportArtifactManifest(manifest)),
			),
			manifest,
		);
	}
	const selected = identity("basketball");
	const preview = artifact.createPreviewSportArtifactManifest(root, selected);
	const production = artifact.createSportArtifactManifest(root, selected);
	assert.notEqual(preview.digest, production.digest);
	assert.throws(
		() => artifact.verifySportArtifactManifest(root, selected, preview),
		/manifest/i,
	);
	assert.throws(
		() =>
			artifact.verifyPreviewSportArtifactManifest(root, selected, production),
		/manifest/i,
	);
});

test("preview identity requires the exact sport and commit mount", (t) => {
	const root = fixture(t);
	const expected = identity("handball");
	for (const basePath of [
		"/match-planner/",
		`/match-planner/pulls/12/commits/sha-${commit}/`,
		`/match-planner/pulls/12/commits/sha-${commit}/football/`,
		`/match-planner/pulls/12/commits/sha-${"b".repeat(40)}/handball/`,
		`/match-planner/pulls/01/commits/sha-${commit}/handball/`,
	]) {
		assert.throws(
			() =>
				artifact.createPreviewSportArtifactManifest(root, {
					...expected,
					basePath,
				}),
			/preview.*mount/i,
		);
	}
});

test("preview verification refuses changed bytes, metadata and known worker files", (t) => {
	const root = fixture(t);
	const expected = identity("football");
	const manifest = artifact.createPreviewSportArtifactManifest(root, expected);
	assert.throws(
		() =>
			artifact.verifyPreviewSportArtifactManifest(
				root,
				identity("handball"),
				manifest,
			),
		/manifest/i,
	);
	assert.throws(
		() =>
			artifact.verifyPreviewSportArtifactManifest(
				root,
				{ ...expected, version: "0.29.0" },
				manifest,
			),
		/manifest/i,
	);
	writeFileSync(join(root, "index.html"), "<HTML>");
	assert.throws(
		() => artifact.verifyPreviewSportArtifactManifest(root, expected, manifest),
		/manifest/i,
	);
	for (const name of ["sw.js", "SW.JS", "nested/sw.js"]) {
		const path = join(root, name);
		if (name.includes("/")) mkdirSync(join(root, "nested"));
		writeFileSync(path, "self");
		assert.throws(
			() => artifact.createPreviewSportArtifactManifest(root, expected),
			/worker/i,
		);
		rmSync(path);
	}
});
