import { expect, it, vi } from "vitest";
import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../src/shared/recoveryStorage.js";
import {
	createBasketballController,
	createEasyBasketballController,
	type restoreEasyBasketballController,
} from "../../src/sports/basketball/clockController.js";
import { MAX_EASY_AVAILABILITY_EVENTS } from "../../src/sports/basketball/easyAvailability.js";
import {
	createBasketballRecoveryFlow,
	type RecoveryView,
} from "../../src/sports/basketball/recoveryFlow.js";
import {
	BasketballAuditHeadroomError,
	type EasyBasketballSnapshot,
	encodeBasketballSnapshot,
	encodeDamagedBasketballSnapshot,
	encodeEasyBasketballSnapshot,
	encodeSeniorBasketballSnapshot,
	encodeStandardBasketballSnapshot,
	parseEasyBasketballSnapshot,
	type SeniorBasketballSnapshot,
	type StandardBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	disabledSchematicPlan,
	enableSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";
import {
	createStandardMatch,
	restoreStandardMatch,
} from "../../src/sports/basketball/standardMatch.js";
import {
	commitTacticalDraft,
	emptySeniorTacticalHistory,
	emptyTacticalHistory,
} from "../../src/sports/basketball/tacticalHistory.js";

function fixture(initial?: string, senior = false, availability = false) {
	let raw = initial;
	let now = 0;
	let wall = 10000;
	let controller = createBasketballController(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		() => now,
		"basketball.easy-basket-orange-u11.v1",
	);
	const lease: RecoveryLease = {
		kind: "ready",
		key: "test",
		read: vi.fn<RecoveryLease["read"]>(() =>
			raw === undefined ? { kind: "empty" } : { kind: "record", raw },
		),
		write: vi.fn<RecoveryLease["write"]>((value) => {
			raw = String(value);
			return { kind: "written" };
		}),
		remove: vi.fn<RecoveryLease["remove"]>(() => {
			raw = undefined;
			return { kind: "deleted" };
		}),
		release: vi.fn<RecoveryLease["release"]>(async () => ({
			kind: "released",
		})),
	};
	const encode = () =>
		encodeBasketballSnapshot({
			schemaVersion: 1,
			confirmed: true,
			checkpoint: controller.checkpoint(wall),
			plan: disabledSchematicPlan,
			rotationEnabled: false,
		});
	const restore = vi.fn(
		(result: { controller: ReturnType<typeof createBasketballController> }) => {
			controller = result.controller;
		},
	);
	const update = vi.fn<(view: RecoveryView) => void>();
	const associate = vi.fn<(raw: string) => void>();
	const discarded = vi.fn<(raw: string) => void>();
	const open = vi.fn<() => Promise<RecoveryOpenResult>>(async () => lease);
	const snapshot = vi.fn<() => string | undefined>(encode);
	let restoredStandard: ReturnType<typeof restoreStandardMatch> | undefined;
	const restoreStandard = vi.fn(
		(snapshot: StandardBasketballSnapshot | SeniorBasketballSnapshot) => {
			const actual = snapshot.schemaVersion === 5 ? snapshot.actual : snapshot;
			restoredStandard = restoreStandardMatch(
				actual.recording,
				actual.profileId,
			);
		},
	);
	const restoreEasy = vi.fn(
		(
			result: Extract<
				ReturnType<typeof restoreEasyBasketballController>,
				{ kind: "restored" }
			> & { snapshot: EasyBasketballSnapshot },
		) =>
			() => {
				snapshot.mockImplementation(() =>
					encodeEasyBasketballSnapshot({
						...result.snapshot,
						checkpoint: result.controller.checkpoint(wall),
					}),
				);
			},
	);
	const flow = createBasketballRecoveryFlow({
		open,
		snapshot,
		now: () => now,
		wall: () => wall,
		restore,
		restoreStandard,
		...(availability ? { restoreEasy } : {}),
		standardNeedsSync: () => restoredStandard?.needsSync() ?? false,
		seniorSelected: () => senior,
		associate,
		discarded,
		update,
	});
	return {
		flow,
		lease,
		controller,
		encode,
		restore,
		restoreStandard,
		restoreEasy,
		standard: () => restoredStandard,
		associate,
		discarded,
		update,
		open,
		snapshot,
		raw: () => raw,
		selectSenior: () => {
			senior = true;
		},
		advance: (ms: number) => {
			now += ms;
			wall += ms;
		},
	};
}

it("never writes until explicitly enabled, captures accepted state, and stops without deleting", async () => {
	const { flow, lease } = fixture();
	flow.capture();
	expect(lease.write).not.toHaveBeenCalled();
	await flow.enable();
	expect(lease.write).toHaveBeenCalledTimes(1);
	flow.capture();
	expect(lease.write).toHaveBeenCalledTimes(2);
	await flow.cancel();
	flow.capture();
	expect(lease.write).toHaveBeenCalledTimes(2);
	expect(lease.remove).not.toHaveBeenCalled();
	expect(lease.release).toHaveBeenCalledTimes(1);
});

it("does not overwrite existing records until explicitly discarded or resumed", async () => {
	const saved = fixture().encode();
	const { flow, lease, restore, raw } = fixture(saved);
	await flow.enable();
	flow.capture();
	expect(lease.write).not.toHaveBeenCalled();
	expect(raw()).toBe(saved);
	await flow.resume();
	expect(restore).toHaveBeenCalledOnce();
	expect(lease.write).toHaveBeenCalledOnce();
});

it("requires explicit running continuity, retaining the record without changing data otherwise", async () => {
	const original = fixture();
	original.controller.dispatch({ type: "start-period" });
	const saved = original.encode();
	const { flow, lease, restore, raw, advance } = fixture(saved);
	advance(3000);
	await flow.resume();
	expect(restore).not.toHaveBeenCalled();
	flow.capture();
	expect(raw()).toBe(saved);
	expect(lease.write).not.toHaveBeenCalled();
	await flow.confirmContinuity();
	expect(restore.mock.calls[0]?.[0].controller.read().elapsedSeconds).toBe(3);
});

it("keeps invalid records until a separate deliberate discard", async () => {
	const { flow, lease, raw } = fixture("{");
	await flow.resume();
	flow.capture();
	expect(lease.write).not.toHaveBeenCalled();
	expect(raw()).toBe("{");
	await flow.discard();
	expect(lease.remove).toHaveBeenCalledOnce();
	expect(raw()).toBeUndefined();
});

it("before a roster is confirmed, opt-in acquires a lease without writing and then saves the first accepted roster", async () => {
	const { flow, snapshot, lease, update } = fixture();
	snapshot.mockReturnValueOnce(undefined);
	await flow.enable();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "waiting-roster", active: true }),
	);
	expect(lease.write).not.toHaveBeenCalled();
	flow.capture();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "saved", active: true }),
	);
	expect(lease.write).toHaveBeenCalledOnce();
});

it.each(["denied", "contended", "unavailable"] as const)(
	"shows %s without attempting a write",
	async (kind) => {
		const { flow, open, lease, update } = fixture();
		open.mockResolvedValueOnce({ kind });
		await flow.enable();
		expect(update).toHaveBeenLastCalledWith(
			expect.objectContaining({ status: kind, active: false }),
		);
		expect(lease.write).not.toHaveBeenCalled();
	},
);

it("quota during capture disables recovery and retains prior value", async () => {
	const { flow, lease, update, raw } = fixture();
	await flow.enable();
	const previous = raw();
	vi.mocked(lease.write).mockReturnValueOnce({ kind: "quota" });
	flow.capture();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "quota", active: false }),
	);
	expect(raw()).toBe(previous);
	expect(lease.remove).not.toHaveBeenCalled();
});

it("pagehide captures a checkpoint and releases, but does not silently restart on reshow", async () => {
	const { flow, lease, open, controller, advance, raw } = fixture();
	await flow.enable();
	controller.dispatch({ type: "start-period" });
	advance(1500);
	flow.pagehide();
	expect(JSON.parse(raw() ?? "null").checkpoint.elapsedMs).toBe(1500);
	expect(lease.release).toHaveBeenCalledOnce();
	flow.capture();
	expect(lease.write).toHaveBeenCalledTimes(2);
	expect(open).toHaveBeenCalledOnce();
});

it("pagehide during in-flight opening must release a late lease without reading or writing", async () => {
	const { flow, lease, open } = fixture();
	let resolve!: (value: RecoveryOpenResult) => void;
	open.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done;
		}),
	);
	const opening = flow.enable();
	flow.pagehide();
	resolve(lease);
	await opening;
	expect(lease.release).toHaveBeenCalledOnce();
	expect(lease.read).not.toHaveBeenCalled();
	expect(lease.write).not.toHaveBeenCalled();
});

it.each([
	[5, "invalid"],
	[6, "unsupported"],
] as const)(
	"version %s saved record remains until explicit deletion (%s)",
	async (version, status) => {
		const raw = fixture()
			.encode()
			.replace('"schemaVersion":1', `"schemaVersion":${version}`);
		const { flow, update, lease } = fixture(raw);
		await flow.resume();
		expect(update).toHaveBeenLastCalledWith(
			expect.objectContaining({ status, canDiscard: true }),
		);
		expect(lease.write).not.toHaveBeenCalled();
		await flow.cancel();
		expect(lease.remove).not.toHaveBeenCalled();
	},
);

it("resuming without a record leaves saving disabled", async () => {
	const { flow, lease, update } = fixture();
	await flow.resume();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "empty", active: false }),
	);
	expect(lease.write).not.toHaveBeenCalled();
	expect(lease.release).toHaveBeenCalledOnce();
});

it("opening rejection and storage read failure are explicit and fail closed", async () => {
	const { flow, open, lease, update } = fixture();
	open.mockRejectedValueOnce(new Error("unavailable"));
	await flow.enable();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", active: false }),
	);
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "unavailable" });
	await flow.enable();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", active: false }),
	);
	expect(lease.release).toHaveBeenCalledOnce();
});

it("oversized record stays unmodified, and release failure is explicit", async () => {
	const { flow, lease, update } = fixture();
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "oversized" });
	await flow.enable();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "oversized", canDiscard: true }),
	);
	expect(lease.write).not.toHaveBeenCalled();
	vi.mocked(lease.release).mockResolvedValueOnce({ kind: "unavailable" });
	await flow.cancel();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", active: false }),
	);
});

it("snapshot encoding failure disables saving with no data overwritten", async () => {
	const { flow, snapshot, lease, update } = fixture();
	snapshot.mockImplementationOnce(() => {
		throw new Error("invalid");
	});
	await flow.enable();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "invalid", active: false }),
	);
	expect(lease.write).not.toHaveBeenCalled();
});

it("expired or rollback checkpoint does not restore and remains available for explicit discard", async () => {
	const saved = fixture().encode();
	const { flow, advance, restore, update, raw } = fixture(saved);
	advance(-1);
	await flow.resume();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "clock-rollback", canDiscard: true }),
	);
	expect(raw()).toBe(saved);
	expect(restore).not.toHaveBeenCalled();
	await flow.cancel();
	advance(24 * 60 * 60 * 1000 + 1000);
	await flow.resume();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "expired", canDiscard: true }),
	);
	expect(raw()).toBe(saved);
	expect(restore).not.toHaveBeenCalled();
});

it("pagehide retains failed capture status and previous record instead of reporting off", async () => {
	const { flow, lease, raw, update } = fixture();
	await flow.enable();
	const previous = raw();
	vi.mocked(lease.write).mockReturnValueOnce({ kind: "quota" });
	flow.pagehide();
	await Promise.resolve();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "quota", active: false }),
	);
	expect(raw()).toBe(previous);
	expect(lease.remove).not.toHaveBeenCalled();
	expect(lease.release).toHaveBeenCalledOnce();
	flow.pagehide();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "quota", active: false }),
	);
});

it("restores a v3 journal through its own historical mode without automatic writes or legacy catchup", async () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	match.dispatch({ type: "start-period" });
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	const saved = encodeStandardBasketballSnapshot(match.read(), 10000);
	const { flow, lease, restore, restoreStandard, raw, advance, snapshot } =
		fixture(saved);
	snapshot.mockReturnValue(undefined);
	advance(30000);
	await flow.enable();
	expect(lease.write).not.toHaveBeenCalled();
	expect(raw()).toBe(saved);
	await flow.resume();
	expect(restore).not.toHaveBeenCalled();
	expect(restoreStandard).toHaveBeenCalledWith(
		expect.objectContaining({ recording: match.read(), savedWallMs: 10000 }),
	);
	expect(lease.write).not.toHaveBeenCalled();
	expect(raw()).toBe(saved);
});

it.each([
	[10001, "clock-rollback"],
	[0, "expired"],
] as const)(
	"retains the historical v3 record when wall continuity is %s",
	async (savedWallMs, status) => {
		const match = createStandardMatch(
			[1, 2, 3, 4, 5],
			[1, 2, 3, 4, 5],
			"basketball.standard-senior-smaland-blekinge-2026-27.v1",
		);
		const saved = encodeStandardBasketballSnapshot(match.read(), savedWallMs);
		const { flow, lease, restoreStandard, update, advance } = fixture(saved);
		if (status === "expired") advance(86400000);
		await flow.resume();
		expect(restoreStandard).not.toHaveBeenCalled();
		expect(lease.write).not.toHaveBeenCalled();
		expect(update).toHaveBeenLastCalledWith(
			expect.objectContaining({ status, canDiscard: true }),
		);
	},
);

it("restores independently damaged v4 audit only after continuity consent and preserves raw field on capture and deletion", async () => {
	const original = fixture();
	original.controller.dispatch({ type: "start-period" });
	const retained = '{ "damaged": true }';
	const candidate = {
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		confirmed: true,
		checkpoint: original.controller.checkpoint(10000),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
	};
	const saved = encodeDamagedBasketballSnapshot(candidate, retained);
	const { flow, lease, restore, raw, advance, snapshot } = fixture(saved);
	advance(3000);
	await flow.resume();
	expect(restore).not.toHaveBeenCalled();
	expect(raw()).toBe(saved);
	snapshot.mockReturnValueOnce(saved);
	await flow.confirmContinuity();
	expect(restore).toHaveBeenCalledWith(
		expect.objectContaining({
			tacticalRaw: retained,
			snapshot: expect.objectContaining({ schemaVersion: 4 }),
		}),
	);
	expect(restore.mock.calls[0]?.[0].controller.read().elapsedSeconds).toBe(3);
	expect(raw()).toBe(saved);
	await flow.discard();
	expect(raw()).toBeUndefined();
	expect(lease.remove).toHaveBeenCalledOnce();
});

it("damaged audit overflow retains the original lease and current match can save after explicit restart", async () => {
	const original = fixture();
	const saved = original.encode();
	const { flow, lease, snapshot, raw, update, restore } = fixture(saved);
	snapshot.mockImplementationOnce(() => {
		throw new BasketballAuditHeadroomError();
	});
	await flow.resume();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "audit-headroom",
			active: true,
			canDiscard: true,
		}),
	);
	expect(raw()).toBe(saved);
	expect(lease.release).not.toHaveBeenCalled();
	expect(lease.write).not.toHaveBeenCalled();
	const state = restore.mock.calls[0]?.[0].controller;
	if (!state) throw new Error("Missing actual match");
	state.dispatch({ type: "start-period" });
	const updated = encodeBasketballSnapshot({
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		confirmed: true,
		checkpoint: state.checkpoint(10000),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	});
	snapshot.mockReturnValueOnce(updated);
	flow.capture();
	expect(raw()).toBe(updated);
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "saved", active: true }),
	);
	expect(lease.release).not.toHaveBeenCalled();
});

it("associates only successful writes and restores, and reports only successfully deleted exact bytes", async () => {
	const { flow, lease, associate, discarded, raw } = fixture();
	await flow.enable();
	const saved = raw();
	expect(associate).toHaveBeenLastCalledWith(saved);
	await flow.cancel();
	expect(discarded).not.toHaveBeenCalled();
	await flow.enable();
	expect(associate).toHaveBeenCalledTimes(1);
	await flow.discard();
	expect(discarded).toHaveBeenCalledExactlyOnceWith(saved);
	expect(raw()).toBeUndefined();
	await flow.enable();
	expect(associate).toHaveBeenCalledTimes(2);
	await flow.cancel();
	await flow.enable();
	vi.mocked(lease.remove).mockReturnValueOnce({ kind: "unavailable" });
	await flow.discard();
	expect(discarded).toHaveBeenCalledTimes(1);
});

it("associates the exact restored raw before an unavailable subsequent capture", async () => {
	const saved = fixture().encode();
	const { flow, associate, snapshot, raw } = fixture(saved);
	snapshot.mockReturnValueOnce(undefined);
	await flow.resume();
	expect(associate).toHaveBeenCalledExactlyOnceWith(saved);
	expect(raw()).toBe(saved);
});

it("retained Easy audit conflict preserves the last actual save and can restart from current facts", async () => {
	const original = fixture();
	const earlier = {
		schemaVersion: 4,
		identity: { schemaVersion: 1 },
		confirmed: true,
		checkpoint: original.controller.checkpoint(10000),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
	};
	original.controller.dispatch({ type: "start-period" });
	original.advance(10000);
	const future = original.controller.read();
	const plan = enableSchematicPlan(future.lineup);
	const retained = JSON.stringify(
		commitTacticalDraft(
			emptyTacticalHistory("complete"),
			plan,
			plan,
			[{ player: 1, spot: "lower-middle" }],
			future,
		).history,
	);
	const saved = encodeDamagedBasketballSnapshot(earlier, retained);
	const { flow, lease, snapshot, raw, update, restore, advance } =
		fixture(saved);
	let wall = 10000;
	const current = () => {
		const controller = restore.mock.calls[0]?.[0].controller;
		if (!controller) throw new Error("Missing restored actual state");
		return controller;
	};
	const core = () => ({ ...earlier, checkpoint: current().checkpoint(wall) });
	snapshot.mockImplementation(() =>
		encodeDamagedBasketballSnapshot(core(), retained),
	);
	await flow.resume();
	current().dispatch({ type: "start-period" });
	flow.capture();
	const prior = raw();
	const writes = vi.mocked(lease.write).mock.calls.length;
	advance(10000);
	wall += 10000;
	current().dispatch({ type: "set-lineup", lineup: [1, 2, 3, 5] });
	flow.capture();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "audit-conflict",
			active: true,
			canDiscard: true,
		}),
	);
	expect(raw()).toBe(prior);
	expect(lease.write).toHaveBeenCalledTimes(writes);
	expect(lease.release).not.toHaveBeenCalled();
	expect(current().read()).toMatchObject({
		elapsedSeconds: 10,
		lineup: [1, 2, 3, 5],
		substitutions: [{ outgoing: [4], incoming: [5] }],
	});
	snapshot.mockImplementation(() =>
		encodeBasketballSnapshot({
			...core(),
			tacticalHistory: emptyTacticalHistory("unknown-prefix"),
		}),
	);
	flow.capture();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "saved", active: true }),
	);
	expect(JSON.parse(raw() ?? "null")).toMatchObject({
		checkpoint: core().checkpoint,
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	});
});

it("v5 active recovery associates exact raw and remains sync-pending until actual synchronization", async () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-fiba-2026-v1-1.v1",
	);
	match.dispatch({ type: "start-period" });
	const identity = { schemaVersion: 1 } as const;
	const saved = encodeSeniorBasketballSnapshot(
		match.read(),
		10000,
		identity,
		disabledSchematicPlan,
		emptySeniorTacticalHistory("complete", match.read()),
	);
	const f = fixture(saved);
	await f.flow.resume();
	expect(f.restoreStandard).toHaveBeenCalledOnce();
	expect(f.associate).toHaveBeenCalledExactlyOnceWith(saved);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "standard-sync", active: true }),
	);
	f.flow.capture();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(saved);
	const restored = f.standard();
	if (!restored) throw new Error("Missing restored senior match");
	expect(() => restored.dispatch({ type: "start-period" })).toThrow();
	f.flow.capture();
	expect(f.lease.write).not.toHaveBeenCalled();
	restored.dispatch({
		type: "resynchronize",
		period: 1,
		elapsedTicks: 10,
		clock: "stopped",
		lineup: [1, 2, 3, 4, 5],
	});
	const synchronized = encodeSeniorBasketballSnapshot(
		restored.read(),
		10000,
		identity,
		disabledSchematicPlan,
		emptySeniorTacticalHistory("unknown-prefix", restored.read()),
	);
	f.snapshot.mockReturnValue(synchronized);
	f.flow.capture();
	expect(f.lease.write).toHaveBeenCalledExactlyOnceWith(synchronized);
	expect(f.associate).toHaveBeenLastCalledWith(synchronized);
	expect(f.raw()).toBe(synchronized);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "saved", active: true }),
	);
});

it("commits an optional candidate only after its single successful write, then associates exact bytes", async () => {
	const f = fixture();
	await f.flow.enable();
	const old = f.raw();
	const encode = vi.fn(() => "prospective");
	const accept = vi.fn(() => {
		expect(f.raw()).toBe("prospective");
		expect(f.associate).toHaveBeenLastCalledWith(old);
	});
	expect(f.flow.commitOptional(encode, accept)).toBe(true);
	expect(encode).toHaveBeenCalledOnce();
	expect(accept).toHaveBeenCalledOnce();
	expect(f.lease.write).toHaveBeenCalledTimes(2);
	expect(f.associate).toHaveBeenLastCalledWith("prospective");
});

it.each(["quota", "invalid", "oversized", "unavailable", "released"] as const)(
	"preserves optional state on %s and requires explicit OFF before memory acceptance",
	async (kind) => {
		const f = fixture();
		await f.flow.enable();
		const old = f.raw();
		const accept = vi.fn();
		vi.mocked(f.lease.write).mockReturnValueOnce({ kind });
		expect(f.flow.commitOptional(() => "prospective", accept)).toBe(false);
		expect(accept).not.toHaveBeenCalled();
		expect(f.raw()).toBe(old);
		expect(f.associate).toHaveBeenLastCalledWith(old);
		expect(f.flow.commitOptional(() => "prospective", accept)).toBe(false);
		expect(accept).not.toHaveBeenCalled();
		await Promise.resolve();
		expect(f.update).toHaveBeenLastCalledWith(
			expect.objectContaining({ canCancel: true, busy: false }),
		);
		await f.flow.cancel();
		expect(f.flow.commitOptional(() => "prospective", accept)).toBe(true);
		expect(accept).toHaveBeenCalledOnce();
		expect(f.raw()).toBe(old);
		expect(f.lease.write).toHaveBeenCalledTimes(2);
	},
);

it("retains the active lease and prior bytes when optional candidate encoding exceeds headroom", async () => {
	const f = fixture();
	await f.flow.enable();
	const old = f.raw();
	const accept = vi.fn();
	expect(
		f.flow.commitOptional(() => {
			throw new BasketballAuditHeadroomError();
		}, accept),
	).toBe(false);
	expect(accept).not.toHaveBeenCalled();
	expect(f.lease.write).toHaveBeenCalledOnce();
	expect(f.lease.release).not.toHaveBeenCalled();
	expect(f.raw()).toBe(old);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "audit-headroom", active: true }),
	);
	f.flow.capture();
	expect(f.lease.write).toHaveBeenCalledTimes(2);
});

function seniorCheckpoint(active = false) {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-fiba-2026-v1-1.v1",
	);
	if (active) match.dispatch({ type: "start-period" });
	return encodeSeniorBasketballSnapshot(
		match.read(),
		10000,
		{ schemaVersion: 1 },
		disabledSchematicPlan,
		emptySeniorTacticalHistory("complete", match.read()),
	);
}

it("matching explicit deletion permits memory-only optional edits without recreating the checkpoint", async () => {
	const f = fixture(undefined, true);
	f.snapshot.mockReturnValue(seniorCheckpoint());
	await f.flow.enable();
	const saved = f.raw();
	await f.flow.discard();
	expect(f.discarded).toHaveBeenCalledExactlyOnceWith(saved);
	const encode = vi.fn(() => "prospective");
	const accept = vi.fn();
	expect(f.flow.commitOptional(encode, accept)).toBe(true);
	expect(accept).toHaveBeenCalledOnce();
	expect(encode).not.toHaveBeenCalled();
	expect(f.raw()).toBeUndefined();
	expect(f.lease.write).toHaveBeenCalledOnce();
});

it("actual capture quota leaves an explicit OFF route before memory-only optional changes", async () => {
	const f = fixture(undefined, true);
	f.snapshot.mockReturnValue(seniorCheckpoint());
	await f.flow.enable();
	const old = f.raw();
	vi.mocked(f.lease.write).mockReturnValueOnce({ kind: "quota" });
	f.flow.capture();
	await Promise.resolve();
	const accept = vi.fn();
	expect(f.flow.commitOptional(() => "prospective", accept)).toBe(false);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "quota", canCancel: true, busy: false }),
	);
	await f.flow.cancel();
	expect(f.flow.commitOptional(() => "prospective", accept)).toBe(true);
	expect(accept).toHaveBeenCalledOnce();
	expect(f.raw()).toBe(old);
});

it.each(["denied", "contended", "unavailable"] as const)(
	"failed %s acquisition permits an explicit OFF action without writing",
	async (kind) => {
		const f = fixture(undefined, true);
		f.open.mockResolvedValueOnce({ kind });
		await f.flow.enable();
		const accept = vi.fn();
		expect(f.flow.commitOptional(() => "prospective", accept)).toBe(false);
		expect(f.update).toHaveBeenLastCalledWith(
			expect.objectContaining({ status: kind, canCancel: true, busy: false }),
		);
		await f.flow.cancel();
		expect(f.flow.commitOptional(() => "prospective", accept)).toBe(true);
		expect(accept).toHaveBeenCalledOnce();
		expect(f.lease.write).not.toHaveBeenCalled();
	},
);

it("sync-pending optional edits and pagehide retain exact raw without encoding or writing", async () => {
	const saved = seniorCheckpoint(true);
	const f = fixture(saved, true);
	await f.flow.resume();
	const encode = vi.fn(() => "prospective");
	const accept = vi.fn();
	expect(f.flow.commitOptional(encode, accept)).toBe(false);
	f.flow.pagehide();
	expect(encode).not.toHaveBeenCalled();
	expect(accept).not.toHaveBeenCalled();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(saved);
	expect(f.lease.release).toHaveBeenCalledOnce();
});

it("selecting Senior after failed acquisition exposes OFF while Easy keeps its existing controls", async () => {
	const f = fixture();
	f.open.mockResolvedValueOnce({ kind: "unavailable" });
	await f.flow.enable();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", canCancel: false }),
	);
	f.selectSenior();
	f.flow.refreshView();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", canCancel: true }),
	);
	await f.flow.cancel();
	const accept = vi.fn();
	expect(f.flow.commitOptional(() => "prospective", accept)).toBe(true);
	expect(f.lease.write).not.toHaveBeenCalled();
});

function availabilityCheckpoint(capacity = false) {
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
	if (capacity)
		for (let index = 0; index < MAX_EASY_AVAILABILITY_EVENTS - 1; index++)
			controller.dispatch({
				type: "observe",
				id: 12,
				status: index % 2 === 0 ? "unavailable" : "available",
			});
	controller.dispatch({ type: "start-period" });
	if (!capacity) {
		now = 1500;
		controller.dispatch({ type: "observe", id: 3, status: "unavailable" });
	}
	return encodeEasyBasketballSnapshot({
		schemaVersion: 6,
		confirmed: true,
		identity: { schemaVersion: 2, matchId: null },
		checkpoint: controller.checkpoint(10000),
		plan: disabledSchematicPlan,
		rotationEnabled: false,
		tacticalHistory: emptyTacticalHistory("complete"),
	});
}

it("v6 remains unsupported for the legacy consumer and its exact bytes are retained", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved);
	await f.flow.resume();
	expect(f.restoreEasy).not.toHaveBeenCalled();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unsupported", canDiscard: true }),
	);
	expect(f.raw()).toBe(saved);
	expect(f.lease.write).not.toHaveBeenCalled();
});

it("v6 recovery waits for explicit unchanged eligibility continuity and then writes acknowledged actual time through the same lease", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	f.advance(500);
	await f.flow.enable();
	expect(f.raw()).toBe(saved);
	await f.flow.resume();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "needs-sync",
			canConfirmContinuity: true,
			easyContinuity: true,
		}),
	);
	f.flow.capture();
	expect(f.lease.write).not.toHaveBeenCalled();
	f.flow.confirmContinuity();
	expect(f.restore).not.toHaveBeenCalled();
	expect(f.restoreStandard).not.toHaveBeenCalled();
	const current = f.restoreEasy.mock.calls[0]?.[0].controller;
	if (!current) throw Error("missing restored availability");
	expect(current.read().seconds[3]).toMatchObject({
		played: 1,
		unavailable: 1,
	});
	expect(current.read().session.lineup).toEqual([1, 7, 9]);
	expect(f.lease.write).toHaveBeenCalledOnce();
	expect(f.associate).toHaveBeenNthCalledWith(1, saved);
	expect(f.associate).toHaveBeenLastCalledWith(f.raw());
	expect(parseEasyBasketballSnapshot(f.raw()).kind).toBe("valid");
	expect(f.update.mock.lastCall?.[0].easyContinuity).toBeUndefined();
	await f.flow.cancel();
	expect(f.lease.remove).not.toHaveBeenCalled();
});

it("preserves v6 when malformed bytes are present, without a fallback to an unrelated snapshot", async () => {
	const raw = availabilityCheckpoint().replace(
		'"schemaVersion":6',
		'"schemaVersion":6,"schemaVersion":6',
	);
	const f = fixture(raw, false, true);
	await f.flow.resume();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "invalid", canDiscard: true }),
	);
	f.flow.capture();
	expect(f.restoreEasy).not.toHaveBeenCalled();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(raw);
});

it("keeps the v6 record if an ordinary capture or optional edit proposes unrelated or stale actual history", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	f.advance(500);
	await f.flow.resume();
	f.flow.confirmContinuity();
	expect(f.restoreEasy).toHaveBeenCalledOnce();
	const before = f.raw();
	const count = vi.mocked(f.lease.write).mock.calls.length;
	const result = parseEasyBasketballSnapshot(before);
	if (result.kind !== "valid") throw Error("missing exact v6 record");
	const wrong = encodeEasyBasketballSnapshot({
		...result.snapshot,
		rotationEnabled: true,
		identity: { schemaVersion: 1 },
	});
	const rewritten = encodeEasyBasketballSnapshot({
		...result.snapshot,
		checkpoint: {
			...result.snapshot.checkpoint,
			events: result.snapshot.checkpoint.events.map((event) =>
				event.type === "observed"
					? { ...event, id: 12, lineup: [1, 3, 7, 9] }
					: event,
			),
		},
	});
	for (const raw of [saved, wrong, rewritten, f.encode(), "{}"]) {
		f.snapshot.mockReturnValueOnce(raw);
		f.flow.capture();
		expect(f.raw()).toBe(before);
		expect(f.lease.write).toHaveBeenCalledTimes(count);
		const accept = vi.fn();
		expect(f.flow.commitOptional(() => raw, accept)).toBe(false);
		expect(accept).not.toHaveBeenCalled();
	}
});

it("v6 detects the lost previous bytes before writing and does not delete a changed record", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	await f.flow.resume();
	const before = f.raw();
	const count = vi.mocked(f.lease.write).mock.calls.length;
	vi.mocked(f.lease.read).mockReturnValueOnce({ kind: "record", raw: "other" });
	f.flow.capture();
	expect(f.lease.write).toHaveBeenCalledTimes(count);
	expect(f.raw()).toBe(before);
	vi.mocked(f.lease.read).mockReturnValueOnce({ kind: "record", raw: "other" });
	await f.flow.discard();
	expect(f.lease.remove).not.toHaveBeenCalled();
	expect(f.raw()).toBe(before);
});

it("checks a first v6 save and binds later capture to that exact acknowledged record", async () => {
	const f = fixture(undefined, false, true);
	const saved = availabilityCheckpoint();
	f.snapshot.mockReturnValue(saved);
	await f.flow.enable();
	expect(f.raw()).toBe(saved);
	expect(f.lease.write).toHaveBeenCalledOnce();
	expect(f.lease.read).toHaveBeenCalledTimes(2);
	f.snapshot.mockReturnValue(f.encode());
	f.flow.capture();
	expect(f.raw()).toBe(saved);
	expect(f.lease.write).toHaveBeenCalledOnce();
});

it("does not accept an optional v6 decision when the storage write cannot be acknowledged", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	await f.flow.resume();
	const before = f.raw();
	const current = parseEasyBasketballSnapshot(before);
	if (current.kind !== "valid") throw Error("missing saved v6");
	const prospective = encodeEasyBasketballSnapshot({
		...current.snapshot,
		rotationEnabled: true,
	});
	vi.mocked(f.lease.write).mockReturnValueOnce({ kind: "unavailable" });
	const accept = vi.fn();
	expect(f.flow.commitOptional(() => prospective, accept)).toBe(false);
	await Promise.resolve();
	expect(f.raw()).toBe(before);
	expect(accept).not.toHaveBeenCalled();
	expect(f.associate).not.toHaveBeenCalledWith(prospective);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unavailable", active: false }),
	);
});

it("same held v6 record allows only extending the elapsed tail and appending a new observed decision", async () => {
	const f = fixture(availabilityCheckpoint(), false, true);
	f.advance(500);
	await f.flow.resume();
	f.flow.confirmContinuity();
	const first = parseEasyBasketballSnapshot(f.raw());
	if (first.kind !== "valid") throw Error("missing first save");
	f.advance(1000);
	f.flow.capture();
	const later = parseEasyBasketballSnapshot(f.raw());
	if (later.kind !== "valid") throw Error("missing later save");
	expect(later.snapshot.checkpoint.events).toHaveLength(
		first.snapshot.checkpoint.events.length,
	);
	expect(
		later.snapshot.checkpoint.events[
			later.snapshot.checkpoint.events.length - 1
		],
	).toMatchObject({ at: 3 });
	const current = f.restoreEasy.mock.calls[0]?.[0].controller;
	if (!current) throw Error("missing controller");
	current.dispatch({ type: "observe", id: 20, status: "available" });
	f.flow.capture();
	const accepted = parseEasyBasketballSnapshot(f.raw());
	if (accepted.kind !== "valid") throw Error("missing appended save");
	expect(accepted.snapshot.checkpoint.events).toHaveLength(
		later.snapshot.checkpoint.events.length + 1,
	);
	expect(accepted.snapshot.checkpoint.events.slice(0, -1)).toEqual(
		later.snapshot.checkpoint.events,
	);
});

it("a failed v6 restore callback does not associate or overwrite the saved record", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	f.restoreEasy.mockImplementationOnce(() => {
		throw new Error("restore unavailable");
	});
	await f.flow.resume();
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "invalid",
			active: false,
			canDiscard: true,
		}),
	);
	expect(f.associate).not.toHaveBeenCalled();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(saved);
});

it("cancellation during the v6 restore callback cannot associate a released lease", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	const accept = vi.fn();
	f.restoreEasy.mockImplementationOnce(() => {
		void f.flow.cancel();
		return accept;
	});
	await f.flow.resume();
	expect(accept).not.toHaveBeenCalled();
	expect(f.associate).not.toHaveBeenCalled();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(saved);
	expect(f.lease.release).toHaveBeenCalledOnce();
});

it("at capacity confirmed v6 recovery keeps the actual clock live and leaves exact prior saved bytes untouched", async () => {
	const saved = availabilityCheckpoint(true);
	const f = fixture(saved, false, true);
	f.advance(1000);
	await f.flow.resume();
	f.flow.confirmContinuity();
	const current = f.restoreEasy.mock.calls[0]?.[0].controller;
	if (!current) throw Error("missing restored actual clock");
	expect(current.read().session.elapsedSeconds).toBe(1);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "oversized",
			active: true,
			canDiscard: true,
		}),
	);
	expect(f.raw()).toBe(saved);
	expect(f.lease.write).not.toHaveBeenCalled();
	f.advance(1000);
	expect(current.read().session.elapsedSeconds).toBe(2);
	f.flow.capture();
	expect(f.raw()).toBe(saved);
	expect(f.lease.write).not.toHaveBeenCalled();
});

it("ignored v6 removal cannot claim deletion or retire the associated record", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	await f.flow.resume();
	const prior = f.raw();
	const beforeWrites = vi.mocked(f.lease.write).mock.calls.length;
	vi.mocked(f.lease.remove).mockReturnValueOnce({ kind: "unavailable" });
	await f.flow.discard();
	expect(f.discarded).not.toHaveBeenCalled();
	expect(f.raw()).toBe(prior);
	expect(f.update).toHaveBeenLastCalledWith(
		expect.objectContaining({
			status: "unavailable",
			canDiscard: false,
			active: false,
		}),
	);
	f.advance(1000);
	const current = f.restoreEasy.mock.calls[0]?.[0].controller;
	if (!current) throw Error("missing live match");
	expect(current.read().session.elapsedSeconds).toBe(2);
	f.flow.capture();
	expect(f.lease.write).toHaveBeenCalledTimes(beforeWrites);
	expect(f.raw()).toBe(prior);
	await f.flow.discard();
	expect(f.lease.remove).toHaveBeenCalledOnce();
	expect(f.lease.release).toHaveBeenCalledOnce();
	await f.flow.enable();
	await f.flow.discard();
	expect(f.raw()).toBeUndefined();
	expect(f.discarded).toHaveBeenCalledExactlyOnceWith(prior);
});

it("a changed v6 raw after detached preparation prevents installation of restored state", async () => {
	const saved = availabilityCheckpoint();
	const f = fixture(saved, false, true);
	const accept = vi.fn();
	f.restoreEasy.mockImplementationOnce(() => {
		vi.mocked(f.lease.read).mockReturnValueOnce({
			kind: "record",
			raw: "other",
		});
		return accept;
	});
	await f.flow.resume();
	expect(f.restoreEasy).toHaveBeenCalledOnce();
	expect(accept).not.toHaveBeenCalled();
	expect(f.associate).not.toHaveBeenCalled();
	expect(f.lease.write).not.toHaveBeenCalled();
	expect(f.raw()).toBe(saved);
});
