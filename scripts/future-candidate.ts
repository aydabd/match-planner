/** Diagnostic candidate metadata only. Never installs packages or writes to Git. */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	closeSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmdirSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
	auditErrors,
	futureLockErrors,
	integrityOk,
	lockErrors,
	packageName,
	workflowErrors,
} from "./check-dependencies.ts";
import { actionPins, forecastAction } from "./future-actions.ts";
import type { Selection } from "./future-npm.ts";
import { selectNodeTypes, selectNpm, selectPair } from "./future-npm.ts";
import {
	compareVersions,
	exactVersion,
	newest,
	parseVersion,
	stableVersion,
} from "./versions.ts";

const ROOT = resolve(import.meta.dirname, "..");
const GROUPS = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;
const REGISTRY = "https://registry.npmjs.org/";
const NODE_INDEX = "https://nodejs.org/dist/index.json";
type JsonObject = Record<string, unknown>;
type Forecast = Record<string, Selection>;

function object(value: unknown): JsonObject {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new Error("Invalid metadata object");
	return value as JsonObject;
}
function registryUrl(name: string) {
	if (!packageName(name)) throw new Error("Invalid package name");
	return REGISTRY + encodeURIComponent(name).replace("%40", "@");
}
function direct(manifest: unknown): Map<string, string> {
	const result = new Map<string, string>();
	const input = object(manifest);
	for (const group of GROUPS) {
		if (!Object.hasOwn(input, group)) continue;
		for (const [name, version] of Object.entries(object(input[group]))) {
			if (
				!packageName(name) ||
				!exactVersion(version) ||
				!stableVersion(version) ||
				(result.has(name) && result.get(name) !== version)
			)
				throw new Error("Invalid stable baseline dependency");
			result.set(name, version);
		}
	}
	return result;
}

export function candidateMetadata(
	baseline: unknown,
	forecast: Forecast,
): JsonObject {
	const expected = direct(baseline);
	if (expected.size !== Object.keys(forecast).length)
		throw new Error("Candidate package set differs from baseline");
	const manifest = structuredClone(object(baseline));
	for (const [name, current] of expected) {
		const proof = Object.hasOwn(forecast, name) ? forecast[name] : undefined;
		if (
			!proof ||
			proof.current !== current ||
			!exactVersion(proof.candidate) ||
			compareVersions(proof.candidate, current) < 0 ||
			proof.source !== registryUrl(name) ||
			proof.tarball !==
				`${REGISTRY}${name}/-/${name.split("/").at(-1)}-${proof.candidate}.tgz` ||
			!integrityOk(proof.integrity)
		)
			throw new Error(`${name}: invalid candidate provenance`);
		for (const group of GROUPS) {
			if (!Object.hasOwn(manifest, group)) continue;
			const dependencies = object(manifest[group]);
			if (Object.hasOwn(dependencies, name))
				dependencies[name] = proof.candidate;
		}
	}
	return manifest;
}

export function candidateLock(
	manifest: unknown,
	lock: unknown,
	forecast: Forecast,
) {
	const errors = futureLockErrors(manifest, lock);
	if (errors.length) throw new Error(errors.join("; "));
	const packages = object(object(lock).packages);
	for (const [name, proof] of Object.entries(forecast)) {
		const entry = object(packages[`node_modules/${name}`]);
		if (
			entry.version !== proof.candidate ||
			entry.resolved !== proof.tarball ||
			entry.integrity !== proof.integrity
		)
			throw new Error(
				`${name}: locked version or integrity differs from forecast`,
			);
	}
}

export function chooseNode(current: string, rows: unknown) {
	if (!stableVersion(current) || !Array.isArray(rows) || !rows.length)
		throw new Error("Invalid Node index");
	const choices = new Map<string, string>();
	for (const raw of rows) {
		const row = object(raw);
		if (typeof row.version !== "string" || !row.version.startsWith("v"))
			throw new Error("Invalid Node release");
		const version = row.version.slice(1);
		const pre = parseVersion(version).pre[0];
		if (
			compareVersions(version, current) < 0 ||
			(pre !== undefined &&
				!/^(alpha|beta|rc|next|canary|preview|experimental|nightly)(?:[0-9-]|$)/i.test(
					pre,
				))
		)
			continue;
		if (!Array.isArray(row.files))
			throw new Error("Missing Node distribution list");
		if (!row.files.includes("linux-x64")) continue;
		if (choices.has(version) || !exactVersion(row.npm))
			throw new Error("Invalid Node release metadata");
		choices.set(version, row.npm);
	}
	const candidate = newest([...choices.keys()]);
	const bundledNpm = choices.get(candidate);
	if (!bundledNpm) throw new Error("Missing bundled npm version");
	return {
		current,
		candidate,
		source: NODE_INDEX,
		bundledNpm,
	};
}

export function nodeDistribution(version: string, checksums: string) {
	if (!exactVersion(version)) throw new Error("Invalid Node version");
	const filename = `node-v${version}-linux-x64.tar.gz`;
	const matches = checksums
		.split(/\r?\n/)
		.map((line) => line.trim().split(/\s+/))
		.filter((parts) => parts.length === 2 && parts[1] === filename);
	const sha256 = matches[0]?.[0];
	if (matches.length !== 1 || !sha256 || !/^[a-f0-9]{64}$/.test(sha256))
		throw new Error("Missing or ambiguous Node checksum");
	return { sha256, url: `https://nodejs.org/dist/v${version}/${filename}` };
}

export function isolatedEnvironment(
	directory: string,
	source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	if (!source.PATH) throw new Error("Missing trusted PATH");
	const env: NodeJS.ProcessEnv = {
		PATH: source.PATH,
		HOME: directory,
		CI: "true",
		NPM_CONFIG_USERCONFIG: join(directory, "user.npmrc"),
		NPM_CONFIG_GLOBALCONFIG: join(directory, "global.npmrc"),
		NPM_CONFIG_CACHE: join(directory, "cache"),
	};
	for (const key of [
		"HTTP_PROXY",
		"HTTPS_PROXY",
		"ALL_PROXY",
		"http_proxy",
		"https_proxy",
		"all_proxy",
	]) {
		const value = source[key];
		if (value === undefined) continue;
		const url = new URL(value);
		const schemes =
			key.toLowerCase() === "all_proxy"
				? ["http:", "https:", "socks5:", "socks5h:"]
				: ["http:", "https:"];
		if (
			!schemes.includes(url.protocol) ||
			!url.hostname ||
			url.username ||
			url.password ||
			url.search ||
			url.hash ||
			!["", "/"].includes(url.pathname) ||
			/[@?#]/.test(value)
		)
			throw new Error("Only anonymous transport proxies are supported");
		env[key] = value;
	}
	for (const key of [
		"NO_PROXY",
		"no_proxy",
		"NODE_EXTRA_CA_CERTS",
		"SSL_CERT_FILE",
		"SSL_CERT_DIR",
	])
		if (source[key] !== undefined) env[key] = source[key];
	return env;
}

export function npmArguments(action: "install" | "audit" | "ci"): string[] {
	return [
		action,
		...(action === "ci" ? [] : ["--package-lock-only"]),
		"--ignore-scripts",
		"--strict-peer-deps",
		"--allow-git=none",
		"--allow-remote=none",
		"--allow-file=none",
		"--allow-directory=none",
		"--registry=https://registry.npmjs.org",
		"--fetch-retries=1",
		"--fetch-timeout=30000",
		"--include=dev",
		"--include=optional",
		"--include=peer",
		...(action === "audit"
			? ["--audit-level=low", "--json"]
			: ["--no-audit", "--no-fund", "--lockfile-version=3"]),
	];
}

async function officialText(
	url: string,
	limit: number,
	accept = "application/json",
): Promise<string> {
	const response = await fetch(url, {
		headers: { Accept: accept },
		redirect: "error",
		signal: AbortSignal.timeout(45_000),
	});
	if (!response.ok || !response.body)
		throw new Error("Official metadata unavailable");
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			length += value.length;
			if (length > limit) throw new Error("Official metadata exceeds limit");
			chunks.push(value);
		}
		return new TextDecoder("utf-8", { fatal: true }).decode(
			Buffer.concat(chunks),
		);
	} finally {
		await reader.cancel();
	}
}
const officialJson = async (url: string, accept?: string): Promise<unknown> =>
	JSON.parse(await officialText(url, 64 * 1024 * 1024, accept));
const registry = async (name: string) =>
	officialJson(registryUrl(name), "application/vnd.npm.install-v1+json");

function git(root: string, ...args: string[]): string {
	return execFileSync("git", ["-C", root, ...args], {
		encoding: "utf8",
		timeout: 30_000,
		maxBuffer: 8 * 1024 * 1024,
	});
}
export function baseCommit(root: string): string {
	const head = git(root, "rev-parse", "HEAD").trim();
	if (
		!/^[a-f0-9]{40}$/.test(head) ||
		git(
			root,
			"--no-optional-locks",
			"status",
			"--porcelain=v1",
			"--untracked-files=all",
			"--ignored=matching",
			"--",
			"package.json",
			"package-lock.json",
			"mise.toml",
			".github/workflows",
		)
	)
		throw new Error("Dirty or invalid stable baseline");
	return head;
}
function sha256(data: string) {
	return createHash("sha256").update(data).digest("hex");
}
function json(value: unknown) {
	return `${JSON.stringify(value, null, "\t")}\n`;
}

/** A signal, timeout or buffer exhaustion is never a successful npm result. */
export function requireCompletedProcess(result: {
	status: number | null;
	error?: Error | undefined;
}) {
	if (result.error || result.status === null)
		throw new Error("Candidate tool process did not complete");
}

export async function generate(root: string, output: string) {
	const base = baseCommit(root);
	const baseline = JSON.parse(git(root, "show", `${base}:package.json`));
	const oldLock = git(root, "show", `${base}:package-lock.json`);
	if (lockErrors(baseline, JSON.parse(oldLock)).length)
		throw new Error("Invalid stable lock");
	const mise = git(root, "show", `${base}:mise.toml`);
	const nodeCurrent = /^node = "([^"]+)"$/m.exec(mise)?.[1];
	const npmCurrent = /includes npm (\d+\.\d+\.\d+)\./.exec(mise)?.[1];
	if (!nodeCurrent || !npmCurrent)
		throw new Error("Missing pinned stable Node/npm");
	const requested = resolve(output);
	const target = join(realpathSync(dirname(requested)), basename(requested));
	const location = relative(realpathSync(root), target);
	if (!location.startsWith("../") || existsSync(target))
		throw new Error("Output must be new and outside checkout");
	const directory = mkdtempSync(join(tmpdir(), "matchplanner-future-"));
	try {
		const env = isolatedEnvironment(directory);
		// Before any network call, reject proxy credentials and confirm trusted generator versions.
		const run = (program: string, args: string[]) => {
			const result = spawnSync(program, args, {
				cwd: directory,
				env,
				encoding: "utf8",
				timeout: 180_000,
				maxBuffer: 8 * 1024 * 1024,
			});
			requireCompletedProcess(result);
			return result;
		};
		const nodeVersion = run("node", ["--version"]),
			npmVersion = run("npm", ["--version"]);
		if (
			nodeVersion.status !== 0 ||
			npmVersion.status !== 0 ||
			nodeVersion.stdout.trim() !== `v${nodeCurrent}` ||
			npmVersion.stdout.trim() !== npmCurrent
		)
			throw new Error("Expected exact trusted stable Node and bundled npm");
		const expected = direct(baseline);
		if (expected.has("npm"))
			throw new Error("npm is a separate toolchain component");
		const node = chooseNode(nodeCurrent, await officialJson(NODE_INDEX));
		const nodeProof = nodeDistribution(
			node.candidate,
			await officialText(
				`https://nodejs.org/dist/v${node.candidate}/SHASUMS256.txt`,
				128 * 1024,
				"text/plain",
			),
		);
		const packages: Forecast = {};
		const metadata = new Map<string, unknown>();
		// Bounded parallel fetches of official package metadata.
		const names = [...expected.keys(), "npm"];
		for (let i = 0; i < names.length; i += 4) {
			await Promise.all(
				names
					.slice(i, i + 4)
					.map(async (name) => metadata.set(name, await registry(name))),
			);
		}
		for (const [name, current] of expected) {
			if (name === "vitest" || name === "@vitest/coverage-v8") continue;
			packages[name] =
				name === "@types/node"
					? selectNodeTypes(current, node.candidate, metadata.get(name))
					: selectNpm(name, current, metadata.get(name));
		}
		if (expected.has("vitest") || expected.has("@vitest/coverage-v8")) {
			const a = expected.get("vitest"),
				b = expected.get("@vitest/coverage-v8");
			if (!a || !b) throw new Error("Vitest and coverage must be paired");
			[packages.vitest, packages["@vitest/coverage-v8"]] = selectPair(
				a,
				b,
				metadata.get("vitest"),
				metadata.get("@vitest/coverage-v8"),
			);
		}
		const npm = selectNpm("npm", npmCurrent, metadata.get("npm"));
		const workflows = readdirSync(join(root, ".github/workflows"))
			.filter((name) => /\.ya?ml$/.test(name))
			.sort()
			.map((name) =>
				readFileSync(join(root, ".github/workflows", name), "utf8"),
			);
		if (workflows.some((source) => workflowErrors(source, root).length))
			throw new Error("Invalid stable workflow pins");
		const actionResults = new Map<
			string,
			Awaited<ReturnType<typeof forecastAction>>
		>();
		for (const [repo, pin] of actionPins(workflows))
			actionResults.set(repo, await forecastAction(repo, pin, officialJson));
		const actions = Object.fromEntries(actionResults);
		const forecast = {
			base_commit: base,
			node,
			npm,
			packages,
			node_distribution: nodeProof,
			actions,
			generator: { node: nodeCurrent, npm: npmCurrent },
		};
		const manifest = candidateMetadata(baseline, packages);
		const manifestBytes = json(manifest),
			path = join(directory, "package.json"),
			lockPath = join(directory, "package-lock.json");
		writeFileSync(path, manifestBytes);
		writeFileSync(lockPath, oldLock);
		const resolution = run("npm", npmArguments("install"));
		if (resolution.status !== 0) {
			if (baseCommit(root) !== base)
				throw new Error("Stable input changed during resolution");
			const peerConflict = /\bERESOLVE\b/.test(resolution.stderr ?? "");
			const components = Object.entries(packages)
				.filter(([name, p]) =>
					(resolution.stderr ?? "").includes(`${name}@${p.candidate}`),
				)
				.map(([name, p]) => `${name}@${p.candidate}`)
				.sort();
			const reason = peerConflict ? "ERESOLVE" : "lock-resolution-unavailable";
			return {
				status: "blocked",
				reason,
				components,
				fingerprint: sha256(
					json([
						reason,
						components.length
							? components
							: Object.entries(packages)
									.map(([name, p]) => `${name}@${p.candidate}`)
									.sort(),
					]),
				),
				forecast,
			};
		}
		const lockBytes = readFileSync(lockPath, "utf8");
		if (
			readFileSync(path, "utf8") !== manifestBytes ||
			existsSync(join(directory, "node_modules"))
		)
			throw new Error("Unexpected lock resolution side effects");
		candidateLock(manifest, JSON.parse(lockBytes), packages);
		const audit = run("npm", npmArguments("audit"));
		const report: unknown = JSON.parse(audit.stdout);
		const errors = auditErrors(audit.status, report);
		if (errors.length) throw new Error(errors.join("; "));
		if (
			readFileSync(path, "utf8") !== manifestBytes ||
			readFileSync(lockPath, "utf8") !== lockBytes ||
			existsSync(join(directory, "node_modules")) ||
			baseCommit(root) !== base
		)
			throw new Error("Candidate inputs changed during validation");
		const evidence = {
			status: "lock-validated-not-tested",
			forecast,
			sha256: {
				"package.json": sha256(manifestBytes),
				"package-lock.json": sha256(lockBytes),
			},
			audit: object(object(report).metadata).vulnerabilities,
		};
		mkdirSync(target);
		const created: string[] = [];
		try {
			for (const [name, content] of [
				["package.json", manifestBytes],
				["package-lock.json", lockBytes],
				["candidate.json", json(evidence)],
			] as const) {
				const file = join(target, name);
				const fd = openSync(file, "wx");
				created.push(file);
				try {
					writeFileSync(fd, content);
				} finally {
					closeSync(fd);
				}
			}
		} catch (error) {
			for (const file of created) unlinkSync(file);
			rmdirSync(target);
			throw error;
		}
		return evidence;
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	try {
		const output = process.argv[2];
		if (!output || process.argv.length !== 3)
			throw new Error("Expected output directory");
		const result = await generate(ROOT, output);
		console.log(json(result));
		if (result.status !== "lock-validated-not-tested") process.exitCode = 1;
	} catch (error) {
		console.error(
			error instanceof Error ? error.message : "Future candidate unavailable",
		);
		process.exitCode = 1;
	}
}
