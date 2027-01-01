import { describe, expect, it, vi } from "vitest";
import type { RecoveryLocation } from "../src/shared/recoveryScope.js";
import {
	openHistory,
	openRecovery,
	type RecoveryDependencies,
	type RecoveryLockManager,
} from "../src/shared/recoveryStorage.js";

const origin = "https://aydabd.github.io";
const config: RecoveryLocation = {
	origin,
	productionOrigin: origin,
	mount: "/match-planner",
	sport: "basketball",
	pathname: "/match-planner/basketball/",
};
const preview = {
	...config,
	pathname: `/match-planner/pulls/12/commits/sha-${"a".repeat(40)}/basketball/`,
};

function fakeStorage() {
	const records = new Map<string, string>();
	return {
		records,
		getItem: vi.fn((key: string) => records.get(key) ?? null),
		setItem: vi.fn(
			(key: string, value: string) => void records.set(key, value),
		),
		removeItem: vi.fn((key: string) => void records.delete(key)),
	};
}

function fakeLocks() {
	const held = new Set<string>();
	const request: RecoveryLockManager["request"] = vi.fn(
		async (name, options, callback) => {
			expect(options).toEqual({ mode: "exclusive", ifAvailable: true });
			if (held.has(name)) {
				await callback(null);
				return;
			}
			held.add(name);
			try {
				await callback({ name });
			} finally {
				held.delete(name);
			}
		},
	);
	return { held, request };
}

function fixture() {
	const persistent = fakeStorage();
	const session = fakeStorage();
	const locks = fakeLocks();
	const deps: RecoveryDependencies = {
		persistent: vi.fn(() => persistent),
		session: vi.fn(() => session),
		locks: vi.fn(() => locks),
		maxCharacters: 8,
	};
	return { persistent, session, locks, deps };
}

describe.each([
	{ purpose: "recovery", open: openRecovery },
	{ purpose: "history", open: openHistory },
])("scoped $purpose storage lease", ({ open }) => {
	async function ready(
		deps: RecoveryDependencies,
		location: RecoveryLocation = config,
	) {
		const opened = await open(location, deps);
		if (opened.kind !== "ready") throw new Error(opened.kind);
		return opened;
	}

	it("denies unknown scope without touching storage or locks", async () => {
		const { deps } = fixture();
		expect(await open({ ...config, pathname: "/" }, deps)).toEqual({
			kind: "denied",
		});
		expect(deps.persistent).not.toHaveBeenCalled();
		expect(deps.session).not.toHaveBeenCalled();
		expect(deps.locks).not.toHaveBeenCalled();
	});

	it("holds a production lease until explicitly released", async () => {
		const { deps, persistent, session, locks } = fixture();
		const lease = await ready(deps);
		expect(locks.held).toEqual(new Set([lease.key]));
		expect(deps.persistent).toHaveBeenCalledOnce();
		expect(deps.session).not.toHaveBeenCalled();
		expect(lease.read()).toEqual({ kind: "empty" });
		expect(lease.write("record")).toEqual({ kind: "written" });
		expect(persistent.setItem).toHaveBeenCalledExactlyOnceWith(
			lease.key,
			"record",
		);
		expect(lease.read()).toEqual({ kind: "record", raw: "record" });
		expect(session.records.size).toBe(0);
		expect(await lease.release()).toEqual({ kind: "released" });
		expect(locks.held.size).toBe(0);
		expect(lease.read()).toEqual({ kind: "released" });
		expect(lease.write("new")).toEqual({ kind: "released" });
		expect(lease.remove()).toEqual({ kind: "released" });
		expect(await lease.release()).toEqual({ kind: "released" });
		const reopened = await ready(deps);
		expect(reopened.read()).toEqual({ kind: "record", raw: "record" });
		await reopened.release();
	});

	it("does not touch the production getter for an immutable preview or loopback", async () => {
		const { deps, persistent, session } = fixture();
		const a = await ready(deps, preview);
		const b = await ready(deps, {
			...preview,
			pathname: preview.pathname.replace("/12/", "/13/"),
		});
		const c = await ready(deps, {
			...config,
			origin: "http://localhost:5173",
			pathname: "/",
			development: { origin: "http://localhost:5173", mount: "/" },
		});
		expect(a.key).not.toBe(b.key);
		expect(b.key).not.toBe(c.key);
		expect(a.write("preview")).toEqual({ kind: "written" });
		expect(b.read()).toEqual({ kind: "empty" });
		expect(c.read()).toEqual({ kind: "empty" });
		expect(deps.persistent).not.toHaveBeenCalled();
		expect(persistent.records.size).toBe(0);
		expect(session.records.get(a.key)).toBe("preview");
		await Promise.all([a.release(), b.release(), c.release()]);
	});

	it("does not queue or access storage when the exclusive lock is held", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		expect(await open(config, deps)).toEqual({ kind: "contended" });
		expect(deps.persistent).toHaveBeenCalledOnce();
		expect(persistent.getItem).not.toHaveBeenCalled();
		expect(persistent.setItem).not.toHaveBeenCalled();
		await lease.release();
	});

	it.each([0, -1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
		"rejects invalid raw size bound %s before touching dependencies",
		async (maxCharacters) => {
			const { deps } = fixture();
			expect(await open(config, { ...deps, maxCharacters })).toEqual({
				kind: "unavailable",
			});
			expect(deps.locks).not.toHaveBeenCalled();
			expect(deps.persistent).not.toHaveBeenCalled();
			expect(deps.session).not.toHaveBeenCalled();
		},
	);

	it("returns explicit unavailable for missing or throwing lock getter", async () => {
		const { deps } = fixture();
		for (const locks of [
			() => undefined,
			() => {
				throw new Error("blocked");
			},
		]) {
			expect(await open(config, { ...deps, locks })).toEqual({
				kind: "unavailable",
			});
		}
		expect(deps.persistent).not.toHaveBeenCalled();
		expect(deps.session).not.toHaveBeenCalled();
	});

	it("returns explicit unavailable for synchronous or asynchronous lock failure", async () => {
		const { deps } = fixture();
		for (const request of [
			() => {
				throw new Error("blocked");
			},
			() => Promise.reject(new Error("blocked")),
		]) {
			expect(
				await open(config, { ...deps, locks: () => ({ request }) }),
			).toEqual({ kind: "unavailable" });
		}
		expect(deps.persistent).not.toHaveBeenCalled();
		expect(deps.session).not.toHaveBeenCalled();
	});

	it("invalidates a lease if the native lock request rejects after grant", async () => {
		const { deps, persistent } = fixture();
		let rejectRequest: (reason: Error) => void = () => {};
		const request: RecoveryLockManager["request"] = (
			name,
			_options,
			callback,
		) =>
			new Promise<void>((_resolve, reject) => {
				rejectRequest = reject;
				void callback({ name });
			});
		const lease = await ready({ ...deps, locks: () => ({ request }) });
		lease.write("old");
		rejectRequest(new Error("lock lost"));
		await Promise.resolve();
		expect(lease.read()).toEqual({ kind: "unavailable" });
		expect(lease.write("new")).toEqual({ kind: "unavailable" });
		expect(lease.remove()).toEqual({ kind: "unavailable" });
		expect(await lease.release()).toEqual({ kind: "unavailable" });
		expect(persistent.records.get(lease.key)).toBe("old");
	});
	it("releases the acquired lock when selected storage is absent or throws", async () => {
		const { deps, locks } = fixture();
		for (const session of [
			() => undefined,
			() => {
				throw new Error("blocked");
			},
		]) {
			expect(await open(preview, { ...deps, session })).toEqual({
				kind: "unavailable",
			});
			expect(locks.held.size).toBe(0);
		}
		expect(deps.persistent).not.toHaveBeenCalled();
	});

	it("bounds writes without coercing input or overwriting the old raw record", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		expect(lease.write("12345678")).toEqual({ kind: "written" });
		expect(lease.write("123456789")).toEqual({ kind: "oversized" });
		expect(lease.write("")).toEqual({ kind: "invalid" });
		expect(lease.write({ toString: () => "new" })).toEqual({
			kind: "invalid",
		});
		expect(persistent.setItem).toHaveBeenCalledOnce();
		expect(lease.read()).toEqual({ kind: "record", raw: "12345678" });
		await lease.release();
	});

	it("does not parse or return oversized raw data", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		persistent.records.set(lease.key, "123456789");
		expect(lease.read()).toEqual({ kind: "oversized" });
		expect(persistent.records.get(lease.key)).toBe("123456789");
		await lease.release();
	});

	it("reports quota and other write errors without deleting the previous record", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		lease.write("old");
		persistent.setItem.mockImplementationOnce(() => {
			throw new DOMException("quota", "QuotaExceededError");
		});
		expect(lease.write("new")).toEqual({ kind: "quota" });
		expect(lease.write("old")).toEqual({ kind: "written" });
		persistent.setItem.mockImplementationOnce(() => {
			throw "blocked";
		});
		expect(lease.write("new")).toEqual({ kind: "unavailable" });
		expect(lease.read()).toEqual({ kind: "record", raw: "old" });
		expect(persistent.removeItem).not.toHaveBeenCalled();
		await lease.release();
	});

	it.each(["write", "remove"] as const)(
		"quarantines a %s that changes storage before throwing",
		async (operation) => {
			const { deps, persistent } = fixture();
			const lease = await ready(deps);
			expect(lease.write("old")).toEqual({ kind: "written" });
			persistent.records.set("other", "untouched");
			if (operation === "write") {
				persistent.setItem.mockImplementationOnce((key, raw) => {
					persistent.records.set(key, raw);
					throw new Error("blocked after replacement");
				});
				expect(lease.write("new")).toEqual({ kind: "unavailable" });
			} else {
				persistent.removeItem.mockImplementationOnce((key) => {
					persistent.records.delete(key);
					throw new Error("blocked after deletion");
				});
				expect(lease.remove()).toEqual({ kind: "unavailable" });
			}
			const expected = operation === "write" ? "new" : undefined;
			expect(persistent.records.get(lease.key)).toBe(expected);
			const writes = operation === "write" ? 2 : 1;
			const removals = operation === "remove" ? 1 : 0;
			expect(lease.write("later")).toEqual({ kind: "unavailable" });
			expect(lease.remove()).toEqual({ kind: "unavailable" });
			expect(persistent.setItem).toHaveBeenCalledTimes(writes);
			expect(persistent.removeItem).toHaveBeenCalledTimes(removals);
			expect(persistent.records.get(lease.key)).toBe(expected);
			expect(persistent.records.get("other")).toBe("untouched");
			await lease.release();
			const reopened = await ready(deps);
			expect(reopened.read()).toEqual(
				expected === undefined
					? { kind: "empty" }
					: { kind: "record", raw: expected },
			);
			expect(reopened.write("later")).toEqual({ kind: "written" });
			await reopened.release();
		},
	);

	it.each([false, true])(
		"rejects an ignored write and quarantines mutations until reopen (existing=%s)",
		async (existing) => {
			const { deps, persistent } = fixture();
			const lease = await ready(deps);
			if (existing) expect(lease.write("old")).toEqual({ kind: "written" });
			persistent.records.set("other", "untouched");
			persistent.setItem.mockImplementationOnce(() => {});
			expect(lease.write("new")).toEqual({ kind: "unavailable" });
			expect(lease.read()).toEqual(
				existing ? { kind: "record", raw: "old" } : { kind: "empty" },
			);
			const writes = persistent.setItem.mock.calls.length;
			expect(lease.write("later")).toEqual({ kind: "unavailable" });
			expect(lease.remove()).toEqual({ kind: "unavailable" });
			expect(persistent.setItem).toHaveBeenCalledTimes(writes);
			expect(persistent.removeItem).not.toHaveBeenCalled();
			expect(persistent.records.get("other")).toBe("untouched");
			await lease.release();
			const reopened = await ready(deps);
			expect(reopened.write("new")).toEqual({ kind: "written" });
			expect(reopened.write("new")).toEqual({ kind: "written" });
			await reopened.release();
		},
	);

	it("reports an unconfirmed write without rolling back actual stored bytes", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		expect(lease.write("old")).toEqual({ kind: "written" });
		persistent.getItem.mockImplementationOnce(() => {
			throw new DOMException("read denied", "QuotaExceededError");
		});
		expect(lease.write("new")).toEqual({ kind: "unavailable" });
		expect(persistent.records.get(lease.key)).toBe("new");
		expect(lease.write("later")).toEqual({ kind: "unavailable" });
		expect(persistent.setItem).toHaveBeenCalledTimes(2);
		expect(persistent.removeItem).not.toHaveBeenCalled();
		await lease.release();
		const reopened = await ready(deps);
		expect(reopened.read()).toEqual({ kind: "record", raw: "new" });
		await reopened.release();
	});

	it.each([false, true])(
		"requires empty readback for deletion (native deletion occurred=%s)",
		async (deleted) => {
			const { deps, persistent } = fixture();
			const lease = await ready(deps);
			expect(lease.write("old")).toEqual({ kind: "written" });
			persistent.records.set("other", "untouched");
			if (deleted) {
				persistent.getItem.mockImplementationOnce(() => {
					throw new Error("read denied");
				});
			} else persistent.removeItem.mockImplementationOnce(() => {});
			expect(lease.remove()).toEqual({ kind: "unavailable" });
			expect(persistent.records.get(lease.key)).toBe(
				deleted ? undefined : "old",
			);
			expect(lease.remove()).toEqual({ kind: "unavailable" });
			expect(lease.write("later")).toEqual({ kind: "unavailable" });
			expect(persistent.removeItem).toHaveBeenCalledOnce();
			expect(persistent.setItem).toHaveBeenCalledOnce();
			expect(persistent.records.get("other")).toBe("untouched");
			await lease.release();
			const reopened = await ready(deps);
			expect(reopened.read()).toEqual(
				deleted ? { kind: "empty" } : { kind: "record", raw: "old" },
			);
			expect(reopened.remove()).toEqual({ kind: "deleted" });
			expect(reopened.remove()).toEqual({ kind: "deleted" });
			await reopened.release();
		},
	);

	it("reports failing reads and deletes, and deletes only its scoped key", async () => {
		const { deps, persistent } = fixture();
		const lease = await ready(deps);
		lease.write("old");
		persistent.records.set("other", "untouched");
		persistent.getItem.mockImplementationOnce(() => {
			throw new Error("blocked");
		});
		expect(lease.read()).toEqual({ kind: "unavailable" });
		persistent.removeItem.mockImplementationOnce(() => {
			throw new Error("blocked");
		});
		expect(lease.remove()).toEqual({ kind: "unavailable" });
		expect(lease.read()).toEqual({ kind: "record", raw: "old" });
		expect(lease.remove()).toEqual({ kind: "unavailable" });
		expect(persistent.removeItem).toHaveBeenCalledOnce();
		await lease.release();
		const reopened = await ready(deps);
		expect(reopened.read()).toEqual({ kind: "record", raw: "old" });
		expect(reopened.remove()).toEqual({ kind: "deleted" });
		expect(persistent.removeItem).toHaveBeenLastCalledWith(reopened.key);
		expect(reopened.read()).toEqual({ kind: "empty" });
		expect(persistent.records.get("other")).toBe("untouched");
		await reopened.release();
	});
});

it.each([config, preview])(
	"keeps history and recovery records and leases independent at $pathname",
	async (location) => {
		const { deps, locks } = fixture();
		const recovery = await openRecovery(location, deps);
		const history = await openHistory(location, deps);
		if (recovery.kind !== "ready" || history.kind !== "ready") {
			throw new Error("Independent scopes must both be ready");
		}
		try {
			expect(locks.held).toEqual(new Set([recovery.key, history.key]));
			expect(recovery.key).not.toBe(history.key);
			expect(recovery.write("recover")).toEqual({ kind: "written" });
			expect(history.read()).toEqual({ kind: "empty" });
			expect(history.write("history")).toEqual({ kind: "written" });
			expect(await openHistory(location, deps)).toEqual({ kind: "contended" });
			expect(history.remove()).toEqual({ kind: "deleted" });
			expect(recovery.read()).toEqual({ kind: "record", raw: "recover" });
			expect(await history.release()).toEqual({ kind: "released" });
			expect(locks.held).toEqual(new Set([recovery.key]));
		} finally {
			await Promise.all([history.release(), recovery.release()]);
		}
	},
);
