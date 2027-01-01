import {
	type RecoveryLocation,
	type RecoveryScope,
	resolveHistoryScope,
	resolveRecoveryScope,
} from "./recoveryScope.js";

type RecordStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Structurally compatible with the native Web Locks manager. */
export interface RecoveryLockManager {
	request(
		name: string,
		options: { mode: "exclusive"; ifAvailable: true },
		callback: (lock: { name: string } | null) => Promise<void>,
	): Promise<void>;
}

export interface RecoveryDependencies {
	readonly persistent: () => RecordStore | undefined;
	readonly session: () => RecordStore | undefined;
	readonly locks: () => RecoveryLockManager | undefined;
	/** Explicit upper bound in UTF-16 code units, not bytes. */
	readonly maxCharacters: number;
}

type Unavailable = { kind: "unavailable" };
type Released = { kind: "released" };
type Oversized = { kind: "oversized" };

type ReadResult =
	| { kind: "record"; raw: string }
	| { kind: "empty" }
	| Unavailable
	| Released
	| Oversized;

type WriteResult =
	| { kind: "written" }
	| { kind: "invalid" }
	| { kind: "quota" }
	| Unavailable
	| Released
	| Oversized;

type RemoveResult = { kind: "deleted" } | Unavailable | Released;

export type RecoveryLease = {
	readonly kind: "ready";
	readonly key: string;
	read(): ReadResult;
	write(raw: unknown): WriteResult;
	remove(): RemoveResult;
	release(): Promise<Released | Unavailable>;
};

export type RecoveryOpenResult =
	RecoveryLease | { kind: "denied" } | { kind: "contended" } | Unavailable;

export async function openRecovery(
	location: RecoveryLocation,
	deps: RecoveryDependencies,
): Promise<RecoveryOpenResult> {
	return openScopedRecord(resolveRecoveryScope(location), deps);
}

export async function openHistory(
	location: RecoveryLocation,
	deps: RecoveryDependencies,
): Promise<RecoveryOpenResult> {
	return openScopedRecord(resolveHistoryScope(location), deps);
}

/** Open one scoped lease; the caller explicitly opts in before calling.
 * The lock excludes cooperating users of this adapter, not arbitrary scripts
 * sharing the origin. The caller validates the opaque record before writing.
 */
async function openScopedRecord(
	scope: RecoveryScope,
	deps: RecoveryDependencies,
): Promise<RecoveryOpenResult> {
	if (scope.kind === "denied") return scope;
	const { maxCharacters } = deps;
	if (!Number.isSafeInteger(maxCharacters) || maxCharacters <= 0) {
		return { kind: "unavailable" };
	}
	let locks: RecoveryLockManager | undefined;
	try {
		locks = deps.locks();
	} catch {
		return { kind: "unavailable" };
	}
	if (!locks) return { kind: "unavailable" };
	const { key, backend } = scope;
	const manager = locks;

	return new Promise<RecoveryOpenResult>((resolve) => {
		let failure: { kind: "contended" } | Unavailable = { kind: "unavailable" };
		let inactive: Released | Unavailable | undefined = { kind: "unavailable" };
		let unlock: (() => void) | undefined;
		let completion: Promise<Released | Unavailable>;
		const close = (result: Released | Unavailable) => {
			inactive = result;
			unlock?.();
		};
		const callback = async (lock: { name: string } | null) => {
			if (!lock) {
				failure = { kind: "contended" };
				return;
			}
			let store: RecordStore | undefined;
			try {
				store = backend === "persistent" ? deps.persistent() : deps.session();
			} catch {
				return;
			}
			if (!store) return;
			const records = store;
			let unconfirmedMutation = false;
			function acknowledges(expected: string | null): boolean {
				try {
					if (records.getItem(key) === expected) return true;
				} catch {
					// The native mutation may already have taken effect.
				}
				unconfirmedMutation = true;
				return false;
			}
			const holding = new Promise<void>((done) => {
				unlock = done;
			});
			inactive = undefined;
			resolve({
				kind: "ready",
				key,
				read() {
					if (inactive) return inactive;
					try {
						const raw = records.getItem(key);
						if (raw === null) return { kind: "empty" };
						if (raw.length > maxCharacters) return { kind: "oversized" };
						return { kind: "record", raw };
					} catch {
						return { kind: "unavailable" };
					}
				},
				write(raw) {
					if (inactive) return inactive;
					if (unconfirmedMutation) return { kind: "unavailable" };
					if (typeof raw !== "string" || raw.length === 0)
						return { kind: "invalid" };
					if (raw.length > maxCharacters) return { kind: "oversized" };
					try {
						// One native atomic replacement; never clear before attempting it.
						records.setItem(key, raw);
					} catch (error) {
						if (error instanceof Error && error.name === "QuotaExceededError")
							return { kind: "quota" };
						unconfirmedMutation = true;
						return { kind: "unavailable" };
					}
					return acknowledges(raw)
						? { kind: "written" }
						: { kind: "unavailable" };
				},
				remove() {
					if (inactive) return inactive;
					if (unconfirmedMutation) return { kind: "unavailable" };
					try {
						records.removeItem(key);
					} catch {
						unconfirmedMutation = true;
						return { kind: "unavailable" };
					}
					return acknowledges(null)
						? { kind: "deleted" }
						: { kind: "unavailable" };
				},
				release() {
					if (!inactive) close({ kind: "released" });
					return completion;
				},
			});
			await holding;
		};
		try {
			completion = manager
				.request(key, { mode: "exclusive", ifAvailable: true }, callback)
				.then(
					() => {
						close({ kind: "released" });
						resolve(failure);
						return { kind: "released" };
					},
					() => {
						close({ kind: "unavailable" });
						resolve({ kind: "unavailable" });
						return { kind: "unavailable" };
					},
				);
		} catch {
			close({ kind: "unavailable" });
			completion = Promise.resolve({ kind: "unavailable" });
			resolve({ kind: "unavailable" });
		}
	});
}
