import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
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
	createPreviewSportArtifactManifest,
	serializeSportArtifactManifest,
} from "../sport-artifact.ts";

const cli = fileURLToPath(
	new URL("../sport-preview-artifact.ts", import.meta.url),
);
const commit = "a".repeat(40);
const identity = {
	sport: "football",
	version: "2.3.4",
	commit,
	basePath: `/match-planner/pulls/321/commits/sha-${commit}/football/`,
} as const;

function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "mp-preview-cli-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const site = join(root, "dist");
	const manifest = join(root, "artifact.json");
	mkdirSync(site);
	writeFileSync(join(site, "index.html"), "<html>fixture</html>");
	const canonical = serializeSportArtifactManifest(
		createPreviewSportArtifactManifest(site, identity),
	);
	const args = [
		site,
		manifest,
		identity.sport,
		identity.version,
		commit,
		"match-planner",
		"321",
	];
	const run = (mode: string, values = args) =>
		spawnSync(process.execPath, [cli, mode, ...values], {
			cwd: root,
			env: {},
			encoding: "utf8",
			timeout: 10000,
		});
	return { root, site, manifest, canonical, args, run };
}

function rejected(result: ReturnType<ReturnType<typeof fixture>["run"]>) {
	assert.equal(result.status, 1, result.stderr);
	assert.equal(result.stdout, "");
	assert.equal(result.stderr, "Preview sport artifact operation failed.\n");
}

test("creates a canonical preview sidecar outside the site and verifies it read-only", (t) => {
	const f = fixture(t);
	const built = f.run("create");
	assert.equal(built.status, 0, built.stderr);
	assert.equal(readFileSync(f.manifest, "utf8"), f.canonical);
	const verified = f.run("verify");
	assert.equal(verified.status, 0, verified.stderr);
	assert.equal(verified.stdout, "Preview sport artifact manifest verified.\n");
	assert.equal(readFileSync(f.manifest, "utf8"), f.canonical);
	assert.deepEqual(readdirSync(f.site), ["index.html"]);
	rejected(f.run("create"));
	assert.equal(readFileSync(f.manifest, "utf8"), f.canonical);
});

test("verification binds every independently supplied identity field", (t) => {
	const f = fixture(t);
	writeFileSync(f.manifest, f.canonical);
	for (const [index, value] of [
		[2, "basketball"],
		[3, "2.3.5"],
		[4, "b".repeat(40)],
		[5, "other-project"],
		[6, "322"],
	] as const) {
		const args = [...f.args];
		args[index] = value;
		rejected(f.run("verify", args));
	}
	writeFileSync(f.manifest, f.canonical.trimEnd());
	rejected(f.run("verify"));
	writeFileSync(f.manifest, f.canonical);
	writeFileSync(join(f.site, "index.html"), "tampered");
	rejected(f.run("verify"));
});

test("does not write or read aliased sidecars or files within the hashed site", (t) => {
	const f = fixture(t);
	const internal = join(f.site, "artifact.json");
	const link = join(f.root, "site-link");
	symlinkSync(f.site, link, "dir");
	for (const target of [internal, join(link, "artifact.json")]) {
		const args = [...f.args];
		args[1] = target;
		rejected(f.run("create", args));
	}
	assert.equal(existsSync(internal), false);
	writeFileSync(internal, f.canonical);
	const args = [...f.args];
	args[1] = internal;
	rejected(f.run("verify", args));
	rmSync(internal);
	const external = join(f.root, "external.json");
	writeFileSync(external, f.canonical);
	symlinkSync(external, f.manifest);
	rejected(f.run("create"));
	rejected(f.run("verify"));
	rmSync(f.manifest);
	linkSync(external, f.manifest);
	rejected(f.run("verify"));
	assert.equal(readFileSync(external, "utf8"), f.canonical);
});

test("requires exact explicit mode and arguments and rejects invalid PR or mount segments", (t) => {
	const f = fixture(t);
	rejected(f.run("unexpected"));
	rejected(f.run("create", f.args.slice(0, -1)));
	rejected(f.run("create", [...f.args, "--unknown"]));
	for (const [index, value] of [
		[2, "unknown"],
		[4, "short"],
		[5, "../project"],
		[6, "0"],
		[6, "0321"],
	] as const) {
		const args = [...f.args];
		args[index] = value;
		rejected(f.run("create", args));
	}
	assert.equal(existsSync(f.manifest), false);
});
