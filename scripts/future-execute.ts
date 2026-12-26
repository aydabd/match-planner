/** Run only a validated candidate against exact tracked source in an isolated directory. */
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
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
import { isDeepStrictEqual } from "node:util";
import { auditErrors } from "./check-dependencies.ts";
import {
	baseCommit,
	candidateLock,
	candidateMetadata,
	isolatedEnvironment,
	npmArguments,
	requireCompletedProcess,
} from "./future-candidate.ts";
import { exactVersion } from "./versions.ts";

type Forecast = Parameters<typeof candidateMetadata>[1];
function object(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Invalid candidate evidence");
	return value as Record<string, unknown>;
}
function sha256(data: string | Buffer) {
	return createHash("sha256").update(data).digest("hex");
}
export function validateExecution(
	base: string,
	baseline: unknown,
	evidence: unknown,
	manifestBytes: string,
	lockBytes: string,
) {
	const report = object(evidence),
		forecast = object(report.forecast),
		hashes = object(report.sha256);
	if (
		!/^[a-f0-9]{40}$/.test(base) ||
		base.length !== 40 ||
		report.status !== "lock-validated-not-tested" ||
		forecast.base_commit !== base ||
		hashes["package.json"] !== sha256(manifestBytes) ||
		hashes["package-lock.json"] !== sha256(lockBytes)
	)
		throw new Error("Candidate base, status or file hashes do not match");
	const packages = object(forecast.packages) as Forecast;
	const manifest: unknown = JSON.parse(manifestBytes);
	if (!isDeepStrictEqual(manifest, candidateMetadata(baseline, packages)))
		throw new Error(
			"Candidate manifest differs from exact forecast and stable source",
		);
	candidateLock(manifest, JSON.parse(lockBytes), packages);
	if (
		auditErrors(0, {
			auditReportVersion: 2,
			vulnerabilities: {},
			metadata: { vulnerabilities: report.audit },
		}).length
	)
		throw new Error("Missing clean candidate audit");
	const node = object(forecast.node).candidate,
		bundledNpm = object(forecast.node).bundledNpm,
		standaloneNpm = object(forecast.npm).candidate;
	const dist = object(forecast.node_distribution);
	if (
		!exactVersion(node) ||
		!exactVersion(bundledNpm) ||
		!exactVersion(standaloneNpm) ||
		typeof dist.sha256 !== "string" ||
		dist.sha256.length !== 64 ||
		!/^[a-f0-9]{64}$/.test(dist.sha256) ||
		dist.url !==
			`https://nodejs.org/dist/v${node}/node-v${node}-linux-x64.tar.gz`
	)
		throw new Error("Invalid Node toolchain provenance");
	return {
		node,
		bundledNpm,
		standaloneNpm,
		url: dist.url,
		sha256: dist.sha256,
	};
}

type Command = { name: string; program: "npm" | "node"; args: string[] };
export function candidateCommands(): Command[] {
	return [
		{ name: "install", program: "npm", args: npmArguments("ci") },
		{
			name: "native-tooling",
			program: "node",
			args: ["--test", "scripts/tests/*.test.ts"],
		},
		...["check", "typecheck", "test:coverage", "build:football"].map(
			(name) => ({
				name,
				program: "npm" as const,
				args: ["run", name],
			}),
		),
		{
			name: "chromium",
			program: "node",
			args: ["node_modules/@playwright/test/cli.js", "install", "chromium"],
		},
		{
			name: "phone",
			program: "npm",
			args: ["run", "test:e2e:football", "--", "--project=phone"],
		},
		{
			name: "tablet",
			program: "npm",
			args: ["run", "test:e2e:football", "--", "--project=tablet"],
		},
	];
}

// Official Playwright Linux/amd64 image includes browser OS libraries. Exact
// platform manifest SHA verified against MCR; candidate Chromium is installed
// separately. Docker is already available on the GitHub-hosted Linux runner.
export const CONTAINER_IMAGE =
	"mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e4815b5ff11cda4a541946976a4d75be8ad3aa034198628327e1e251067d79e";

export function containerRunArgs(
	name: string,
	source: string,
	toolchain: string,
	basePath: string,
): string[] {
	if (
		!/^[a-zA-Z0-9-]+$/.test(name) ||
		name.includes("\n") ||
		[source, toolchain].some(
			(path) => !path.startsWith("/") || path.includes(","),
		) ||
		/^\/(?:[A-Za-z0-9._-]+\/)?$/.exec(basePath)?.[0] !== basePath ||
		basePath.includes("..")
	)
		throw new Error("Invalid isolated container configuration");
	return [
		"run",
		"--detach",
		"--rm",
		"--pull=always",
		"--platform=linux/amd64",
		"--name",
		name,
		"--user=1000:1000",
		"--read-only",
		"--cap-drop=ALL",
		"--security-opt=no-new-privileges",
		"--network=bridge",
		"--ipc=private",
		"--shm-size=1g",
		"--pids-limit=1024",
		"--init",
		"--tmpfs",
		"/tmp:rw,exec,nosuid,nodev,size=4g,mode=1777",
		"--mount",
		`type=bind,source=${source},target=/inputs,readonly`,
		"--mount",
		`type=bind,source=${toolchain},target=/toolchain,readonly`,
		"--env",
		"PATH=/tmp/toolchain/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"--env",
		"HOME=/tmp/home",
		"--env",
		"CI=true",
		"--env",
		`BASE_PATH=${basePath}`,
		"--env",
		"NPM_CONFIG_USERCONFIG=/tmp/home/user.npmrc",
		"--env",
		"NPM_CONFIG_GLOBALCONFIG=/tmp/home/global.npmrc",
		"--env",
		"NPM_CONFIG_CACHE=/tmp/home/cache",
		"--env",
		"PLAYWRIGHT_BROWSERS_PATH=/tmp/browsers",
		"--entrypoint",
		"/bin/sleep",
		CONTAINER_IMAGE,
		"infinity",
	];
}

/** No runner filesystem, credentials, Docker socket or parent PID namespace in the candidate container. */
function withContainer<T>(
	source: string,
	toolchain: string,
	basePath: string,
	env: NodeJS.ProcessEnv,
	operation: (name: string) => T,
): T {
	const name = `matchplanner-future-${randomUUID()}`;
	let output: T;
	let cleaned = false;
	try {
		const result = spawnSync(
			"docker",
			containerRunArgs(name, source, toolchain, basePath),
			{ env, stdio: "inherit", timeout: 600_000 },
		);
		requireCompletedProcess(result);
		if (result.status !== 0)
			throw new Error("Isolated candidate container unavailable");
		output = operation(name);
	} finally {
		const result = spawnSync("docker", ["rm", "--force", name], {
			env,
			stdio: "ignore",
			timeout: 30_000,
		});
		cleaned = !result.error && result.status === 0;
	}
	if (!cleaned) throw new Error("Candidate container cleanup failed");
	return output;
}

function dockerExec(
	name: string,
	env: NodeJS.ProcessEnv,
	args: string[],
	workdir = "/tmp",
	capture = false,
) {
	const result = spawnSync(
		"docker",
		["exec", "--workdir", workdir, name, ...args],
		{
			env,
			encoding: "utf8",
			stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
			timeout: 600_000,
		},
	);
	requireCompletedProcess(result);
	if (result.status !== 0) throw new Error("Isolated candidate command failed");
	return result.stdout;
}

function prepareContainer(name: string, env: NodeJS.ProcessEnv) {
	dockerExec(name, env, ["/bin/mkdir", "-p", "/tmp/home", "/tmp/work"]);
	dockerExec(name, env, ["/bin/cp", "-R", "/inputs/.", "/tmp/work/"]);
}

/** Optional manual smoke: uses the same boundary, no candidate package or Node download. */
export function smoke() {
	const directory = mkdtempSync(
		join(tmpdir(), "matchplanner-container-smoke-"),
	);
	try {
		const source = join(directory, "source"),
			toolchain = join(directory, "node"),
			home = join(directory, "home");
		for (const path of [source, toolchain, home]) mkdirSync(path);
		writeFileSync(join(source, "probe"), "read-only");
		const env = isolatedEnvironment(home);
		withContainer(source, toolchain, "/", env, (name) => {
			prepareContainer(name, env);
			dockerExec(name, env, [
				"/bin/sh",
				"-eu",
				"-c",
				'test "$(id -u)" = 1000; test ! -e /var/run/docker.sock; if env | grep -Eq \'^(GITHUB_TOKEN|ACTIONS_RUNTIME_TOKEN)=\'; then exit 1; fi; test "$(cat /inputs/probe)" = read-only; if touch /inputs/forbidden 2>/dev/null; then exit 1; fi; touch /tmp/work/writable; git --version',
			]);
		});
		console.log("Pinned read-only candidate container smoke passed.");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

export function execute(
	root: string,
	candidate: string,
	base: string,
	resultPath: string,
) {
	if (baseCommit(root) !== base)
		throw new Error("Expected exact protected base");
	const baseline: unknown = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	);
	const evidence: unknown = JSON.parse(
		readFileSync(join(candidate, "candidate.json"), "utf8"),
	);
	const manifest = readFileSync(join(candidate, "package.json"), "utf8"),
		lock = readFileSync(join(candidate, "package-lock.json"), "utf8");
	const plan = validateExecution(base, baseline, evidence, manifest, lock);
	const directory = mkdtempSync(join(tmpdir(), "matchplanner-future-test-"));
	const results = {
		base_commit: base,
		node: plan.node,
		bundled_npm: plan.bundledNpm,
		standalone_npm: {
			version: plan.standaloneNpm,
			status:
				plan.bundledNpm === plan.standaloneNpm
					? "matches-bundled"
					: "forecast-only",
		},
		actions: "forecast-only",
		container_image: CONTAINER_IMAGE,
		status: "failed",
		completed: [] as string[],
	};
	try {
		const home = join(directory, "home"),
			source = join(directory, "source"),
			toolchain = join(directory, "node");
		for (const path of [home, source, toolchain]) mkdirSync(path);
		const env = isolatedEnvironment(home);
		const run = (
			program: string,
			args: string[],
			cwd = directory,
			timeout = 180_000,
		) => {
			const result = spawnSync(program, args, {
				cwd,
				env,
				stdio: "inherit",
				timeout,
			});
			requireCompletedProcess(result);
			if (result.status !== 0) throw new Error("Future command failed");
		};
		const archive = join(toolchain, "node.tar.gz"),
			sources = join(directory, "source.tar");
		run("curl", [
			"-q",
			"--fail",
			"--silent",
			"--show-error",
			"--proto",
			"=https",
			"--max-time",
			"180",
			"--max-filesize",
			"150000000",
			"--output",
			archive,
			plan.url,
		]);
		if (sha256(readFileSync(archive)) !== plan.sha256)
			throw new Error("Node archive checksum mismatch");
		run("git", [
			"-C",
			root,
			"archive",
			"--format=tar",
			"--output",
			sources,
			base,
		]);
		run("tar", [
			"-xf",
			sources,
			"-C",
			source,
			"--no-same-owner",
			"--no-same-permissions",
		]);
		writeFileSync(join(source, "package.json"), manifest);
		writeFileSync(join(source, "package-lock.json"), lock);
		if (
			existsSync(join(source, ".npmrc")) ||
			existsSync(join(source, "node_modules"))
		)
			throw new Error("Unexpected candidate package config or prior install");
		const basePath = process.env.BASE_PATH ?? "/";
		withContainer(source, toolchain, basePath, env, (name) => {
			prepareContainer(name, env);
			dockerExec(name, env, ["/bin/mkdir", "-p", "/tmp/toolchain"]);
			// Even a compromised upstream archive cannot traverse the host filesystem.
			dockerExec(name, env, [
				"/bin/tar",
				"-xzf",
				"/toolchain/node.tar.gz",
				"-C",
				"/tmp/toolchain",
				"--strip-components=1",
				"--no-same-owner",
				"--no-same-permissions",
			]);
			results.completed.push("container");
			for (const [program, expected] of [
				["node", `v${plan.node}`],
				["npm", plan.bundledNpm],
			] as const) {
				if (
					dockerExec(
						name,
						env,
						[`/tmp/toolchain/bin/${program}`, "--version"],
						"/tmp/work",
						true,
					).trim() !== expected
				)
					throw new Error("Candidate toolchain version mismatch");
			}
			results.completed.push("toolchain");
			const token = randomUUID();
			console.log(`::stop-commands::${token}`);
			try {
				for (const command of candidateCommands()) {
					console.log(`Future compatibility: ${command.name}`);
					dockerExec(
						name,
						env,
						[`/tmp/toolchain/bin/${command.program}`, ...command.args],
						"/tmp/work",
					);
					if (command.name === "install") {
						for (const file of ["package.json", "package-lock.json"])
							dockerExec(name, env, [
								"/usr/bin/cmp",
								`/inputs/${file}`,
								`/tmp/work/${file}`,
							]);
					}
					results.completed.push(command.name);
				}
			} finally {
				console.log(`::${token}::`);
			}
		});
		results.status = "passed";
		return results;
	} finally {
		try {
			writeFileSync(resultPath, `${JSON.stringify(results, null, 2)}\n`, {
				flag: "wx",
			});
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	}
}

if (import.meta.main) {
	try {
		if (process.argv.length === 3 && process.argv[2] === "--smoke") {
			smoke();
		} else {
			const [candidate, base, output] = process.argv.slice(2);
			if (!candidate || !base || !output || process.argv.length !== 5)
				throw new Error("Expected candidate, exact base, result path");
			execute(resolve(import.meta.dirname, ".."), candidate, base, output);
		}
	} catch (error) {
		console.error(
			error instanceof Error
				? error.message
				: "Future candidate execution failed",
		);
		process.exitCode = 1;
	}
}
