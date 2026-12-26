import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";

const workflows = new URL("../../.github/workflows/", import.meta.url);

function workflow(name: string): string {
	return readFileSync(new URL(name, workflows), "utf8");
}

/** Execute the real YAML block, stripping only its marker indentation. */
function inlineGuard(source: string, marker: string): string {
	const lines = source.split("\n");
	const beginMarker = `# BEGIN ${marker}`;
	const endMarker = `# END ${marker}`;
	const starts = lines.flatMap((line, i) =>
		line.trim() === beginMarker ? [i] : [],
	);
	const ends = lines.flatMap((line, i) =>
		line.trim() === endMarker ? [i] : [],
	);
	assert.equal(starts.length, 1, beginMarker);
	assert.equal(ends.length, 1, endMarker);
	const [start] = starts;
	const [end] = ends;
	assert.ok(start !== undefined && end !== undefined);
	assert.ok(start < end - 1, "Expected a nonempty inline guard");
	const begin = lines[start];
	assert.ok(begin);
	const indent = begin.slice(0, begin.indexOf(beginMarker));
	assert.equal(lines[end], indent + endMarker);
	return lines
		.slice(start + 1, end)
		.map((line) => {
			if (!line.trim()) return "";
			assert.ok(line.startsWith(indent), "Guard indentation changed");
			return line.slice(indent.length);
		})
		.join("\n");
}

function execute(
	script: string,
	values: Record<string, string>,
	cwd?: string,
): number {
	const result = spawnSync("bash", ["-eu", "-c", script], {
		...(cwd === undefined ? {} : { cwd }),
		env: { PATH: process.env.PATH, ...values },
		encoding: "utf8",
		timeout: 10000,
	});
	assert.ifError(result.error);
	assert.equal(result.signal, null, "Guard process must complete normally");
	assert.ok(result.status !== null, "Guard process must report an exit status");
	return result.status;
}

function assertBefore(source: string, first: string, second: string): void {
	const firstIndex = source.indexOf(first);
	const secondIndex = source.indexOf(second);
	assert.ok(
		firstIndex >= 0 && secondIndex >= 0 && firstIndex < secondIndex,
		`${first} must precede ${second}`,
	);
}

test("required sport gates bind each decision to its own call result", () => {
	const ci = workflow("ci.yml");
	for (const [sport, job, name] of [
		["football", "e2e", "E2E"],
		["basketball", "basketball_gate", "Basketball build and browser"],
		["handball", "handball_gate", "Handball build and browser"],
	]) {
		const gate = ci.split(`\n  ${job}:\n`)[1]?.split(/\n {2}[a-z_]+:\n/)[0];
		assert.ok(gate, job);
		for (const expected of [
			`name: ${name}`,
			`needs: [plan, ${sport}]`,
			`if: \${{ always() }}`,
			`PLAN_RESULT: \${{ needs.plan.result }}`,
			`SELECTED: \${{ needs.plan.outputs.${sport} }}`,
			`RESULT: \${{ needs.${sport}.result }}`,
		]) {
			assert.ok(gate.includes(expected), expected);
		}
		assert.ok(!gate.includes("uses:"));
		assert.ok(
			gate.includes(
				sport === "football"
					? "run: &sport_result_guard |"
					: "run: *sport_result_guard",
			),
		);
		const caller = ci.split(`\n  ${sport}:\n`)[1]?.split(/\n {2}[a-z_]+:\n/)[0];
		assert.ok(caller, sport);
		assert.ok(
			caller.includes(
				`needs.plan.result == 'success' && needs.plan.outputs.${sport} == 'true'`,
			),
		);
		assert.ok(caller.includes(`uses: ./.github/workflows/${sport}-ci.yml`));
		assert.match(workflow(`${sport}-ci.yml`), /\non:\n {2}workflow_call:\n/);
	}
});

test("actual sport result guard accepts only a passing selection or explicit skip", () => {
	const script = inlineGuard(workflow("ci.yml"), "SPORT RESULT GUARD");
	const statuses = ["success", "failure", "cancelled", "skipped", ""];
	for (const plan of statuses)
		for (const selected of ["true", "false", "", "unexpected"])
			for (const result of statuses) {
				const expected =
					plan === "success" &&
					((selected === "true" && result === "success") ||
						(selected === "false" && result === "skipped"));
				const values = {
					PLAN_RESULT: plan,
					SELECTED: selected,
					RESULT: result,
				};
				assert.equal(
					execute(script, values),
					expected ? 0 : 1,
					JSON.stringify(values),
				);
			}
});

test("future branches cannot enter main", () => {
	const guard = inlineGuard(workflow("ci.yml"), "FUTURE BRANCH GUARD");
	const cases = [
		["future/compatibility", "main", 1],
		["Future/compatibility", "main", 1],
		["future/test-preview", "main", 1],
		["future/compatibility", "future/next", 0],
		["feat/match", "main", 0],
		["refactor/future-guard", "main", 0],
		["", "main", 1],
		["feat/match", "", 1],
	] as const;
	for (const [source, base, expected] of cases)
		assert.equal(
			execute(guard, { SOURCE_BRANCH: source, BASE_BRANCH: base }),
			expected,
			JSON.stringify({ source, base }),
		);
});

test("release plan accepts only stable versions", () => {
	const release = workflow("release.yml");
	const guard = inlineGuard(release, "STABLE VERSION GUARD");
	for (const version of ["0.28.0", "1.0.0", "12.34.56"])
		assert.equal(execute(guard, { version }), 0, version);
	for (const version of [
		"",
		"v1.0.0",
		"1.0",
		"1.0.0-rc.1",
		"1.0.0+build",
		"01.0.0",
		"1.0.0\nrelease=true",
	])
		assert.notEqual(execute(guard, { version }), 0, version);
	assert.ok(release.includes("branches: [main]"));
	assertBefore(
		release,
		"# END STABLE VERSION GUARD",
		'echo "version=$version"',
	);
	assertBefore(release, "# END STABLE VERSION GUARD", "git ls-remote --tags");
});

test("raw package version is not normalized by shell substitution", (t) => {
	const release = workflow("release.yml");
	const extraction = release
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("version=$(node "));
	assert.equal(extraction.length, 1, "Expected exact version extraction");
	const guard = inlineGuard(release, "STABLE VERSION GUARD");
	const [versionCommand] = extraction;
	assert.ok(versionCommand);
	const script = `${versionCommand}\n${guard}`;
	const directory = mkdtempSync(join(tmpdir(), "mp-workflow-guard-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const cases = [
		["1.2.3", true],
		["1.2.3\n", false],
		["1.2.3 ", false],
		[123, false],
		[null, false],
	] as const;
	for (const [version, valid] of cases) {
		writeFileSync(join(directory, "package.json"), JSON.stringify({ version }));
		assert.equal(
			execute(script, {}, directory) === 0,
			valid,
			JSON.stringify(version),
		);
	}
});

test("future previews cannot reach the privileged publisher", () => {
	const build = workflow("preview-build-v2.yml");
	const publish = workflow("pr-preview.yml");
	assert.ok(build.includes("branches: [main]"));
	assert.ok(build.includes("!startsWith(github.head_ref, 'future/')"));
	for (const expected of [
		"!startsWith(github.event.workflow_run.head_branch, 'future/')",
		"github.event.workflow_run.head_branch != ''",
		"github.event.workflow_run.path == '.github/workflows/preview-build-v2.yml'",
	])
		assert.ok(publish.includes(expected), expected);
	assertBefore(
		publish,
		"!startsWith(github.event.workflow_run.head_branch",
		"pages: write",
	);
});

test("future guard is in the required Check job before checkout", () => {
	const ci = workflow("ci.yml");
	assertBefore(ci, "name: Check", "# BEGIN FUTURE BRANCH GUARD");
	assertBefore(ci, "# END FUTURE BRANCH GUARD", "uses: actions/checkout");
	assert.ok(ci.includes(`SOURCE_BRANCH: \${{ github.head_ref }}`));
	assert.ok(ci.includes(`BASE_BRANCH: \${{ github.base_ref }}`));
});

test("V2 is the only active preview producer and publisher", () => {
	const producer = workflow("preview-build-v2.yml");
	assert.match(producer, /\non:\n {2}pull_request:\n {4}branches: \[main\]/);
	assert.match(
		producer,
		/\n {2}aggregate:\n {4}name: Build preview artifact\n/,
	);
	const contexts = readdirSync(workflows)
		.filter((file) => file.endsWith(".yml"))
		.flatMap((file) =>
			Array.from(
				workflow(file).matchAll(/^\s+name: Build preview artifact$/gm),
				() => file,
			),
		);
	assert.deepEqual(contexts, ["preview-build-v2.yml"]);
	assert.ok(!readdirSync(workflows).includes("preview-build.yml"));
	const publisher = workflow("pr-preview.yml");
	assert.match(
		publisher,
		/workflows: \[Preview build V2, Preview cleanup signal\]/,
	);
	assert.doesNotMatch(publisher, /publish-v1:|operation: preview\n/);
	const gate = publisher
		.split("\n  publish-v2:\n")[1]
		?.split("\n    permissions:")[0];
	assert.ok(gate);
	assert.doesNotMatch(gate, /false &&/);
	for (const expected of [
		"github.event.workflow_run.name == 'Preview build V2'",
		"github.event.workflow_run.path == '.github/workflows/preview-build-v2.yml'",
		"github.event.workflow_run.run_attempt == 1",
		"github.event.workflow_run.pull_requests[1] == null",
		"github.event.workflow_run.pull_requests[0].head.sha == github.event.workflow_run.head_sha",
	]) {
		assert.ok(gate.includes(expected), expected);
	}
	assert.match(publisher, /operation: preview-v2\n/);
	assert.match(publisher, /operation: reconcile-preview\n/);
	assert.doesNotMatch(publisher, /pull_request_target|operation: cleanup\n/);
});

test("actual preview aggregate gate requires the exact planned results", () => {
	const parts = workflow("preview-build-v2.yml").split("\n  aggregate:\n");
	assert.equal(parts.length, 2);
	const run = parts[1]?.split("\n        run: |\n");
	assert.equal(run?.length, 2);
	assert.ok(run?.[1]);
	const script = run[1]
		.trimEnd()
		.split("\n")
		.map((line) => {
			assert.ok(line.startsWith("          "));
			return line.slice(10);
		})
		.join("\n");
	const selected = {
		ELIGIBLE: "true",
		RUN_ATTEMPT: "1",
		PLAN_RESULT: "success",
		FOOTBALL_SELECTED: "true",
		BASKETBALL_SELECTED: "false",
		HANDBALL_SELECTED: "true",
		FOOTBALL_RESULT: "success",
		BASKETBALL_RESULT: "skipped",
		HANDBALL_RESULT: "success",
	};
	const ineligible = {
		...selected,
		ELIGIBLE: "false",
		FOOTBALL_SELECTED: "",
		BASKETBALL_SELECTED: "",
		HANDBALL_SELECTED: "",
		FOOTBALL_RESULT: "skipped",
		HANDBALL_RESULT: "skipped",
	};
	const cases: [Record<string, string>, number][] = [
		[selected, 0],
		[
			{
				...selected,
				FOOTBALL_SELECTED: "false",
				FOOTBALL_RESULT: "skipped",
				HANDBALL_SELECTED: "false",
				HANDBALL_RESULT: "skipped",
			},
			0,
		],
		[
			{
				...selected,
				BASKETBALL_SELECTED: "true",
				BASKETBALL_RESULT: "success",
			},
			0,
		],
		[{ ...selected, FOOTBALL_SELECTED: "" }, 1],
		[{ ...selected, BASKETBALL_SELECTED: "unexpected" }, 1],
		[{ ...selected, HANDBALL_SELECTED: "false" }, 1],
		[{ ...selected, RUN_ATTEMPT: "2" }, 1],
		[{ ...selected, FOOTBALL_RESULT: "failure" }, 1],
		[{ ...selected, HANDBALL_RESULT: "cancelled" }, 1],
		[{ ...selected, HANDBALL_RESULT: "skipped" }, 1],
		[{ ...selected, BASKETBALL_RESULT: "success" }, 1],
		[{ ...selected, PLAN_RESULT: "failure" }, 1],
		[{ ...selected, ELIGIBLE: "unexpected" }, 1],
		[ineligible, 0],
		[{ ...ineligible, FOOTBALL_SELECTED: "false" }, 1],
		[{ ...ineligible, HANDBALL_RESULT: "success" }, 1],
		[{ ...ineligible, PLAN_RESULT: "cancelled" }, 1],
	];
	for (const [values, expected] of cases)
		assert.equal(execute(script, values), expected, JSON.stringify(values));
});

test("V2 publisher prepares and verifies on the same trusted checkout and serial writer", () => {
	const publisher = workflow("pages-publish.yml");
	assert.match(
		publisher,
		/group: matchplanner-pages-publisher\n {2}queue: max/,
	);

	assert.match(publisher, /ref: \$\{\{ github\.sha \}\}/);
	assert.match(publisher, /RUN_ATTEMPT: \$\{\{ inputs\.source-attempt \}\}/);
	assert.match(
		publisher,
		/REPOSITORY_ID: \$\{\{ github\.event\.repository\.id \}\}/,
	);
	assert.match(publisher, /OPERATION: verify-preview-v2/);
	assert.match(publisher, /steps\.state\.outputs\['preview-v2'\] == 'true'/);
	assert.doesNotMatch(publisher, /npm ci|npm run|head_sha.*checkout/);
});

function linkScopeFixture(
	t: TestContext,
	change: (repo: string, git: (...args: string[]) => string) => void,
) {
	const root = mkdtempSync(join(tmpdir(), "link-scope-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const repo = join(root, "repo");
	const temp = join(root, "run");
	mkdirSync(repo);
	mkdirSync(temp);
	const gitEnv = {
		PATH: process.env.PATH,
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_AUTHOR_NAME: "Scope fixture",
		GIT_AUTHOR_EMAIL: "fixture@example.invalid",
		GIT_COMMITTER_NAME: "Scope fixture",
		GIT_COMMITTER_EMAIL: "fixture@example.invalid",
	};
	const git = (...args: string[]) =>
		execFileSync("git", args, {
			cwd: repo,
			env: gitEnv,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	git("init", "-q", "-b", "main");
	mkdirSync(join(repo, "docs"));
	mkdirSync(join(repo, "rules/alpha"), { recursive: true });
	mkdirSync(join(repo, ".github/workflows"), { recursive: true });
	writeFileSync(join(repo, "README.md"), "base");
	writeFileSync(join(repo, "CHANGELOG.md"), "history");
	writeFileSync(join(repo, "docs/a guide.md"), "a");
	writeFileSync(join(repo, "docs/b.md"), "b");
	writeFileSync(join(repo, "rules/alpha/sources.ts"), "policy");
	writeFileSync(join(repo, "links.toml"), "config");
	writeFileSync(join(repo, ".github/workflows/link-control.yml"), "workflow");
	git("add", ".");
	git("commit", "-qm", "base");
	git("checkout", "-qb", "candidate");
	change(repo, git);
	git("add", "-A");
	git("commit", "-qm", "change", "--allow-empty");
	const head = git("rev-parse", "HEAD");
	git("checkout", "-q", "main");
	// A base-only documentation change must not be attributed to the PR.
	writeFileSync(join(repo, "README.md"), "updated base");
	git("add", "README.md");
	git("commit", "-qm", "base-only change");
	const base = git("rev-parse", "HEAD");
	git("merge", "--no-ff", "-qm", "merge ref", "candidate");
	const merge = git("rev-parse", "HEAD");
	const specs = ["*.md", "rules/*/sources.ts", ":!CHANGELOG.md"];
	writeFileSync(
		join(temp, "remote-links.raw"),
		execFileSync("git", ["ls-files", "-z", "--", ...specs], {
			cwd: repo,
			env: gitEnv,
		}),
	);
	const full = readFileSync(join(temp, "remote-links.raw"), "utf8")
		.split("\0")
		.filter(Boolean)
		.map((path) => `./${path}\n`)
		.join("");
	writeFileSync(join(temp, "remote-links"), full);
	const values = {
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		REMOTE_MODE: "changed",
		SCOPE_IMPACT_PATHS: ".github/workflows/link-control*.yml",
		REMOTE_CONFIG: "links.toml",
		REMOTE_PATHS: specs.join("\n"),
		GITHUB_EVENT_NAME: "pull_request",
		GITHUB_SHA: merge,
		PR_BASE_SHA: base,
		PR_HEAD_SHA: head,
		RUNNER_TEMP: temp,
		GITHUB_OUTPUT: join(root, "output"),
	};
	return {
		full,
		values,
		run: (overrides: Record<string, string> = {}) =>
			execute(
				inlineGuard(workflow("link-control-run.yml"), "LINK SCOPE"),
				{ ...values, ...overrides },
				repo,
			),
		selected: () => readFileSync(join(temp, "selected-remote-links"), "utf8"),
		outputs: () => readFileSync(values.GITHUB_OUTPUT, "utf8"),
	};
}

test("link scope selects exact changed tracked files, not unrelated base changes", (t) => {
	const f = linkScopeFixture(t, (repo, git) => {
		writeFileSync(join(repo, "docs/a guide.md"), "changed");
		writeFileSync(join(repo, "rules/alpha/sources.ts"), "changed source");
		git("mv", "docs/b.md", "docs/new.md");
	});
	assert.equal(f.run(), 0);
	assert.equal(
		f.selected(),
		"./docs/a guide.md\n./docs/new.md\n./rules/alpha/sources.ts\n",
	);
	assert.match(f.outputs(), /has-remote=true/);
});

test("link scope explicitly skips remote traffic for a valid empty or unrelated diff", (t) => {
	for (const change of [
		() => {},
		(repo: string) => writeFileSync(join(repo, "implementation.ts"), "change"),
		(repo: string) =>
			writeFileSync(join(repo, "CHANGELOG.md"), "history changed"),
		(_repo: string, git: (...args: string[]) => string) =>
			git("rm", "docs/b.md"),
	]) {
		const f = linkScopeFixture(t, change);
		assert.equal(f.run(), 0);
		assert.equal(f.selected(), "");
		assert.match(f.outputs(), /has-remote=false/);
	}
});

test("link scope scans full current inventory for authority changes and explicit full runs", (t) => {
	for (const path of ["links.toml", ".github/workflows/link-control.yml"]) {
		const f = linkScopeFixture(t, (repo) =>
			writeFileSync(join(repo, path), "changed authority"),
		);
		assert.equal(f.run(), 0);
		assert.equal(f.selected(), f.full);
	}
	const f = linkScopeFixture(t, () => {});
	for (const event of ["schedule", "workflow_dispatch"]) {
		assert.equal(
			f.run({
				REMOTE_MODE: "full",
				GITHUB_EVENT_NAME: event,
				PR_BASE_SHA: "",
				PR_HEAD_SHA: "",
			}),
			0,
		);
		assert.equal(f.selected(), f.full);
	}
});

test("link scope fails closed for inexact Git identity or unsupported input mode", (t) => {
	const f = linkScopeFixture(t, () => {});
	for (const overrides of [
		{ PR_BASE_SHA: "bad" },
		{ PR_HEAD_SHA: "a".repeat(40) },
		{ GITHUB_SHA: f.values.PR_HEAD_SHA },
		{ PR_HEAD_SHA: f.values.PR_BASE_SHA },
		{ GITHUB_EVENT_NAME: "workflow_dispatch" },
		{ REMOTE_MODE: "" },
		{ SCOPE_IMPACT_PATHS: "" },
		{ SCOPE_IMPACT_PATHS: ":!links.toml" },
	]) {
		assert.notEqual(f.run(overrides), 0);
	}
});
