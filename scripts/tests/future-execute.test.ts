import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	candidateCommands,
	containerRunArgs,
	validateExecution,
} from "../future-execute.ts";

const sha = "a".repeat(40);
const version = "2.0.0-beta.1";
const integrity = `sha512-${Buffer.alloc(64).toString("base64")}`;
const tarball = `https://registry.npmjs.org/tool/-/tool-${version}.tgz`;
const baseline = {
	name: "sample",
	version: "0.1.0",
	devDependencies: { tool: "1.0.0" },
	scripts: { test: "original" },
};
const manifest = { ...baseline, devDependencies: { tool: version } };
const lock = {
	name: "sample",
	version: "0.1.0",
	lockfileVersion: 3,
	packages: {
		"": manifest,
		"node_modules/tool": { version, resolved: tarball, integrity },
	},
};
const bytes = [JSON.stringify(manifest), JSON.stringify(lock)] as const;
const hash = (value: string) =>
	createHash("sha256").update(value).digest("hex");
const evidence = {
	status: "lock-validated-not-tested",
	forecast: {
		base_commit: sha,
		node: { candidate: "27.0.0-alpha.1", bundledNpm: "12.0.0" },
		npm: { candidate: "12.1.0" },
		actions: { "actions/checkout": { status: "forecast-only" } },
		packages: {
			tool: {
				current: "1.0.0",
				candidate: version,
				source: "https://registry.npmjs.org/tool",
				tarball,
				integrity,
			},
		},
		node_distribution: {
			url: "https://nodejs.org/dist/v27.0.0-alpha.1/node-v27.0.0-alpha.1-linux-x64.tar.gz",
			sha256: "b".repeat(64),
		},
	},
	sha256: {
		"package.json": hash(bytes[0]),
		"package-lock.json": hash(bytes[1]),
	},
	audit: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
};
test("validated candidate must bind exact base, manifest, lock, zero audit and official Node archive", () => {
	const plan = validateExecution(sha, baseline, evidence, ...bytes);
	assert.equal(plan.node, "27.0.0-alpha.1");
	assert.equal(plan.bundledNpm, "12.0.0");
	assert.equal(plan.standaloneNpm, "12.1.0");
	for (const patch of [
		{ status: "blocked" },
		{ forecast: { ...evidence.forecast, base_commit: "c".repeat(40) } },
		{
			forecast: {
				...evidence.forecast,
				node_distribution: {
					...evidence.forecast.node_distribution,
					url: "https://evil.invalid/node.tar.gz",
				},
			},
		},
		{ audit: { ...evidence.audit, low: 1, total: 1 } },
		{ sha256: { ...evidence.sha256, "package-lock.json": "bad" } },
	]) {
		assert.throws(() =>
			validateExecution(sha, baseline, { ...evidence, ...patch }, ...bytes),
		);
	}
	assert.throws(() =>
		validateExecution(sha, baseline, evidence, `${bytes[0]}\n`, bytes[1]),
	);
	// Even a self-consistent tampered hash cannot change app scripts.
	const tampered = JSON.stringify({
		...manifest,
		scripts: { test: "changed" },
	});
	assert.throws(() =>
		validateExecution(
			sha,
			baseline,
			{
				...evidence,
				sha256: { ...evidence.sha256, "package.json": hash(tampered) },
			},
			tampered,
			bytes[1],
		),
	);
});
test("candidate execution uses strict npm, normal scripts and both device projects", () => {
	const commands = candidateCommands();
	const args = commands[0]?.args ?? [];
	for (const flag of [
		"ci",
		"--ignore-scripts",
		"--strict-peer-deps",
		"--allow-git=none",
		"--allow-remote=none",
		"--allow-file=none",
		"--allow-directory=none",
		"--registry=https://registry.npmjs.org",
	])
		assert.ok(args.includes(flag), flag);
	assert.ok(!args.includes("--package-lock-only"));
	assert.ok(!args.includes("--force"));
	const evidence = commands.map((c) => c.args.join(" "));
	for (const command of [
		"run check",
		"run typecheck",
		"run test:coverage",
		"run build:football",
		"run test:e2e:football -- --project=phone",
		"run test:e2e:football -- --project=tablet",
	])
		assert.ok(evidence.includes(command), command);
});

test("candidate Docker boundary uses pinned image, non-root, private namespaces and read-only mounts", () => {
	const args = containerRunArgs(
		"fixture",
		"/tmp/fixture-source",
		"/tmp/fixture-node",
		"/match-planner/",
	);
	assert.ok(
		args.includes(
			"mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e4815b5ff11cda4a541946976a4d75be8ad3aa034198628327e1e251067d79e",
		),
	);
	for (const flag of [
		"--read-only",
		"--cap-drop=ALL",
		"--security-opt=no-new-privileges",
		"--user=1000:1000",
		"--network=bridge",
		"--ipc=private",
		"--rm",
		"--platform=linux/amd64",
	])
		assert.ok(args.includes(flag), flag);
	assert.deepEqual(
		args.filter((a) => a.startsWith("type=bind,")),
		[
			"type=bind,source=/tmp/fixture-source,target=/inputs,readonly",
			"type=bind,source=/tmp/fixture-node,target=/toolchain,readonly",
		],
	);
	for (const forbidden of [
		"--privileged",
		"--network=host",
		"--pid=host",
		"/var/run/docker.sock",
		"GITHUB_TOKEN",
		"ACTIONS_RUNTIME_TOKEN",
		"--env-file",
	])
		assert.ok(!args.join(" ").includes(forbidden), forbidden);
});
