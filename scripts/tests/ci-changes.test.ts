import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedPaths, requiresE2E } from "../ci-changes.ts";

function releaseDocuments(version: string): Record<string, unknown> {
	return {
		"package.json": { version, scripts: { test: "test" } },
		"package-lock.json": {
			version,
			packages: {
				"": { version },
				"node_modules/example": { version: "1.0.0" },
			},
		},
		".release-please-manifest.json": { ".": version },
	};
}

const before = releaseDocuments("0.28.0");
const paths = new Set([...Object.keys(before), "CHANGELOG.md"]);
const reader =
	(after = releaseDocuments("0.29.0")) =>
	(path: string, isAfter: boolean): unknown =>
		structuredClone((isAfter ? after : before)[path]);

test("only exact allowlisted documentation may skip", () => {
	assert.equal(
		requiresE2E(new Set(["README.md", "e2e/README.md"]), false, reader()),
		false,
	);
	for (const path of [
		"LICENSE",
		"src/unexpected.md",
		"tests/support/matchFiles.ts",
		".github/workflows/ci.yml",
		".github/workflows/football-ci.yml",
		"scripts/ci_changes.py",
		"scripts/ci-changes.ts",
		"future.config",
		"public/a\nREADME.md",
		"tests/scheduler.test.ts",
	]) {
		assert.equal(requiresE2E(new Set([path]), false, reader()), true, path);
	}
	assert.equal(requiresE2E(new Set(), false, reader()), true);
});

test("genuine release metadata skip requires exact trusted change set", () => {
	assert.equal(requiresE2E(paths, true, reader()), false);
	assert.equal(requiresE2E(paths, false, reader()), true);
	assert.equal(
		requiresE2E(new Set([...paths, "src/core/clock.ts"]), true, reader()),
		true,
	);
	assert.equal(
		requiresE2E(
			new Set([...paths].filter((path) => path !== "package-lock.json")),
			true,
			reader(),
		),
		true,
	);
});

test("changed scripts, dependencies, invalid versions and malformed metadata require full E2E", () => {
	const after = releaseDocuments("0.29.0");
	const invalid = [
		{
			...after,
			"package.json": { version: "0.29.0", scripts: { test: "changed" } },
		},
		{
			...after,
			"package-lock.json": {
				version: "0.29.0",
				packages: {
					"": { version: "0.29.0" },
					"node_modules/example": { version: "2.0.0" },
				},
			},
		},
		{ ...after, ".release-please-manifest.json": { ".": "0.30.0" } },
		{ ...after, "package.json": {} },
		{ ...after, "package-lock.json": [] },
		{
			...after,
			"package-lock.json": { version: "0.29.0", packages: { "": null } },
		},
		releaseDocuments("0.28.0"),
		releaseDocuments("0.29.0\n"),
		releaseDocuments("0.29.0-beta.1"),
		releaseDocuments("00.29.0"),
	];
	for (const fixture of invalid)
		assert.equal(requiresE2E(paths, true, reader(fixture)), true);
	assert.equal(
		requiresE2E(paths, true, () => {
			throw new Error("missing");
		}),
		true,
	);
});

test("JSON key ordering does not cause a false behavior difference", () => {
	const after = releaseDocuments("0.29.0");
	after["package.json"] = { scripts: { test: "test" }, version: "0.29.0" };
	after["package-lock.json"] = {
		packages: {
			"node_modules/example": { version: "1.0.0" },
			"": { version: "0.29.0" },
		},
		version: "0.29.0",
	};
	assert.equal(requiresE2E(paths, true, reader(after)), false);
});

test("actual git fixture preserves rename and newline paths; invalid refs fail closed", () => {
	const repo = mkdtempSync(join(tmpdir(), "ci-changes-"));
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", repo, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	try {
		git("init", "-q");
		git("config", "user.name", "CI fixture");
		git("config", "user.email", "test@example.invalid");
		git("config", "commit.gpgsign", "false");
		writeFileSync(join(repo, "source.ts"), "source");
		git("add", ".");
		git("commit", "-qm", "base");
		const base = git("rev-parse", "HEAD");
		git("mv", "source.ts", "README.md");
		writeFileSync(join(repo, "a\nREADME.md"), "other");
		git("add", ".");
		git("commit", "-qm", "rename");
		const head = git("rev-parse", "HEAD");
		const result = changedPaths(repo, base, head);
		assert.equal(result.common, base);
		assert.deepEqual(
			result.paths,
			new Set(["README.md", "source.ts", "a\nREADME.md"]),
		);
		assert.equal(requiresE2E(result.paths, false, reader()), true);
		assert.throws(() => changedPaths(repo, "invalid", head));
		assert.throws(() => changedPaths(repo, "--all", head));
		const output = join(repo, "output.txt");
		const command = [join(import.meta.dirname, "../ci-changes.ts")];
		const env = {
			...process.env,
			BASE_SHA: base,
			HEAD_SHA: head,
			RELEASE_CANDIDATE: "false",
			GITHUB_OUTPUT: output,
		};
		execFileSync(process.execPath, command, { cwd: repo, env });
		assert.equal(readFileSync(output, "utf8"), "e2e=true\n");
		rmSync(output);
		assert.throws(() =>
			execFileSync(process.execPath, command, {
				cwd: repo,
				env: { ...env, BASE_SHA: "--all" },
				stdio: "ignore",
			}),
		);
		assert.equal(existsSync(output), false);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
