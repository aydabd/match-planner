import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	assertCandidateRootPaths,
	assertLegacyManifestScope,
	migrationInputs,
	migrationServer,
	readLegacyArchive,
} from "../../e2e/release-gates/fixture.ts";

test("legacy migration requires all explicit paths and a higher stable candidate version", () => {
	assert.throws(() => migrationInputs({}), /explicit/);
	const input = {
		MP_LEGACY_ZIP: "/old.zip",
		MP_CANDIDATE_ROOT: "/root",
		MP_CANDIDATE_MANIFEST: "/manifest.json",
		MP_CANDIDATE_VERSION: "0.28.0",
		MP_CANDIDATE_COMMIT: "a".repeat(40),
		MP_MIGRATION_MODE: "rehearsal",
	};
	assert.throws(() => migrationInputs(input), /higher/);
	assert.throws(
		() => migrationInputs({ ...input, MP_CANDIDATE_VERSION: "0.29.0-beta.1" }),
		/higher/,
	);
	assert.equal(
		migrationInputs({ ...input, MP_CANDIDATE_VERSION: "0.29.0" }).version,
		"0.29.0",
	);
});

test("legacy migration rejects wrong raw fixture instead of extracting it", () => {
	assert.throws(
		() => readLegacyArchive(new URL(import.meta.url).pathname),
		/legacy archive/,
	);
});

test("same-size altered legacy archive fails the exact digest gate", () => {
	const dir = mkdtempSync(join(tmpdir(), "legacy-fixture-test-"));
	try {
		const path = join(dir, "wrong.zip");
		writeFileSync(path, Buffer.alloc(105702));
		assert.throws(() => readLegacyArchive(path), /digest/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("migration server swaps immutable in-memory bytes without a route fallback", async () => {
	const server = await migrationServer(
		new Map([["index.html", Buffer.from("old")]]),
		new Map([["index.html", Buffer.from("new")]]),
	);
	try {
		assert.equal(await (await fetch(server.url)).text(), "old");
		assert.equal((await fetch(new URL("missing/", server.url))).status, 404);
		server.upgrade();
		assert.equal(
			await (await fetch(new URL("index.html?query=test", server.url))).text(),
			"new",
		);
		assert.equal(
			await (await fetch(new URL("directory/", server.url))).text(),
			"directory-sentinel",
		);
	} finally {
		await server.close();
	}
});

test("migration rejects a changed installed-PWA start URL, scope or display mode", () => {
	const good = { start_url: "./", scope: "./", display: "standalone" };
	assert.doesNotThrow(() =>
		assertLegacyManifestScope(Buffer.from(JSON.stringify(good))),
	);
	for (const changed of [
		{ ...good, start_url: "directory/" },
		{ ...good, scope: "/" },
		{ ...good, display: "browser" },
		{ ...good, id: "different" },
	])
		assert.throws(
			() => assertLegacyManifestScope(Buffer.from(JSON.stringify(changed))),
			/manifest scope/,
		);
});

test("candidate root cannot mask a reserved mount or nested service worker with a sentinel", () => {
	assert.doesNotThrow(() =>
		assertCandidateRootPaths([
			"sw.js",
			"index.html",
			"assets",
			"assets/page.js",
		]),
	);
	for (const path of [
		"basketball",
		"Handball/index.html",
		"directory",
		"pulls/1/index.html",
		"football",
		"assets/sw.js",
		"assets/SW.JS",
		"SW.JS",
	])
		assert.throws(
			() => assertCandidateRootPaths(["sw.js", path]),
			/candidate root/,
		);
});
