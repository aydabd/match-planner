import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { previewPlan } from "../preview-plan.ts";

const slug = "match-planner";
const pr = "123";
const unaffected = { affected: false, reason: "unaffected" };
const script = resolve(import.meta.dirname, "../preview-plan.ts");

function fixture(t: TestContext, versions = true) {
	const repo = mkdtempSync(join(tmpdir(), "mp-preview-plan-"));
	t.after(() => rmSync(repo, { recursive: true, force: true }));
	const git = (...args: string[]) =>
		execFileSync(
			"git",
			[
				"-C",
				repo,
				"-c",
				"user.name=Fixture",
				"-c",
				"user.email=fixture@example.invalid",
				"-c",
				"commit.gpgsign=false",
				...args,
			],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
		).trim();
	const write = (path: string, value: string | Buffer) => {
		const file = join(repo, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, value);
	};
	const commit = (message: string) => {
		git("add", "-A");
		git("commit", "--allow-empty", "-qm", message);
		return git("rev-parse", "HEAD");
	};
	git("init", "-q");
	write("README.md", "base\n");
	if (versions) {
		write("package.json", '{"version":"0.28.0"}\n');
		write("src/sports/basketball/version.txt", "0.1.0\n");
		write("src/sports/handball/version.txt", "0.2.0\n");
	}
	const base = commit("base");
	return { repo, git, write, commit, base };
}

function selected(
	head: string,
	sport: string,
	version: string,
	reason = "owned-path",
) {
	return {
		affected: true,
		reason,
		version,
		basePath: `/${slug}/pulls/${pr}/commits/sha-${head}/${sport}/`,
	};
}

test("shared changes use each selected version from the exact head, not the worktree", (t) => {
	const { repo, write, commit, base } = fixture(t);
	write("README.md", "shared change\n");
	write("src/sports/handball/version.txt", "0.3.0\n");
	const head = commit("shared change");
	write("package.json", '{"version":"9.9.9"}');
	write("src/sports/basketball/version.txt", "9.9.9");
	write("src/sports/handball/version.txt", "9.9.9");
	assert.deepEqual(previewPlan(repo, base, head, slug, pr), {
		common: base,
		base,
		commit: head,
		repository: slug,
		pr,
		football: selected(head, "football", "0.28.0", "shared-or-unknown-path"),
		basketball: selected(head, "basketball", "0.1.0", "shared-or-unknown-path"),
		handball: selected(head, "handball", "0.3.0", "shared-or-unknown-path"),
	});
});

test("empty changes and unselected sport metadata need no version reads", (t) => {
	const { repo, write, commit, base } = fixture(t, false);
	assert.deepEqual(previewPlan(repo, base, base, slug, pr), {
		common: base,
		base,
		commit: base,
		repository: slug,
		pr,
		football: unaffected,
		basketball: unaffected,
		handball: unaffected,
	});
	write("src/sports/basketball/version.txt", "0.4.0");
	const head = commit("basketball only");
	const plan = previewPlan(repo, base, head, slug, pr);
	assert.deepEqual(plan.football, unaffected);
	assert.deepEqual(plan.basketball, selected(head, "basketball", "0.4.0"));
	assert.deepEqual(plan.handball, unaffected);
});

test("plan identifies the exact base even when its merge base is older", (t) => {
	const { repo, git, write, commit, base } = fixture(t);
	write("src/sports/basketball/feature.ts", "// feature");
	const head = commit("feature");
	git("checkout", "--detach", base);
	write("src/sports/handball/other.ts", "// other branch");
	const newerBase = commit("base update");
	const plan = previewPlan(repo, newerBase, head, slug, pr);
	assert.equal(plan.common, base);
	assert.equal(plan.base, newerBase);
	assert.equal(plan.commit, head);
});

test("real cross-sport rename selects both owners", (t) => {
	const { repo, git, write, commit } = fixture(t);
	write("src/sports/football/old.ts", "// fixture\n");
	mkdirSync(join(repo, "src/sports/handball"), { recursive: true });
	const base = commit("rename base");
	git("mv", "src/sports/football/old.ts", "src/sports/handball/new.ts");
	const head = commit("cross-owner rename");
	const plan = previewPlan(repo, base, head, slug, pr);
	assert.deepEqual(plan.football, selected(head, "football", "0.28.0"));
	assert.deepEqual(plan.basketball, unaffected);
	assert.deepEqual(plan.handball, selected(head, "handball", "0.2.0"));
});

test("selected text metadata rejects malformed, oversized, missing and symbolic blobs", (t) => {
	const { repo, write, commit, base } = fixture(t);
	const path = "src/sports/basketball/version.txt";
	for (const value of [
		"0.1.0\n\n",
		"0.1.0+build",
		"0.1.0-rc.1",
		"0.1.0\0",
		Buffer.from([0xff]),
		Buffer.alloc(64 * 1024 + 1, 0x31),
	]) {
		write(path, value);
		assert.throws(() => previewPlan(repo, base, commit("invalid"), slug, pr));
	}
	rmSync(join(repo, path));
	assert.throws(() => previewPlan(repo, base, commit("missing"), slug, pr));
	symlinkSync("0.1.0", join(repo, path));
	assert.throws(() => previewPlan(repo, base, commit("symlink"), slug, pr));
});

test("selected JSON version must be an exact stable string", (t) => {
	const { repo, write, commit, base } = fixture(t);
	for (const contents of [
		'{"version":1}',
		'{"version":"0.28.1\\n"}',
		'{"version":"0.28.1+build"}',
		"{}",
		"{",
	]) {
		write("package.json", contents);
		assert.throws(() =>
			previewPlan(repo, base, commit("invalid JSON"), slug, pr),
		);
	}
});

test("CLI accepts exact identity only and fails closed without partial output", (t) => {
	const { repo, git, base } = fixture(t, false);
	git("tag", "-a", "fixture-tag", "-m", "tag", base);
	const tag = git("rev-parse", "fixture-tag");
	const run = (
		baseSha: string,
		headSha: string,
		name: string,
		number: string,
	) =>
		spawnSync(
			process.execPath,
			[script, repo, baseSha, headSha, name, number],
			{
				encoding: "utf8",
			},
		);
	const pass = run(base, base, slug, pr);
	assert.equal(pass.status, 0, pass.stderr);
	assert.deepEqual(
		JSON.parse(pass.stdout),
		previewPlan(repo, base, base, slug, pr),
	);
	for (const [baseSha, headSha, name, number] of [
		["main", base, slug, pr],
		[base, `${base}\n`, slug, pr],
		[base, "a".repeat(40), slug, pr],
		[tag, base, slug, pr],
		[base, tag, slug, pr],
		[base, base, "owner/repo", pr],
		[base, base, "match-planner.", pr],
		[base, base, slug, "0"],
		[base, base, slug, "0123"],
		[base, base, slug, `${pr}\n`],
	] as const) {
		const failure = run(baseSha, headSha, name, number);
		assert.equal(failure.status, 1, failure.stderr);
		assert.equal(failure.stdout, "");
	}
});
