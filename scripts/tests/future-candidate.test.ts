import assert from "node:assert/strict";
import { test } from "node:test";
import {
	candidateLock,
	candidateMetadata,
	chooseNode,
	isolatedEnvironment,
	nodeDistribution,
	npmArguments,
	requireCompletedProcess,
} from "../future-candidate.ts";
import { selectNpm } from "../future-npm.ts";

const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
const name = "tool";
const version = "2.0.0-beta.1";
const tarball = `https://registry.npmjs.org/tool/-/tool-${version}.tgz`;
const proof = selectNpm(name, "1.0.0", {
	name,
	"dist-tags": { latest: "1.0.0", beta: version },
	versions: {
		"1.0.0": {
			name,
			version: "1.0.0",
			dist: {
				integrity,
				tarball: "https://registry.npmjs.org/tool/-/tool-1.0.0.tgz",
			},
		},
		[version]: { name, version, dist: { integrity, tarball } },
	},
});
const baseline = {
	name: "sample",
	version: "0.1.0",
	devDependencies: { tool: "1.0.0" },
	scripts: { test: "original" },
};
test("candidate changes only exact baseline direct versions", () => {
	const candidate = candidateMetadata(baseline, { tool: proof });
	assert.deepEqual(candidate, {
		...baseline,
		devDependencies: { tool: version },
	});
	assert.equal(baseline.devDependencies.tool, "1.0.0");
	assert.throws(() => candidateMetadata(baseline, {}));
	assert.throws(() =>
		candidateMetadata(baseline, { tool: proof, other: proof }),
	);
	assert.throws(() =>
		candidateMetadata(baseline, { tool: { ...proof, current: "1.1.0" } }),
	);
});
test("candidate lock must bind direct integrity and version to forecast", () => {
	const manifest = candidateMetadata(baseline, { tool: proof });
	const lock = {
		name: "sample",
		version: "0.1.0",
		lockfileVersion: 3,
		packages: {
			"": manifest,
			"node_modules/tool": { version, resolved: tarball, integrity },
		},
	};
	assert.doesNotThrow(() => candidateLock(manifest, lock, { tool: proof }));
	assert.throws(() =>
		candidateLock(
			manifest,
			{
				...lock,
				packages: {
					...lock.packages,
					"node_modules/tool": {
						version,
						resolved: tarball,
						integrity: `sha512-${Buffer.alloc(64, 1).toString("base64")}`,
					},
				},
			},
			{ tool: proof },
		),
	);
});
test("Node selects only published Linux archive, source and checksum bound to version", () => {
	const rows = [
		{ version: "v27.0.0-alpha.1", files: ["linux-x64"], npm: "12.0.0" },
		{ version: "v28.0.0-alpha", files: ["win-x64"], npm: "13.0.0" },
		{ version: "v26.15.1", files: ["linux-x64"], npm: "11.21.3" },
	];
	assert.equal(chooseNode("26.15.1", rows).candidate, "27.0.0-alpha.1");
	const checksum = "a".repeat(64),
		filename = "node-v27.0.0-alpha.1-linux-x64.tar.xz";
	assert.deepEqual(
		nodeDistribution("27.0.0-alpha.1", `${checksum}  ${filename}\n`),
		{
			sha256: checksum,
			url: `https://nodejs.org/dist/v27.0.0-alpha.1/${filename}`,
		},
	);
	assert.throws(() =>
		nodeDistribution(
			"27.0.0-alpha.1",
			`${checksum}  ${filename}\n${checksum}  ${filename}`,
		),
	);
	assert.throws(() => chooseNode("29.0.0", rows));
});
test("isolated npm env retains anonymous transport only; exact strict registry args", () => {
	const env = isolatedEnvironment("/tmp/test", {
		PATH: "/usr/bin",
		HTTPS_PROXY: "http://proxy.example:1234",
		GITHUB_TOKEN: "secret",
		NPM_TOKEN: "secret",
		NPM_CONFIG_REGISTRY: "https://bad.invalid",
	});
	assert.equal(env.HTTPS_PROXY, "http://proxy.example:1234");
	assert.equal(env.GITHUB_TOKEN, undefined);
	assert.equal(env.NPM_TOKEN, undefined);
	assert.equal(env.NPM_CONFIG_REGISTRY, undefined);
	for (const proxy of [
		"http://user:pass@proxy.example",
		"http://proxy.example/path",
		"file:///tmp/x",
		"http://proxy.example/?q=secret",
	])
		assert.throws(() =>
			isolatedEnvironment("/tmp/test", {
				PATH: "/usr/bin",
				HTTPS_PROXY: proxy,
			}),
		);
	for (const action of ["install", "audit"] as const) {
		const args = npmArguments(action);
		for (const flag of [
			"--package-lock-only",
			"--ignore-scripts",
			"--strict-peer-deps",
			"--allow-git=none",
			"--allow-file=none",
			"--allow-directory=none",
			"--allow-remote=none",
			"--registry=https://registry.npmjs.org",
		])
			assert.ok(args.includes(flag), flag);
		assert.ok(!args.includes("--force"));
	}
});

test("process infrastructure failure is rejected even alongside successful status", () => {
	assert.throws(() =>
		requireCompletedProcess({ status: 0, error: new Error("ETIMEDOUT") }),
	);
	assert.throws(() =>
		requireCompletedProcess({ status: 0, error: new Error("ENOBUFS") }),
	);
	assert.throws(() => requireCompletedProcess({ status: null }));
	assert.doesNotThrow(() => requireCompletedProcess({ status: 0 }));
	assert.doesNotThrow(() => requireCompletedProcess({ status: 1 }));
});
