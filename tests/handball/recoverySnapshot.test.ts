import { expect, it } from "vitest";
import {
	applyHandballAction,
	createHandballSession,
	markHandballSessionRecovered,
} from "../../src/sports/handball/matchSession.js";
import { MAX_HANDBALL_JOURNAL_ACTIONS } from "../../src/sports/handball/recoveryJournal.js";
import {
	encodeHandballSnapshot,
	type HandballRecoverySnapshot,
	handballSnapshotFits,
	handballSnapshotIdentity,
	MAX_HANDBALL_SNAPSHOT_BYTES,
	readHandballSnapshot,
	sameHandballRecoveryIdentity,
} from "../../src/sports/handball/recoverySnapshot.js";

const start = { type: "start-half", elapsedSeconds: 0 } as const;
const advance = { type: "advance-clock", elapsedSeconds: 30 } as const;
const substitution = {
	type: "set-lineup",
	elapsedSeconds: 30,
	lineup: [1, 2, 3, 4, 5, 6, 8],
	goalkeeper: 1,
} as const;
const mark = { type: "mark-recovered" } as const;

const snapshot = {
	version: 1,
	confirmed: true,
	journal: {
		version: 1,
		profileId: "handball.hf-syd-u11-2026-27.v1",
		roster: [1, 2, 3, 4, 5, 6, 7, 8],
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: 1,
		actions: [start, advance, substitution, mark],
	},
	attackPlan: { enabled: true, placements: { V6: 8, V9: 2 } },
	review: { enabled: true, intervalMinutes: 5, estimateEnabled: true },
} as const satisfies HandballRecoverySnapshot;

const setup = () =>
	createHandballSession(
		snapshot.journal.roster,
		snapshot.journal.lineup,
		snapshot.journal.goalkeeper,
		snapshot.journal.profileId,
	);

const observed = () =>
	applyHandballAction(
		applyHandballAction(applyHandballAction(setup(), start), advance),
		substitution,
	);

const pending = () => markHandballSessionRecovered(observed());
const read = (extra: object = {}) =>
	readHandballSnapshot(JSON.stringify({ ...snapshot, ...extra }));

it("round-trips only the confirmed journal, committed placements and review preferences", () => {
	const session = pending();
	const raw = encodeHandballSnapshot(snapshot, session);
	expect(JSON.parse(raw)).toEqual(snapshot);
	expect(readHandballSnapshot(raw)).toEqual({
		status: "valid",
		snapshot,
		session,
	});
	expect(session).toMatchObject({
		recoveryPending: true,
		measuredSeconds: 30,
		elapsedSeconds: 30,
	});
	expect(JSON.parse(raw)).not.toHaveProperty("session");
	expect(JSON.parse(raw)).not.toHaveProperty("estimateSyncedAt");
});

it("replays live readiness exactly and leaves recovery marking to the caller", () => {
	const saved = {
		...snapshot,
		journal: { ...snapshot.journal, actions: [start, advance, substitution] },
	};
	expect(
		readHandballSnapshot(encodeHandballSnapshot(saved, observed())),
	).toMatchObject({
		status: "valid",
		session: {
			recoveryPending: false,
			elapsedSeconds: 30,
			measuredSeconds: 30,
		},
	});
});

it("retains explicitly disabled or not-yet-configured preferences and ready lineup", () => {
	const ready = {
		...snapshot,
		journal: { ...snapshot.journal, actions: [] },
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
	} as const;
	expect(readHandballSnapshot(encodeHandballSnapshot(ready, setup()))).toEqual({
		status: "valid",
		snapshot: ready,
		session: setup(),
	});
	expect(
		read({
			review: { enabled: true, intervalMinutes: null, estimateEnabled: false },
		}),
	).toMatchObject({
		status: "valid",
	});
});

it("checks replay against the actual observed session before writing", () => {
	for (const state of [setup(), observed()]) {
		expect(() => encodeHandballSnapshot(snapshot, state)).toThrow();
	}
	expect(() =>
		encodeHandballSnapshot(
			{ ...snapshot, confirmed: false } as unknown as HandballRecoverySnapshot,
			pending(),
		),
	).toThrow();
	expect(() =>
		encodeHandballSnapshot(
			{
				...snapshot,
				extra: "untrusted name",
			} as unknown as HandballRecoverySnapshot,
			pending(),
		),
	).toThrow();
	expect(() =>
		encodeHandballSnapshot(
			{
				...snapshot,
				journal: {
					...snapshot.journal,
					actions: Array(MAX_HANDBALL_JOURNAL_ACTIONS + 1).fill(start),
				},
			},
			pending(),
		),
	).toThrow();
});

it("requires bounded compact canonical JSON and explicit versions", () => {
	const raw = JSON.stringify(snapshot);
	for (const invalid of [
		"null",
		"[]",
		"{}",
		"not JSON",
		` ${raw}`,
		raw.replace('"version":1', '"version":1,"version":1'),
		"x".repeat(MAX_HANDBALL_SNAPSHOT_BYTES + 1),
		"å".repeat(MAX_HANDBALL_SNAPSHOT_BYTES / 2 + 1),
	]) {
		expect(readHandballSnapshot(invalid)).toEqual({ status: "invalid" });
	}
	expect(readHandballSnapshot(undefined as unknown as string)).toEqual({
		status: "invalid",
	});
	expect(read({ version: 4 })).toEqual({ status: "unsupported" });
	expect(read({ version: "1" })).toEqual({ status: "invalid" });
	expect(read({ journal: { ...snapshot.journal, version: 2 } })).toEqual({
		status: "unsupported",
	});
});

it.each([
	{ confirmed: false },
	{ confirmed: 1 },
	{ names: ["player name"] },
	{ session: { measuredSeconds: 123 } },
	{ journal: null },
	{ journal: { ...snapshot.journal, roster: [1, 1, 2] } },
	{ journal: { ...snapshot.journal, actions: [advance] } },
	{ journal: { ...snapshot.journal, actions: [start, mark, advance] } },
	{ journal: { ...snapshot.journal, roster: ["name"] } },
	{ journal: { ...snapshot.journal, extra: true } },
])("rejects unknown fields or inconsistent journal %j", (extra) => {
	expect(read(extra)).toEqual({ status: "invalid" });
});

it.each([
	null,
	{ enabled: "true", placements: {} },
	{ enabled: false, placements: { V6: 2 } },
	{ enabled: true, placements: [] },
	{ enabled: true, placements: { V6: 2 }, draft: true },
	{ enabled: true, placements: { invalid: 2 } },
	{ enabled: true, placements: { V6: "2" } },
	{ enabled: true, placements: { V6: 2.5 } },
	{ enabled: true, placements: { V6: 2, V9: 2 } },
	{ enabled: true, placements: { V6: 1 } }, // goalkeeper
	{ enabled: true, placements: { V6: 7 } }, // substituted to bench
	{ enabled: true, placements: { V6: 9 } }, // outside roster
])("rejects invalid committed attacking plan %j", (attackPlan) => {
	expect(read({ attackPlan })).toEqual({ status: "invalid" });
});

it.each([
	null,
	{ enabled: "true", intervalMinutes: 5, estimateEnabled: false },
	{ enabled: true, intervalMinutes: 5, estimateEnabled: "true" },
	{ enabled: false, intervalMinutes: 5, estimateEnabled: false },
	{ enabled: false, intervalMinutes: null, estimateEnabled: true },
	{ enabled: true, intervalMinutes: null, estimateEnabled: true },
	{ enabled: true, intervalMinutes: "5", estimateEnabled: false },
	{ enabled: true, intervalMinutes: 0, estimateEnabled: false },
	{ enabled: true, intervalMinutes: 2.5, estimateEnabled: false },
	{ enabled: true, intervalMinutes: 21, estimateEnabled: false },
	{
		enabled: true,
		intervalMinutes: 5,
		estimateEnabled: true,
		estimateSyncedAt: 12345,
	},
	{
		enabled: true,
		intervalMinutes: 5,
		estimateEnabled: true,
		anchorSeconds: 0,
	},
])("rejects invalid review preferences or a stale anchor %j", (review) => {
	expect(read({ review })).toEqual({ status: "invalid" });
});

it("allows only interval minutes supported by the replayed match profile", () => {
	expect(
		read({
			review: { enabled: true, intervalMinutes: 20, estimateEnabled: false },
		}),
	).toMatchObject({
		status: "valid",
	});
	expect(
		read({
			journal: {
				...snapshot.journal,
				profileId: "handball.hf-syd-u12-2026-27.v1",
			},
			review: { enabled: true, intervalMinutes: 25, estimateEnabled: true },
		}),
	).toMatchObject({ status: "valid" });
});

it("preserves the legacy snapshot shape without fabricating a match identity", () => {
	const raw = encodeHandballSnapshot(snapshot, pending());
	const replay = readHandballSnapshot(raw);
	expect(replay.status).toBe("valid");
	if (replay.status !== "valid") throw new Error("Missing legacy snapshot");
	expect(replay.snapshot).not.toHaveProperty("matchId");
	expect(encodeHandballSnapshot(replay.snapshot, replay.session)).toBe(raw);
});

it.each(["00000000-0000-4000-8000-000000000003", null])(
	"round-trips an explicit v2 match identity %s without modifying journal facts",
	(matchId) => {
		const { version: _version, ...common } = snapshot;
		const value = { version: 2, matchId, ...common } as const;
		const raw = JSON.stringify(value);
		const replay = readHandballSnapshot(raw);
		expect(replay).toEqual({
			status: "valid",
			snapshot: value,
			session: pending(),
		});
		if (replay.status !== "valid") throw new Error("Missing v2 snapshot");
		expect(encodeHandballSnapshot(replay.snapshot, replay.session)).toBe(raw);
		expect(() => encodeHandballSnapshot(replay.snapshot, observed())).toThrow();
	},
);

it.each([
	{ version: 2 },
	{ version: 2, matchId: "00000000-0000-0000-0000-000000000000" },
	{ version: 2, matchId: "00000000-0000-5000-8000-000000000003" },
	{ version: 2, matchId: "ABCDEF00-0000-4000-8000-000000000003" },
	{ version: 2, matchId: " 00000000-0000-4000-8000-000000000003" },
	{ version: 2, matchId: "00000000-0000-4000-7000-000000000003" },
	{ version: 2, matchId: "player name" },
	{ version: 2, matchId: 1 },
	{ version: 2, matchId: {} },
	{ version: 1, matchId: null },
	{ version: 2, matchId: null, names: ["player name"] },
])("rejects malformed or unexpected match identity %j", (extra) => {
	expect(read(extra)).toEqual({ status: "invalid" });
});

it("rejects duplicate identity fields in a v2 snapshot", () => {
	const raw = JSON.stringify({ ...snapshot, version: 2, matchId: null });
	expect(
		readHandballSnapshot(
			raw.replace('"matchId":null', '"matchId":null,"matchId":null'),
		),
	).toEqual({ status: "invalid" });
});

const { version: _legacyVersion, ...core } = snapshot;
const v3 = {
	version: 3,
	identity: { version: 2, matchId: "00000000-0000-4000-8000-000000000003" },
	...core,
	tacticalHistory: {
		coverage: "complete",
		revisions: [
			{
				sequence: 1,
				prior: 0,
				actionIndex: 1,
				provenance: "planned",
				before: { V6: 7 },
				after: { V9: 7 },
			},
		],
	},
} as const;

it("restores v3 plan audit with earlier roster positions and unchanged actual journal", () => {
	const raw = JSON.stringify(v3);
	const replay = readHandballSnapshot(raw);
	expect(replay).toEqual({
		status: "valid",
		snapshot: v3,
		session: pending(),
		tactical: { status: "valid", history: v3.tacticalHistory },
	});
	if (replay.status !== "valid") throw new Error("Missing snapshot");
	expect(encodeHandballSnapshot(replay.snapshot, replay.session)).toBe(raw);
});

it.each([null, { coverage: "complete", revisions: [{ sequence: 99 }] }])(
	"preserves damaged optional v3 audit separately from official recovery %j",
	(tacticalHistory) => {
		const value = { ...v3, tacticalHistory };
		const replay = readHandballSnapshot(JSON.stringify(value));
		expect(replay).toEqual({
			status: "valid",
			snapshot: value,
			session: pending(),
			tactical: { status: "damaged" },
		});
		if (replay.status !== "valid") throw new Error("Missing snapshot");
		expect(encodeHandballSnapshot(replay.snapshot, replay.session)).toBe(
			JSON.stringify(value),
		);
	},
);

it("preserves absent v3 audit until a deliberate unknown-prefix restart", () => {
	const { tacticalHistory: _audit, ...missing } = v3;
	const replay = readHandballSnapshot(JSON.stringify(missing));
	expect(replay).toEqual({
		status: "valid",
		snapshot: missing,
		session: pending(),
		tactical: { status: "damaged" },
	});
	if (replay.status !== "valid") throw new Error("Missing snapshot");
	const restart = {
		...missing,
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	};
	expect(readHandballSnapshot(JSON.stringify(restart))).toMatchObject({
		status: "valid",
		session: pending(),
		tactical: { status: "valid", history: restart.tacticalHistory },
	});
	expect(encodeHandballSnapshot(replay.snapshot, replay.session)).toBe(
		JSON.stringify(missing),
	);
});

it.each([
	{ extra: 1 },
	{ journal: null },
	{ identity: { version: 1, matchId: null } },
	{ review: null },
	{ attackPlan: null },
])("rejects malformed v3 core %j", (extra) => {
	expect(readHandballSnapshot(JSON.stringify({ ...v3, ...extra }))).toEqual({
		status: "invalid",
	});
});

it("checks a candidate envelope against the exact byte budget before accepting a new tactical edit", () => {
	expect(handballSnapshotFits("a".repeat(MAX_HANDBALL_SNAPSHOT_BYTES))).toBe(
		true,
	);
	expect(
		handballSnapshotFits("a".repeat(MAX_HANDBALL_SNAPSHOT_BYTES + 1)),
	).toBe(false);
	expect(
		handballSnapshotFits(
			"å".repeat(Math.floor(MAX_HANDBALL_SNAPSHOT_BYTES / 2) + 1),
		),
	).toBe(false);
});

it("compares only verified non-null match identity across recovery envelope versions", () => {
	const decoded = readHandballSnapshot(JSON.stringify(v3));
	if (decoded.status !== "valid") throw new Error("Missing version 3 snapshot");
	const current = { version: 2, matchId: v3.identity.matchId } as const;
	expect(handballSnapshotIdentity(decoded.snapshot)).toEqual(current);
	expect(sameHandballRecoveryIdentity(current, decoded.snapshot)).toBe(true);
	expect(
		sameHandballRecoveryIdentity(
			{ version: 2, matchId: "00000000-0000-4000-8000-000000000004" },
			decoded.snapshot,
		),
	).toBe(false);
	expect(
		sameHandballRecoveryIdentity(
			{ version: 2, matchId: null },
			{ ...snapshot, version: 2, matchId: null },
		),
	).toBe(false);
	expect(sameHandballRecoveryIdentity({ version: 1 }, snapshot)).toBe(false);
	expect(handballSnapshotIdentity(snapshot)).toEqual({ version: 1 });
	expect(
		handballSnapshotIdentity({ ...snapshot, version: 2, matchId: null }),
	).toEqual({ version: 2, matchId: null });
});

it("retains a bounded damaged audit until growth would exceed the exact envelope budget", () => {
	const ready = {
		...v3,
		journal: { ...v3.journal, actions: [] },
		attackPlan: { enabled: true, placements: { V6: 2 } },
		tacticalHistory: "",
	};
	const emptyRaw = JSON.stringify(ready);
	const nearCap = {
		...ready,
		tacticalHistory: "x".repeat(MAX_HANDBALL_SNAPSHOT_BYTES - emptyRaw.length),
	};
	const raw = encodeHandballSnapshot(nearCap, setup());
	expect(raw.length).toBe(MAX_HANDBALL_SNAPSHOT_BYTES);
	const decoded = readHandballSnapshot(raw);
	expect(decoded).toMatchObject({
		status: "valid",
		tactical: { status: "damaged" },
		session: setup(),
	});
	const live = applyHandballAction(setup(), start);
	expect(() =>
		encodeHandballSnapshot(
			{ ...nearCap, journal: { ...nearCap.journal, actions: [start] } },
			live,
		),
	).toThrow();
	expect(raw).toBe(JSON.stringify(nearCap));
});
