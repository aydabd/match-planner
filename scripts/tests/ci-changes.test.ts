import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedPaths } from "../ci-changes.ts";
import { sportImpact } from "../sport-impact.ts";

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
		assert.throws(() => changedPaths(repo, "invalid", head));
		assert.throws(() => changedPaths(repo, "--all", head));
		const blob = git("rev-parse", "HEAD:README.md");
		const invalidTree = execFileSync("git", ["-C", repo, "mktree", "-z"], {
			input: Buffer.concat([
				Buffer.from(`100644 blob ${blob}\tinvalid`),
				Buffer.from([0xff, 0]),
			]),
			encoding: "utf8",
		}).trim();
		const invalidHead = git(
			"commit-tree",
			invalidTree,
			"-p",
			head,
			"-m",
			"invalid",
		);
		assert.throws(() => changedPaths(repo, base, invalidHead), /utf-8/i);
		mkdirSync(join(repo, "src/sports/football"), { recursive: true });
		mkdirSync(join(repo, "src/sports/basketball"), { recursive: true });
		writeFileSync(join(repo, "src/sports/football/old.ts"), "sport source");
		git("add", ".");
		git("commit", "-qm", "sport source");
		const sportBase = git("rev-parse", "HEAD");
		git("mv", "src/sports/football/old.ts", "src/sports/basketball/new.ts");
		git("commit", "-qm", "move owner");
		const sportHead = git("rev-parse", "HEAD");
		assert.deepEqual(
			sportImpact(changedPaths(repo, sportBase, sportHead).paths),
			{
				football: { affected: true, reason: "owned-path" },
				basketball: { affected: true, reason: "owned-path" },
				handball: { affected: false, reason: "unaffected" },
			},
		);
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
