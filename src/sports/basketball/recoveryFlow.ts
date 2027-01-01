import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../shared/recoveryStorage.js";
import { restoreBasketballController } from "./clockController.js";
import { MAX_CLOCK_RECOVERY_MS, wallTime } from "./clockRecovery.js";
import {
	BasketballAuditConflictError,
	BasketballAuditHeadroomError,
	MAX_BASKETBALL_SNAPSHOT_LENGTH,
	parseBasketballSnapshot,
	parseSeniorBasketballSnapshot,
	parseStandardBasketballSnapshot,
	type SeniorBasketballSnapshot,
	type StandardBasketballSnapshot,
} from "./recoverySnapshot.js";

type Snapshot = Extract<
	ReturnType<typeof parseBasketballSnapshot>,
	{ kind: "valid" }
>["snapshot"];
type Restored = Extract<
	ReturnType<typeof restoreBasketballController>,
	{ kind: "restored" }
> & { snapshot: Snapshot; tacticalRaw?: string };
export type RecoveryStatus =
	| "off"
	| "opening"
	| "waiting-roster"
	| "saved"
	| "existing"
	| "empty"
	| "needs-sync"
	| "standard-sync"
	| "invalid"
	| "unsupported"
	| "expired"
	| "clock-rollback"
	| "oversized"
	| "audit-headroom"
	| "audit-conflict"
	| "quota"
	| "denied"
	| "contended"
	| "unavailable"
	| "released"
	| "deleted";
export interface RecoveryView {
	status: RecoveryStatus;
	active: boolean;
	canResume: boolean;
	canDiscard: boolean;
	canConfirmContinuity: boolean;
	busy: boolean;
	canCancel: boolean;
}
interface RecoveryFlowOptions {
	open(): Promise<RecoveryOpenResult>;
	snapshot(): string | undefined;
	now(): number;
	wall(): number;
	restore(result: Restored): void;
	restoreStandard(
		snapshot: StandardBasketballSnapshot | SeniorBasketballSnapshot,
	): void;
	standardNeedsSync(): boolean;
	seniorSelected(): boolean;
	associate(raw: string): void;
	discarded(raw: string): void;
	update(view: RecoveryView): void;
}

function parseRecoverySnapshot(raw: string) {
	if (raw.length > MAX_BASKETBALL_SNAPSHOT_LENGTH)
		return { kind: "invalid" } as const;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { kind: "invalid" } as const;
	}
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		!("schemaVersion" in value)
	)
		return { kind: "invalid" } as const;
	const version = value.schemaVersion;
	if (version === 1 || version === 2 || version === 4)
		return parseBasketballSnapshot(raw);
	if (version === 3) return parseStandardBasketballSnapshot(raw);
	if (version === 5) return parseSeniorBasketballSnapshot(raw);
	return {
		kind:
			typeof version === "number" &&
			Number.isSafeInteger(version) &&
			version > 5
				? "unsupported"
				: "invalid",
	} as const;
}

/** A lease is acquired only by a coach action; an existing record blocks all writes. */
export function createBasketballRecoveryFlow(options: RecoveryFlowOptions) {
	let lease: RecoveryLease | undefined;
	let active = false;
	let optionalNeedsOff = false;
	let pending:
		| Snapshot
		| StandardBasketballSnapshot
		| SeniorBasketballSnapshot
		| undefined;
	let pendingTacticalRaw: string | undefined;
	let pendingRaw: string | undefined;
	let existing = false;
	let busy = false;
	let generation = 0;
	let status: RecoveryStatus = "off";
	function isOff() {
		return status === "off" || status === "deleted";
	}
	function paint() {
		options.update({
			status,
			active,
			canResume:
				!!lease &&
				!!pending &&
				status !== "needs-sync" &&
				status !== "expired" &&
				status !== "clock-rollback",
			canDiscard: !!lease && existing,
			canConfirmContinuity: !!lease && status === "needs-sync",
			busy,
			canCancel:
				!!lease ||
				busy ||
				optionalNeedsOff ||
				(options.seniorSelected() && !isOff()),
		});
	}
	function set(next: RecoveryStatus) {
		status = next;
		paint();
	}
	async function close(next: RecoveryStatus) {
		const held = lease;
		const request = ++generation;
		lease = undefined;
		active = false;
		pending = undefined;
		pendingTacticalRaw = undefined;
		pendingRaw = undefined;
		existing = false;
		busy = !!held;
		set(next);
		if (held) {
			const released = await held.release();
			if (request !== generation) return;
			if (released.kind === "unavailable") status = "unavailable";
		}
		busy = false;
		paint();
	}
	function capture() {
		if (!active || !lease || options.standardNeedsSync()) return;
		let raw: string | undefined;
		try {
			raw = options.snapshot();
		} catch (error) {
			if (error instanceof BasketballAuditHeadroomError) set("audit-headroom");
			else if (error instanceof BasketballAuditConflictError)
				set("audit-conflict");
			else void close("invalid");
			return;
		}
		if (raw === undefined) {
			set("waiting-roster");
			return;
		}
		const result = lease.write(raw);
		if (result.kind === "written") {
			existing = true;
			options.associate(raw);
			set("saved");
		} else void close(result.kind);
	}
	function restore(continuity: "confirmed" | "unconfirmed") {
		if (!pending || !lease) return;
		if (pending.schemaVersion === 3 || pending.schemaVersion === 5) {
			const actual = pending.schemaVersion === 5 ? pending.actual : pending;
			const wall = options.wall();
			if (!wallTime(wall)) {
				set("invalid");
				return;
			}
			const gap = wall - actual.savedWallMs;
			if (gap < 0) {
				set("clock-rollback");
				return;
			}
			if (gap > MAX_CLOCK_RECOVERY_MS) {
				set("expired");
				return;
			}
			options.restoreStandard(pending);
			if (pendingRaw !== undefined) options.associate(pendingRaw);
			pending = undefined;
			pendingRaw = undefined;
			active = true;
			set(options.standardNeedsSync() ? "standard-sync" : "saved");
			return;
		}
		const result = restoreBasketballController(
			pending.checkpoint,
			options.now,
			options.wall(),
			continuity,
		);
		if (result.kind !== "restored") {
			set(result.kind);
			return;
		}
		options.restore({
			...result,
			snapshot: pending,
			...(pendingTacticalRaw !== undefined
				? { tacticalRaw: pendingTacticalRaw }
				: {}),
		});
		if (pendingRaw !== undefined) options.associate(pendingRaw);
		pending = undefined;
		pendingRaw = undefined;
		pendingTacticalRaw = undefined;
		active = true;
		capture();
	}
	async function open(mode: "enable" | "resume") {
		if (busy || active || optionalNeedsOff) return;
		if (lease) {
			if (mode === "resume") restore("unconfirmed");
			return;
		}
		const request = ++generation;
		busy = true;
		set("opening");
		const result = await options
			.open()
			.catch(() => ({ kind: "unavailable" }) as const);
		if (request !== generation) {
			if (result.kind === "ready") await result.release();
			return;
		}
		busy = false;
		if (result.kind !== "ready") {
			set(result.kind);
			return;
		}
		lease = result;
		const found = lease.read();
		if (found.kind === "empty") {
			if (mode === "enable") {
				active = true;
				capture();
			} else await close("empty");
			return;
		}
		if (found.kind === "oversized") {
			existing = true;
			set("oversized");
			return;
		}
		if (found.kind !== "record") {
			await close(found.kind);
			return;
		}
		existing = true;
		const parsed = parseRecoverySnapshot(found.raw);
		if (parsed.kind !== "valid") {
			set(parsed.kind);
			return;
		}
		pending = parsed.snapshot;
		pendingRaw = found.raw;
		pendingTacticalRaw =
			"tacticalRaw" in parsed ? parsed.tacticalRaw : undefined;
		if (mode === "resume") restore("unconfirmed");
		else set("existing");
	}
	paint();
	return {
		enable: () => open("enable"),
		resume: () => open("resume"),
		confirmContinuity() {
			if (status === "needs-sync") restore("confirmed");
		},
		capture,
		refreshView: paint,
		cancel: () => {
			optionalNeedsOff = false;
			return close("off");
		},
		commitOptional(encode: () => string, accept: () => void): boolean {
			if (busy || options.standardNeedsSync()) return false;
			if (!active || !lease) {
				if (!isOff() || lease) return false;
				accept();
				return true;
			}
			let raw: string;
			try {
				raw = encode();
			} catch (error) {
				if (error instanceof BasketballAuditHeadroomError)
					set("audit-headroom");
				else if (error instanceof BasketballAuditConflictError)
					set("audit-conflict");
				else set("invalid");
				return false;
			}
			const result = lease.write(raw);
			if (result.kind !== "written") {
				optionalNeedsOff = true;
				void close(result.kind);
				return false;
			}
			existing = true;
			accept();
			options.associate(raw);
			set("saved");
			return true;
		},
		async discard() {
			if (!lease || !existing || busy) return;
			const found = lease.read();
			const result = lease.remove();
			if (result.kind === "deleted" && found.kind === "record")
				options.discarded(found.raw);
			await close(result.kind);
		},
		pagehide() {
			capture();
			if (lease || status === "opening") void close("off");
		},
	};
}
