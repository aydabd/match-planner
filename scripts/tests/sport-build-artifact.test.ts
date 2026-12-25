import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { verifySportArtifactManifest } from "../sport-artifact.ts";
import { manifestForSelectedBuild } from "../sport-build-artifact.ts";

const commit = "a".repeat(40);
const cli = fileURLToPath(
	new URL("../sport-build-artifact.ts", import.meta.url),
);
const version = "2.3.4";
const sentinel = "PRIVATE_ENV_CANARY_294";

function fixture(t: TestContext): string {
	const root = mkdtempSync(join(tmpdir(), "mp-build-artifact-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({ name: "fixture", version }),
	);
	mkdirSync(join(root, "dist"));
	writeFileSync(join(root, "dist/index.html"), "<html>fixture</html>");
	writeFileSync(join(root, "dist/sw.js"), "self");
	writeFileSync(join(root, "outside.txt"), sentinel);
	return root;
}
function run(root: string, args: string[], env: Record<string, string> = {}) {
	// Never forward the real environment to a subprocess during this test.
	return spawnSync(process.execPath, [cli, ...args], {
		cwd: root,
		env: { PRIVATE_TEST_SENTINEL: sentinel, ...env },
		encoding: "utf8",
	});
}

test("selected profile supplies real version, build directory and Vite-style base defaults", (t) => {
	const root = fixture(t);
	const manifest = manifestForSelectedBuild(root, commit, undefined, undefined);
	assert.equal(manifest.sport, "football");
	assert.equal(manifest.version, version);
	assert.equal(manifest.commit, commit);
	assert.equal(manifest.basePath, "/");
	assert.deepEqual(
		manifest.files.map((f) => f.path),
		["index.html", "sw.js"],
	);
	assert.deepEqual(
		manifestForSelectedBuild(root, commit, "football", "/"),
		manifest,
	);
	const deployment = manifestForSelectedBuild(
		root,
		commit,
		"football",
		"/match-planner/",
	);
	assert.equal(deployment.basePath, "/match-planner/");
	assert.deepEqual(
		verifySportArtifactManifest(
			join(root, "dist"),
			{ sport: "football", version, commit, basePath: "/match-planner/" },
			deployment,
		),
		deployment,
	);
	assert.notEqual(deployment.digest, manifest.digest);
});

test("rejects unsupported sport and malformed supplied identity", (t) => {
	const root = fixture(t);
	for (const sport of ["basketball", "handball", "", "Football"])
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, undefined),
			/sport build/i,
		);
	assert.throws(
		() => manifestForSelectedBuild(root, "short", "football", undefined),
		/identity/i,
	);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", ""),
		/identity/i,
	);
});

test("rejects malformed or unsafe version file and source root", (t) => {
	const root = fixture(t);
	const packagePath = join(root, "package.json");
	for (const content of [
		"{",
		"null",
		"[]",
		"{}",
		'{"version":123}',
		'{"version":"2.3.4-rc.1"}',
	]) {
		writeFileSync(packagePath, content);
		assert.throws(
			() => manifestForSelectedBuild(root, commit, undefined, undefined),
			/version|identity/i,
		);
	}
	rmSync(packagePath);
	const outside = join(root, "outside.txt");
	writeFileSync(outside, JSON.stringify({ version }));
	symlinkSync(outside, packagePath);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, undefined, undefined),
		/version/i,
	);
	rmSync(packagePath);
	linkSync(outside, packagePath);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, undefined, undefined),
		/version/i,
	);
	rmSync(packagePath);
	assert.throws(() =>
		manifestForSelectedBuild(root, commit, undefined, undefined),
	);
	const link = `${root}-link`;
	t.after(() => rmSync(link, { force: true }));
	symlinkSync(root, link, "dir");
	assert.throws(
		() => manifestForSelectedBuild(`${link}/`, commit, undefined, undefined),
		/root/i,
	);
});

test("missing or symbolic selected build directory is rejected", (t) => {
	const root = fixture(t);
	const dist = join(root, "dist");
	rmSync(dist, { recursive: true });
	assert.throws(() =>
		manifestForSelectedBuild(root, commit, undefined, undefined),
	);
	symlinkSync(root, dist, "dir");
	assert.throws(
		() => manifestForSelectedBuild(root, commit, undefined, undefined),
		/directory/i,
	);
});

test("actual CLI emits only the verified manifest and changes no build files", (t) => {
	const root = fixture(t);
	const before = readdirSync(join(root, "dist"))
		.sort()
		.map((p) => [p, readFileSync(join(root, "dist", p), "hex")]);
	const result = run(root, [commit], {
		MATCHPLANNER_SPORT: "football",
		BASE_PATH: "/match-planner/",
	});
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");
	const parsed: unknown = JSON.parse(result.stdout);
	const verified = verifySportArtifactManifest(
		join(root, "dist"),
		{ sport: "football", version, commit, basePath: "/match-planner/" },
		parsed,
	);
	assert.equal(result.stdout, `${JSON.stringify(verified)}\n`);
	assert.deepEqual(
		readdirSync(join(root, "dist"))
			.sort()
			.map((p) => [p, readFileSync(join(root, "dist", p), "hex")]),
		before,
	);
	assert.deepEqual(readdirSync(root).sort(), [
		"dist",
		"outside.txt",
		"package.json",
	]);
	assert.equal(readFileSync(join(root, "outside.txt"), "utf8"), sentinel);
	const defaultRun = run(root, [commit]);
	assert.equal(defaultRun.status, 0);
	assert.deepEqual(
		JSON.parse(defaultRun.stdout),
		manifestForSelectedBuild(root, commit, undefined, undefined),
	);
});

test("CLI rejects invalid args and environment without dumping input or secrets", (t) => {
	const root = fixture(t);
	for (const [args, env] of [
		[[], {}],
		[[commit, "extra"], {}],
		[[sentinel], {}],
		[[commit.toUpperCase()], {}],
		[[`${commit}\n`], {}],
		[[commit], { MATCHPLANNER_SPORT: "basketball" }],
		[[commit], { MATCHPLANNER_SPORT: sentinel }],
		[[commit], { BASE_PATH: "/bad?secret/" }],
	] as [string[], Record<string, string>][]) {
		const result = run(root, args, env);
		assert.notEqual(result.status, 0);
		assert.equal(result.stdout, "");
		assert.match(result.stderr, /artifact manifest/i);
		assert.ok(!result.stderr.includes(sentinel));
		assert.ok(!result.stderr.includes(root));
		assert.ok(!result.stderr.includes("bad?secret"));
	}
});

test("importing CLI has no output or side effect", (t) => {
	const root = fixture(t);
	const result = spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			`await import(${JSON.stringify(new URL("../sport-build-artifact.ts", import.meta.url).href)})`,
		],
		{ cwd: root, env: { PRIVATE_TEST_SENTINEL: sentinel }, encoding: "utf8" },
	);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, "");
	assert.equal(result.stderr, "");
});
