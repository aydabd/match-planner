import assert from "node:assert/strict";
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
	prepareLegacyBootstrap,
	verifyLegacySavedSite,
} from "../legacy-bootstrap.ts";
import type { ReleaseRecord } from "../release-state.ts";
import { createSportArtifactManifest } from "../sport-artifact.ts";

const repository = { id: 1389752766, fullName: "aydabd/match-planner" };
const historical = {
	sport: "football",
	version: "0.28.0",
	commit: "24014236a6dbff68d1067f2bee66591a9b686bb6",
	basePath: "/match-planner/",
} as const;
const marker = Buffer.from(
	`${JSON.stringify({ version: historical.version, commit: historical.commit, published: true }, null, 2)}\n`,
);
const selected: ReleaseRecord = {
	version: "0.29.0",
	commit: "a".repeat(40),
	manifestDigest: "b".repeat(64),
	workflowId: 1,
	runId: 2,
	runAttempt: 1,
	artifactId: 3,
	archiveSize: 1024,
	archiveSha256: "c".repeat(64),
};
function fixture(t: TestContext) {
	const root = realpathSync(
		mkdtempSync(join(tmpdir(), "mp-legacy-bootstrap-")),
	);
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(join(root, "index.html"), "original");
	writeFileSync(join(root, "sw.js"), "worker");
	const manifest = createSportArtifactManifest(root, historical);
	mkdirSync(join(root, "pulls", "12"), { recursive: true });
	writeFileSync(join(root, "pulls", "12", "index.html"), "retained");
	return { root, manifest };
}

test("legacy root inventory compares exact production files while retaining pulls", (t) => {
	const { root, manifest } = fixture(t);
	assert.doesNotThrow(() => verifyLegacySavedSite(root, manifest));
	for (const path of [
		"basketball",
		"handball",
		"directory",
		"football",
		"extra",
		"Directory",
	]) {
		mkdirSync(join(root, path));
		assert.throws(() => verifyLegacySavedSite(root, manifest));
		rmSync(join(root, path), { recursive: true });
	}
	writeFileSync(join(root, "extra.js"), "extra");
	assert.throws(() => verifyLegacySavedSite(root, manifest));
	rmSync(join(root, "extra.js"));
	writeFileSync(join(root, "index.html"), "changed");
	assert.throws(() => verifyLegacySavedSite(root, manifest));
	rmSync(join(root, "index.html"));
	assert.throws(() => verifyLegacySavedSite(root, manifest));
});

test("bootstrap rejects unpublished or altered V1 markers and non-higher/non-Football selection before archive access", (t) => {
	const { root } = fixture(t);
	const archive = join(root, "missing.zip");
	for (const invalid of [
		Buffer.from(marker.toString().replace("true", "false")),
		Buffer.from(marker.toString().replace(historical.commit, "a".repeat(40))),
		Buffer.from("{}"),
		Buffer.from(
			marker
				.toString()
				.replace('"published": true', '"published": false, "published": true'),
		),
	])
		assert.throws(
			() =>
				prepareLegacyBootstrap(
					root,
					invalid,
					archive,
					repository,
					"football",
					selected,
				),
			/legacy.*marker/i,
		);
	for (const version of ["0.28.0", "0.27.0", "0.29.0-rc.1"])
		assert.throws(
			() =>
				prepareLegacyBootstrap(root, marker, archive, repository, "football", {
					...selected,
					version,
				}),
			/higher|stable/i,
		);
	assert.throws(
		() =>
			prepareLegacyBootstrap(
				root,
				marker,
				archive,
				repository,
				"handball",
				selected,
			),
		/football/i,
	);
	assert.throws(
		() =>
			prepareLegacyBootstrap(
				root,
				marker,
				archive,
				{ ...repository, id: 1 },
				"football",
				selected,
			),
		/legacy repository/i,
	);
	assert.throws(
		() =>
			prepareLegacyBootstrap(root, marker, archive, repository, "football", {
				...selected,
				artifactId: 0,
			}),
		/release record/i,
	);
	assert.throws(() =>
		prepareLegacyBootstrap(
			root,
			marker,
			archive,
			repository,
			"football",
			selected,
		),
	);
	writeFileSync(archive, Buffer.alloc(105702));
	assert.throws(
		() =>
			prepareLegacyBootstrap(
				root,
				marker,
				archive,
				repository,
				"football",
				selected,
			),
		/legacy archive digest/i,
	);
});
