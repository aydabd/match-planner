import assert from "node:assert/strict";
import { test } from "node:test";
import { futureLockErrors, lockErrors } from "../check-dependencies.ts";
import {
	compareVersions,
	registryMetadataUrl,
	selectNodeTypes,
	selectNpm,
	selectPair,
} from "../future-npm.ts";

const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
function metadata(
	name: string,
	tags: Record<string, string>,
	extra: string[] = [],
) {
	return {
		name,
		"dist-tags": tags,
		versions: Object.fromEntries(
			[...new Set([...Object.values(tags), ...extra])].map((version) => [
				version,
				{
					name,
					version,
					dist: {
						integrity,
						tarball: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
					},
				},
			]),
		),
	};
}

test("registry metadata URL accepts only validated names and preserves canonical scope encoding", () => {
	assert.equal(registryMetadataUrl("tool"), "https://registry.npmjs.org/tool");
	assert.equal(
		registryMetadataUrl("@scope/tool"),
		"https://registry.npmjs.org/@scope%2Ftool",
	);
	assert.equal(
		selectNpm(
			"@scope/tool",
			"1.0.0",
			metadata("@scope/tool", { latest: "1.0.0" }),
		).source,
		registryMetadataUrl("@scope/tool"),
	);
	for (const name of [
		"@a/@b",
		"foo%40bar",
		"@scope/..",
		"../package",
		"x?y",
		"x#y",
		"x\n",
	])
		assert.throws(() => registryMetadataUrl(name));
});

test("SemVer precedence including numeric prereleases, stable and build metadata", () => {
	assert.ok(compareVersions("2.0.0-beta.10", "2.0.0-beta.2") > 0);
	assert.ok(compareVersions("2.0.0", "2.0.0-rc.3") > 0);
	assert.ok(compareVersions("2.0.0-alpha", "2.0.0-alpha.1") < 0);
	assert.ok(compareVersions("2.0.0-1", "2.0.0-alpha") < 0);
	assert.equal(compareVersions("1.2.3+one", "1.2.3+two"), 0);
	for (const version of ["01.1.1", "1.1.1-01", "1.1.1\n", "1.1.1-", "1.1.1+"]) {
		assert.throws(() => compareVersions(version, "1.0.0"));
	}
});

test("official nominated versions only, stable fallback, no downgrade", () => {
	const data = metadata(
		"tool",
		{
			latest: "1.2.3",
			beta: "2.0.0-beta.2",
			next: "2.0.0-beta.10",
			old: "99.0.0",
		},
		["100.0.0"],
	);
	assert.equal(selectNpm("tool", "1.2.3", data).candidate, "2.0.0-beta.10");
	assert.equal(
		selectNpm(
			"tool",
			"1.2.3",
			metadata("tool", { latest: "1.2.3", beta: "1.2.0-beta" }),
		).status,
		"stale-prerelease",
	);
	assert.throws(() => selectNpm("tool", "2.0.0", data));
	assert.throws(() =>
		selectNpm("tool", "1.2.3", metadata("tool", { latest: "1.2.4-beta" })),
	);
});

test("selected provenance must be exact and reject deprecated or noncanonical payloads", () => {
	const data = metadata("tool", { latest: "1.2.3", next: "2.0.0-beta" });
	const version = "2.0.0-beta";
	for (const patch of [
		{ name: "other" },
		{ version: "2.0.0" },
		{ deprecated: "no" },
		{ dist: { integrity: "sha1-bad", tarball: "https://bad.invalid" } },
	]) {
		const invalid = structuredClone(data);
		const entry = invalid.versions[version];
		assert.ok(entry);
		Object.assign(entry, patch);
		assert.throws(() => selectNpm("tool", "1.2.3", invalid));
	}
});

test("paired Vitest editions must publish exactly the same candidate", () => {
	const one = metadata("vitest", { latest: "1.0.0", next: "2.0.0-beta.2" });
	const two = metadata(
		"@vitest/coverage-v8",
		{ latest: "1.0.0", beta: "2.0.0-beta.1" },
		["2.0.0-beta.2"],
	);
	assert.deepEqual(
		selectPair("1.0.0", "1.0.0", one, two).map((x) => x.candidate),
		["2.0.0-beta.2", "2.0.0-beta.2"],
	);
	assert.throws(() => selectPair("2.0.0", "2.0.0", one, two));
});

test("Node types align to candidate major or explicitly report a gap", () => {
	const data = metadata("@types/node", { latest: "26.2.0" }, [
		"27.0.0",
		"27.0.1",
	]);
	assert.equal(
		selectNodeTypes("26.2.0", "27.0.0-alpha", data).candidate,
		"27.0.1",
	);
	assert.equal(
		selectNodeTypes("26.2.0", "28.0.0-alpha", data).status,
		"types-gap",
	);
});

test("native candidate lock accepts exact prereleases, stable gate never does", () => {
	const manifest = {
		name: "sample",
		version: "1.0.0",
		devDependencies: { tool: "2.0.0-beta" },
	};
	const entry = {
		version: "2.0.0-beta",
		integrity,
		resolved: "https://registry.npmjs.org/tool/-/tool-2.0.0-beta.tgz",
	};
	const lock = {
		name: "sample",
		version: "1.0.0",
		lockfileVersion: 3,
		packages: { "": manifest, "node_modules/tool": entry },
	};
	assert.deepEqual(futureLockErrors(manifest, lock), []);
	assert.ok(lockErrors(manifest, lock).length);
	for (const change of [
		{ resolved: "https://bad.invalid/tool" },
		{ integrity: "sha1-bad" },
		{ link: true },
		{ dependencies: { bad: "file:../" } },
	]) {
		const bad = structuredClone(lock);
		Object.assign(bad.packages["node_modules/tool"], change);
		assert.ok(futureLockErrors(manifest, bad).length);
	}
	assert.ok(futureLockErrors(manifest, { ...lock, name: "other" }).length);
});
