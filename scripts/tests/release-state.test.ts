import assert from "node:assert/strict";
import { test } from "node:test";
import {
	confirmDeployedRelease,
	parseReleaseState,
	planReleaseRecovery,
	planReleaseStage,
	type ReleaseRecord,
	type ReleaseState,
	requireIdleReleaseState,
	serializeReleaseState,
} from "../release-state.ts";

const repository = { id: 1389752766, fullName: "aydabd/match-planner" };
const football: ReleaseRecord = {
	version: "0.29.0",
	commit: "a".repeat(40),
	manifestDigest: "b".repeat(64),
	workflowId: 368925157,
	runId: 52000703737,
	runAttempt: 1,
	artifactId: 17912518576,
	archiveSize: 1024,
	archiveSha256: "c".repeat(64),
};
const basketball: ReleaseRecord = {
	...football,
	version: "0.9.0",
	artifactId: football.artifactId + 1,
};
const handball: ReleaseRecord = {
	...football,
	version: "0.1.0",
	artifactId: football.artifactId + 2,
};

function idle(): ReleaseState {
	return {
		schemaVersion: 2,
		repository: { ...repository },
		pendingSport: null,
		sports: { football: { ...football }, basketball: null, handball: null },
	};
}

function parse(text: string | Uint8Array) {
	return parseReleaseState(
		typeof text === "string" ? Buffer.from(text) : text,
		repository,
	);
}

function bytes(value: unknown) {
	return `${JSON.stringify(value)}\n`;
}

function stage(
	state: ReleaseState,
	sport: Parameters<typeof planReleaseStage>[1],
	selected: ReleaseRecord,
) {
	const plan = planReleaseStage(state, sport, selected);
	assert.equal(plan.kind, "stage");
	return plan.state;
}

test("serializes one canonical ordered V2 marker with no duplicated manifest data", () => {
	const expected =
		'{"schemaVersion":2,"repository":{"id":1389752766,"fullName":"aydabd/match-planner"},"pendingSport":null,"sports":{"football":{"version":"0.29.0","commit":"' +
		football.commit +
		'","manifestDigest":"' +
		football.manifestDigest +
		'","workflowId":368925157,"runId":52000703737,"runAttempt":1,"artifactId":17912518576,"archiveSize":1024,"archiveSha256":"' +
		football.archiveSha256 +
		'"},"basketball":null,"handball":null}}\n';
	assert.equal(serializeReleaseState(idle()), expected);
	assert.deepEqual(parse(expected), idle());
	const reordered = {
		sports: idle().sports,
		pendingSport: null,
		repository,
		schemaVersion: 2 as const,
	};
	assert.equal(serializeReleaseState(reordered), expected);
});

test("rejects malformed or noncanonical serialized bytes, including duplicate fields and BOM", () => {
	const canonical = bytes(idle());
	for (const text of [
		"",
		"{",
		canonical.trimEnd(),
		` ${canonical}`,
		canonical.replace(
			'"schemaVersion":2',
			'"schemaVersion":2,"schemaVersion":2',
		),
		canonical.replace('"id":1389752766', '"id":1.389752766e9'),
		canonical.replace(
			'"repository":{"id":1389752766,"fullName":"aydabd/match-planner"}',
			'"repository":{"fullName":"aydabd/match-planner","id":1389752766}',
		),
		canonical.replace("aydabd", "\\u0061ydabd"),
		`${canonical}\n`,
		Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(canonical)]),
		Buffer.concat([Buffer.from(canonical), Buffer.from([0xff])]),
		Buffer.alloc(16 * 1024 + 1, 0x20),
	]) {
		assert.throws(() => parse(text));
	}
});

test("rejects V1, cross-repository, missing or extra schema fields and invalid sport selectors", () => {
	const valid = idle();
	for (const invalid of [
		{ ...valid, schemaVersion: 1 },
		{ version: "0.29.0", published: true },
		{ ...valid, repository: { ...repository, id: 42 } },
		{
			...valid,
			repository: { ...repository, fullName: "other/match-planner" },
		},
		{ ...valid, repository: { ...repository, extra: true } },
		{ ...valid, unknown: true },
		{ ...valid, pendingSport: "unknown" },
		{ ...valid, pendingSport: "basketball" },
		{ ...valid, sports: { ...valid.sports, football: null } },
		{ ...valid, sports: { football } },
		{ ...valid, sports: { ...valid.sports, hockey: null } },
		{ ...valid, sports: { ...valid.sports, basketball: { ...football } } },
		{
			...valid,
			sports: { ...valid.sports, football: { ...football, extra: true } },
		},
	]) {
		assert.throws(() => parse(bytes(invalid)));
	}
	for (const expected of [
		{ ...repository, id: 0 },
		{ ...repository, fullName: "aydabd/match-planner." },
		{ ...repository, fullName: "aydabd/match/planner" },
		{ ...repository, fullName: "../match-planner" },
	]) {
		assert.throws(() => parseReleaseState(Buffer.from(bytes(valid)), expected));
	}
});

test("rejects invalid release scalar values, including nonstable or unsafe versions", () => {
	const cases: Array<[keyof ReleaseRecord, unknown]> = [
		["version", 1],
		["version", "01.2.3"],
		["version", "1.2.3-rc.1"],
		["version", "1.2.3+build"],
		["version", "1.2.3\n"],
		["commit", "A".repeat(40)],
		["commit", "a".repeat(39)],
		["manifestDigest", `sha256:${"b".repeat(64)}`],
		["manifestDigest", `${"b".repeat(64)}\n`],
		["workflowId", 0],
		["workflowId", 1.5],
		["runId", -1],
		["runId", Number.MAX_SAFE_INTEGER + 1],
		["runAttempt", 2],
		["runAttempt", true],
		["artifactId", "7"],
		["artifactId", false],
		["archiveSize", 0],
		["archiveSize", 20 * 1024 * 1024 + 1],
		["archiveSha256", "d".repeat(63)],
		["archiveSha256", "D".repeat(64)],
	];
	for (const [field, value] of cases) {
		const invalid = { ...football, [field]: value };
		assert.throws(
			() =>
				parse(
					bytes({ ...idle(), sports: { ...idle().sports, football: invalid } }),
				),
			field,
		);
		assert.throws(
			() => planReleaseStage(idle(), "basketball", invalid as ReleaseRecord),
			field,
		);
	}
});

test("stages B, H, then F, preserving unrelated mounts and input state", () => {
	const original = idle();
	const saved = serializeReleaseState(original);
	const b = stage(original, "basketball", basketball);
	assert.equal(b.pendingSport, "basketball");
	assert.deepEqual(b.sports, { football, basketball, handball: null });
	const bDone = confirmDeployedRelease(b, "basketball", basketball);
	const h = stage(bDone, "handball", handball);
	assert.equal(h.pendingSport, "handball");
	assert.deepEqual(h.sports, { football, basketball, handball });
	const hDone = confirmDeployedRelease(h, "handball", handball);
	const nextFootball = {
		...football,
		version: "0.30.0",
		artifactId: football.artifactId + 3,
	};
	const f = stage(hDone, "football", nextFootball);
	assert.deepEqual(f.sports, { football: nextFootball, basketball, handball });
	assert.equal(f.pendingSport, "football");
	const fDone = confirmDeployedRelease(f, "football", nextFootball);
	assert.equal(fDone.pendingSport, null);
	assert.deepEqual(parse(serializeReleaseState(fDone)), fDone);
	requireIdleReleaseState(fDone);
	assert.equal(serializeReleaseState(original), saved);
	assert.equal(b.pendingSport, "basketball");
	assert.equal(h.pendingSport, "handball");
});

test("exact published stage is a no-op, semantic version regression and identity collisions fail", () => {
	const state = idle();
	assert.deepEqual(planReleaseStage(state, "football", football), {
		kind: "noop",
	});
	assert.throws(() =>
		planReleaseStage(state, "football", { ...football, version: "0.28.0" }),
	);
	const recordChanges: Partial<ReleaseRecord>[] = [
		{ commit: "d".repeat(40) },
		{ manifestDigest: "d".repeat(64) },
		{ workflowId: football.workflowId + 1 },
		{ runId: football.runId + 1 },
		{ artifactId: football.artifactId + 1 },
		{ archiveSize: football.archiveSize + 1 },
		{ archiveSha256: "d".repeat(64) },
	];
	for (const change of recordChanges) {
		assert.throws(() =>
			planReleaseStage(state, "football", { ...football, ...change }),
		);
	}
	const b = confirmDeployedRelease(
		stage(state, "basketball", basketball),
		"basketball",
		basketball,
	);
	const next = {
		...basketball,
		version: "0.10.0",
		artifactId: basketball.artifactId + 9,
	};
	const done = confirmDeployedRelease(
		stage(b, "basketball", next),
		"basketball",
		next,
	);
	assert.throws(() => planReleaseStage(done, "basketball", basketball));
	assert.deepEqual(planReleaseStage(done, "basketball", next), {
		kind: "noop",
	});
	assert.throws(() =>
		planReleaseStage(state, "basketball", {
			...basketball,
			artifactId: football.artifactId,
		}),
	);
});

test("a single pending sport blocks staging and idle guard; recovery and confirmation require exact record", () => {
	const pending = stage(idle(), "basketball", basketball);
	const original = serializeReleaseState(pending);
	assert.throws(() => requireIdleReleaseState(pending));
	assert.throws(() => planReleaseStage(pending, "basketball", basketball));
	assert.throws(() => planReleaseStage(pending, "handball", handball));
	assert.throws(() => planReleaseStage(pending, "football", football));
	assert.deepEqual(planReleaseRecovery(pending, "basketball", basketball), {
		kind: "retry",
	});
	assert.throws(() => planReleaseRecovery(pending, "football", football));
	assert.throws(() =>
		planReleaseRecovery(pending, "basketball", {
			...basketball,
			manifestDigest: "d".repeat(64),
		}),
	);
	assert.throws(() => confirmDeployedRelease(pending, "football", football));
	assert.throws(() =>
		confirmDeployedRelease(pending, "basketball", {
			...basketball,
			archiveSha256: "d".repeat(64),
		}),
	);
	const done = confirmDeployedRelease(pending, "basketball", basketball);
	assert.equal(done.pendingSport, null);
	assert.deepEqual(done.sports, pending.sports);
	assert.deepEqual(planReleaseRecovery(done, "basketball", basketball), {
		kind: "noop",
	});
	assert.throws(() => planReleaseRecovery(done, "handball", handball));
	assert.throws(() =>
		planReleaseRecovery(done, "basketball", {
			...basketball,
			runId: basketball.runId + 1,
		}),
	);
	assert.throws(() => confirmDeployedRelease(done, "basketball", basketball));
	assert.equal(serializeReleaseState(pending), original);
});

test("transitions validate runtime inputs and retain no mutable caller aliases on staged state", () => {
	const original = idle();
	const selected = { ...basketball };
	const pending = stage(original, "basketball", selected);
	selected.version = "9.0.0";
	assert.equal(pending.sports.basketball?.version, basketball.version);
	assert.notEqual(pending.sports.football, original.sports.football);
	assert.notEqual(pending.repository, original.repository);
	assert.throws(() =>
		planReleaseStage(original, "hockey" as "football", football),
	);
	const invalid = { ...original, pendingSport: "handball" } as ReleaseState;
	assert.throws(() => planReleaseStage(invalid, "football", football));
	assert.throws(() => planReleaseRecovery(invalid, "football", football));
	assert.throws(() => confirmDeployedRelease(invalid, "football", football));
	assert.throws(() => requireIdleReleaseState(invalid));
	assert.throws(() => serializeReleaseState(invalid));
});
