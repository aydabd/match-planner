import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { workflowErrors } from "../check-dependencies.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (file: string) =>
	readFileSync(join(ROOT, ".github/workflows", file), "utf8");
const release = read("release.yml");
const ci = read("ci.yml");
const footballDevice = read("football-e2e-device.yml");
const upload =
	"actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2";
const releaseBuild =
	release.split("\n  build:\n")[1]?.split("\n  release:\n")[0] ?? "";
const ciCheck = ci.split("\n  test:\n")[1]?.split("\n  plan:\n")[0] ?? "";
const command = [
	"set -euo pipefail",
	'[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]',
	"npm run build:football",
	'node scripts/sport-build-artifact.ts "$GITHUB_SHA" > "$RUNNER_TEMP/sport-artifact.json"',
].join("\n          ");

// Exact step structure, not a YAML parser. These curated workflows use this
// formatting; a change to the trusted step must update the regression explicitly.
function bindingStep(base: string, phoneOnly = false): string {
	return [
		"      - name: Build and verify selected sport artifact",
		...(phoneOnly ? ["        if: inputs.project == 'phone'"] : []),
		"        env:",
		"          MATCHPLANNER_SPORT: football",
		`          BASE_PATH: ${base}`,
		"        run: |",
		`          ${command}`,
	].join("\n");
}
function uploadStep(name: string, path: string): string {
	return [
		`      - uses: ${upload}`,
		"        with:",
		`          name: ${name}`,
		`          path: ${path}`,
		"          if-no-files-found: error",
		"          retention-days: 30",
	].join("\n");
}

test("trusted release build binds the same checked-out SHA, football and base to a separate manifest artifact", () => {
	assert.deepEqual(workflowErrors(release, ROOT), []);
	assert.match(
		release,
		/\non:\n {2}push:\n {4}branches: \[main\]\n\npermissions:\n {2}contents: read\n/,
	);
	assert.match(releaseBuild, /if: needs\.plan\.outputs\.release == 'true'/);
	assert.match(releaseBuild, /persist-credentials: false/);
	assert.doesNotMatch(
		releaseBuild,
		/permissions:|continue-on-error|secrets\.|git push|deploy-pages|release-please-action/,
	);
	const binding = bindingStep(`/\${{ github.event.repository.name }}/`);
	const site = uploadStep(`release-site-\${{ github.sha }}`, "dist/");
	const sidecar = uploadStep(
		`release-manifest-football-\${{ github.sha }}`,
		`\${{ runner.temp }}/sport-artifact.json`,
	);
	assert.ok(
		releaseBuild.includes(binding),
		"release build+manifest binding must be a single exact shell step",
	);
	assert.ok(releaseBuild.includes(site), "existing site artifact unchanged");
	assert.ok(
		releaseBuild.includes(sidecar),
		"manifest separate, pinned, same retention, fail closed",
	);
	assert.ok(releaseBuild.indexOf(binding) < releaseBuild.indexOf(site));
	assert.ok(releaseBuild.indexOf(site) < releaseBuild.indexOf(sidecar));
	const downstream = release.split("\n  release:\n")[1] ?? "";
	assert.doesNotMatch(
		downstream,
		/sport-artifact\.json|release-manifest-football/,
	);
});

test("selected Football phone job exercises the root binding without publication", () => {
	assert.deepEqual(workflowErrors(ci, ROOT), []);
	assert.deepEqual(workflowErrors(footballDevice, ROOT), []);
	assert.match(
		ci,
		/\non:\n {2}pull_request:\n\npermissions:\n {2}contents: read\n/,
	);
	assert.match(ciCheck, /name: Check/);
	assert.doesNotMatch(ciCheck, /build:football|sport-artifact\.json/);
	const binding = bindingStep("/", true);
	assert.ok(
		footballDevice.includes(binding),
		"selected Football phone uses the same command with the local root base",
	);
	assert.equal(footballDevice.split(binding).length, 2);
	const install = footballDevice.indexOf("npm ci --ignore-scripts");
	const browser = footballDevice.indexOf("name: Install Chromium");
	assert.ok(install >= 0 && install < footballDevice.indexOf(binding));
	assert.ok(footballDevice.indexOf(binding) < browser);
	assert.doesNotMatch(
		footballDevice.replace(binding, ""),
		/sport-artifact\.json|release-manifest-football/,
	);
	assert.doesNotMatch(
		footballDevice,
		/continue-on-error|secrets\.|git push|deploy-pages|release-please-action/,
	);
	assert.doesNotMatch(
		ciCheck,
		/upload-artifact|permissions:|continue-on-error|secrets\.|git push|deploy-pages|release-please-action/,
	);
	assert.doesNotMatch(
		read("pages-publish.yml"),
		/sport-artifact\.json|release-manifest-football/,
	);
	assert.doesNotMatch(
		read("preview-build-v2.yml"),
		/sport-artifact\.json|release-manifest-football/,
	);
});

test("binding step rejects wrong checkout and stops if build or manifest fails", () => {
	const actual = releaseBuild
		.split("name: Build and verify selected sport artifact")[1]
		?.split("\n      - uses:")[0]
		?.split("run: |\n")[1]
		?.trim();
	assert.ok(actual, "actual release shell step is required");
	const repo = mkdtempSync(join(tmpdir(), "manifest-binding-"));
	try {
		const git = (...args: string[]) =>
			execFileSync("git", ["-C", repo, ...args], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
			}).trim();
		git("init", "-q");
		git("config", "user.name", "Fixture");
		git("config", "user.email", "fixture@example.invalid");
		git("config", "commit.gpgsign", "false");
		writeFileSync(join(repo, "file"), "fixture");
		git("add", ".");
		git("commit", "-qm", "fixture");
		const head = git("rev-parse", "HEAD");
		const bin = join(repo, "bin");
		const temp = join(repo, "temp");
		mkdirSync(bin);
		mkdirSync(temp);
		writeFileSync(
			join(bin, "npm"),
			'#!/bin/sh\n[ "$1 $2" = "run build:football" ] || exit 10\n[ "$FAIL_BUILD" != 1 ] || exit 11\nprintf built > "$RUNNER_TEMP/built"\n',
			{ mode: 0o700 },
		);
		writeFileSync(
			join(bin, "node"),
			'#!/bin/sh\n[ "$1" = scripts/sport-build-artifact.ts ] && [ "$2" = "$GITHUB_SHA" ] && [ -f "$RUNNER_TEMP/built" ] || exit 12\n[ "$FAIL_MANIFEST" != 1 ] || exit 13\nprintf "%s" "$GITHUB_SHA"\n',
			{ mode: 0o700 },
		);
		for (const [sha, failBuild, failManifest, expected] of [
			["a".repeat(40), "0", "0", false],
			[head, "1", "0", false],
			[head, "0", "1", false],
			[head, "0", "0", true],
		] as const) {
			for (const f of ["built", "sport-artifact.json"])
				rmSync(join(temp, f), { force: true });
			const status: number | null = spawnSync("bash", ["-c", actual], {
				cwd: repo,
				env: {
					PATH: `${bin}:${process.env.PATH ?? ""}`,
					GITHUB_SHA: sha,
					RUNNER_TEMP: temp,
					FAIL_BUILD: failBuild,
					FAIL_MANIFEST: failManifest,
				},
				stdio: "ignore",
			}).status;
			assert.equal(status === 0, expected);
			if (expected)
				assert.equal(
					readFileSync(join(temp, "sport-artifact.json"), "utf8"),
					head,
				);
			else if (failManifest !== "1")
				assert.ok(!existsSync(join(temp, "sport-artifact.json")));
		}
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
