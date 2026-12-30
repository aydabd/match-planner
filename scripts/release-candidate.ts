import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	assertCandidateRootPaths,
	migrationInputs,
	readLegacyArchive,
} from "../e2e/release-gates/fixture.ts";
import { hasPreviewPracticeMarker } from "./production-practice-markers.ts";
import {
	type SportArtifactIdentity,
	type SportArtifactManifest,
	serializeSportArtifactManifest,
} from "./sport-artifact.ts";
import { manifestForSelectedBuild } from "./sport-build-artifact.ts";
import { selectSportBuildMetadata } from "./sport-build-metadata.ts";
import { verifySportArtifactFile } from "./sport-verify-artifact.ts";
import { stableVersion } from "./versions.ts";

type Sport = SportArtifactIdentity["sport"];
type Request = Readonly<{
	source: string;
	output: string;
	legacyZip: string;
	commit: string;
	mode: "rehearsal";
}>;
type Artifact = Readonly<{
	site: string;
	sidecar: string;
	manifest: SportArtifactManifest;
}>;
export function productionMount(sport: Sport): string {
	switch (sport) {
		case "football":
			return "/match-planner/";
		case "basketball":
			return "/match-planner/basketball/";
		case "handball":
			return "/match-planner/handball/";
	}
}

function localEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return Object.fromEntries(
		Object.entries(env).filter(([key]) =>
			[
				"PATH",
				"HOME",
				"TMPDIR",
				"TMP",
				"TEMP",
				"LANG",
				"LC_ALL",
				"PLAYWRIGHT_BROWSERS_PATH",
				"CI",
			].includes(key),
		),
	);
}

function command(
	cwd: string,
	executable: string,
	args: string[],
	env = localEnv(process.env),
) {
	const run = spawnSync(
		executable,
		executable === "git"
			? [
					"--no-replace-objects",
					"-c",
					"core.fsmonitor=false",
					"-c",
					"core.ignoreStat=false",
					"-c",
					"core.trustctime=true",
					"-c",
					"core.checkStat=default",
					"-c",
					"core.untrackedCache=false",
					...args,
				]
			: args,
		{
			cwd,
			env,
			encoding: "utf8",
			timeout: 240_000,
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	if (run.status !== 0 || run.error)
		throw new Error(
			`${executable} failed: ${`${run.stdout}\n${run.stderr}`.trim() || run.error || run.status}`,
		);
	return run.stdout;
}

function exists(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

function within(root: string, path: string): boolean {
	const rel = relative(root, path);
	return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

export function assertCandidateCheckout(source: string, commit: string) {
	if (command(source, "git", ["replace", "-l"]).trim())
		throw new Error("Candidate Git replace refs are forbidden");
	if (
		command(source, "git", ["ls-files", "-v", "-z"])
			.split("\0")
			.some((entry) => /^[a-zS] /.test(entry))
	)
		throw new Error("Candidate Git index hides tracked files");
	if (
		!/^[a-f0-9]{40}$/.test(commit) ||
		command(source, "git", ["rev-parse", "HEAD"]).trim() !== commit
	)
		throw new Error("Expected exact candidate commit");
	if (
		command(source, "git", ["rev-parse", "--show-toplevel"]).trim() !==
			source ||
		command(source, "git", [
			"status",
			"--porcelain=v1",
			"--untracked-files=all",
		]).length
	)
		throw new Error("Expected clean candidate checkout root");
}

export function assertCandidateRequest(
	request: Request,
	env: NodeJS.ProcessEnv,
) {
	if (
		Object.keys(env).some(
			(key) =>
				key.startsWith("VITE_") ||
				key === "BASE_PATH" ||
				key === "MATCHPLANNER_SPORT",
		)
	)
		throw new Error("Candidate build override environment is forbidden");
	if (
		request.mode !== "rehearsal" ||
		!isAbsolute(request.source) ||
		!isAbsolute(request.output) ||
		!isAbsolute(request.legacyZip)
	)
		throw new Error("Expected explicit rehearsal and absolute paths");
	if (
		realpathSync(request.source) !== request.source ||
		!lstatSync(request.source).isDirectory()
	)
		throw new Error("Expected real source checkout");
	const parent = dirname(request.output);
	if (
		resolve(request.output) !== request.output ||
		realpathSync(parent) !== parent ||
		within(request.source, request.output) ||
		within(request.output, request.source) ||
		exists(request.output)
	)
		throw new Error(
			"Expected a new private candidate output outside source checkout",
		);
	readLegacyArchive(request.legacyZip);
}

export function assertCandidatePaths(sport: Sport, paths: readonly string[]) {
	assertCandidateRootPaths(paths);
	for (const path of paths) {
		const segments = path.toLowerCase().split(/[/\\]/);
		if (
			segments.includes("practice") ||
			segments.includes("preview-version.json") ||
			(sport !== "football" && segments.includes("sw.js"))
		)
			throw new Error("Unexpected candidate practice, preview or worker path");
	}
}

function verifyArtifact(artifact: Artifact) {
	const { sport, version, commit, basePath, digest } = artifact.manifest;
	if (basePath !== productionMount(sport))
		throw new Error("Unexpected candidate production mount");
	assertCandidatePaths(
		sport,
		readdirSync(artifact.site, { recursive: true, encoding: "utf8" }),
	);
	const actual = verifySportArtifactFile(artifact.site, artifact.sidecar, {
		sport,
		version,
		commit,
		basePath,
	});
	if (actual.digest !== digest)
		throw new Error("Candidate manifest changed after initial verification");
	for (const file of actual.files) {
		if (!/\.(?:js|css|html)$/i.test(file.path)) continue;
		const bytes = readFileSync(join(artifact.site, file.path));
		if (
			bytes.length !== file.bytes ||
			createHash("sha256").update(bytes).digest("hex") !== file.sha256
		)
			throw new Error("Candidate bytes changed during marker verification");
		if (hasPreviewPracticeMarker(bytes.toString("utf8")))
			throw new Error(
				"Candidate contains a known preview-only practice marker",
			);
	}
}

export function verifyAfterPreflight(
	artifacts: readonly Artifact[],
	preflight: () => void,
) {
	for (const artifact of artifacts) verifyArtifact(artifact);
	preflight();
	for (const artifact of artifacts) verifyArtifact(artifact);
}

function versionAtCommit(request: Request, sport: Sport): string {
	const meta = selectSportBuildMetadata(sport);
	const raw = command(request.source, "git", [
		"show",
		`${request.commit}:${meta.versionFile}`,
	]);
	const version: unknown =
		meta.versionFormat === "json"
			? JSON.parse(raw).version
			: raw.replace(/\n$/, "");
	if (
		typeof version !== "string" ||
		version.includes("+") ||
		!stableVersion(version)
	)
		throw new Error("Expected exact stable sport version");
	return version;
}

function build(request: Request, sport: Sport, version: string): Artifact {
	const basePath = productionMount(sport);
	const metadata = selectSportBuildMetadata(sport);
	const built = join(request.source, metadata.outputDir);
	if (exists(built))
		throw new Error("Candidate source must have no previous build output");
	const env = {
		...localEnv(process.env),
		MATCHPLANNER_SPORT: sport,
		BASE_PATH: basePath,
	};
	process.stderr.write(
		command(request.source, "npm", ["run", `build:${sport}`], env),
	);
	const manifest = manifestForSelectedBuild(
		request.source,
		request.commit,
		sport,
		basePath,
	);
	if (manifest.version !== version)
		throw new Error("Candidate build version differs from exact commit");
	assertCandidatePaths(
		sport,
		readdirSync(built, { recursive: true, encoding: "utf8" }),
	);
	const site = join(request.output, sport);
	const sidecar = join(request.output, `${sport}.json`);
	cpSync(built, site, { recursive: true, errorOnExist: true, force: false });
	writeFileSync(sidecar, serializeSportArtifactManifest(manifest), {
		flag: "wx",
		mode: 0o600,
	});
	const artifact = { site, sidecar, manifest };
	verifyArtifact(artifact);
	return artifact;
}

function run(request: Request) {
	assertCandidateRequest(request, process.env);
	assertCandidateCheckout(request.source, request.commit);
	const footballVersion = versionAtCommit(request, "football");
	const basketballVersion = versionAtCommit(request, "basketball");
	const handballVersion = versionAtCommit(request, "handball");
	const migration = {
		MP_LEGACY_ZIP: request.legacyZip,
		MP_CANDIDATE_ROOT: join(request.output, "football"),
		MP_CANDIDATE_MANIFEST: join(request.output, "football.json"),
		MP_CANDIDATE_VERSION: footballVersion,
		MP_CANDIDATE_COMMIT: request.commit,
		MP_MIGRATION_MODE: request.mode,
	};
	migrationInputs(migration);
	for (const root of [
		request.source,
		join(request.source, "src/sports/basketball"),
		join(request.source, "src/sports/handball"),
	]) {
		if (
			[".env", ".env.local", ".env.production", ".env.production.local"].some(
				(name) => exists(join(root, name)),
			)
		)
			throw new Error("Candidate source contains an environment override file");
	}
	mkdirSync(request.output, { mode: 0o700 });
	const football = build(request, "football", footballVersion);
	const basketball = build(request, "basketball", basketballVersion);
	const handball = build(request, "handball", handballVersion);
	const artifacts = [football, basketball, handball];
	assertCandidateCheckout(request.source, request.commit);
	verifyAfterPreflight(artifacts, () => {
		process.stderr.write(
			command(
				resolve(import.meta.dirname, ".."),
				process.execPath,
				[
					"node_modules/@playwright/test/cli.js",
					"test",
					"--config",
					"e2e/playwright.legacy-migration.config.ts",
				],
				{
					...localEnv(process.env),
					...migration,
					MP_REHEARSAL_ROOT: request.output,
					MP_BASKETBALL_VERSION: basketballVersion,
					MP_HANDBALL_VERSION: handballVersion,
				},
			),
		);
	});
	assertCandidateCheckout(request.source, request.commit);
	readLegacyArchive(request.legacyZip);
	process.stdout.write(
		`${JSON.stringify({ mode: request.mode, commit: request.commit, sports: artifacts.map(({ manifest }) => ({ sport: manifest.sport, version: manifest.version, digest: manifest.digest })), migration: "passed", productionViews: "passed" })}\n`,
	);
}

if (import.meta.main) {
	try {
		const [source, commit, legacyZip, output, mode] = process.argv.slice(2);
		if (
			process.argv.length !== 7 ||
			!source ||
			!commit ||
			!legacyZip ||
			!output ||
			mode !== "rehearsal"
		)
			throw new Error(
				"Expected source, commit, legacy ZIP, output and rehearsal",
			);
		run({ source, commit, legacyZip, output, mode });
	} catch (error) {
		console.error(
			error instanceof Error ? error.message : "Candidate rehearsal failed",
		);
		process.exitCode = 1;
	}
}
