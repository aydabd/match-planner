import { expect, it } from "vitest";
import { createBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	BasketballAuditConflictError,
	BasketballAuditHeadroomError,
	encodeBasketballSnapshot,
	encodeDamagedBasketballSnapshot,
	MAX_BASKETBALL_SNAPSHOT_LENGTH,
	parseBasketballSnapshot,
	readBasketballTacticalAudit,
	sameBasketballRecoveryRecord,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";

import {
	commitTacticalDraft,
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
