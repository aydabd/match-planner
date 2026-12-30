import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createSportArtifactManifest } from "../sport-artifact.ts";
import { verifySportArtifactFile } from "../sport-verify-artifact.ts";

const identity = {
	sport: "football",
	version: "2.3.4",
	commit: "a".repeat(40),
	basePath: "/match-planner/",
} as const;
const cli = fileURLToPath(
	new URL("../sport-verify-artifact.ts", import.meta.url),
);
const buildCli = fileURLToPath(
	new URL("../sport-build-artifact.ts", import.meta.url),
);
const sentinel = "PRIVATE_MANIFEST_CANARY_282";
function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "mp-verify-artifact-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const site = join(root, "dist");
	const manifest = join(root, "sport-artifact.json");
	mkdirSync(site);
	writeFileSync(join(site, "index.html"), "<html>fixture</html>");
	writeFileSync(join(site, "sw.js"), "self");
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({ version: identity.version }),
	);
	const expected = createSportArtifactManifest(site, identity);
	const canonical = `${JSON.stringify(expected)}\n`;
	writeFileSync(manifest, canonical);
	return { root, site, manifest, expected, canonical };
}

test("verifies the build CLI's canonical sidecar and does not change inputs", (t) => {
	const f = fixture(t);
	const built = spawnSync(process.execPath, [buildCli, identity.commit], {
		cwd: f.root,
		env: { MATCHPLANNER_SPORT: identity.sport, BASE_PATH: identity.basePath },
		encoding: "utf8",
	});
	assert.equal(built.status, 0, built.stderr);
	assert.equal(built.stdout, f.canonical);
	writeFileSync(f.manifest, built.stdout);
	assert.deepEqual(
		verifySportArtifactFile(f.site, f.manifest, identity),
		f.expected,
	);
	assert.equal(readFileSync(f.manifest, "utf8"), f.canonical);
	assert.deepEqual(readdirSync(f.site).sort(), ["index.html", "sw.js"]);
	assert.equal(
		readFileSync(join(f.site, "index.html"), "utf8"),
		"<html>fixture</html>",
	);
});

test("rejects alternate encodings even when parsing would recover the same values", (t) => {
	const f = fixture(t);
	const { schemaVersion, ...rest } = f.expected;
	for (const content of [
		f.canonical.trimEnd(),
		`${JSON.stringify({ ...rest, schemaVersion })}\n`,
		f.canonical.replaceAll("\n", "\r\n"),
		`${JSON.stringify(f.expected, null, 2)}\n`,
		`{"schemaVersion":1,${f.canonical.slice(1)}`,
		`${JSON.stringify({ ...f.expected, digest: "0".repeat(64) })}\n`,
		`${JSON.stringify({ ...f.expected, extra: sentinel })}\n`,
		`\ufeff${f.canonical}`,
		"{",
		Buffer.concat([Buffer.from(f.canonical), Buffer.from([0xff])]),
	]) {
		writeFileSync(f.manifest, content);
		assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
	}
});

test("requires explicit expected identity and rejects tampered, added and missing site files", (t) => {
	const f = fixture(t);
	for (const expected of [
		{ ...identity, version: "2.3.5" },
		{ ...identity, version: "2.3.4-rc.1" },
		{ ...identity, commit: "b".repeat(40) },
		{ ...identity, commit: "short" },
		{ ...identity, basePath: "/wrong/" },
		{ ...identity, basePath: "/../" },
	])
		assert.throws(() => verifySportArtifactFile(f.site, f.manifest, expected));
	writeFileSync(join(f.site, "index.html"), "<html>altered</html>");
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
	writeFileSync(join(f.site, "index.html"), "<html>fixture</html>");
	writeFileSync(join(f.site, "extra.js"), "extra");
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
	rmSync(join(f.site, "extra.js"));
	mkdirSync(join(f.site, "pulls"));
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
	rmSync(join(f.site, "pulls"), { recursive: true });
	rmSync(join(f.site, "sw.js"));
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
});

test("verifies explicitly selected alternate sport identities without cross-sport fallback", (t) => {
	const f = fixture(t);
	rmSync(join(f.site, "sw.js"));
	const basket = { ...identity, sport: "basketball" } as const;
	const hand = { ...basket, sport: "handball" } as const;
	for (const [selected, other] of [
		[basket, hand],
		[hand, basket],
	] as const) {
		const expected = createSportArtifactManifest(f.site, selected);
		writeFileSync(f.manifest, `${JSON.stringify(expected)}\n`);
		assert.deepEqual(
			verifySportArtifactFile(f.site, f.manifest, selected),
			expected,
		);
		assert.throws(
			() => verifySportArtifactFile(f.site, f.manifest, other),
			/manifest/i,
		);
	}
});

test("sidecar must be a bounded real ordinary file outside the staged site", (t) => {
	const f = fixture(t);
	for (const file of [f.root, join(f.root, "absent"), ""])
		assert.throws(() => verifySportArtifactFile(f.site, file, identity));
	const link = join(f.root, "symlink.json");
	symlinkSync(f.manifest, link);
	assert.throws(() => verifySportArtifactFile(f.site, link, identity));
	rmSync(link);
	linkSync(f.manifest, link);
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
	rmSync(link);
	const directoryLink = join(f.root, "directory-link");
	symlinkSync(f.root, directoryLink, "dir");
	assert.throws(() =>
		verifySportArtifactFile(
			f.site,
			join(directoryLink, "sport-artifact.json"),
			identity,
		),
	);
	const siteLink = join(f.root, "site-link");
	symlinkSync(f.site, siteLink, "dir");
	assert.throws(() => verifySportArtifactFile(siteLink, f.manifest, identity));
	const internal = join(f.site, "sport-artifact.json");
	writeFileSync(internal, f.canonical);
	assert.throws(() => verifySportArtifactFile(f.site, internal, identity));
	rmSync(internal);
	truncateSync(f.manifest, 4 * 1024 * 1024 + 1);
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
});

test("actual verifier CLI rejects missing or malformed identity and leaks no sidecar or environment contents", (t) => {
	const f = fixture(t);
	const args = [
		f.site,
		f.manifest,
		identity.sport,
		identity.version,
		identity.commit,
		identity.basePath,
	];
	const run = (values: string[]) =>
		spawnSync(process.execPath, [cli, ...values], {
			cwd: f.root,
			env: { PRIVATE_SENTINEL: sentinel },
			encoding: "utf8",
			timeout: 10000,
		});
	const ok = run(args);
	assert.equal(ok.status, 0, ok.stderr);
	assert.equal(ok.stderr, "");
	assert.equal(ok.stdout, `${f.expected.digest}\n`);
	for (const values of [
		args.slice(0, -1),
		[...args, sentinel],
		[...args.slice(0, 2), "unknown", ...args.slice(3)],
	]) {
		const bad = run(values);
		assert.equal(bad.status, 1);
		assert.equal(bad.stdout, "");
		assert.equal(bad.stderr, "Sport artifact manifest verification failed.\n");
	}
	writeFileSync(f.manifest, sentinel);
	const bad = run(args);
	assert.equal(bad.status, 1);
	assert.equal(bad.stdout, "");
	assert.equal(bad.stderr, "Sport artifact manifest verification failed.\n");
	assert.equal(readFileSync(f.manifest, "utf8"), sentinel);
});

test("canonical selected production bytes reject known preview-only markers", (t) => {
	const f = fixture(t);
	for (const [file, content] of [
		["app.js", 'if(false) button.textContent="Ladda fiktiva exempelmatcher"'],
		["app.CSS", 'button::after{content:"Till periodslut"}'],
		["hidden.html", "<button hidden>Öva med fiktiva spelare</button>"],
	] as const) {
		writeFileSync(join(f.site, file), content);
		const manifest = createSportArtifactManifest(f.site, identity);
		writeFileSync(f.manifest, `${JSON.stringify(manifest)}\n`);
		assert.throws(
			() => verifySportArtifactFile(f.site, f.manifest, identity),
			/preview-only.*marker/i,
		);
		rmSync(join(f.site, file));
	}
});

test("canonical selected production rejects forbidden directories and nested worker paths", (t) => {
	const f = fixture(t);
	for (const path of [
		"practice",
		"Practice/start",
		"assets/practice",
		"basketball",
		"Handball",
		"directory",
		"football",
		"assets/sw.js",
		"assets/SW.JS",
	]) {
		mkdirSync(join(f.site, path), { recursive: true });
		const manifest = createSportArtifactManifest(f.site, identity);
		writeFileSync(f.manifest, `${JSON.stringify(manifest)}\n`);
		assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
		rmSync(join(f.site, path.split("/")[0] ?? ""), { recursive: true });
	}
});

test("selected production rejects conflicting worker or preview roots even with a valid sentinel", (t) => {
	const f = fixture(t);
	for (const path of ["pulls", "preview-version.json", "SW.JS"]) {
		mkdirSync(join(f.site, path));
		assert.throws(() => verifySportArtifactFile(f.site, f.manifest, identity));
		rmSync(join(f.site, path), { recursive: true });
	}
	const child = {
		...identity,
		sport: "handball",
		basePath: "/match-planner/handball/",
	} as const;
	assert.throws(() => verifySportArtifactFile(f.site, f.manifest, child));
});

test("production path policy does not reject unrelated names containing practice text", (t) => {
	const f = fixture(t);
	mkdirSync(join(f.site, "practice-notes"));
	writeFileSync(
		join(f.site, "practice-notes", "examples.js"),
		"ordinary production content",
	);
	const manifest = createSportArtifactManifest(f.site, identity);
	writeFileSync(f.manifest, `${JSON.stringify(manifest)}\n`);
	assert.deepEqual(
		verifySportArtifactFile(f.site, f.manifest, identity),
		manifest,
	);
});
