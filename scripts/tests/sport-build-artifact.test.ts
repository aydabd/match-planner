import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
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

test("selected profile supplies real version and build directory with explicit base", (t) => {
	const root = fixture(t);
	const manifest = manifestForSelectedBuild(root, commit, "football", "/");
	assert.equal(manifest.sport, "football");
	assert.equal(manifest.version, version);
	assert.equal(manifest.commit, commit);
	assert.equal(manifest.basePath, "/");
	assert.deepEqual(
		manifest.files.map((f) => f.path),
		["index.html", "sw.js"],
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
	for (const sport of [
		"",
		"Football",
		"volleyball",
		"constructor",
		"__proto__",
	])
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, "/"),
			/sport build/i,
		);
	assert.throws(
		() => manifestForSelectedBuild(root, "short", "football", "/"),
		/identity/i,
	);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", ""),
		/identity/i,
	);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, undefined, "/"),
		/sport build/i,
	);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", undefined),
		/base|mount/i,
	);
});

test("worker-free sport artifact uses its own version and an explicit destination mount", (t) => {
	const root = fixture(t);
	const cases = [
		["basketball", "1.2.3"],
		["handball", "4.5.6"],
	] as const;
	for (const [sport, ownVersion] of cases) {
		const source = join(root, "src/sports", sport);
		const output = join(root, `dist-${sport}`);
		mkdirSync(source, { recursive: true });
		mkdirSync(output);
		writeFileSync(join(source, "version.txt"), `${ownVersion}\n`);
		writeFileSync(join(output, "index.html"), `<html>${sport}</html>`);
	}
	for (const [sport, ownVersion] of cases) {
		const source = join(root, "src/sports", sport);
		const output = join(root, `dist-${sport}`);
		const basePath = `/match-planner/${sport}/`;
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, undefined),
			/base|mount/i,
		);
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, "./"),
			/identity/i,
		);
		const result = manifestForSelectedBuild(root, commit, sport, basePath);
		assert.equal(result.version, ownVersion);
		assert.equal(result.sport, sport);
		assert.equal(result.basePath, basePath);
		assert.deepEqual(
			result.files.map((file) => file.path),
			["index.html"],
		);
		const cliResult = run(root, [commit], {
			MATCHPLANNER_SPORT: sport,
			BASE_PATH: basePath,
		});
		assert.equal(cliResult.status, 0, cliResult.stderr);
		assert.equal(cliResult.stdout, `${JSON.stringify(result)}\n`);
		assert.deepEqual(
			verifySportArtifactManifest(
				output,
				{ sport, version: ownVersion, commit, basePath },
				JSON.parse(cliResult.stdout),
			),
			result,
		);
		const versionFile = join(source, "version.txt");
		for (const malformed of [
			" 1.2.3\n",
			"1.2.3\n\n",
			"1.2.3-beta\n",
			"01.2.3\n",
		]) {
			writeFileSync(versionFile, malformed);
			assert.throws(
				() => manifestForSelectedBuild(root, commit, sport, basePath),
				/version|identity/i,
			);
		}
		rmSync(versionFile);
		assert.throws(() =>
			manifestForSelectedBuild(root, commit, sport, basePath),
		);
		const outside = join(root, "outside.txt");
		writeFileSync(outside, `${ownVersion}\n`);
		symlinkSync(outside, versionFile);
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, basePath),
			/version/i,
		);
		rmSync(versionFile);
		linkSync(outside, versionFile);
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, basePath),
			/version/i,
		);
		rmSync(versionFile);
		writeFileSync(versionFile, `${ownVersion}\n`);
		const realSource = `${source}-real`;
		renameSync(source, realSource);
		symlinkSync(realSource, source, "dir");
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, basePath),
			/version/i,
		);
		rmSync(source);
		renameSync(realSource, source);
		const realOutput = `${output}-real`;
		renameSync(output, realOutput);
		assert.throws(() =>
			manifestForSelectedBuild(root, commit, sport, basePath),
		);
		symlinkSync(realOutput, output, "dir");
		assert.throws(
			() => manifestForSelectedBuild(root, commit, sport, basePath),
			/directory/i,
		);
		rmSync(output);
		renameSync(realOutput, output);
	}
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
			() => manifestForSelectedBuild(root, commit, "football", "/"),
			/version|identity/i,
		);
	}
	rmSync(packagePath);
	const outside = join(root, "outside.txt");
	writeFileSync(outside, JSON.stringify({ version }));
	symlinkSync(outside, packagePath);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", "/"),
		/version/i,
	);
	rmSync(packagePath);
	linkSync(outside, packagePath);
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", "/"),
		/version/i,
	);
	rmSync(packagePath);
	assert.throws(() => manifestForSelectedBuild(root, commit, "football", "/"));
	const link = `${root}-link`;
	t.after(() => rmSync(link, { force: true }));
	symlinkSync(root, link, "dir");
	assert.throws(
		() => manifestForSelectedBuild(`${link}/`, commit, "football", "/"),
		/root/i,
	);
});

test("missing or symbolic selected build directory is rejected", (t) => {
	const root = fixture(t);
	const dist = join(root, "dist");
	rmSync(dist, { recursive: true });
	assert.throws(() => manifestForSelectedBuild(root, commit, "football", "/"));
	symlinkSync(root, dist, "dir");
	assert.throws(
		() => manifestForSelectedBuild(root, commit, "football", "/"),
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
});

test("CLI rejects invalid args and environment without dumping input or secrets", (t) => {
	const root = fixture(t);
	for (const [args, env] of [
		[[], {}],
		[[commit, "extra"], {}],
		[[sentinel], { MATCHPLANNER_SPORT: "football", BASE_PATH: "/" }],
		[
			[commit.toUpperCase()],
			{ MATCHPLANNER_SPORT: "football", BASE_PATH: "/" },
		],
		[[`${commit}\n`], { MATCHPLANNER_SPORT: "football", BASE_PATH: "/" }],
		[[commit], { MATCHPLANNER_SPORT: "basketball" }],
		[[commit], { MATCHPLANNER_SPORT: sentinel }],
		[[commit], {}],
		[[commit], { MATCHPLANNER_SPORT: "football" }],
		[[commit], { BASE_PATH: "/" }],
		[[commit], { MATCHPLANNER_SPORT: "football", BASE_PATH: "/bad?secret/" }],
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
