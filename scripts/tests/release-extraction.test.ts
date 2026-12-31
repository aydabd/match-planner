import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	assertPinnedToolchain,
	verifyExtractedSource,
} from "../release-extraction.ts";

function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "mp-extraction-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const body = Buffer.from("owned bytes");
	const sha = createHash("sha1")
		.update(`blob ${body.length}\0`)
		.update(body)
		.digest("hex");
	writeFileSync(join(root, "package.json"), body);
	return { root, expected: new Map([["package.json", sha]]) };
}

test("extracted inventory is exact and rejects additional sibling or ignored input", (t) => {
	const { root, expected } = fixture(t);
	assert.doesNotThrow(() => verifyExtractedSource(root, expected));
	for (const path of [
		"src/sports/football/index.html",
		".env.local",
		"dist/index.html",
		".git/config",
	]) {
		const target = join(root, path);
		mkdirSync(join(target, ".."), { recursive: true });
		writeFileSync(target, "unexpected");
		assert.throws(() => verifyExtractedSource(root, expected));
		rmSync(join(root, path.split("/")[0] ?? ""), { recursive: true });
	}
});

test("extracted inventory rejects missing, tampered, linked bytes", (t) => {
	const { root, expected } = fixture(t);
	const file = join(root, "package.json");
	writeFileSync(file, "tampered");
	assert.throws(() => verifyExtractedSource(root, expected));
	rmSync(file);
	assert.throws(() => verifyExtractedSource(root, expected));
	const outside = join(root, "..", "nonexistent-extraction-target");
	symlinkSync(outside, file);
	assert.throws(() => verifyExtractedSource(root, expected));
});

test("CLI rejects missing or invalid explicit source, commit, sport or cache before build", (t) => {
	const { root } = fixture(t);
	const cache = join(root, "cache"),
		source = join(root, "source");
	mkdirSync(cache);
	mkdirSync(source);
	for (const args of [
		["init", "-q"],
		[
			"-c",
			"user.name=Fixture",
			"-c",
			"user.email=fixture@example.invalid",
			"commit",
			"--allow-empty",
			"-qm",
			"fixture",
		],
	]) {
		const initialized = spawnSync("git", args, {
			cwd: source,
			encoding: "utf8",
			env: {
				...process.env,
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
			},
		});
		assert.equal(initialized.status, 0, initialized.stderr);
	}

	const cli = fileURLToPath(
		new URL("../release-extraction.ts", import.meta.url),
	);
	for (const args of [
		[],
		[root, "a".repeat(40), "unknown", cache],
		[root, "not-a-commit", "football", cache],
		[root, "a".repeat(40), "football", cache],
		[source, "a".repeat(40), "football", cache],
	]) {
		const result = spawnSync(process.execPath, [cli, ...args], {
			encoding: "utf8",
			timeout: 10000,
		});
		assert.equal(result.status, 1);
		assert.equal(result.stdout, "");
		if (args[0] === source)
			assert.match(result.stderr, /exact clean source checkout/);
	}
});

test("post-build inventory allows only the selected ordinary output and dependency roots", (t) => {
	const { root, expected } = fixture(t);
	const output = "dist-basketball";
	mkdirSync(join(root, "node_modules"));
	mkdirSync(join(root, output));
	writeFileSync(join(root, output, "index.html"), "build");
	assert.doesNotThrow(() => verifyExtractedSource(root, expected, output));
	for (const path of [
		"src/sports/football/index.html",
		"src/core/legacy.ts",
		"dist-handball/index.html",
		".git/config",
	]) {
		const target = join(root, path);
		mkdirSync(join(target, ".."), { recursive: true });
		writeFileSync(target, "unexpected");
		assert.throws(() => verifyExtractedSource(root, expected, output));
		rmSync(join(root, path.split("/")[0] ?? ""), { recursive: true });
	}
	writeFileSync(join(root, "package.json"), "changed");
	assert.throws(() => verifyExtractedSource(root, expected, output));
});

test("CLI rejects scratch inside source or cache before accessing build inputs", (t) => {
	const { root } = fixture(t);
	const source = join(root, "source"),
		cache = join(root, "cache");
	mkdirSync(source);
	mkdirSync(cache);
	const cli = fileURLToPath(
		new URL("../release-extraction.ts", import.meta.url),
	);
	for (const TMPDIR of [source, cache]) {
		const result = spawnSync(
			process.execPath,
			[cli, source, "a".repeat(40), "football", cache],
			{ encoding: "utf8", env: { ...process.env, TMPDIR }, timeout: 10000 },
		);
		assert.equal(result.status, 1);
		assert.equal(result.stdout, "");
		assert.match(result.stderr, /scratch.*outside/i);
	}
});

test("toolchain requires Node and bundled npm from the existing mise metadata", () => {
	const mise = '# Node 20.1.2 LTS includes npm 10.1.2.\nnode = "20.1.2"\n';
	assert.doesNotThrow(() => assertPinnedToolchain(mise, "v20.1.2", "10.1.2"));
	assert.throws(() => assertPinnedToolchain(mise, "v20.1.3", "10.1.2"));
	assert.throws(() => assertPinnedToolchain(mise, "v20.1.2", "10.1.3"));
	assert.throws(() =>
		assertPinnedToolchain('node = "20.1.2"', "v20.1.2", "10.1.2"),
	);
});
