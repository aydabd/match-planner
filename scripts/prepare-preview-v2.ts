import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
	MAX_ARCHIVE_BYTES,
	type PreviewPublicationExpectation,
	V2_WORKFLOW,
	validatePreviewPublication,
	validatePreviewSource,
} from "./preview-publication.ts";

type RunExpectation = Omit<
	PreviewPublicationExpectation,
	"baseSha" | "workflowId" | "workflowPath"
>;
export interface Command {
	file: string;
	args: string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
	timeout: number;
	maxBuffer: number;
	input?: string;
}
export type CommandRunner = (command: Command) => Buffer;

function bounded(command: Command): Buffer {
	const result = spawnSync(command.file, command.args, {
		cwd: command.cwd,
		env: command.env,
		timeout: command.timeout,
		maxBuffer: command.maxBuffer,
		input: command.input,
		killSignal: "SIGKILL",
	});
	if (result.error || result.status !== 0 || !result.stdout)
		throw new Error("Trusted preview command failed");
	return result.stdout;
}

function record(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("Expected API metadata object");
	return value as Record<string, unknown>;
}

function id(value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
		throw new Error("Invalid numeric identity");
	return value;
}

function exact(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

const SHA = /^[a-f0-9]{40}$/;
const TOOLING_BYTES = 2 * 1024 * 1024;

function validateInputs(expected: RunExpectation, token: string) {
	id(expected.repositoryId);
	id(expected.runId);
	if (expected.runAttempt !== 1)
		throw new Error("Expected source run attempt one");
	if (
		!exact(
			/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/,
			expected.repositoryFullName,
		) ||
		expected.repositoryFullName.endsWith(".") ||
		!expected.defaultBranch ||
		!exact(SHA, expected.headSha) ||
		// RFC 6750 bearer syntax; credentials are opaque, not a provider format.
		!exact(/^[A-Za-z0-9._~+/-]+=*$/, token)
	)
		throw new Error("Invalid trusted preview inputs");
}

function commands(directory: string, token: string, runner: CommandRunner) {
	const env = {
		PATH: process.env.PATH,
		HOME: directory,
		LANG: "C.UTF-8",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_CONFIG_SYSTEM: "/dev/null",
		GIT_NO_REPLACE_OBJECTS: "1",
		GIT_TERMINAL_PROMPT: "0",
	};
	const call = (
		file: string,
		args: string[],
		options: {
			env?: NodeJS.ProcessEnv;
			timeout?: number;
			input?: string;
		} = {},
	) =>
		runner({
			file,
			args,
			cwd: directory,
			env,
			timeout: 30_000,
			maxBuffer: TOOLING_BYTES,
			...options,
		});
	const api = (path: string) =>
		record(
			JSON.parse(
				call(
					"gh",
					[
						"api",
						"--hostname",
						"github.com",
						"--method",
						"GET",
						"--header",
						"Accept: application/vnd.github+json",
						path,
					],
					{
						env: {
							...env,
							GH_CONFIG_DIR: directory,
							GH_TOKEN: token,
							GH_HOST: "github.com",
							GH_PROMPT_DISABLED: "1",
							GH_NO_UPDATE_NOTIFIER: "1",
						},
					},
				).toString("utf8"),
			),
		);
	return { call, api };
}

function discoverSource(
	expected: RunExpectation,
	api: ReturnType<typeof commands>["api"],
) {
	const repositoryPath = `repos/${expected.repositoryFullName}`;
	const workflow = api(
		`${repositoryPath}/actions/workflows/${basename(V2_WORKFLOW)}`,
	);
	const workflowId = id(workflow.id);
	if (workflow.path !== V2_WORKFLOW)
		throw new Error("Unexpected trusted workflow");
	const run = api(`${repositoryPath}/actions/runs/${expected.runId}`);
	// Avoid looking up any PR until the independent workflow/run identities match.
	if (
		run.id !== expected.runId ||
		run.run_attempt !== expected.runAttempt ||
		run.workflow_id !== workflowId ||
		run.path !== V2_WORKFLOW ||
		run.head_sha !== expected.headSha ||
		run.event !== "pull_request" ||
		run.status !== "completed" ||
		run.conclusion !== "success" ||
		record(run.repository).id !== expected.repositoryId ||
		record(run.head_repository).id !== expected.repositoryId ||
		!Array.isArray(run.pull_requests) ||
		run.pull_requests.length !== 1
	)
		throw new Error("Invalid current run association");
	const association = record(run.pull_requests[0]);
	const number = id(association.number);
	const pr = api(`${repositoryPath}/pulls/${number}`);
	const baseSha = record(pr.base).sha;
	if (!exact(SHA, baseSha))
		throw new Error("Invalid current pull request base");
	const identity = {
		...expected,
		baseSha,
		workflowId,
		workflowPath: V2_WORKFLOW,
	};
	const validated = validatePreviewSource(identity, run, pr);
	if (validated.number !== number)
		throw new Error("Invalid current pull request");
	return {
		repositoryPath,
		workflowId,
		run,
		pr,
		baseSha,
		number: validated.number,
		identity,
	};
}

export function recheckPreviewV2(
	expected: RunExpectation,
	token: string,
	tempRoot: string,
	baseSha: string,
	prNumber: number,
	runner: CommandRunner = bounded,
): void {
	validateInputs(expected, token);
	id(prNumber);
	if (!exact(SHA, baseSha)) throw new Error("Invalid expected base");
	const directory = mkdtempSync(join(resolve(tempRoot), "preview-v2-recheck-"));
	try {
		const { api } = commands(directory, token, runner);
		const source = discoverSource(expected, api);
		if (source.baseSha !== baseSha || source.number !== prNumber)
			throw new Error("Current preview source changed");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

// This helper prepares inputs only. The caller must stage all selected artifacts atomically
// and recheck the run attempt and current PR immediately before publishing or commenting.
export function preparePreviewV2(
	expected: RunExpectation,
	token: string,
	tempRoot: string,
	runner: CommandRunner = bounded,
) {
	validateInputs(expected, token);
	const directory = mkdtempSync(join(resolve(tempRoot), "preview-v2-"));
	try {
		const { call, api } = commands(directory, token, runner);
		const { repositoryPath, run, pr, baseSha, number, identity } =
			discoverSource(expected, api);

		// A fresh bare repository has no checkout, hooks, user configuration or replacement references.
		const gitDir = join(directory, "objects.git");
		call("git", ["init", "--bare", "--template=", gitDir]);
		call(
			"git",
			[
				"-C",
				gitDir,
				"-c",
				"protocol.allow=never",
				"-c",
				"protocol.https.allow=always",
				"-c",
				"http.followRedirects=false",
				"-c",
				"fetch.fsckObjects=true",
				"fetch",
				"--no-auto-maintenance",
				"--no-tags",
				"--no-recurse-submodules",
				"--no-write-fetch-head",
				`https://github.com/${expected.repositoryFullName}.git`,
				baseSha,
				expected.headSha,
			],
			{ timeout: 120_000 },
		);
		const plan = JSON.parse(
			call(process.execPath, [
				join(import.meta.dirname, "preview-plan.ts"),
				gitDir,
				baseSha,
				expected.headSha,
				expected.repositoryFullName.split("/")[1] ?? "",
				String(number),
			]).toString("utf8"),
		);
		const artifacts = api(
			`${repositoryPath}/actions/runs/${expected.runId}/artifacts?per_page=100`,
		);
		const verified = validatePreviewPublication(
			identity,
			run,
			pr,
			plan,
			artifacts,
		);
		function download(artifact: typeof verified.football) {
			if (!artifact) return null;
			const archivePath = join(directory, `${artifact.id}.zip`);
			call(
				"curl",
				[
					"-q",
					"--fail",
					"--silent",
					"--show-error",
					"--location",
					"--max-redirs",
					"2",
					"--proto",
					"=https",
					"--proto-redir",
					"=https",
					"--connect-timeout",
					"10",
					"--max-time",
					"60",
					"--max-filesize",
					String(MAX_ARCHIVE_BYTES),
					"--header",
					"@-",
					"--output",
					archivePath,
					`https://api.github.com/${repositoryPath}/actions/artifacts/${artifact.id}/zip`,
				],
				{
					input: `Authorization: Bearer ${token}\n`,
					timeout: 65_000,
				},
			);
			const stat = lstatSync(archivePath);
			if (!stat.isFile() || stat.size !== artifact.sizeInBytes)
				throw new Error("Downloaded archive size mismatch");
			const data = readFileSync(archivePath);
			if (
				data.length !== artifact.sizeInBytes ||
				`sha256:${createHash("sha256").update(data).digest("hex")}` !==
					artifact.digest
			)
				throw new Error("Downloaded archive digest mismatch");
			return { ...artifact, archivePath };
		}
		if (verified.football || verified.basketball || verified.handball) {
			const version = /^curl (\d+)\.(\d+)\./.exec(
				call("curl", ["-q", "--version"]).toString("ascii"),
			);
			const major = Number(version?.[1]),
				minor = Number(version?.[2]);
			if (!(major > 8 || (major === 8 && minor >= 4)))
				throw new Error("curl 8.4+ is required for transfer size enforcement");
		}
		return {
			directory,
			pr: verified.pr,
			baseSha,
			headSha: expected.headSha,
			football: download(verified.football),
			basketball: download(verified.basketball),
			handball: download(verified.handball),
		};
	} catch (error) {
		rmSync(directory, { recursive: true, force: true });
		throw error;
	}
}

if (import.meta.main) {
	try {
		const recheck = process.argv[2] === "--recheck";
		const [
			repositoryId,
			repositoryFullName,
			defaultBranch,
			runId,
			runAttempt,
			headSha,
			tempRoot,
			baseSha,
			prNumber,
		] = process.argv.slice(recheck ? 3 : 2);
		const token = process.env.GH_TOKEN;
		if (
			process.argv.length !== (recheck ? 12 : 9) ||
			!repositoryFullName ||
			!defaultBranch ||
			!headSha ||
			!tempRoot ||
			!token ||
			![repositoryId, runId, runAttempt].every((value) =>
				exact(/^[1-9][0-9]*$/, value),
			)
		)
			throw new Error("Expected trusted preview arguments");
		const expected = {
			repositoryId: Number(repositoryId),
			repositoryFullName,
			defaultBranch,
			runId: Number(runId),
			runAttempt: Number(runAttempt),
			headSha,
		};
		if (recheck) {
			if (!exact(SHA, baseSha) || !exact(/^[1-9][0-9]*$/, prNumber))
				throw new Error("Expected exact prepared source identity");
			recheckPreviewV2(expected, token, tempRoot, baseSha, Number(prNumber));
		} else {
			const result = preparePreviewV2(expected, token, tempRoot);
			process.stdout.write(`${JSON.stringify(result)}\n`);
		}
	} catch {
		console.error("Trusted preview preparation failed.");
		process.exitCode = 1;
	}
}
