import { expect, it } from "vitest";
import {
	createBasketballController,
	createEasyBasketballController,
} from "../../src/sports/basketball/clockController.js";
import {
	STANDARD_BASKETBALL_PROFILES,
	type StandardBasketballProfileId,
} from "../../src/sports/basketball/policy.js";
import * as seniorSnapshot from "../../src/sports/basketball/recoverySnapshot.js";
import {
	BasketballAuditConflictError,
	BasketballAuditHeadroomError,
	encodeBasketballSnapshot,
	encodeDamagedBasketballSnapshot,
	encodeEasyBasketballSnapshot,
	isEasyRecoveryContinuation,
	MAX_BASKETBALL_SNAPSHOT_LENGTH,
	parseBasketballSnapshot,
	parseEasyBasketballSnapshot,
	readBasketballTacticalAudit,
	sameBasketballRecoveryRecord,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	reconcileSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";
import {
	applyStandardBasketballJournalAction,
	beginStandardBasketballJournal,
	MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH,
} from "../../src/sports/basketball/standardRecoveryJournal.js";
import {
	advanceSeniorTacticalGeneration,
	commitSeniorTacticalDraft,
	commitTacticalDraft,
	emptySeniorTacticalHistory,
	emptyTacticalHistory,
} from "../../src/sports/basketball/tacticalHistory.js";

function fixture() {
	let now = 0;
	const controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => now,
		"basketball.easy-basket-orange-u11.v1",
	);
	controller.dispatch({ type: "start-period" });
	now = 1250;
	controller.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 5] });
	now = 1875;
	const checkpoint = controller.checkpoint(10000);
	const base = enableSchematicPlan(checkpoint.state.lineup);
	const plan = applySchematicDraft(base, base, [
		{ player: 5, spot: "lower-middle" },
	]);
	return {
		schemaVersion: 1 as const,
		confirmed: true as const,
		checkpoint,
		plan,
		rotationEnabled: true,
	};
}

it("round-trips confirmed numeric roster, measured substitutions, fractional clock and committed choices", () => {
	const fixtureValue = fixture();
	const encoded = encodeBasketballSnapshot(fixtureValue);
	const parsed = parseBasketballSnapshot(encoded);
	expect(parsed).toEqual({ kind: "valid", snapshot: fixtureValue });
	expect(JSON.parse(encoded).checkpoint.state.players).toEqual([
		{ id: 1, playedSeconds: 1 },
		{ id: 2, playedSeconds: 1 },
		{ id: 3, playedSeconds: 1 },
		{ id: 4, playedSeconds: 1 },
		{ id: 5, playedSeconds: 0 },
	]);
	expect(JSON.parse(encoded).checkpoint.elapsedMs).toBe(1875);
	expect(JSON.parse(encoded).checkpoint.state.substitutions).toHaveLength(1);
	expect(encoded).not.toContain("label");
});

it("preserves explicitly disabled advice or placement without inferring settings", () => {
	const value = {
		...fixture(),
		rotationEnabled: false,
		plan: disabledSchematicPlan,
	};
	expect(parseBasketballSnapshot(encodeBasketballSnapshot(value))).toEqual({
		kind: "valid",
		snapshot: value,
	});
});

it("refuses unconfirmed placeholders or invalid runtime data before encoding", () => {
	const value = fixture();
	expect(() =>
		encodeBasketballSnapshot({ ...value, confirmed: false }),
	).toThrow();
	expect(() =>
		encodeBasketballSnapshot({ ...value, rotationEnabled: undefined }),
	).toThrow();
	expect(() =>
		encodeBasketballSnapshot({ ...value, displayName: "child" }),
	).toThrow();
	const malformed = {
		...value,
		checkpoint: {
			...value.checkpoint,
			state: {
				...value.checkpoint.state,
				players: value.checkpoint.state.players.map((p) => ({
					...p,
					name: "child",
				})),
			},
		},
	};
	expect(() => encodeBasketballSnapshot(malformed)).toThrow();
});

it("rejects malformed, oversized, unsupported and noncanonical JSON explicitly", () => {
	const encoded = encodeBasketballSnapshot(fixture());
	expect(parseBasketballSnapshot("{")).toEqual({ kind: "invalid" });
	expect(parseBasketballSnapshot("null")).toEqual({ kind: "invalid" });
	expect(
		parseBasketballSnapshot(" ".repeat(MAX_BASKETBALL_SNAPSHOT_LENGTH + 1)),
	).toEqual({ kind: "invalid" });
	expect(
		parseBasketballSnapshot(
			encoded.replace('"schemaVersion":1', '"schemaVersion":3'),
		),
	).toEqual({ kind: "unsupported" });
	expect(
		parseBasketballSnapshot(
			encoded.replace(
				'"schemaVersion":1',
				'"schemaVersion":1,"schemaVersion":1',
			),
		),
	).toEqual({ kind: "invalid" });
	expect(parseBasketballSnapshot(` ${encoded}`)).toEqual({ kind: "invalid" });
	expect(
		parseBasketballSnapshot(
			encoded.replace('"elapsedMs":1875', '"elapsedMs":0'),
		),
	).toEqual({ kind: "invalid" });
});

it("rejects mismatched roster and lineup, duplicate or unrecognized positions and unknown placement fields", () => {
	const value = fixture();
	const badPlans = [
		{ ...value.plan, lineup: [1, 2, 5, 3] },
		{ ...value.plan, placements: [{ player: 4, spot: "lower-middle" }] },
		{ ...value.plan, placements: [{ player: 5, spot: "unknown" }] },
		{
			...value.plan,
			placements: [
				{ player: 5, spot: "lower-middle" },
				{ player: 1, spot: "lower-middle" },
			],
		},
		{
			...value.plan,
			placements: [
				{ player: 5, spot: "lower-middle" },
				{ player: 5, spot: "upper-middle" },
			],
		},
		{
			...value.plan,
			placements: [{ player: 5, spot: "lower-middle", name: "child" }],
		},
		{ enabled: false, lineup: [] },
	];
	for (const plan of badPlans) {
		expect(parseBasketballSnapshot(JSON.stringify({ ...value, plan }))).toEqual(
			{ kind: "invalid" },
		);
	}
});

it("rejects unsupported version encoding, malformed option types and nonsequential numeric slots", () => {
	const value = fixture();
	expect(parseBasketballSnapshot(undefined)).toEqual({ kind: "invalid" });
	for (const version of ["2", 0, 1.5]) {
		expect(
			parseBasketballSnapshot(
				JSON.stringify({ ...value, schemaVersion: version }),
			),
		).toEqual({ kind: "invalid" });
	}
	expect(() =>
		encodeBasketballSnapshot({ ...value, schemaVersion: 2 }),
	).toThrow();
	const controller = createBasketballController(
		[11, 12, 13, 14, 15],
		[11, 12, 13, 14],
		() => 0,
		value.checkpoint.state.profileId,
	);
	expect(() =>
		encodeBasketballSnapshot({
			...value,
			checkpoint: controller.checkpoint(0),
			plan: disabledSchematicPlan,
		}),
	).toThrow();
	for (const plan of [
		null,
		{},
		{ ...value.plan, lineup: [] },
		{ ...value.plan, placements: [null] },
		{ ...value.plan, placements: [{ player: "5", spot: "lower-middle" }] },
		{ ...value.plan, placements: [{ player: 5, spot: 42 }] },
	]) {
		expect(parseBasketballSnapshot(JSON.stringify({ ...value, plan }))).toEqual(
			{ kind: "invalid" },
		);
	}
});

it("retains the maximum bounded substitution history but rejects one additional event", () => {
	const value = fixture();
	const controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => 0,
		value.checkpoint.state.profileId,
	);
	controller.dispatch({ type: "start-period" });
	for (let i = 0; i < 4096; i++)
		controller.dispatch({
			type: "set-lineup",
			lineup: [1, 2, 3, i % 2 === 0 ? 5 : 4],
		});
	const checkpoint = controller.checkpoint(0);
	const candidate = { ...value, checkpoint, plan: disabledSchematicPlan };
	const encoded = encodeBasketballSnapshot(candidate);
	expect(encoded.length).toBeLessThan(MAX_BASKETBALL_SNAPSHOT_LENGTH);
	expect(parseBasketballSnapshot(encoded)).toEqual({
		kind: "valid",
		snapshot: candidate,
	});
	expect(() =>
		encodeBasketballSnapshot({
			...candidate,
			checkpoint: {
				...checkpoint,
				state: {
					...checkpoint.state,
					substitutions: [
						...checkpoint.state.substitutions,
						checkpoint.state.substitutions[0],
					],
				},
			},
		}),
	).toThrow();
});

it("preserves explicit v2 match identity and null for legacy matches", () => {
	const id = "10000000-0000-4000-8000-000000000001";
	for (const matchId of [id, null]) {
		const value = { ...fixture(), schemaVersion: 2, matchId };
		expect(parseBasketballSnapshot(encodeBasketballSnapshot(value))).toEqual({
			kind: "valid",
			snapshot: value,
		});
	}
	for (const matchId of [
		undefined,
		"",
		id.toUpperCase().replace("00000001", "0000000A"),
		"10000000-0000-1000-8000-000000000001",
		7,
	]) {
		const value = { ...fixture(), schemaVersion: 2, matchId };
		expect(parseBasketballSnapshot(JSON.stringify(value))).toEqual({
			kind: "invalid",
		});
		expect(() => encodeBasketballSnapshot(value)).toThrow();
	}
	expect(
		parseBasketballSnapshot(JSON.stringify({ ...fixture(), matchId: id })),
	).toEqual({ kind: "invalid" });
});

it("v4 preserves valid checkpoint and independently validates or preserves damaged optional audit", () => {
	const value = fixture();
	const history = { coverage: "unknown-prefix", revisions: [] };
	const candidate = {
		...value,
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
	};
	for (const audit of [history, { malformed: true }, null]) {
		const input = { ...candidate, tacticalHistory: audit };
		const raw =
			audit === history
				? encodeBasketballSnapshot(input)
				: encodeDamagedBasketballSnapshot(candidate, JSON.stringify(audit));
		const parsed = parseBasketballSnapshot(raw);
		expect(parsed).toEqual({
			kind: "valid",
			snapshot: audit === history ? input : candidate,
			...(audit === history ? {} : { tacticalRaw: JSON.stringify(audit) }),
		});
		if (parsed.kind !== "valid")
			throw new Error("Missing recovered checkpoint");
		const result = readBasketballTacticalAudit(
			parsed.snapshot,
			parsed.tacticalRaw,
		);
		expect(result).toEqual(
			audit === history
				? { kind: "available", history }
				: { kind: "damaged", stored: { raw: JSON.stringify(audit) } },
		);
	}
	const missing = candidate;
	expect(
		parseBasketballSnapshot(encodeDamagedBasketballSnapshot(missing)),
	).toEqual({
		kind: "valid",
		snapshot: missing,
	});
	expect(
		parseBasketballSnapshot(JSON.stringify({ ...candidate, unknown: true })),
	).toEqual({ kind: "invalid" });
	expect(
		parseBasketballSnapshot(JSON.stringify({ ...candidate, checkpoint: null })),
	).toEqual({ kind: "invalid" });
});

it("legacy and missing optional audit have distinct explicit recovery states", () => {
	const legacy = parseBasketballSnapshot(encodeBasketballSnapshot(fixture()));
	if (legacy.kind !== "valid") throw new Error("Missing legacy checkpoint");
	expect(readBasketballTacticalAudit(legacy.snapshot)).toEqual({
		kind: "available",
		history: { coverage: "unknown-prefix", revisions: [] },
	});
	const missing = parseBasketballSnapshot(
		encodeDamagedBasketballSnapshot({
			...fixture(),
			schemaVersion: 4,
			identity: { schemaVersion: 1 },
		}),
	);
	if (missing.kind !== "valid") throw new Error("Missing v4 checkpoint");
	expect(readBasketballTacticalAudit(missing.snapshot)).toEqual({
		kind: "damaged",
		stored: {},
	});
});

it("deeply malformed optional audit is retained exactly while the independently valid core can advance", () => {
	const value = fixture();
	const candidate = {
		...value,
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
	};
	const core = encodeDamagedBasketballSnapshot(candidate);
	const corrupt = `${"[".repeat(20000)}null${"]".repeat(20000)}`;
	const raw = `${core.slice(0, -1)},"tacticalHistory":${corrupt}}`;
	const parsed = parseBasketballSnapshot(raw);
	expect(parsed.kind).toBe("valid");
	if (parsed.kind !== "valid") throw new Error("Missing actual checkpoint");
	expect(parsed.snapshot.checkpoint).toEqual(value.checkpoint);
	expect(
		readBasketballTacticalAudit(parsed.snapshot, parsed.tacticalRaw),
	).toEqual({ kind: "damaged", stored: { raw: corrupt } });
	const updated = { ...candidate, rotationEnabled: false };
	const saved = encodeDamagedBasketballSnapshot(updated, corrupt);
	expect(saved).toBe(
		`${encodeDamagedBasketballSnapshot(updated).slice(0, -1)},"tacticalHistory":${corrupt}}`,
	);
	expect(parseBasketballSnapshot(saved).kind).toBe("valid");
});

it("retained audit is one bounded JSON value and cannot alter the canonical envelope", () => {
	const value = fixture();
	const candidate = {
		...value,
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
	};
	const core = encodeDamagedBasketballSnapshot(candidate);
	expect(() =>
		encodeDamagedBasketballSnapshot(candidate, 'null,"unexpected":true'),
	).toThrow();
	expect(() => encodeDamagedBasketballSnapshot(value, "null")).toThrow();
	expect(() =>
		encodeDamagedBasketballSnapshot(
			candidate,
			" ".repeat(MAX_BASKETBALL_SNAPSHOT_LENGTH),
		),
	).toThrow();
	expect(
		parseBasketballSnapshot(
			`${core.slice(0, -1)},"tacticalHistory":null,"tacticalHistory":null}`,
		),
	).toEqual({ kind: "invalid" });
	const retained = '{ "duplicate":1, "duplicate":2 }';
	const raw = encodeDamagedBasketballSnapshot(candidate, retained);
	const parsed = parseBasketballSnapshot(raw);
	expect(parsed.kind).toBe("valid");
	if (parsed.kind !== "valid") throw new Error("Missing actual checkpoint");
	expect(parsed.tacticalRaw).toBe(retained);
});

it("regular v4 writes reject missing, malformed or private audit fields", () => {
	const core = {
		...fixture(),
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
	};
	for (const audit of [
		undefined,
		null,
		{ malformed: true },
		{ coverage: "complete", revisions: [], name: "fiction" },
	]) {
		expect(() =>
			encodeBasketballSnapshot({ ...core, tacticalHistory: audit }),
		).toThrow();
	}
	expect(() => encodeBasketballSnapshot(core)).toThrow();
});

it("a near-cap damaged audit remains readable but additional actual facts require explicit persistence recovery", () => {
	const controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => 0,
		"basketball.easy-basket-orange-u11.v1",
	);
	controller.dispatch({ type: "start-period" });
	const candidate = {
		...fixture(),
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		checkpoint: controller.checkpoint(10000),
		plan: disabledSchematicPlan,
	};
	const core = encodeDamagedBasketballSnapshot(candidate);
	const overhead = ',"tacticalHistory":""'.length;
	const retained = JSON.stringify(
		"x".repeat(MAX_BASKETBALL_SNAPSHOT_LENGTH - core.length - overhead),
	);
	const original = encodeDamagedBasketballSnapshot(candidate, retained);
	expect(original.length).toBe(MAX_BASKETBALL_SNAPSHOT_LENGTH);
	expect(parseBasketballSnapshot(original).kind).toBe("valid");
	controller.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 5] });
	const updated = { ...candidate, checkpoint: controller.checkpoint(10000) };
	expect(() => encodeDamagedBasketballSnapshot(updated, retained)).toThrow(
		BasketballAuditHeadroomError,
	);
	const restarted = encodeBasketballSnapshot({
		...updated,
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	});
	expect(parseBasketballSnapshot(restarted)).toMatchObject({
		kind: "valid",
		snapshot: { checkpoint: updated.checkpoint },
	});
});

it("matches saved Easy identity without equating null IDs and permits exact associated legacy bytes", () => {
	const value = fixture();
	const a = {
		schemaVersion: 2,
		matchId: "4c4a4fd1-9af0-42e6-9fcc-2d55cb539dc2",
	} as const;
	const b = {
		schemaVersion: 2,
		matchId: "a4c24e23-0e22-4fdc-8a3c-d5bb1d262204",
	} as const;
	const legacy = { schemaVersion: 1 } as const;
	const unknown = { schemaVersion: 2, matchId: null } as const;
	const saved = (
		identity: typeof a | typeof b | typeof legacy | typeof unknown,
	) =>
		encodeBasketballSnapshot({
			...value,
			schemaVersion: 4,
			identity,
			tacticalHistory: { coverage: "complete", revisions: [] },
		});
	expect(sameBasketballRecoveryRecord(a, saved(a))).toBe(true);
	expect(sameBasketballRecoveryRecord(b, saved(a), saved(a))).toBe(false);
	expect(sameBasketballRecoveryRecord(unknown, saved(unknown))).toBe(false);
	expect(
		sameBasketballRecoveryRecord(unknown, saved(unknown), saved(unknown)),
	).toBe(true);
	expect(
		sameBasketballRecoveryRecord(legacy, saved(legacy), saved(legacy)),
	).toBe(true);
	expect(
		sameBasketballRecoveryRecord(legacy, saved(legacy), saved(unknown)),
	).toBe(false);
});

it("retained Easy audit cannot become available when actual time catches up", () => {
	let now = 0;
	const controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => now,
		"basketball.easy-basket-orange-u11.v1",
	);
	controller.dispatch({ type: "start-period" });
	const earlier = {
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		confirmed: true,
		checkpoint: controller.checkpoint(10000),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
	};
	now = 10000;
	const later = { ...earlier, checkpoint: controller.checkpoint(20000) };
	const plan = enableSchematicPlan(later.checkpoint.state.lineup);
	const decision = commitTacticalDraft(
		emptyTacticalHistory("complete"),
		plan,
		plan,
		[{ player: 1, spot: "lower-middle" }],
		later.checkpoint.state,
	);
	const retained = JSON.stringify(decision.history);
	const original = encodeDamagedBasketballSnapshot(earlier, retained);
	const parsed = parseBasketballSnapshot(original);
	if (parsed.kind !== "valid")
		throw new Error("Missing valid actual checkpoint");
	expect(parsed.snapshot.checkpoint).toEqual(earlier.checkpoint);
	const audit = readBasketballTacticalAudit(
		parsed.snapshot,
		parsed.tacticalRaw,
	);
	expect(audit).toEqual({ kind: "damaged", stored: { raw: retained } });
	// The exact literal is canonical for a later observed checkpoint, but
	// a damaged recovery cannot promote it just because actual time advances.
	expect(
		parseBasketballSnapshot(
			encodeBasketballSnapshot({ ...later, tacticalHistory: decision.history }),
		),
	).toMatchObject({
		kind: "valid",
		snapshot: { tacticalHistory: decision.history },
	});
	if (audit.kind !== "damaged" || audit.stored.raw === undefined)
		throw new Error("Missing retained audit");
	expect(() =>
		encodeDamagedBasketballSnapshot(later, audit.stored.raw),
	).toThrow(BasketballAuditConflictError);
	const noncanonical = JSON.stringify(decision.history, null, 2);
	const preserved = parseBasketballSnapshot(
		encodeDamagedBasketballSnapshot(later, noncanonical),
	);
	if (preserved.kind !== "valid")
		throw new Error("Missing retained noncanonical actual state");
	expect(
		readBasketballTacticalAudit(preserved.snapshot, preserved.tacticalRaw),
	).toEqual({ kind: "damaged", stored: { raw: noncanonical } });
	expect(parsed.tacticalRaw).toBe(retained);
});

const seniorIdentity = {
	schemaVersion: 2,
	matchId: "4c4a4fd1-9af0-42e6-9fcc-2d55cb539dc2",
} as const;
const seniorWall = 10000;
function seniorFixture(
	profileId: StandardBasketballProfileId = STANDARD_BASKETBALL_PROFILES[0].id,
) {
	const ready = beginStandardBasketballJournal(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4, 5],
		profileId,
	);
	const active = applyStandardBasketballJournalAction(ready, {
		type: "start-period",
	});
	const recording = applyStandardBasketballJournalAction(active, {
		type: "record-lineup",
		lineup: [1, 2, 3, 6],
		at: null,
		opportunity: "unknown",
	});
	const history = emptySeniorTacticalHistory("complete", ready);
	const advanced = advanceSeniorTacticalGeneration(history, active, recording);
	if (!advanced) throw new Error("Missing valid senior history");
	const plan = enableSchematicPlan(recording.session.lineup);
	const accepted = commitSeniorTacticalDraft(
		advanced,
		plan,
		plan,
		[{ player: 6, spot: "lower-middle" }],
		recording,
		false,
		advanced.generation,
	);
	const actualRaw = seniorSnapshot.encodeStandardBasketballSnapshot(
		recording,
		seniorWall,
	);
	const core = JSON.stringify({
		schemaVersion: 5,
		identity: seniorIdentity,
		actual: JSON.parse(actualRaw),
	});
	return { recording, ...accepted, actualRaw, core };
}
function optionalSenior(core: string, literal: string) {
	return `${core.slice(0, -1)},"tactical":${literal}}`;
}

it("v5 nests byte-exact canonical v3 actual object and independently restores plan/history for both senior profiles", () => {
	expect(typeof seniorSnapshot.encodeSeniorBasketballSnapshot).toBe("function");
	for (const profile of STANDARD_BASKETBALL_PROFILES) {
		const f = seniorFixture(profile.id);
		const actual = seniorSnapshot.parseStandardBasketballSnapshot(f.actualRaw);
		if (actual.kind !== "valid") throw new Error("Missing exact v3 actual");
		expect(f.actualRaw).toBe(
			JSON.stringify({
				schemaVersion: 3,
				confirmed: true,
				profileId: profile.id,
				savedWallMs: seniorWall,
				journal: JSON.stringify(f.recording.journal),
			}),
		);
		for (const identity of [
			seniorIdentity,
			{ schemaVersion: 1 },
			{ schemaVersion: 2, matchId: null },
		]) {
			const raw = seniorSnapshot.encodeSeniorBasketballSnapshot(
				f.recording,
				seniorWall,
				identity,
				f.plan,
				f.history,
			);
			expect(raw).toBe(
				JSON.stringify({
					schemaVersion: 5,
					identity,
					actual: JSON.parse(f.actualRaw),
					tactical: { plan: f.plan, history: f.history },
				}),
			);
			expect(seniorSnapshot.parseSeniorBasketballSnapshot(raw)).toEqual({
				kind: "valid",
				snapshot: {
					schemaVersion: 5,
					identity,
					actual: actual.snapshot,
					audit: { kind: "available", plan: f.plan, history: f.history },
				},
			});
			expect(seniorSnapshot.parseStandardBasketballSnapshot(raw)).toEqual({
				kind: "unsupported",
			});
			expect(seniorSnapshot.parseBasketballSnapshot(raw)).toEqual({
				kind: "unsupported",
			});
		}
		expect(
			seniorSnapshot.readStandardBasketballTacticalAudit(actual.snapshot),
		).toEqual({
			kind: "available",
			plan: disabledSchematicPlan,
			history: emptySeniorTacticalHistory("unknown-prefix", f.recording),
		});
	}
});

it("retains byte-identical old Easy v1/v2/v4 and senior v3 codecs without inventing legacy tactical history", () => {
	const easy = fixture();
	const v2 = { ...easy, schemaVersion: 2, matchId: seniorIdentity.matchId };
	const v4 = {
		...easy,
		schemaVersion: 4,
		identity: seniorIdentity,
		tacticalHistory: { coverage: "complete", revisions: [] },
	};
	for (const value of [easy, v2, v4]) {
		const raw = JSON.stringify(value);
		expect(encodeBasketballSnapshot(value)).toBe(raw);
		expect(parseBasketballSnapshot(raw)).toEqual({
			kind: "valid",
			snapshot: value,
		});
	}
	const f = seniorFixture();
	const legacy = seniorSnapshot.parseStandardBasketballSnapshot(f.actualRaw);
	if (legacy.kind !== "valid") throw new Error("Missing legacy actual");
	expect(
		seniorSnapshot.encodeStandardBasketballSnapshot(
			legacy.snapshot.recording,
			legacy.snapshot.savedWallMs,
		),
	).toBe(f.actualRaw);
	expect(
		seniorSnapshot.readStandardBasketballTacticalAudit(legacy.snapshot),
	).toMatchObject({
		kind: "available",
		plan: { enabled: false },
		history: { coverage: "unknown-prefix", revisions: [] },
	});
});

it("fails closed on malformed or noncanonical v5 outer/core and never rescues invalid actual journal with valid tactics", () => {
	const f = seniorFixture();
	const actual = JSON.parse(f.actualRaw);
	const valid = seniorSnapshot.encodeSeniorBasketballSnapshot(
		f.recording,
		seniorWall,
		seniorIdentity,
		f.plan,
		f.history,
	);
	const tail = JSON.stringify({ plan: f.plan, history: f.history });
	for (const raw of [
		undefined,
		"{",
		"null",
		` ${valid}`,
		`${valid} `,
		`${valid.slice(0, -1)},"other":true}`,
		`${valid.slice(0, -1)},"tactical":null}`,
		valid.replace('"schemaVersion":5', '"schemaVersion":5,"schemaVersion":5'),
		valid.replace('"identity":', '"identity":null,"identity":'),
		valid.replace('"actual":', '"actual":null,"actual":'),
		valid.replace('"confirmed":true', '"confirmed":true,"confirmed":true'),
		valid.replace('"schemaVersion":3', '"schemaVersion":3,"schemaVersion":3'),
		valid.replace('"actual":{', '"actual": {'),
		JSON.stringify({
			identity: seniorIdentity,
			schemaVersion: 5,
			actual,
			tactical: { plan: f.plan, history: f.history },
		}),
		JSON.stringify({
			schemaVersion: 5,
			identity: { schemaVersion: 1, matchId: null },
			actual,
		}),
		JSON.stringify({
			schemaVersion: 5,
			identity: { schemaVersion: 2, matchId: "invalid" },
			actual,
		}),
		JSON.stringify({
			schemaVersion: 5,
			identity: seniorIdentity,
			actual: f.actualRaw,
		}),
		optionalSenior(
			JSON.stringify({
				schemaVersion: 5,
				identity: seniorIdentity,
				actual: { ...actual, unknown: true },
			}),
			tail,
		),
		optionalSenior(
			JSON.stringify({
				schemaVersion: 5,
				identity: seniorIdentity,
				actual: { ...actual, confirmed: false },
			}),
			tail,
		),
		optionalSenior(
			JSON.stringify({
				schemaVersion: 5,
				identity: seniorIdentity,
				actual: { ...actual, profileId: "unknown" },
			}),
			tail,
		),
		optionalSenior(
			JSON.stringify({
				schemaVersion: 5,
				identity: seniorIdentity,
				actual: { ...actual, journal: "{}" },
			}),
			tail,
		),
		optionalSenior(
			JSON.stringify({
				schemaVersion: 5,
				identity: seniorIdentity,
				actual: {
					...actual,
					journal: " ".repeat(MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH + 1),
				},
			}),
			tail,
		),
		optionalSenior(f.core, 'null,"tactical":null'),
		optionalSenior(f.core, 'null,"other":true'),
		optionalSenior(f.core, '"unterminated'),
	])
		expect(seniorSnapshot.parseSeniorBasketballSnapshot(raw).kind).not.toBe(
			"valid",
		);
	expect(
		seniorSnapshot.parseSeniorBasketballSnapshot(
			valid.replace('"schemaVersion":5', '"schemaVersion":6'),
		),
	).toEqual({ kind: "unsupported" });
});

it("invalid or noncanonical optional plan/history/generation is damaged independently of authoritative actual", () => {
	const f = seniorFixture();
	const actual = seniorSnapshot.parseStandardBasketballSnapshot(f.actualRaw);
	if (actual.kind !== "valid") throw new Error("Missing actual");
	const expected = {
		schemaVersion: 5,
		identity: seniorIdentity,
		actual: actual.snapshot,
	};
	const validLiteral = JSON.stringify({ plan: f.plan, history: f.history });
	for (const literal of [
		"null",
		"{}",
		'{ "extra":1, "extra":2 }',
		` ${validLiteral}`,
		`${"[".repeat(20000)}null${"]".repeat(20000)}`,
		JSON.stringify({ history: f.history, plan: f.plan }),
		JSON.stringify({
			plan: { ...f.plan, lineup: [1, 2, 3, 5] },
			history: f.history,
		}),
		JSON.stringify({ plan: f.plan, history: { ...f.history, generation: 0 } }),
		JSON.stringify({
			plan: f.plan,
			history: { ...f.history, profileId: STANDARD_BASKETBALL_PROFILES[1].id },
		}),
		JSON.stringify({
			plan: f.plan,
			history: {
				...f.history,
				revisions: f.history.revisions.map((revision) => ({
					...revision,
					observedElapsedTicks: 1,
				})),
			},
		}),
	]) {
		const raw = optionalSenior(f.core, literal);
		expect(seniorSnapshot.parseSeniorBasketballSnapshot(raw)).toEqual({
			kind: "valid",
			snapshot: {
				...expected,
				audit: { kind: "damaged", stored: { raw: literal } },
			},
		});
	}
	expect(seniorSnapshot.parseSeniorBasketballSnapshot(f.core)).toEqual({
		kind: "valid",
		snapshot: { ...expected, audit: { kind: "damaged", stored: {} } },
	});
	for (const plan of [
		null,
		{ enabled: false, placements: [] },
		{ ...f.plan, lineup: [1, 2, 3, 5] },
	])
		expect(() =>
			seniorSnapshot.encodeSeniorBasketballSnapshot(
				f.recording,
				seniorWall,
				seniorIdentity,
				plan,
				f.history,
			),
		).toThrow();
	for (const history of [
		undefined,
		null,
		{ ...f.history, generation: 0 },
		{ ...f.history, private: "fiction" },
	])
		expect(() =>
			seniorSnapshot.encodeSeniorBasketballSnapshot(
				f.recording,
				seniorWall,
				seniorIdentity,
				f.plan,
				history,
			),
		).toThrow();
});

it("retained-only v5 encoding derives literal from exact damaged previous raw and rejects unrelated scope or healthy raw", () => {
	const f = seniorFixture();
	const literal = '{ "duplicate":1, "duplicate":2 }';
	const prior = optionalSenior(f.core, literal);
	const updated = applyStandardBasketballJournalAction(f.recording, {
		type: "observe-clock",
		elapsedTicks: 20,
		clock: "stopped",
		coverage: "unknown",
	});
	const actual = seniorSnapshot.encodeStandardBasketballSnapshot(
		updated,
		seniorWall + 1,
	);
	const core = JSON.stringify({
		schemaVersion: 5,
		identity: seniorIdentity,
		actual: JSON.parse(actual),
	});
	expect(
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			updated,
			seniorWall + 1,
			seniorIdentity,
			prior,
		),
	).toBe(optionalSenior(core, literal));
	expect(
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			updated,
			seniorWall + 1,
			seniorIdentity,
			f.core,
		),
	).toBe(core);
	const healthy = seniorSnapshot.encodeSeniorBasketballSnapshot(
		f.recording,
		seniorWall,
		seniorIdentity,
		f.plan,
		f.history,
	);
	for (const bad of [
		healthy,
		literal,
		'null,"unexpected":true',
		f.actualRaw,
		`${prior} `,
	])
		expect(() =>
			seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
				updated,
				seniorWall + 1,
				seniorIdentity,
				bad,
			),
		).toThrow();
	for (const identity of [
		{ schemaVersion: 1 },
		{ schemaVersion: 2, matchId: null },
		{ schemaVersion: 2, matchId: "a4c24e23-0e22-4fdc-8a3c-d5bb1d262204" },
	])
		expect(() =>
			seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
				updated,
				seniorWall + 1,
				identity,
				prior,
			),
		).toThrow();
	const unrelated = seniorFixture(STANDARD_BASKETBALL_PROFILES[1].id);
	expect(() =>
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			unrelated.recording,
			seniorWall,
			seniorIdentity,
			prior,
		),
	).toThrow();
});

it("exact full v5 cap permits retained damaged literal, rejects +1 and later actual growth without trimming", () => {
	const f = seniorFixture();
	const overhead = ',"tactical":""'.length;
	const literal = JSON.stringify(
		"x".repeat(MAX_BASKETBALL_SNAPSHOT_LENGTH - f.core.length - overhead),
	);
	const original = optionalSenior(f.core, literal);
	expect(original.length).toBe(MAX_BASKETBALL_SNAPSHOT_LENGTH);
	expect(seniorSnapshot.parseSeniorBasketballSnapshot(original).kind).toBe(
		"valid",
	);
	expect(
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			f.recording,
			seniorWall,
			seniorIdentity,
			original,
		),
	).toBe(original);
	expect(
		seniorSnapshot.parseSeniorBasketballSnapshot(
			optionalSenior(f.core, `${literal.slice(0, -1)}x"`),
		),
	).toEqual({ kind: "invalid" });
	const updated = applyStandardBasketballJournalAction(f.recording, {
		type: "observe-clock",
		elapsedTicks: 20,
		clock: "stopped",
		coverage: "unknown",
	});
	expect(() =>
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			updated,
			seniorWall + 1,
			seniorIdentity,
			original,
		),
	).toThrow(BasketballAuditHeadroomError);
	expect(seniorSnapshot.parseSeniorBasketballSnapshot(original).kind).toBe(
		"valid",
	);
	const restarted = seniorSnapshot.encodeSeniorBasketballSnapshot(
		updated,
		seniorWall + 1,
		seniorIdentity,
		disabledSchematicPlan,
		emptySeniorTacticalHistory("unknown-prefix", updated),
	);
	expect(seniorSnapshot.parseSeniorBasketballSnapshot(restarted)).toMatchObject(
		{
			kind: "valid",
			snapshot: {
				actual: { recording: updated },
				audit: {
					kind: "available",
					plan: disabledSchematicPlan,
					history: { coverage: "unknown-prefix", revisions: [] },
				},
			},
		},
	);
	const badCore = {
		...updated,
		session: { ...updated.session, periodElapsedTicks: 21 },
	};
	expect(() =>
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			badCore,
			seniorWall + 1,
			seniorIdentity,
			original,
		),
	).toThrow();
	try {
		seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			badCore,
			seniorWall + 1,
			seniorIdentity,
			original,
		);
	} catch (error) {
		expect(error).not.toBeInstanceOf(BasketballAuditHeadroomError);
	}
});

it("retained damaged senior tactics never silently become available when later actual facts make them valid", () => {
	const f = seniorFixture();
	const laterClock = applyStandardBasketballJournalAction(f.recording, {
		type: "observe-clock",
		elapsedTicks: 20,
		clock: "stopped",
		coverage: "unknown",
	});
	const future = commitSeniorTacticalDraft(
		f.history,
		f.plan,
		f.plan,
		[],
		laterClock,
		false,
		f.history.generation,
	);
	const laterLineup = applyStandardBasketballJournalAction(f.recording, {
		type: "record-lineup",
		lineup: [1, 2, 3, 5],
		at: null,
		opportunity: "unknown",
	});
	for (const [actual, plan, history] of [
		[laterClock, future.plan, future.history],
		[
			laterLineup,
			enableSchematicPlan(laterLineup.session.lineup),
			emptySeniorTacticalHistory("unknown-prefix", laterLineup),
		],
	] as const) {
		const literal = JSON.stringify({ plan, history });
		const prior = optionalSenior(f.core, literal);
		expect(seniorSnapshot.parseSeniorBasketballSnapshot(prior)).toMatchObject({
			kind: "valid",
			snapshot: { audit: { kind: "damaged", stored: { raw: literal } } },
		});
		const healthy = seniorSnapshot.encodeSeniorBasketballSnapshot(
			actual,
			seniorWall + 1,
			seniorIdentity,
			plan,
			history,
		);
		expect(seniorSnapshot.parseSeniorBasketballSnapshot(healthy)).toMatchObject(
			{ kind: "valid", snapshot: { audit: { kind: "available" } } },
		);
		const actualRaw = seniorSnapshot.encodeStandardBasketballSnapshot(
			actual,
			seniorWall + 1,
		);
		expect(() =>
			seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
				actual,
				seniorWall + 1,
				seniorIdentity,
				prior,
			),
		).toThrow(seniorSnapshot.BasketballAuditConflictError);
		expect(seniorSnapshot.parseSeniorBasketballSnapshot(prior)).toMatchObject({
			kind: "valid",
			snapshot: { audit: { kind: "damaged", stored: { raw: literal } } },
		});
		expect(
			seniorSnapshot.encodeStandardBasketballSnapshot(actual, seniorWall + 1),
		).toBe(actualRaw);
		const noncanonical = optionalSenior(f.core, ` ${literal}`);
		const retained = seniorSnapshot.encodeDamagedSeniorBasketballSnapshot(
			actual,
			seniorWall + 1,
			seniorIdentity,
			noncanonical,
		);
		expect(
			seniorSnapshot.parseSeniorBasketballSnapshot(retained),
		).toMatchObject({
			kind: "valid",
			snapshot: { audit: { kind: "damaged", stored: { raw: ` ${literal}` } } },
		});
		const restarted = seniorSnapshot.encodeSeniorBasketballSnapshot(
			actual,
			seniorWall + 1,
			seniorIdentity,
			disabledSchematicPlan,
			emptySeniorTacticalHistory("unknown-prefix", actual),
		);
		expect(
			seniorSnapshot.parseSeniorBasketballSnapshot(restarted),
		).toMatchObject({
			kind: "valid",
			snapshot: {
				actual: { recording: actual },
				audit: {
					kind: "available",
					plan: disabledSchematicPlan,
					history: { coverage: "unknown-prefix", revisions: [] },
				},
			},
		});
	}
});

it("senior deletion matches only the same actual roster and profile plus canonical identity or exact raw lineage", () => {
	const f = seniorFixture();
	const other = seniorFixture(STANDARD_BASKETBALL_PROFILES[1].id);
	const saved = seniorSnapshot.encodeSeniorBasketballSnapshot(
		f.recording,
		seniorWall,
		seniorIdentity,
		f.plan,
		f.history,
	);
	const foreign = seniorSnapshot.encodeSeniorBasketballSnapshot(
		other.recording,
		seniorWall,
		seniorIdentity,
		other.plan,
		other.history,
	);
	const legacy = { schemaVersion: 1 } as const;
	const unknown = { schemaVersion: 2, matchId: null } as const;
	const anonymous = seniorSnapshot.encodeSeniorBasketballSnapshot(
		f.recording,
		seniorWall,
		unknown,
		f.plan,
		f.history,
	);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(f.recording, seniorIdentity, saved),
	).toBe(true);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(
			f.recording,
			seniorIdentity,
			foreign,
			foreign,
		),
	).toBe(false);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(f.recording, unknown, anonymous),
	).toBe(false);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(
			f.recording,
			unknown,
			anonymous,
			anonymous,
		),
	).toBe(true);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(f.recording, legacy, f.actualRaw),
	).toBe(false);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(
			f.recording,
			legacy,
			f.actualRaw,
			f.actualRaw,
		),
	).toBe(true);
	expect(
		seniorSnapshot.sameSeniorRecoveryRecord(
			f.recording,
			seniorIdentity,
			f.actualRaw,
			f.actualRaw,
		),
	).toBe(false);
});

function easySnapshotFixture() {
	let now = 0;
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: "basketball.easy-basket-orange-u11.v1",
			selected: [1, 3, 7, 9, 12],
			expectedLater: [20],
			observed: {
				1: "available",
				3: "available",
				7: "available",
				9: "available",
				12: "available",
				20: "notArrived",
			},
			lineup: [1, 3, 7, 9],
		},
		() => now,
	);
	controller.dispatch({ type: "start-period" });
	now = 1250;
	const session = controller.read().session;
	const initialPlan = enableSchematicPlan(session.lineup);
	const revision = commitTacticalDraft(
		emptyTacticalHistory("complete"),
		initialPlan,
		initialPlan,
		[{ player: 1, spot: "middle-left" }],
		session,
	);
	controller.dispatch({ type: "observe", id: 3, status: "unavailable" });
	now = 1875;
	return {
		schemaVersion: 6 as const,
		confirmed: true as const,
		identity: { schemaVersion: 2 as const, matchId: null },
		checkpoint: controller.checkpoint(10000),
		plan: reconcileSchematicPlan(
			revision.plan,
			controller.read().session.lineup,
		),
		rotationEnabled: true,
		tacticalHistory: revision.history,
	};
}

it("v6 round-trips the actual availability recording separately from accepted planned tactics", () => {
	const value = easySnapshotFixture();
	const raw = encodeEasyBasketballSnapshot(value);
	const parsed = parseEasyBasketballSnapshot(raw);
	expect(parsed).toEqual({ kind: "valid", snapshot: value });
	expect(Object.keys(JSON.parse(raw).checkpoint).sort()).toEqual([
		"baseline",
		"elapsedMs",
		"events",
		"savedWallMs",
	]);
	expect(JSON.parse(raw).checkpoint.baseline.selected).toEqual([
		1, 3, 7, 9, 12,
	]);
	expect(JSON.parse(raw).checkpoint.baseline.expectedLater).toEqual([20]);
	expect(JSON.parse(raw).tacticalHistory).toEqual(value.tacticalHistory);
	expect(
		encodeEasyBasketballSnapshot(
			parsed.kind === "valid" ? parsed.snapshot : null,
		),
	).toBe(raw);
});

it("v6 refuses oversized, duplicate-key, noncanonical and unsupported saved payloads", () => {
	const raw = encodeEasyBasketballSnapshot(easySnapshotFixture());
	for (const bad of [
		null,
		"{",
		" ".repeat(MAX_BASKETBALL_SNAPSHOT_LENGTH + 1),
		` ${raw}`,
		raw.replace('"schemaVersion":6', '"schemaVersion":6,"schemaVersion":6'),
		raw.replace(
			'"status":"unavailable"',
			'"status":"unavailable","status":"unavailable"',
		),
		raw.replace('"elapsedMs":1875', '"elapsedMs":1875.0'),
	])
		expect(parseEasyBasketballSnapshot(bad)).toEqual({ kind: "invalid" });
	expect(
		parseEasyBasketballSnapshot(
			raw.replace('"schemaVersion":6', '"schemaVersion":7'),
		),
	).toEqual({ kind: "unsupported" });
});

it("v6 rejects untrusted extra fields, mismatched time, incompatible profiles and malformed tactical facts", () => {
	const value = easySnapshotFixture();
	const bad = [
		{ ...value, name: "synthetic" },
		{ ...value, confirmed: false },
		{ ...value, identity: { schemaVersion: 2, matchId: "bogus" } },
		{ ...value, rotationEnabled: null },
		{ ...value, checkpoint: { ...value.checkpoint, elapsedMs: 0 } },
		{ ...value, checkpoint: { ...value.checkpoint, session: {} } },
		{
			...value,
			checkpoint: {
				...value.checkpoint,
				baseline: {
					...value.checkpoint.baseline,
					profileId: "basketball.standard-senior-smaland-blekinge-2026-27.v1",
				},
			},
		},
		{ ...value, plan: { ...value.plan, lineup: [1, 3, 7, 9] } },
		{
			...value,
			tacticalHistory: {
				...value.tacticalHistory,
				revisions: value.tacticalHistory.revisions.map((revision) => ({
					...revision,
					lineup: [1, 7, 9],
				})),
			},
		},
		{
			...value,
			tacticalHistory: {
				...value.tacticalHistory,
				revisions: value.tacticalHistory.revisions.map((revision) => ({
					...revision,
					name: "synthetic",
				})),
			},
		},
	];
	for (const item of bad) {
		expect(() => encodeEasyBasketballSnapshot(item)).toThrow();
		expect(parseEasyBasketballSnapshot(JSON.stringify(item))).toEqual({
			kind: "invalid",
		});
	}
});

it("v6 preserves the validated prior v4 tactical history and played-time checkpoint without silently inferring old rest", () => {
	const old = fixture();
	const before = enableSchematicPlan(old.checkpoint.state.lineup);
	const accepted = commitTacticalDraft(
		emptyTacticalHistory("complete"),
		before,
		before,
		[{ player: 5, spot: "lower-middle" }],
		old.checkpoint.state,
	);
	const legacy = createEasyBasketballController(
		{
			kind: "legacy",
			profileId: old.checkpoint.state.profileId,
			selected: old.checkpoint.state.players.map((player) => player.id),
			expectedLater: [],
			observed: {
				1: "available",
				2: "available",
				3: "available",
				4: "available",
				5: "available",
			},
			lineup: old.checkpoint.state.lineup,
			checkpoint: old.checkpoint,
		},
		() => 0,
	);
	const value = {
		...easySnapshotFixture(),
		checkpoint: legacy.checkpoint(11000),
		plan: accepted.plan,
		tacticalHistory: accepted.history,
	};
	expect(legacy.read().seconds[5]).toMatchObject({
		played: 0,
		unknown: 1,
		rest: 0,
	});
	expect(
		parseEasyBasketballSnapshot(encodeEasyBasketballSnapshot(value)),
	).toEqual({ kind: "valid", snapshot: value });
	expect(() =>
		encodeEasyBasketballSnapshot({
			...value,
			checkpoint: { ...value.checkpoint, savedWallMs: 9999 },
		}),
	).toThrow();
	expect(() =>
		encodeEasyBasketballSnapshot({
			...value,
			checkpoint: { ...value.checkpoint, elapsedMs: 1000 },
		}),
	).toThrow();
});

it("a v6 continuation preserves the exact accepted planned prefix independently of the current optional configuration", () => {
	const value = easySnapshotFixture();
	const previous = encodeEasyBasketballSnapshot(value);
	const candidate = encodeEasyBasketballSnapshot({
		...value,
		rotationEnabled: false,
	});
	expect(isEasyRecoveryContinuation(previous, candidate)).toBe(true);
	const removed = encodeEasyBasketballSnapshot({
		...value,
		tacticalHistory: emptyTacticalHistory("complete"),
	});
	expect(isEasyRecoveryContinuation(previous, removed)).toBe(false);
	const changed = encodeEasyBasketballSnapshot({
		...value,
		tacticalHistory: {
			...value.tacticalHistory,
			revisions: value.tacticalHistory.revisions.map((revision) => ({
				...revision,
				after: [{ player: 1, spot: "middle-right" }],
			})),
		},
	});
	expect(isEasyRecoveryContinuation(previous, changed)).toBe(false);
});
