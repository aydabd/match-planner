import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	assertCandidateCheckout,
	assertCandidatePaths,
	assertCandidateRequest,
	verifyAfterPreflight,
} from "../release-candidate.ts";
import {
	createSportArtifactManifest,
	serializeSportArtifactManifest,
} from "../sport-artifact.ts";

const temp = () => mkdtempSync(join(tmpdir(), "release-candidate-test-"));
const git = (root: string, ...args: string[]) => {
	const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	return run.stdout.trim();
};

test("candidate requires exact clean checkout including staged and untracked changes", () => {
	const root = temp();
	try {
		git(root, "init", "-q");
		writeFileSync(join(root, "file"), "first");
		git(root, "add", "file");
		git(
			root,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"fixture",
		);
		const head = git(root, "rev-parse", "HEAD");
		assert.doesNotThrow(() => assertCandidateCheckout(root, head));
		assert.throws(
			() => assertCandidateCheckout(root, "a".repeat(40)),
			/commit/,
		);
		writeFileSync(join(root, "file"), "changed");
		assert.throws(() => assertCandidateCheckout(root, head), /clean/);
		git(root, "add", "file");
		assert.throws(() => assertCandidateCheckout(root, head), /clean/);
		git(root, "reset", "--hard", "HEAD");
		writeFileSync(join(root, "untracked"), "changed");
		assert.throws(() => assertCandidateCheckout(root, head), /clean/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

for (const flag of ["assume-unchanged", "skip-worktree"] as const) {
	test(`candidate rejects tracked files hidden by ${flag}`, () => {
		const root = temp();
		try {
			git(root, "init", "-q");
			writeFileSync(join(root, "file"), "first");
			git(root, "add", "file");
			git(
				root,
				"-c",
				"user.name=Test",
				"-c",
				"user.email=test@example.invalid",
				"commit",
				"-qm",
				"fixture",
			);
			const head = git(root, "rev-parse", "HEAD");
			git(root, "update-index", `--${flag}`, "file");
			writeFileSync(join(root, "file"), "hidden");
			assert.equal(git(root, "status", "--porcelain"), "");
			assert.throws(() => assertCandidateCheckout(root, head), /index/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
}

test("candidate rejects replacement commit objects even when Git status is clean", () => {
	const root = temp();
	try {
		git(root, "init", "-q");
		writeFileSync(join(root, "file"), "first");
		git(root, "add", "file");
		git(
			root,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"original",
		);
		const head = git(root, "rev-parse", "HEAD");
		writeFileSync(join(root, "file"), "replacement");
		git(root, "add", "file");
		git(
			root,
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"replacement",
		);
		const replacement = git(root, "rev-parse", "HEAD");
		git(root, "replace", head, replacement);
		git(root, "checkout", "--detach", head);
		assert.equal(git(root, "status", "--porcelain"), "");
		assert.throws(() => assertCandidateCheckout(root, head), /replace/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("candidate request rejects override environment, colliding output and missing fixture", () => {
	const root = temp();
	try {
		const source = join(root, "source");
		mkdirSync(source);
		const request = {
			source,
			output: join(root, "candidate"),
			legacyZip: join(root, "missing.zip"),
			commit: "a".repeat(40),
			mode: "rehearsal" as const,
		};
		for (const env of [
			{ BASE_PATH: "/pulls/" },
			{ VITE_MATCHPLANNER_PREVIEW: "1" },
			{ MATCHPLANNER_SPORT: "basketball" },
		])
			assert.throws(() => assertCandidateRequest(request, env), /override/);
		assert.throws(
			() => assertCandidateRequest({ ...request, output: source }, {}),
			/output/,
		);
		mkdirSync(request.output);
		assert.throws(() => assertCandidateRequest(request, {}), /output/);
		rmSync(request.output, { recursive: true });
		assert.throws(() => assertCandidateRequest(request, {}), /archive|ENOENT/);
		writeFileSync(request.legacyZip, Buffer.alloc(105702));
		assert.throws(() => assertCandidateRequest(request, {}), /digest/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("candidate rejects preview routes, nested workers and child worker", () => {
	assert.doesNotThrow(() =>
		assertCandidatePaths("football", ["index.html", "sw.js", "assets/main.js"]),
	);
	assert.doesNotThrow(() =>
		assertCandidatePaths("basketball", ["index.html", "assets/main.js"]),
	);
	for (const path of [
		"practice",
		"Practice/start/index.html",
		"assets/practice/index.html",
		"preview-version.json",
		"assets/sw.js",
		"HANDBALL/index.html",
		"pulls/1/index.html",
	])
		assert.throws(
			() => assertCandidatePaths("football", ["index.html", "sw.js", path]),
			/candidate/,
		);
	assert.throws(
		() => assertCandidatePaths("handball", ["index.html", "sw.js"]),
		/candidate/,
	);
});

test("reverify binds preflight to original manifest and bytes, fails closed", () => {
	const root = temp();
	try {
		const site = join(root, "basketball");
		const sidecar = join(root, "basketball.json");
		mkdirSync(site);
		writeFileSync(join(site, "index.html"), "original");
		const identity = {
			sport: "basketball" as const,
			version: "0.1.0",
			commit: "a".repeat(40),
			basePath: "/match-planner/basketball/",
		};
		const manifest = createSportArtifactManifest(site, identity);
		writeFileSync(sidecar, serializeSportArtifactManifest(manifest));
		const artifact = { site, sidecar, manifest };
		const wrongMount = createSportArtifactManifest(site, {
			...identity,
			basePath: "/match-planner/pulls/42/",
		});
		writeFileSync(sidecar, serializeSportArtifactManifest(wrongMount));
		assert.throws(
			() =>
				verifyAfterPreflight([{ ...artifact, manifest: wrongMount }], () => {}),
			/production mount/,
		);
		writeFileSync(sidecar, serializeSportArtifactManifest(manifest));
		assert.doesNotThrow(() => verifyAfterPreflight([artifact], () => {}));
		assert.throws(
			() =>
				verifyAfterPreflight([artifact], () => {
					throw new Error("browser failed");
				}),
			/browser failed/,
		);
		assert.throws(
			() =>
				verifyAfterPreflight([artifact], () => {
					writeFileSync(join(site, "index.html"), "changed");
					writeFileSync(
						sidecar,
						serializeSportArtifactManifest(
							createSportArtifactManifest(site, identity),
						),
					);
				}),
			/manifest|changed/,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("candidate refuses preview-only bytes even with a valid canonical manifest", () => {
	const root = temp();
	try {
		const site = join(root, "basketball");
		const sidecar = join(root, "basketball.json");
		mkdirSync(site);
		writeFileSync(join(site, "index.html"), "ordinary production page");
		const identity = {
			sport: "basketball" as const,
			version: "0.1.0",
			commit: "a".repeat(40),
			basePath: "/match-planner/basketball/",
		};
		for (const [file, content] of [
			[
				"index.js",
				'if(location.pathname.startsWith("/pulls/")) button.textContent="Ladda fiktiva exempelmatcher"',
			],
			["index.css", 'button::after{content:"Till periodslut"}'],
			["extra.html", "<button hidden>Öva med fiktiva spelare</button>"],
		] as const) {
			writeFileSync(join(site, file), content);
			const manifest = createSportArtifactManifest(site, identity);
			writeFileSync(sidecar, serializeSportArtifactManifest(manifest));
			assert.throws(
				() =>
					verifyAfterPreflight([{ site, sidecar, manifest }], () =>
						assert.fail("Preview code must be rejected before browser"),
					),
				/preview-only.*marker/i,
			);
			rmSync(join(site, file));
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
