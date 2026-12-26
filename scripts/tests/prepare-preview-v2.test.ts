import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
import {
	type Command,
	type CommandRunner,
	preparePreviewV2,
	recheckPreviewV2,
} from "../prepare-preview-v2.ts";

const repository = { id: 1389752766, full_name: "aydabd/match-planner" };
const workflowPath = ".github/workflows/preview-build-v2.yml";
const bytes = Buffer.from(
	"504b0506000000000000000000000000000000000000",
	"hex",
);
const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const sports = ["football", "basketball", "handball"] as const;
type Sport = (typeof sports)[number];

function fixture(
	t: TestContext,
	selected: readonly Sport[],
	token = "test-token",
) {
	const root = mkdtempSync(join(tmpdir(), "prepare-preview-test-"));
	t.after(() => rmSync(root, { force: true, recursive: true }));
	const source = join(root, "source");
	const staging = join(root, "staging");
	mkdirSync(source);
	mkdirSync(staging);
	const git = (...args: string[]) =>
		execFileSync(
			"git",
			[
				"-C",
				source,
				"-c",
				"user.name=Fixture",
				"-c",
				"user.email=fixture@example.invalid",
				"-c",
				"commit.gpgsign=false",
				...args,
			],
			{ encoding: "utf8" },
		).trim();
	git("init", "-q");
	writeFileSync(join(source, "package.json"), '{"version":"0.28.0"}');
	for (const sport of sports) {
		const directory = join(source, "src", "sports", sport);
		mkdirSync(directory, { recursive: true });
		writeFileSync(join(directory, "version.txt"), "0.1.0");
	}
	git("add", ".");
	git("commit", "-qm", "base");
	const base = git("rev-parse", "HEAD");
	for (const sport of selected)
		writeFileSync(
			join(source, "src", "sports", sport, "fixture.ts"),
			"export const fixture = 1;",
		);
	git("add", ".");
	git("commit", "--allow-empty", "-qm", "head");
	const head = git("rev-parse", "HEAD");
	const branch = "feat/preview-v2";
	const expected = {
		repositoryId: repository.id,
		repositoryFullName: repository.full_name,
		defaultBranch: "main",
		runId: 51950880331,
		runAttempt: 1,
		headSha: head,
	};
	const current = {
		id: 6063850762,
		number: 337,
		state: "open",
		base: { ref: "main", sha: base, repo: repository },
		head: { ref: branch, sha: head, repo: repository },
	};
	const run = {
		id: expected.runId,
		run_attempt: expected.runAttempt,
		workflow_id: 464118795,
		path: workflowPath,
		event: "pull_request",
		status: "completed",
		conclusion: "success",
		head_sha: head,
		head_branch: branch,
		repository,
		head_repository: repository,
		pull_requests: [{ ...current }],
	};
	const workflow = { id: run.workflow_id, path: workflowPath };
	const artifacts = {
		total_count: selected.length,
		artifacts: selected.map((sport, index) => ({
			id: 17913712632 + index,
			name: `preview-v2-337-${head}-${sport}`,
			size_in_bytes: bytes.length,
			digest,
			expired: false,
			workflow_run: {
				id: run.id,
				repository_id: repository.id,
				head_repository_id: repository.id,
				head_branch: branch,
				head_sha: head,
			},
		})),
	};
	const commands: Command[] = [];
	let archive: Buffer = bytes;
	let curlVersion = "curl 8.14.1\n";
	let corruptSecond = false;
	let downloads = 0;
	const runner: CommandRunner = (command) => {
		commands.push(command);
		if (command.file === "gh") {
			assert.equal(command.env.GH_TOKEN, token);
			assert.ok(command.args.includes("--hostname"));
			const endpoint = command.args.at(-1);
			if (
				endpoint ===
				`repos/${repository.full_name}/actions/workflows/preview-build-v2.yml`
			)
				return Buffer.from(JSON.stringify(workflow));
			if (endpoint === `repos/${repository.full_name}/actions/runs/${run.id}`)
				return Buffer.from(JSON.stringify(run));
			if (endpoint === `repos/${repository.full_name}/pulls/${current.number}`)
				return Buffer.from(JSON.stringify(current));
			if (
				endpoint ===
				`repos/${repository.full_name}/actions/runs/${run.id}/artifacts?per_page=100`
			)
				return Buffer.from(JSON.stringify(artifacts));
			throw new Error("Unexpected API endpoint");
		}
		if (command.file === "curl") {
			if (command.args.includes("--version")) return Buffer.from(curlVersion);
			assert.ok(!command.args.join(" ").includes(token));
			assert.equal(command.input, `Authorization: Bearer ${token}\n`);
			assert.equal(command.env.GH_TOKEN, undefined);
			assert.equal(command.args[0], "-q");
			assert.ok(!command.args.includes("--location-trusted"));
			assert.ok(command.args.includes("--max-filesize"));
			assert.equal(
				command.args[command.args.indexOf("--max-filesize") + 1],
				"20971520",
			);
			assert.ok(command.args.includes("--proto-redir"));
			const path = command.args[command.args.indexOf("--output") + 1];
			assert.ok(path);
			downloads++;
			writeFileSync(
				path,
				corruptSecond && downloads === 2 ? Buffer.alloc(bytes.length) : archive,
			);
			return Buffer.alloc(0);
		}
		assert.equal(command.env.GH_TOKEN, undefined);
		assert.equal(command.env.GIT_NO_REPLACE_OBJECTS, "1");
		const args = command.args.map((arg) =>
			arg === `https://github.com/${repository.full_name}.git`
				? source
				: arg === "protocol.https.allow=always"
					? "protocol.file.allow=always"
					: arg,
		);
		return execFileSync(command.file, args, {
			cwd: command.cwd,
			env: command.env,
			timeout: command.timeout,
			maxBuffer: command.maxBuffer,
			stdio: ["ignore", "pipe", "pipe"],
		});
	};
	const invoke = () => preparePreviewV2(expected, token, staging, runner);
	return {
		staging,
		current,
		run,
		workflow,
		artifacts,
		invoke,
		commands,
		setArchive: (value: Buffer) => {
			archive = value;
		},
		setCurlVersion: (value: string) => {
			curlVersion = value;
		},
		corruptSecond: () => {
			corruptSecond = true;
		},
		expected,
		recheck: (prepared: ReturnType<typeof preparePreviewV2>) =>
			recheckPreviewV2(
				expected,
				token,
				staging,
				prepared.baseSha,
				prepared.pr,
				runner,
			),
	};
}

test("downloads only exact independently selected archives using real isolated Git history", (t) => {
	for (const selected of [
		[],
		["football"],
		["basketball", "handball"],
		sports,
	] as readonly (readonly Sport[])[]) {
		const f = fixture(t, selected);
		const result = f.invoke();
		assert.equal(
			f.commands.filter((c) => c.file === "curl" && c.args.includes("--output"))
				.length,
			selected.length,
		);
		for (const sport of sports) {
			const record = result[sport];
			if (!selected.includes(sport)) {
				assert.equal(record, null);
				continue;
			}
			assert.ok(record);
			assert.deepEqual(readFileSync(record.archivePath), bytes);
			assert.ok(record.name.endsWith(`-${sport}`));
		}
	}
});

test("passes opaque bearer tokens unchanged to authenticated prepare and recheck commands", (t) => {
	for (const token of [
		"ghs_fixture",
		"ghs_1234_fixture.header.signature",
		"opaque~+/-_fixture==",
	]) {
		const f = fixture(t, ["football"], token);
		const prepared = f.invoke();
		assert.ok(prepared.football);
		assert.ok(
			f.commands.some(
				(command) =>
					command.file === "curl" && command.args.includes("--output"),
			),
		);
		f.commands.length = 0;
		f.recheck(prepared);
		assert.equal(f.commands.length, 3);
		assert.ok(f.commands.every((command) => command.file === "gh"));
	}
});

test("refuses unsafe bearer values before any external command", (t) => {
	const f = fixture(t, []);
	let calls = 0;
	const runner: CommandRunner = () => {
		calls++;
		throw new Error("Unexpected command");
	};
	for (const token of [
		"",
		"fixture\r\nX-Header: extra",
		"fixture\n",
		"fixture token",
		"fixture\t",
		"fixture\0",
		"fixture\u001b",
		"fixture;echo",
		"fi=xture",
		"=",
		"fixture'",
		"fixtureé",
	]) {
		assert.throws(
			() => preparePreviewV2(f.expected, token, f.staging, runner),
			/Invalid trusted preview inputs/,
		);
		assert.throws(
			() =>
				recheckPreviewV2(
					f.expected,
					token,
					f.staging,
					f.current.base.sha,
					f.current.number,
					runner,
				),
			/Invalid trusted preview inputs/,
		);
	}
	assert.equal(calls, 0);
	assert.deepEqual(readdirSync(f.staging), []);
});

test("rejects stale PR metadata, wrong attempt, unexpected/missing archives and stale supplied base before download", (t) => {
	const cases: ((f: ReturnType<typeof fixture>) => void)[] = [
		(f) => {
			f.current.state = "closed";
		},
		(f) => {
			f.run.pull_requests = [];
		},
		(f) => {
			f.run.run_attempt++;
		},
		(f) => {
			f.current.base = { ...f.current.base, sha: "a".repeat(40) };
		},
		(f) => {
			f.artifacts.artifacts = [];
			f.artifacts.total_count = 0;
		},
		(f) => {
			f.artifacts.total_count++;
		},
		(f) => {
			f.workflow.path = ".github/workflows/preview-build.yml";
		},
	];
	for (const mutate of cases) {
		const f = fixture(t, ["football"]);
		mutate(f);
		assert.throws(f.invoke);
		assert.equal(
			f.commands.filter((c) => c.file === "curl" && c.args.includes("--output"))
				.length,
			0,
		);
		assert.deepEqual(readdirSync(f.staging), []);
	}
});

test("fails closed and removes isolated output when archive size or digest differs", (t) => {
	for (const bad of [
		Buffer.concat([bytes, Buffer.from("x")]),
		Buffer.alloc(bytes.length),
	]) {
		const f = fixture(t, ["football", "basketball"]);
		f.setArchive(bad);
		assert.throws(f.invoke);
		assert.deepEqual(readdirSync(f.staging), []);
	}
});

test("refuses an older curl and removes partial first archive when a later download fails", (t) => {
	const old = fixture(t, ["football"]);
	old.setCurlVersion("curl 8.3.0\n");
	assert.throws(old.invoke);
	assert.equal(
		old.commands.filter((c) => c.file === "curl" && c.args.includes("--output"))
			.length,
		0,
	);
	assert.deepEqual(readdirSync(old.staging), []);
	const second = fixture(t, ["football", "basketball"]);
	second.corruptSecond();
	assert.throws(second.invoke);
	assert.equal(
		second.commands.filter(
			(c) => c.file === "curl" && c.args.includes("--output"),
		).length,
		2,
	);
	assert.deepEqual(readdirSync(second.staging), []);
});

test("only accepts source attempt one, even if a later attempt is current", (t) => {
	const f = fixture(t, ["football"]);
	f.expected.runAttempt = f.run.run_attempt = 2;
	assert.throws(f.invoke);
	assert.equal(f.commands.length, 0);
	assert.deepEqual(readdirSync(f.staging), []);
});

test("rechecks current source without fetching or downloading and rejects drift", (t) => {
	for (const change of [
		(f: ReturnType<typeof fixture>) => {
			f.current.state = "closed";
		},
		(f: ReturnType<typeof fixture>) => {
			f.current.base = { ...f.current.base, sha: "b".repeat(40) };
		},
		(f: ReturnType<typeof fixture>) => {
			f.current.head = { ...f.current.head, sha: "b".repeat(40) };
		},
		(f: ReturnType<typeof fixture>) => {
			f.run.run_attempt++;
		},
	]) {
		const f = fixture(t, ["football"]);
		const result = f.invoke();
		f.commands.length = 0;
		f.recheck(result);
		assert.ok(f.commands.every((command) => command.file === "gh"));
		change(f);
		f.commands.length = 0;
		assert.throws(() => f.recheck(result));
		assert.ok(f.commands.every((command) => command.file === "gh"));
	}
});
