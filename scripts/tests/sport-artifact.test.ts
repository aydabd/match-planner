import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import {
	createSportArtifactManifest,
	type SportArtifactIdentity,
	verifySportArtifactManifest,
} from "../sport-artifact.ts";

const identity = {
	sport: "football",
	version: "0.28.0",
	commit: "a".repeat(40),
	basePath: "/match-planner/",
} as const satisfies SportArtifactIdentity;
const files = [
	["assets/app.js", "one"],
	["index.html", "<html>"],
	["sw.js", "self"],
] as const;

function tmp(t: TestContext): string {
	const path = mkdtempSync(join(tmpdir(), "mp-artifact-"));
	t.after(() => rmSync(path, { recursive: true, force: true }));
	return path;
}
function site(root: string, reverse = false): string {
	mkdirSync(root);
	for (const [path, content] of reverse ? files.toReversed() : files) {
		const target = join(root, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, content);
	}
	return root;
}
function fixture(t: TestContext): string {
	return site(join(tmp(t), "dist"));
}

// Independently calculated with Python's compact JSON and SHA-256, not the helper.
test("manifest is canonical, exact, deterministic and out of band", (t) => {
	const root = tmp(t);
	const a = site(join(root, "a"));
	const b = site(join(root, "b"), true);
	const result = createSportArtifactManifest(a, identity);
	assert.deepEqual(result, {
		schemaVersion: 1,
		...identity,
		files: [
			{
				path: "assets/app.js",
				bytes: 3,
				sha256:
					"7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed",
			},
			{
				path: "index.html",
				bytes: 6,
				sha256:
					"b7d082ee12e91b756ea22e8513b8594eebcf5d39fab813da3cb55794dc888ad7",
			},
			{
				path: "sw.js",
				bytes: 4,
				sha256:
					"06c604b332b386b6cce8355ccf27fffd3a98b7a7a5b9b3a550c039c6ebae38e4",
			},
		],
		digest: "972ef8f57fab9dc0e1a5f38cbc4749ba458361fdabb861c1606c66ef80ef0755",
	});
	assert.deepEqual(createSportArtifactManifest(b, identity), result);
	assert.deepEqual(
		verifySportArtifactManifest(
			a,
			identity,
			JSON.parse(JSON.stringify(result)),
		),
		result,
	);
	assert.deepEqual(readdirSync(a).sort(), ["assets", "index.html", "sw.js"]);
});

test("rejects malformed or ambiguous identity without coercion", (t) => {
	const root = fixture(t);
	for (const patch of [
		{ sport: "Football" },
		{ sport: "volleyball" },
		{ sport: null },
		{ sport: "constructor" },
		{ sport: "__proto__" },
		{ sport: ["basketball"] },
		{ version: "01.2.3" },
		{ version: "1.2.3-rc.1" },
		{ version: "1.2.3+build" },
		{ version: "1.2.3\n" },
		{ version: 123 },
		{ commit: "a".repeat(39) },
		{ commit: "A".repeat(40) },
		{ commit: ` ${"a".repeat(40)}` },
		{ commit: `${"a".repeat(40)}\n` },
		{ basePath: "match-planner/" },
		{ basePath: "/match-planner" },
		{ basePath: "//" },
		{ basePath: "/a//b/" },
		{ basePath: "/../" },
		{ basePath: "/./" },
		{ basePath: "/a/%2e/" },
		{ basePath: "/a?x/" },
		{ basePath: "/a#b/" },
		{ basePath: "/a\\b/" },
		{ basePath: "/a\n/" },
		{ extra: "ignored?" },
	]) {
		assert.throws(
			() =>
				createSportArtifactManifest(root, {
					...identity,
					...patch,
				} as SportArtifactIdentity),
			/identity/i,
			JSON.stringify(patch),
		);
	}
	assert.doesNotThrow(() =>
		createSportArtifactManifest(root, { ...identity, basePath: "/" }),
	);
});

test("verification binds every expected identity field", (t) => {
	const root = fixture(t);
	rmSync(join(root, "sw.js"));
	const selected = { ...identity, sport: "basketball" } as const;
	const manifest = createSportArtifactManifest(root, selected);
	for (const expected of [
		{ ...selected, sport: "handball" as const },
		{ ...selected, version: "0.29.0" },
		{ ...selected, commit: "b".repeat(40) },
		{ ...selected, basePath: "/other/" },
	]) {
		assert.notEqual(
			createSportArtifactManifest(root, expected).digest,
			manifest.digest,
		);
		assert.throws(
			() => verifySportArtifactManifest(root, expected, manifest),
			/manifest/i,
		);
	}
});

test("verification rejects unknown manifest fields and untrusted file paths", (t) => {
	const root = fixture(t);
	const manifest = createSportArtifactManifest(root, identity);
	const first = manifest.files[0];
	assert.ok(first);
	for (const candidate of [
		null,
		"not an object",
		{ ...manifest, schemaVersion: 2 },
		{ ...manifest, extra: true },
		{ ...manifest, digest: "0".repeat(64) },
		{ ...manifest, digest: manifest.digest.toUpperCase() },
		{ ...manifest, files: manifest.files.toReversed() },
		{ ...manifest, files: [...manifest.files, first] },
		{ ...manifest, files: manifest.files.slice(1) },
		{
			...manifest,
			files: [{ ...first, path: "../outside" }, ...manifest.files.slice(1)],
		},
		{
			...manifest,
			files: [{ ...first, path: "/etc/passwd" }, ...manifest.files.slice(1)],
		},
		{
			...manifest,
			files: [{ ...first, bytes: first.bytes + 1 }, ...manifest.files.slice(1)],
		},
		{
			...manifest,
			files: [{ ...first, sha256: "f".repeat(64) }, ...manifest.files.slice(1)],
		},
		{
			...manifest,
			files: [{ ...first, extra: "x" }, ...manifest.files.slice(1)],
		},
	])
		assert.throws(
			() => verifySportArtifactManifest(root, identity, candidate),
			/manifest/i,
		);
});

test("byte tampering, missing and extra files change artifact identity", (t) => {
	const root = fixture(t);
	const path = join(root, "assets/app.js");
	const manifest = createSportArtifactManifest(root, identity);
	writeFileSync(path, "two"); // same size
	assert.throws(
		() => verifySportArtifactManifest(root, identity, manifest),
		/manifest/i,
	);
	assert.notEqual(
		createSportArtifactManifest(root, identity).digest,
		manifest.digest,
	);
	rmSync(path);
	assert.throws(
		() => verifySportArtifactManifest(root, identity, manifest),
		/manifest/i,
	);
	writeFileSync(path, "one");
	writeFileSync(join(root, "unexpected.js"), "extra");
	assert.throws(
		() => verifySportArtifactManifest(root, identity, manifest),
		/manifest/i,
	);
});

test("synthetic sport roots are independently immutable", (t) => {
	const root = tmp(t);
	const football = site(join(root, "football"));
	const basketball = site(join(root, "basketball"));
	const handball = site(join(root, "handball"));
	rmSync(join(basketball, "sw.js"));
	rmSync(join(handball, "sw.js"));
	const basketId = {
		...identity,
		sport: "basketball",
		basePath: "/match-planner/basketball/",
	} as const;
	const handId = {
		...identity,
		sport: "handball",
		basePath: "/match-planner/handball/",
	} as const;
	const f = createSportArtifactManifest(football, identity);
	const b = createSportArtifactManifest(basketball, basketId);
	const h = createSportArtifactManifest(handball, handId);
	assert.equal(new Set([f.digest, b.digest, h.digest]).size, 3);
	assert.throws(
		() => verifySportArtifactManifest(football, identity, b),
		/manifest/i,
	);
	writeFileSync(join(basketball, "assets/app.js"), "new");
	assert.notEqual(
		createSportArtifactManifest(basketball, { ...basketId, version: "0.29.0" })
			.digest,
		b.digest,
	);
	assert.deepEqual(verifySportArtifactManifest(football, identity, f), f);
	assert.deepEqual(verifySportArtifactManifest(handball, handId, h), h);
	assert.equal(readFileSync(join(football, "assets/app.js"), "utf8"), "one");
	assert.equal(readFileSync(join(handball, "assets/app.js"), "utf8"), "one");
});

test("rejects unsafe and reserved actual paths", (t) => {
	const root = fixture(t);
	for (const name of [
		".hidden",
		"space name",
		"tail.",
		"new\nline",
		"bad%name",
		"preview-version.json",
		"Preview-Version.json",
		"pulls",
		"Pulls",
	]) {
		const path = join(root, name);
		writeFileSync(path, "x");
		assert.throws(
			() => createSportArtifactManifest(root, identity),
			/path/i,
			name,
		);
		rmSync(path);
	}
});

test("rejects case-insensitive file and directory aliases", (t) => {
	const root = fixture(t);
	try {
		writeFileSync(join(root, "INDEX.HTML"), "x", { flag: "wx" });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			t.skip("filesystem cannot contain case aliases");
			return;
		}
		throw error;
	}
	assert.throws(() => createSportArtifactManifest(root, identity), /path/i);
	rmSync(join(root, "INDEX.HTML"));
	mkdirSync(join(root, "ASSETS"));
	assert.throws(() => createSportArtifactManifest(root, identity), /path/i);
});

test("rejects root, file and directory symlinks and hardlinks", (t) => {
	const parent = tmp(t);
	const root = site(join(parent, "dist"));
	const outside = join(parent, "outside");
	writeFileSync(outside, "never read this");
	const rootLink = join(parent, "root-link");
	symlinkSync(root, rootLink, "dir");
	assert.throws(
		() => createSportArtifactManifest(`${rootLink}/`, identity),
		/directory/i,
	);
	const path = join(root, "link");
	for (const link of [
		() => symlinkSync(outside, path),
		() => symlinkSync(parent, path, "dir"),
		() => linkSync(outside, path),
	]) {
		link();
		assert.throws(
			() => createSportArtifactManifest(root, identity),
			/entry|link/i,
		);
		rmSync(path);
	}
});

test("rejects non-regular filesystem entries without reading", (t) => {
	const root = fixture(t);
	// POSIX CI and macOS: make a FIFO without opening it or using a shell.
	execFileSync("mkfifo", [join(root, "fifo")]);
	assert.throws(() => createSportArtifactManifest(root, identity), /entry/i);
});

test("worker-free profiles require a root index and reject a root worker entry", (t) => {
	for (const sport of ["basketball", "handball"] as const) {
		const root = fixture(t);
		rmSync(join(root, "sw.js"));
		const selected = { ...identity, sport };
		const manifest = createSportArtifactManifest(root, selected);
		assert.deepEqual(
			manifest.files.map((file) => file.path),
			["assets/app.js", "index.html"],
		);
		for (const name of ["sw.js", "SW.JS"]) {
			const path = join(root, name);
			writeFileSync(path, "self");
			assert.throws(() => createSportArtifactManifest(root, selected), /site/i);
			rmSync(path);
			mkdirSync(path);
			assert.throws(() => createSportArtifactManifest(root, selected), /site/i);
			rmSync(path, { recursive: true });
		}
		rmSync(join(root, "index.html"));
		mkdirSync(join(root, "index.html"));
		assert.throws(() => createSportArtifactManifest(root, selected), /site/i);
	}
});

test("requires a production-shaped site and enforces size and entry caps", (t) => {
	const root = fixture(t);
	const worker = join(root, "sw.js");
	rmSync(worker);
	assert.throws(() => createSportArtifactManifest(root, identity), /site/i);
	mkdirSync(worker);
	assert.throws(() => createSportArtifactManifest(root, identity), /site/i);
	rmSync(worker, { recursive: true });
	const alias = join(root, "SW.JS");
	writeFileSync(alias, "self");
	assert.throws(() => createSportArtifactManifest(root, identity), /site/i);
	rmSync(alias);
	writeFileSync(worker, "self");
	const huge = join(root, "large.bin");
	writeFileSync(huge, "");
	truncateSync(huge, 20 * 1024 * 1024);
	assert.throws(() => createSportArtifactManifest(root, identity), /limit/i);
	rmSync(huge);
	for (let n = 0; n < 497; n++) writeFileSync(join(root, `file-${n}`), "");
	assert.throws(() => createSportArtifactManifest(root, identity), /limit/i);
});
