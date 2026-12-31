import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { selectSportReleaseMetadata } from "./release-publication.ts";
import { serializeSportArtifactManifest } from "./sport-artifact.ts";
import { manifestForSelectedBuild } from "./sport-build-artifact.ts";
import { productionMount } from "./sport-build-metadata.ts";
import { verifySportArtifactFile } from "./sport-verify-artifact.ts";
import { stableVersion } from "./versions.ts";

const NEUTRAL = [
	"package.json",
	"package-lock.json",
	"mise.toml",
	"tsconfig.json",
	"src/shared",
	"scripts/sport-build-metadata.ts",
] as const;
const OWNED = {
	football: [
		"src/sports/football",
		"src/core",
		"src/ui",
		"src/application",
		"src/adapters",
		"src/composition",
		"src/vite-env.d.ts",
		"index.html",
		"about",
		"data",
		"match",
		"report",
		"statistics",
		"public",
		"LICENSE",
		"scripts/football-build.ts",
		"tsconfig.football.json",
		"vite.football.config.ts",
	],
	basketball: [
		"src/sports/basketball",
		"tsconfig.basketball.json",
		"vite.basketball.config.ts",
	],
	handball: [
		"src/sports/handball",
		"tsconfig.handball.json",
		"vite.handball.config.ts",
	],
} as const;

function command(
	cwd: string,
	executable: string,
	args: readonly string[],
	env: NodeJS.ProcessEnv,
) {
	const run = spawnSync(executable, args, {
		cwd,
		env,
		encoding: "utf8",
		timeout: 240_000,
		maxBuffer: 8 * 1024 * 1024,
		stdio: ["ignore", "pipe", "pipe"],
	});
	if (run.status !== 0)
		throw new Error(
			`${executable} ${args[0] ?? ""} failed during isolated extraction verification`,
		);
	return run.stdout;
}

export function verifyExtractedSource(
	root: string,
	expected: ReadonlyMap<string, string>,
	outputDir?: string,
) {
	const observed = new Set<string>();
	const directories = new Set<string>();
	for (const path of expected.keys()) {
		const parts = path.split("/");
		for (let i = 1; i < parts.length; i++)
			directories.add(parts.slice(0, i).join("/"));
	}
	function visit(prefix: string) {
		for (const name of readdirSync(join(root, prefix))) {
			const path = prefix ? `${prefix}/${name}` : name;
			const file = join(root, path);
			const stat = lstatSync(file);
			if (realpathSync(file) !== file)
				throw new Error("Unexpected extracted link");
			if (
				outputDir !== undefined &&
				!prefix &&
				(name === "node_modules" || name === outputDir)
			) {
				if (!stat.isDirectory())
					throw new Error("Expected ordinary generated directory");
				continue;
			}
			if (stat.isDirectory() && directories.has(path)) {
				visit(path);
				continue;
			}
			if (!stat.isFile() || stat.nlink !== 1 || !expected.has(path))
				throw new Error("Unexpected extracted source entry");
			const bytes = readFileSync(file);
			const sha = createHash("sha1")
				.update(`blob ${bytes.length}\0`)
				.update(bytes)
				.digest("hex");
			if (sha !== expected.get(path))
				throw new Error("Extracted source differs from Git blob");
			observed.add(path);
		}
	}
	visit("");
	if (observed.size !== expected.size)
		throw new Error("Missing extracted source blob");
}

function realDirectory(path: string) {
	if (
		!isAbsolute(path) ||
		resolve(path) !== path ||
		realpathSync(path) !== path ||
		!lstatSync(path).isDirectory()
	)
		throw new Error("Expected explicit real directory");
	return path;
}

function inside(root: string, path: string) {
	const rel = relative(root, path);
	return (
		rel === "" ||
		(!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
	);
}

export function assertPinnedToolchain(mise: string, node: string, npm: string) {
	const pin = /^node = "([0-9.]+)"$/m.exec(mise)?.[1];
	const npmPin = /includes npm (\d+\.\d+\.\d+)\./.exec(mise)?.[1];
	if (!pin || node !== `v${pin}` || !npmPin || npm !== npmPin)
		throw new Error("Expected pinned Node and bundled npm runtime");
}

function run(source: string, commit: string, sport: string, cache: string) {
	const profile = selectSportReleaseMetadata(sport);
	if (!/^[a-f0-9]{40}$/.test(commit))
		throw new Error("Expected full exact commit");
	realDirectory(source);
	realDirectory(cache);
	if (inside(source, cache) || inside(cache, source))
		throw new Error("Expected separate npm cache");
	const root = mkdtempSync(
		join(realpathSync(tmpdir()), "mp-release-extraction-"),
	);
	try {
		if (
			inside(source, root) ||
			inside(root, source) ||
			inside(cache, root) ||
			inside(root, cache)
		)
			throw new Error("Expected scratch outside source and cache");
		const home = join(root, "home");
		const scratch = join(root, "tmp");
		const site = join(root, "source");
		mkdirSync(home);
		mkdirSync(scratch);
		mkdirSync(site);
		const user = join(home, "user.npmrc"),
			global = join(home, "global.npmrc");
		writeFileSync(user, "");
		writeFileSync(global, "");
		const env = {
			PATH: `${dirname(realpathSync(process.execPath))}:/usr/bin:/bin`,
			HOME: home,
			TMPDIR: scratch,
			CI: "true",
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_CONFIG_GLOBAL: "/dev/null",
			NPM_CONFIG_USERCONFIG: user,
			NPM_CONFIG_GLOBALCONFIG: global,
			NPM_CONFIG_CACHE: cache,
			NPM_CONFIG_OFFLINE: "true",
			NPM_CONFIG_IGNORE_SCRIPTS: "true",
			NPM_CONFIG_AUDIT: "false",
			NPM_CONFIG_FUND: "false",
			NPM_CONFIG_UPDATE_NOTIFIER: "false",
		};
		const git = (...args: string[]) =>
			command(
				source,
				"git",
				["--no-replace-objects", "-c", "core.fsmonitor=false", ...args],
				env,
			);
		if (
			git("rev-parse", "--verify", "HEAD").trim() !== commit ||
			git("status", "--porcelain", "--untracked-files=all") !== ""
		)
			throw new Error("Expected exact clean source checkout");
		const paths = [...NEUTRAL, ...OWNED[profile.sport]];
		const expected = new Map<string, string>();
		for (const entry of git(
			"ls-tree",
			"-r",
			"-z",
			"--full-tree",
			commit,
			"--",
			...paths,
		)
			.split("\0")
			.filter(Boolean)) {
			const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\n\r\t]+)$/.exec(
				entry,
			);
			const sha = match?.[1],
				path = match?.[2];
			if (
				!sha ||
				!path ||
				expected.has(path) ||
				path
					.split("/")
					.some(
						(segment) =>
							segment === "." ||
							segment === ".." ||
							segment === ".git" ||
							segment.startsWith(".env"),
					)
			)
				throw new Error("Expected ordinary tracked source blobs");
			expected.set(path, sha);
		}
		if (
			!paths.every(
				(path) =>
					expected.has(path) ||
					[...expected.keys()].some((file) => file.startsWith(`${path}/`)),
			)
		)
			throw new Error("Missing owned source path");
		const archive = join(root, "source.tar");
		git(
			"archive",
			"--format=tar",
			`--output=${archive}`,
			commit,
			"--",
			...paths,
		);
		command(root, "tar", ["-xf", archive, "-C", site], env);
		verifyExtractedSource(site, expected);
		const mise = readFileSync(join(site, "mise.toml"), "utf8");
		const npm = command(site, "npm", ["--version"], env).trim();
		assertPinnedToolchain(mise, process.version, npm);
		const raw = readFileSync(join(site, profile.versionFile), "utf8");
		const version: unknown =
			profile.versionFormat === "json"
				? JSON.parse(raw).version
				: raw.replace(/\n$/, "");
		if (
			typeof version !== "string" ||
			version.includes("+") ||
			!stableVersion(version)
		)
			throw new Error("Expected stable selected version");
		const basePath = productionMount(profile.sport);
		command(
			site,
			"npm",
			["ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
			env,
		);
		command(site, "npm", ["run", `build:${profile.sport}`], {
			...env,
			MATCHPLANNER_SPORT: profile.sport,
			BASE_PATH: basePath,
		});
		verifyExtractedSource(site, expected, profile.outputDir);
		const manifest = manifestForSelectedBuild(
			site,
			commit,
			profile.sport,
			basePath,
		);
		const sidecar = join(root, "manifest.json");
		writeFileSync(sidecar, serializeSportArtifactManifest(manifest));
		const verified = verifySportArtifactFile(
			join(site, profile.outputDir),
			sidecar,
			{ sport: profile.sport, version, commit, basePath },
		);
		return {
			sourceBlobs: expected.size,
			versionFile: profile.versionFile,
			tag: `${profile.tagPrefix}${version}`,
			node: process.version,
			npm,
			manifest: verified,
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	try {
		const [source, commit, sport, cache] = process.argv.slice(2);
		if (process.argv.length !== 6 || !source || !commit || !sport || !cache)
			throw new Error(
				"Expected source, exact commit, sport, and trusted offline npm cache",
			);
		process.stdout.write(
			`${JSON.stringify(run(source, commit, sport, cache))}\n`,
		);
	} catch (error) {
		console.error(
			error instanceof Error ? error.message : "Extraction verification failed",
		);
		process.exitCode = 1;
	}
}
