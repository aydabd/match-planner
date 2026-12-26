import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { ciSportPlan } from "../ci-sport-plan.ts";

function fixture(paths: string[]) {
	const repo = mkdtempSync(join(tmpdir(), "ci-sport-plan-"));
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", repo, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	git("init", "-q");
	git("config", "user.name", "CI fixture");
	git("config", "user.email", "test@example.invalid");
	git("config", "commit.gpgsign", "false");
	writeFileSync(join(repo, "initial.txt"), "base");
	git("add", ".");
	git("commit", "-qm", "base");
	const base = git("rev-parse", "HEAD");
	for (const path of paths) {
		mkdirSync(dirname(join(repo, path)), { recursive: true });
		writeFileSync(join(repo, path), "changed");
	}
	git("add", ".");
	git("commit", "--allow-empty", "-qm", "source");
	const head = git("rev-parse", "HEAD");
	const merge = git(
		"commit-tree",
		"HEAD^{tree}",
		"-p",
		base,
		"-p",
		head,
		"-m",
		"tested merge",
	);
	git("checkout", "--detach", merge);
	return { repo, git, base, head, merge };
}

const scenarios = [
	{
		paths: [],
		expected: { football: false, basketball: false, handball: false },
	},
	{
		paths: ["tests/football/example.test.ts"],
		expected: { football: true, basketball: false, handball: false },
	},
	{
		paths: ["src/sports/basketball/example.ts"],
		expected: { football: false, basketball: true, handball: false },
	},
	{
		paths: ["e2e/handball/example.spec.ts"],
		expected: { football: false, basketball: false, handball: true },
	},
	{
		paths: [
			"tests/football/example.test.ts",
			"src/sports/basketball/example.ts",
		],
		expected: { football: true, basketball: true, handball: false },
	},
	{
		paths: ["src/sports/handball/example.ts", "tests/policy.test.ts"],
		expected: { football: true, basketball: true, handball: true },
	},
	{
		paths: ["unknown.future"],
		expected: { football: true, basketball: true, handball: true },
	},
];

test("exact tested merge yields explicit owner selections", () => {
	for (const { paths, expected } of scenarios) {
		const { repo, base, head, merge } = fixture(paths);
		try {
			assert.deepEqual(
				ciSportPlan(repo, base, head, merge),
				expected,
				paths.join(", "),
			);
		} finally {
			rmSync(repo, { recursive: true, force: true });
		}
	}
});

test("inconsistent Git identity and parent order are rejected", () => {
	const { repo, git, base, head, merge } = fixture([
		"tests/football/example.test.ts",
	]);
	try {
		const blob = git("rev-parse", "HEAD:initial.txt");
		for (const [b, h, m] of [
			["", head, merge],
			[base, `${head}\n`, merge],
			[base, head, "--all"],
			[blob, head, merge],
			[base, blob, merge],
			[base, head, blob],
			["0".repeat(40), head, merge],
			[base, head, head],
			[head, base, merge],
		] as const) {
			assert.throws(() => ciSportPlan(repo, b, h, m));
		}
		git("checkout", "--detach", head);
		assert.throws(() => ciSportPlan(repo, base, head, merge));
		assert.throws(() => ciSportPlan(repo, base, head, head));
		const reversed = git(
			"commit-tree",
			"HEAD^{tree}",
			"-p",
			head,
			"-p",
			base,
			"-m",
			"wrong order",
		);
		git("checkout", "--detach", reversed);
		assert.throws(() => ciSportPlan(repo, base, head, reversed));
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test("selection measures actual tested merge against base, not the source branch", () => {
	const { repo, git, base, head } = fixture(["tests/football/example.test.ts"]);
	try {
		git("checkout", "--detach", base);
		mkdirSync(join(repo, "tests/basketball"), { recursive: true });
		writeFileSync(join(repo, "tests/basketball/base.test.ts"), "base-only");
		git("add", ".");
		git("commit", "-qm", "diverged base");
		const otherBase = git("rev-parse", "HEAD");
		git("merge", "--no-ff", "-m", "tested merge", head);
		const merged = git("rev-parse", "HEAD");
		assert.notEqual(
			git("rev-parse", `${merged}^{tree}`),
			git("rev-parse", `${head}^{tree}`),
		);
		assert.deepEqual(ciSportPlan(repo, otherBase, head, merged), {
			football: true,
			basketball: false,
			handball: false,
		});
		// If another path is present in the tested merge, it cannot be ignored.
		mkdirSync(join(repo, "tests/handball"), { recursive: true });
		writeFileSync(join(repo, "tests/handball/merged.test.ts"), "merge-only");
		git("add", ".");
		const altered = git(
			"commit-tree",
			git("write-tree"),
			"-p",
			otherBase,
			"-p",
			head,
			"-m",
			"modified merge",
		);
		git("checkout", "--detach", altered);
		assert.deepEqual(ciSportPlan(repo, otherBase, head, altered), {
			football: true,
			basketball: false,
			handball: true,
		});
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test("CLI writes exactly three boolean outputs on success and none on failure", () => {
	const { repo, base, head, merge } = fixture([
		"tests/handball/example.test.ts",
	]);
	try {
		const output = join(repo, "output.txt");
		const command = [join(import.meta.dirname, "../ci-sport-plan.ts")];
		const env = {
			...process.env,
			BASE_SHA: base,
			HEAD_SHA: head,
			GITHUB_SHA: merge,
			GITHUB_OUTPUT: output,
		};
		execFileSync(process.execPath, command, { cwd: repo, env });
		assert.equal(
			readFileSync(output, "utf8"),
			"football=false\nbasketball=false\nhandball=true\n",
		);
		rmSync(output);
		for (const invalid of [
			{ GITHUB_SHA: head },
			{ BASE_SHA: "" },
			{ GITHUB_OUTPUT: "" },
		]) {
			assert.throws(() =>
				execFileSync(process.execPath, command, {
					cwd: repo,
					env: { ...env, ...invalid },
					stdio: "ignore",
				}),
			);
			assert.equal(existsSync(output), false);
		}
		const missingRepo = mkdtempSync(join(tmpdir(), "ci-sport-plan-missing-"));
		try {
			assert.throws(() =>
				execFileSync(process.execPath, command, {
					cwd: missingRepo,
					env,
					stdio: "ignore",
				}),
			);
			assert.equal(existsSync(output), false);
		} finally {
			rmSync(missingRepo, { recursive: true, force: true });
		}
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
