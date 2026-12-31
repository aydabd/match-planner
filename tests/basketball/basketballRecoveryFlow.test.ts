import { expect, it, vi } from "vitest";
import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../src/shared/recoveryStorage.js";
import { createBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	createBasketballRecoveryFlow,
	type RecoveryView,
} from "../../src/sports/basketball/recoveryFlow.js";
import {
	BasketballAuditHeadroomError,
	encodeBasketballSnapshot,
	encodeDamagedBasketballSnapshot,
	encodeStandardBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	disabledSchematicPlan,
	enableSchematicPlan,
} from "../../src/sports/basketball/schematicPlan.js";
import { createStandardMatch } from "../../src/sports/basketball/standardMatch.js";
import {
	commitTacticalDraft,
	emptyTacticalHistory,
} from "../../src/sports/basketball/tacticalHistory.js";

function fixture(initial?: string) {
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
	const restoreStandard =
		vi.fn<
			(
				snapshot: import("../../src/sports/basketball/recoverySnapshot.js").StandardBasketballSnapshot,
			) => void
		>();
	const flow = createBasketballRecoveryFlow({
		open,
		snapshot,
		now: () => now,
		wall: () => wall,
		restore,
		restoreStandard,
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
		associate,
		discarded,
		update,
		open,
		snapshot,
		raw: () => raw,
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

it("unsupported saved record remains until explicit deletion", async () => {
	const raw = fixture()
		.encode()
		.replace('"schemaVersion":1', '"schemaVersion":5');
	const { flow, update, lease } = fixture(raw);
	await flow.resume();
	expect(update).toHaveBeenLastCalledWith(
		expect.objectContaining({ status: "unsupported", canDiscard: true }),
	);
	expect(lease.write).not.toHaveBeenCalled();
	await flow.cancel();
	expect(lease.remove).not.toHaveBeenCalled();
});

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
