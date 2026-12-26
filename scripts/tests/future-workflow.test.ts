import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { workflowErrors } from "../check-dependencies.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const workflows = resolve(ROOT, ".github/workflows");
const workflow = readFileSync(
	resolve(workflows, "future-compatibility.yml"),
	"utf8",
);

test("future workflow is read-only, exact-main scheduled/manual and never a production artifact consumer", () => {
	assert.deepEqual(workflowErrors(workflow, ROOT), []);
	assert.match(
		workflow,
		/\non:\n {2}schedule:\n {4}- cron: "[^"]+"\n {2}workflow_dispatch:\n/,
	);
	assert.match(workflow, /\npermissions:\n {2}contents: read\n\n/);
	assert.match(
		workflow,
		/if: github\.ref == 'refs\/heads\/main' && github\.ref_protected/,
	);
	assert.match(
		workflow,
		/ref: \$\{\{ github\.sha \}\}\s+persist-credentials: false/,
	);
	assert.match(workflow, /package-manager-cache: false/);
	assert.doesNotMatch(
		workflow,
		/\b(?:contents|pages|id-token|actions|pull-requests|issues): write|secrets\.|pull_request_target|workflow_run|continue-on-error|git push|deploy-pages|release-please/,
	);
	assert.match(
		workflow,
		/if: success\(\) && steps\.generate\.outcome == 'success'/,
	);
	assert.ok(
		workflow.indexOf("name: Save diagnostic metadata") <
			workflow.indexOf("name: Test verified candidate"),
	);
	assert.match(workflow, /retention-days: 7/);
	assert.match(
		workflow,
		/container_smoke:\n[^\n]*\n\s+type: boolean\n\s+default: false/,
	);
	assert.match(
		workflow,
		/if: github.event_name == 'workflow_dispatch' && inputs.container_smoke/,
	);
	for (const file of [
		"release.yml",
		"pr-preview.yml",
		"pages-publish.yml",
		"preview-build-v2.yml",
	]) {
		const source = readFileSync(resolve(workflows, file), "utf8");
		assert.doesNotMatch(
			source,
			/future-lock-|future-execution-|future-compatibility\.yml/,
		);
	}
});
test("exact checkout guard refuses unprotected ref and wrong SHA", () => {
	const guard = workflow
		.split("name: Confirm exact protected source")[1]
		?.split("\n      - name: Read stable Node pin")[0]
		?.split("run: |\n")[1]
		?.trim();
	assert.ok(guard);
	const repo = mkdtempSync(join(tmpdir(), "future-guard-"));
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
		writeFileSync(join(repo, "source.txt"), "fixture");
		git("add", ".");
		git("commit", "-qm", "fixture");
		const head = git("rev-parse", "HEAD");
		for (const [ref, protectedRef, sha, expected] of [
			["refs/heads/main", "true", head, 0],
			["refs/heads/main", "false", head, 1],
			["refs/heads/future/demo", "true", head, 1],
			["refs/heads/main", "true", "a".repeat(40), 1],
		] as const) {
			const status: number | null = spawnSync("bash", ["-eu", "-c", guard], {
				cwd: repo,
				env: {
					...process.env,
					GITHUB_REF: ref,
					GITHUB_REF_PROTECTED: protectedRef,
					GITHUB_SHA: sha,
				},
			}).status;
			assert.equal(status, expected);
		}
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
