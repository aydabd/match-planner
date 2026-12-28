import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	cpSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { renderVerifiedSportDirectory } from "../release-directory.ts";
import {
	type ReleaseRecord,
	type ReleaseSport,
	type ReleaseState,
	serializeReleaseState,
} from "../release-state.ts";
import {
	planSavedReleaseRecovery,
	verifySavedReleaseSite,
} from "../saved-release-site.ts";
import { createSportArtifactManifest } from "../sport-artifact.ts";

const repository = { id: 1389752766, fullName: "aydabd/match-planner" };
const version = "1.2.3";
const commit = "a".repeat(40);

function fixture(
	t: TestContext,
	prepare?: (sport: ReleaseSport, root: string) => void,
	repo = repository,
) {
	const slug = repo.fullName.split("/")[1];
	const root = realpathSync(mkdtempSync(join(tmpdir(), "mp-saved-release-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const site = join(root, "site");
	function producer(sport: ReleaseSport, artifactId: number) {
		const directory = join(root, sport);
		mkdirSync(join(directory, "assets"), { recursive: true });
		writeFileSync(join(directory, "index.html"), `<html>${sport}</html>`);
		writeFileSync(join(directory, "assets", "app.js"), sport);
		if (sport === "football") writeFileSync(join(directory, "sw.js"), "self");
		prepare?.(sport, directory);
		const manifest = createSportArtifactManifest(directory, {
			sport,
			version,
			commit,
			basePath: sport === "football" ? `/${slug}/` : `/${slug}/${sport}/`,
		});
		const record: ReleaseRecord = {
			version,
			commit,
			manifestDigest: manifest.digest,
			workflowId: 5,
			runId: artifactId + 100,
			runAttempt: 1,
			artifactId,
			archiveSize: 1024,
			archiveSha256: "b".repeat(64),
		};
		return { directory, record };
	}
	const football = producer("football", 1);
	const basketball = producer("basketball", 2);
	const handball = producer("handball", 3);
	cpSync(football.directory, site, { recursive: true });
	cpSync(basketball.directory, join(site, "basketball"), { recursive: true });
	cpSync(handball.directory, join(site, "handball"), { recursive: true });
	const preview = join(
		site,
		"pulls",
		"12",
		"commits",
		`sha-${commit}`,
		"football",
	);
	mkdirSync(preview, { recursive: true });
	writeFileSync(join(preview, "index.html"), "preview");
	writeFileSync(join(preview, "preview-version.json"), "opaque marker");
	mkdirSync(join(site, "directory"));
	writeFileSync(join(site, "directory", "index.html"), "directory");
	const state: ReleaseState = {
		schemaVersion: 2,
		repository: repo,
		pendingSport: null,
		sports: {
			football: football.record,
			basketball: basketball.record,
			handball: handball.record,
		},
	};
	return { root, site, preview, football, basketball, handball, state };
}

function marker(state: ReleaseState): Uint8Array {
	return Buffer.from(serializeReleaseState(state));
}

function snapshot(root: string) {
	const files: Array<[string, string | Buffer]> = [];
	function visit(directory: string, prefix: string) {
		for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
			(a, b) => a.name.localeCompare(b.name),
		)) {
			const relative = `${prefix}/${entry.name}`;
			const path = join(directory, entry.name);
			if (entry.isDirectory()) {
				files.push([relative, "directory"]);
				visit(path, relative);
			} else {
				files.push([relative, readFileSync(path)]);
			}
		}
	}
	visit(root, "");
	return files;
}

test("verifies the complete saved assembly against exact canonical producer manifests without mutating files", (t) => {
	const f = fixture(t);
	const before = snapshot(f.site);
	assert.deepEqual(
		verifySavedReleaseSite(f.site, marker(f.state), repository),
		f.state,
	);
	assert.deepEqual(snapshot(f.site), before);
	// Opaque pages are structurally checked, not part of any sport's digest.
	writeFileSync(join(f.preview, "index.html"), "updated preview content");
	writeFileSync(join(f.site, "directory", "index.html"), "updated directory");
	assert.deepEqual(
		verifySavedReleaseSite(f.site, marker(f.state), repository),
		f.state,
	);
});

test("opaque preview entries and bytes do not consume the per-sport artifact budget", (t) => {
	const f = fixture(t);
	for (let i = 0; i < 510; i++)
		writeFileSync(join(f.preview, `asset-${i}.js`), "");
	const large = join(f.preview, "large.js");
	writeFileSync(large, "");
	truncateSync(large, 20 * 1024 * 1024 + 1);
	assert.deepEqual(
		verifySavedReleaseSite(f.site, marker(f.state), repository),
		f.state,
	);
	// A similarly oversized owned entry is still rejected.
	writeFileSync(join(f.site, "extra.js"), "");
	truncateSync(join(f.site, "extra.js"), 20 * 1024 * 1024 + 1);
	assert.throws(() =>
		verifySavedReleaseSite(f.site, marker(f.state), repository),
	);
});

test("rejects added, removed and changed bytes in every recorded sport, including unknown root content", (t) => {
	for (const mount of ["", "basketball", "handball"]) {
		const f = fixture(t);
		const root = join(f.site, mount);
		const verify = () =>
			verifySavedReleaseSite(f.site, marker(f.state), repository);
		const index = join(root, "index.html");
		const original = readFileSync(index);
		writeFileSync(index, "tampered");
		assert.throws(verify, mount);
		writeFileSync(index, original);
		const extra = join(root, "extra.js");
		writeFileSync(extra, "extra");
		assert.throws(verify, mount);
		rmSync(extra);
		rmSync(join(root, "assets", "app.js"));
		assert.throws(verify, mount);
	}
});

test("rejects malformed or cross-repository markers and discrepancies between recorded mounts and actual mounts", (t) => {
	const f = fixture(t);
	assert.throws(() =>
		verifySavedReleaseSite(
			f.site,
			Buffer.from('{"version":"1.0.0"}\n'),
			repository,
		),
	);
	assert.throws(() =>
		verifySavedReleaseSite(f.site, marker(f.state), { ...repository, id: 2 }),
	);
	assert.throws(() =>
		verifySavedReleaseSite(f.site, marker(f.state), {
			...repository,
			fullName: "elsewhere/match-planner",
		}),
	);
	for (const sport of ["basketball", "handball"] as const) {
		const mounted = fixture(t);
		const path = join(mounted.site, sport);
		const absent: ReleaseState = {
			...mounted.state,
			sports: { ...mounted.state.sports, [sport]: null },
		};
		const absentVerify = () =>
			verifySavedReleaseSite(mounted.site, marker(absent), repository);
		assert.throws(absentVerify);
		rmSync(path, { recursive: true });
		assert.throws(() =>
			verifySavedReleaseSite(mounted.site, marker(mounted.state), repository),
		);
		assert.deepEqual(absentVerify(), absent);
		mkdirSync(path);
		assert.throws(absentVerify);
		rmSync(path, { recursive: true });
		symlinkSync(join(mounted.root, "missing"), path);
		assert.throws(absentVerify);
	}
	const wrongDigest: ReleaseState = {
		...f.state,
		sports: {
			...f.state.sports,
			football: { ...f.football.record, manifestDigest: "0".repeat(64) },
		},
	};
	assert.throws(() =>
		verifySavedReleaseSite(f.site, marker(wrongDigest), repository),
	);
});

test("rejects reserved aliases, non-directory mounts and unsupported football child", (t) => {
	const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
		(f) => renameSync(join(f.site, "basketball"), join(f.site, "Basketball")),
		(f) => renameSync(join(f.site, "pulls"), join(f.site, "Pulls")),
		(f) => mkdirSync(join(f.site, "football")),
		(f) => mkdirSync(join(f.site, "Football")),
		(f) => {
			rmSync(join(f.site, "directory"), { recursive: true });
			writeFileSync(join(f.site, "directory"), "not directory");
		},
		(f) => {
			rmSync(join(f.site, "handball"), { recursive: true });
			symlinkSync(f.handball.directory, join(f.site, "handball"));
		},
	];
	for (const mutate of cases) {
		const f = fixture(t);
		mutate(f);
		assert.throws(() =>
			verifySavedReleaseSite(f.site, marker(f.state), repository),
		);
	}
});

test("rejects unsafe opaque paths, workers, marker aliases, symlinks and hardlinks before excluding them", (t) => {
	const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
		(f) => writeFileSync(join(f.preview, "sw.js"), "worker"),
		(f) => writeFileSync(join(f.site, "directory", "SW.JS"), "worker"),
		(f) => writeFileSync(join(f.preview, "Preview-Version.json"), "alias"),
		(f) =>
			mkdirSync(join(f.preview, "nested", "preview-version.json"), {
				recursive: true,
			}),
		(f) =>
			writeFileSync(
				join(f.site, "directory", "preview-version.json"),
				"marker",
			),
		(f) => writeFileSync(join(f.preview, "unsafe."), "invalid"),
		(f) => writeFileSync(join(f.preview, "INDEX.HTML"), "case collision"),
		(f) => symlinkSync(join(f.site, "index.html"), join(f.preview, "link")),
		(f) => linkSync(join(f.site, "index.html"), join(f.preview, "hardlink")),
		(f) => symlinkSync(join(f.root, "missing"), join(f.preview, "dangling")),
		(f) => execFileSync("mkfifo", [join(f.preview, "fifo")]),
	];
	for (const mutate of cases) {
		const f = fixture(t);
		mutate(f);
		assert.throws(() =>
			verifySavedReleaseSite(f.site, marker(f.state), repository),
		);
	}
});

test("strict saved worker and mount rules do not change ordinary producer semantics", (t) => {
	// Existing producer allows a nested worker in a production artifact; a
	// saved release must reject it even if the stored digest really matches.
	for (const sport of ["football", "basketball", "handball"] as const) {
		const f = fixture(t, (candidate, root) => {
			if (candidate === sport)
				writeFileSync(join(root, "assets", "sw.js"), "nested");
		});
		assert.throws(() =>
			verifySavedReleaseSite(f.site, marker(f.state), repository),
		);
	}
	const f = fixture(t);
	renameSync(join(f.site, "sw.js"), join(f.site, "SW.js"));
	assert.throws(() =>
		verifySavedReleaseSite(f.site, marker(f.state), repository),
	);
	const alias = join(f.root, "alias");
	symlinkSync(f.site, alias);
	assert.throws(() =>
		verifySavedReleaseSite(alias, marker(f.state), repository),
	);
});

test("recovery requires a fully verified site before exact retry or already-confirmed noop", (t) => {
	const f = fixture(t);
	const pending: ReleaseState = { ...f.state, pendingSport: "basketball" };
	const recover = (state: ReleaseState) =>
		planSavedReleaseRecovery(
			f.site,
			marker(state),
			repository,
			"basketball",
			f.basketball.record,
		);
	assert.deepEqual(recover(pending), { kind: "retry" });
	assert.deepEqual(recover(f.state), { kind: "noop" });
	assert.throws(() =>
		planSavedReleaseRecovery(
			f.site,
			marker(pending),
			repository,
			"handball",
			f.handball.record,
		),
	);
	assert.throws(() =>
		planSavedReleaseRecovery(
			f.site,
			marker(pending),
			repository,
			"basketball",
			{ ...f.basketball.record, artifactId: 999 },
		),
	);
	// A valid selected mount does not excuse a tampered sibling.
	writeFileSync(join(f.site, "handball", "index.html"), "tampered sibling");
	assert.throws(() => recover(pending));
	assert.throws(() => recover(f.state));
});

// The dormant directory reads the exact verified saved site, never unverified
// state or an existing opaque directory page.
test("renders only verified sport links and record versions without mutating the saved site", (t) => {
	const f = fixture(t);
	const before = snapshot(f.site);
	const html = renderVerifiedSportDirectory(
		f.site,
		marker(f.state),
		repository,
	);
	assert.deepEqual(
		[...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
		[
			"/match-planner/",
			"/match-planner/basketball/",
			"/match-planner/handball/",
		],
	);
	assert.match(html, /<html lang="sv">/);
	assert.match(html, /<h1>MatchPlanner<\/h1>/);
	for (const name of ["Fotboll", "Basket", "Handboll"])
		assert.ok(html.includes(name));
	assert.equal([...html.matchAll(/Version 1\.2\.3/g)].length, 3);
	assert.doesNotMatch(
		html,
		/<script|<iframe|<img|<form|<base|https?:|\/pulls\/|\/football\//i,
	);
	assert.equal(
		renderVerifiedSportDirectory(f.site, marker(f.state), repository),
		html,
	);
	assert.deepEqual(snapshot(f.site), before);
	const newer = "9.8.7";
	const state: ReleaseState = {
		...f.state,
		sports: {
			...f.state.sports,
			handball: {
				...f.handball.record,
				version: newer,
				manifestDigest: createSportArtifactManifest(f.handball.directory, {
					sport: "handball",
					version: newer,
					commit,
					basePath: "/match-planner/handball/",
				}).digest,
			},
		},
	};
	const revised = renderVerifiedSportDirectory(
		f.site,
		marker(state),
		repository,
	);
	assert.equal([...revised.matchAll(/Version 1\.2\.3/g)].length, 2);
	assert.equal([...revised.matchAll(/Version 9\.8\.7/g)].length, 1);
	assert.deepEqual(snapshot(f.site), before);
});

test("lists only recorded and present sport mounts under the verified repository path", (t) => {
	const cases: ReadonlyArray<ReadonlyArray<"basketball" | "handball">> = [
		["basketball"],
		["handball"],
		["basketball", "handball"],
	];
	for (const missing of cases) {
		const repo = { ...repository, fullName: "aydabd/coach-tools" };
		const f = fixture(t, undefined, repo);
		const state: ReleaseState = {
			...f.state,
			sports: {
				football: f.football.record,
				basketball: missing.includes("basketball") ? null : f.basketball.record,
				handball: missing.includes("handball") ? null : f.handball.record,
			},
		};
		for (const sport of missing)
			rmSync(join(f.site, sport), { recursive: true });
		const before = snapshot(f.site);
		const html = renderVerifiedSportDirectory(f.site, marker(state), repo);
		const expected = [
			"/coach-tools/",
			...(state.sports.basketball ? ["/coach-tools/basketball/"] : []),
			...(state.sports.handball ? ["/coach-tools/handball/"] : []),
		];
		assert.deepEqual(
			[...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
			expected,
		);
		assert.deepEqual(snapshot(f.site), before);
	}
});

test("refuses every pending state and malformed or unsafe marker without changing the saved site", (t) => {
	const f = fixture(t);
	const before = snapshot(f.site);
	for (const sport of ["football", "basketball", "handball"] as const)
		assert.throws(() =>
			renderVerifiedSportDirectory(
				f.site,
				marker({ ...f.state, pendingSport: sport }),
				repository,
			),
		);
	const unsafeRepo = { ...repository, fullName: 'aydabd/"><script>' };
	const unsafeRepoMarker = Buffer.from(
		`${JSON.stringify({ ...f.state, repository: unsafeRepo })}\n`,
	);
	for (const raw of [
		Buffer.alloc(0),
		Buffer.from("{}"),
		Buffer.from(`{"version":"0.28.0","commit":"${commit}","published":true}\n`),
		unsafeRepoMarker,
		Buffer.from(
			`${JSON.stringify({ ...f.state, sports: { ...f.state.sports, basketball: { ...f.basketball.record, version: '1.2.3"><script>' } } })}\n`,
		),
	])
		assert.throws(() => renderVerifiedSportDirectory(f.site, raw, repository));
	assert.throws(() =>
		renderVerifiedSportDirectory(f.site, unsafeRepoMarker, unsafeRepo),
	);
	assert.throws(() =>
		renderVerifiedSportDirectory(f.site, marker(f.state), {
			...repository,
			id: 2,
		}),
	);
	assert.deepEqual(snapshot(f.site), before);
});

test("directory generation fails closed on tampered, missing, or unrecorded mounts", (t) => {
	const f = fixture(t);
	const render = (state: ReleaseState = f.state) =>
		renderVerifiedSportDirectory(f.site, marker(state), repository);
	writeFileSync(join(f.site, "index.html"), "tampered");
	const tampered = snapshot(f.site);
	assert.throws(() => render());
	assert.deepEqual(snapshot(f.site), tampered);
	cpSync(join(f.football.directory, "index.html"), join(f.site, "index.html"));
	for (const sport of ["basketball", "handball"] as const) {
		const absent: ReleaseState = {
			...f.state,
			sports: { ...f.state.sports, [sport]: null },
		};
		const before = snapshot(f.site);
		assert.throws(() => render(absent));
		assert.deepEqual(snapshot(f.site), before);
		rmSync(join(f.site, sport), { recursive: true });
		const missing = snapshot(f.site);
		assert.throws(() => render());
		assert.deepEqual(snapshot(f.site), missing);
		cpSync(f[sport].directory, join(f.site, sport), { recursive: true });
	}
	mkdirSync(join(f.site, "football"));
	assert.throws(() => render());
});
