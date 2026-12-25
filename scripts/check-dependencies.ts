/** Native preinstall security gate. No third-party imports or package installation. */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { exactVersion } from "./versions.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SEVERITIES = [
	"info",
	"low",
	"moderate",
	"high",
	"critical",
	"total",
] as const;
const GROUPS = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;
const STABLE = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const PACKAGE = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/;
const EXTERNAL_ACTION = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/;
const LOCK_PATH =
	/^(?:node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+\/)*node_modules\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/;

type JsonObject = Record<string, unknown>;

function record(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fullMatch(pattern: RegExp, value: unknown): value is string {
	return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

export function packageName(value: string): boolean {
	return (
		fullMatch(PACKAGE, value) &&
		value
			.replace(/^@/, "")
			.split("/")
			.every((part) => part !== "." && part !== "..")
	);
}

export function integrityOk(value: unknown): boolean {
	if (!fullMatch(/^sha512-[A-Za-z0-9+/]{86}==$/, value)) return false;
	const encoded = value.slice(7);
	const bytes = Buffer.from(encoded, "base64");
	return bytes.length === 64 && bytes.toString("base64") === encoded;
}

type VersionPolicy = (value: unknown) => value is string;

function registryOk(
	path: string,
	entry: JsonObject,
	acceptsVersion: VersionPolicy,
): boolean {
	if (!fullMatch(LOCK_PATH, path)) return false;
	const names = path.slice("node_modules/".length).split("/node_modules/");
	const name = names.at(-1);
	const version = entry.version;
	return (
		name !== undefined &&
		names.every(packageName) &&
		(!Object.hasOwn(entry, "name") || entry.name === name) &&
		(!Object.hasOwn(entry, "link") || entry.link === false) &&
		acceptsVersion(version) &&
		entry.resolved ===
			`https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`
	);
}

function dependencyGroup(
	input: JsonObject,
	group: string,
): JsonObject | undefined {
	if (!Object.hasOwn(input, group)) return {};
	const value = input[group];
	return record(value) ? value : undefined;
}

function sameGroup(left: JsonObject, right: JsonObject): boolean {
	return (
		Object.keys(left).length === Object.keys(right).length &&
		Object.entries(left).every(
			([name, version]) =>
				Object.hasOwn(right, name) && right[name] === version,
		)
	);
}

function validateLock(
	manifest: unknown,
	lock: unknown,
	acceptsVersion: VersionPolicy,
	policy: string,
): string[] {
	if (
		!record(manifest) ||
		!record(lock) ||
		lock.lockfileVersion !== 3 ||
		!record(lock.packages) ||
		!record(lock.packages[""])
	) {
		return ["Expected npm lockfile v3 with root package and object manifest"];
	}
	const packages = lock.packages;
	const root = packages[""];
	if (!record(root)) return ["Expected root lock package"];
	const errors: string[] = [];
	for (const group of GROUPS) {
		const expected = dependencyGroup(manifest, group);
		const actual = dependencyGroup(root, group);
		if (
			expected === undefined ||
			actual === undefined ||
			!sameGroup(expected, actual)
		) {
			errors.push(`${group} differs between manifest and lock`);
			if (expected === undefined) continue;
		}
		for (const [name, version] of Object.entries(expected)) {
			const entry = packages[`node_modules/${name}`];
			if (!packageName(name) || !acceptsVersion(version)) {
				errors.push(
					`${name}: direct version must be exact ${policy} with a registry name`,
				);
			} else if (!record(entry) || entry.version !== version) {
				errors.push(`${name}: direct resolved version differs from manifest`);
			}
		}
	}
	for (const [path, entry] of Object.entries(packages)) {
		if (!path) continue;
		if (!record(entry)) {
			errors.push(`${path}: invalid lock entry`);
			continue;
		}
		if (!acceptsVersion(entry.version))
			errors.push(`${path}: locked version must be ${policy}`);
		if (!registryOk(path, entry, acceptsVersion))
			errors.push(
				`${path}: expected canonical npm registry tarball for name and version`,
			);
		if (!integrityOk(entry.integrity))
			errors.push(`${path}: missing or invalid SHA-512 integrity`);
		for (const group of GROUPS) {
			const dependencies = dependencyGroup(entry, group);
			if (
				dependencies === undefined ||
				Object.entries(dependencies).some(
					([name, spec]) =>
						!packageName(name) || !fullMatch(/^[a-zA-Z0-9.*^~<>=|+ -]*$/, spec),
				)
			) {
				errors.push(
					`${path}: unsupported dependency specification in ${group}`,
				);
			}
		}
	}
	return errors;
}

// Stable CLI always calls this fixed policy, never a flag or environment override.
export function lockErrors(manifest: unknown, lock: unknown): string[] {
	return validateLock(
		manifest,
		lock,
		(value): value is string => fullMatch(STABLE, value),
		"stable",
	);
}

/** Candidate-only structural check. Audit and exact forecast provenance are separate. */
export function futureLockErrors(manifest: unknown, lock: unknown): string[] {
	const errors = validateLock(manifest, lock, exactVersion, "published SemVer");
	if (
		!record(manifest) ||
		!record(lock) ||
		!record(lock.packages) ||
		!record(lock.packages[""])
	)
		return errors;
	const root = lock.packages[""];
	for (const key of ["name", "version"]) {
		if (
			typeof manifest[key] !== "string" ||
			lock[key] !== manifest[key] ||
			root[key] !== manifest[key]
		)
			errors.push(`Candidate lock ${key} differs from manifest`);
	}
	return errors;
}

function isRegularFile(path: string): boolean {
	try {
		return lstatSync(path).isFile();
	} catch {
		return false;
	}
}

export function workflowErrors(source: string, root: string = ROOT): string[] {
	// Native GitHub full-SHA rule is authoritative; this rejects noncanonical YAML
	// forms and unknown local reusable workflows in checked-in sources.
	const errors: string[] = [];
	for (const line of source.split(/\r?\n/)) {
		if (
			/(?:^\s*(?:-\s*)?|[{,]\s*)(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*')\s*:/.test(
				line,
			) ||
			/^\s*(?:-\s*)?(?:[?]\s|[&*][\w-])/.test(line)
		) {
			errors.push("Use canonical plain YAML workflow keys");
			continue;
		}
		const match = /^\s*(?:-\s*)?uses:\s*(.*?)\s*$/.exec(line);
		const value = match?.[1];
		if (value === undefined) {
			if (/(?:^|[\s{,])uses\s*:/.test(line))
				errors.push("Use canonical block-style Action references");
			continue;
		}
		const target = (value.split(" #", 1)[0] ?? "")
			.trim()
			.replace(/^["']|["']$/g, "");
		if (target.startsWith("./")) {
			if (
				!fullMatch(LOCAL_WORKFLOW, target) ||
				!isRegularFile(resolve(root, target))
			)
				errors.push(`Unsupported local Action reference: ${target}`);
		} else if (!fullMatch(EXTERNAL_ACTION, target)) {
			errors.push(`External Action must use a full commit SHA: ${target}`);
		}
	}
	return errors;
}

export function auditErrors(
	returncode: number | null,
	report: unknown,
): string[] {
	if (!record(report) || report.auditReportVersion !== 2)
		return ["Missing or unsupported npm audit report"];
	const counts = record(report.metadata)
		? report.metadata.vulnerabilities
		: undefined;
	if (
		!record(counts) ||
		!record(report.vulnerabilities) ||
		SEVERITIES.some((level) => {
			const count = counts[level];
			return (
				typeof count !== "number" || !Number.isSafeInteger(count) || count < 0
			);
		})
	)
		return ["Incomplete npm audit report"];
	const errors: string[] = [];
	if (
		SEVERITIES.some((level) => counts[level] !== 0) ||
		Object.keys(report.vulnerabilities).length !== 0
	) {
		errors.push(
			`Known advisories: ${SEVERITIES.map((level) => `${level}=${counts[level]}`).join(", ")}`,
		);
	}
	if (returncode !== 0)
		errors.push(`npm audit failed with exit status ${returncode}`);
	return errors;
}

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf8"));
}

export function main(root: string = ROOT): number {
	try {
		const errors = lockErrors(
			readJson(resolve(root, "package.json")),
			readJson(resolve(root, "package-lock.json")),
		);
		const workflows = resolve(root, ".github/workflows");
		for (const name of readdirSync(workflows)
			.filter((file) => /\.ya?ml$/.test(file))
			.sort()) {
			for (const error of workflowErrors(
				readFileSync(resolve(workflows, name), "utf8"),
				root,
			))
				errors.push(`${name}: ${error}`);
		}
		if (errors.length === 0) {
			const audit = spawnSync(
				"npm",
				[
					"audit",
					"--package-lock-only",
					"--ignore-scripts",
					"--include=dev",
					"--include=optional",
					"--include=peer",
					"--registry=https://registry.npmjs.org",
					"--audit-level=low",
					"--json",
				],
				{
					cwd: root,
					encoding: "utf8",
					timeout: 120_000,
					maxBuffer: 8 * 1024 * 1024,
				},
			);
			let report: unknown;
			try {
				report = JSON.parse(audit.stdout);
			} catch {
				report = undefined;
			}
			if (audit.error) errors.push("npm audit process unavailable");
			errors.push(...auditErrors(audit.status, report));
		}
		if (errors.length) {
			console.error(errors.join("\n"));
			return 1;
		}
		console.log(
			"Dependency lock, Action pins and all-severity npm audit passed.",
		);
		return 0;
	} catch {
		console.error(
			"Dependency validation unavailable: malformed input or filesystem error.",
		);
		return 1;
	}
}

if (import.meta.main) process.exitCode = main();
