import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
	type BrowserRecoveryConfig,
	type BrowserRecoveryContext,
	openBrowserHistory,
	openBrowserRecovery,
} from "../src/shared/browserRecovery.js";
import type { RecoveryLockManager } from "../src/shared/recoveryStorage.js";

const origin = "https://example.test";
const config: BrowserRecoveryConfig = {
	productionOrigin: origin,
	mount: "/planner",
	sport: "example",
	development: { origin: "http://localhost:5173", mount: "/" },
	maxCharacters: 8,
};
const productionPath = "/planner/example/";
const previewPath = `/planner/pulls/12/commits/sha-${"a".repeat(40)}/example/`;

function store() {
	const records = new Map<string, string>();
	return {
		getItem: vi.fn((key: string) => records.get(key) ?? null),
		setItem: vi.fn(
			(key: string, value: string) => void records.set(key, value),
		),
		removeItem: vi.fn((key: string) => void records.delete(key)),
	};
}

function browser(url: string, contended = false) {
	const persistent = store();
	const session = store();
	const request: RecoveryLockManager["request"] = vi.fn(
		async (name, _options, callback) => {
			await callback(contended ? null : { name });
		},
	);
	const local = vi.fn(() => persistent);
	const temporary = vi.fn(() => session);
	const locks = vi.fn(() => ({ request }));
	const context: BrowserRecoveryContext = {
		location: new URL(url),
		get localStorage() {
			return local();
		},
		get sessionStorage() {
			return temporary();
		},
		navigator: {
			get locks() {
				return locks();
			},
		},
	};
	return { context, local, temporary, locks, request, persistent, session };
}

describe.each([
	{ purpose: "recovery", open: openBrowserRecovery },
	{ purpose: "history", open: openBrowserHistory },
])("browser $purpose bridge", ({ purpose, open }) => {
	it("accepts a native Window without a cast", () => {
		expectTypeOf<Window>().toExtend<BrowserRecoveryContext>();
	});

	it.each([`https://unknown.test${productionPath}`, `${origin}/unknown/`])(
		"denies actual location %s before touching browser storage or locks",
		async (url) => {
			const { context, local, temporary, locks } = browser(url);
			expect(await open(config, context)).toEqual({
				kind: "denied",
			});
			expect(local).not.toHaveBeenCalled();
			expect(temporary).not.toHaveBeenCalled();
			expect(locks).not.toHaveBeenCalled();
		},
	);

	it("opens the actual production directory with persistent storage only", async () => {
		const { context, local, temporary, locks, request, persistent } = browser(
			origin + productionPath,
		);
		const result = await open(config, context);
		expect(result.kind).toBe("ready");
		if (result.kind !== "ready") throw new Error(result.kind);
		try {
			expect(result.key).toBe(
				`matchplanner:${purpose}:v1:${origin}:/planner:example:production`,
			);
			expect(locks).toHaveBeenCalledOnce();
			expect(local).toHaveBeenCalledOnce();
			expect(temporary).not.toHaveBeenCalled();
			expect(request).toHaveBeenCalledExactlyOnceWith(
				result.key,
				{ mode: "exclusive", ifAvailable: true },
				expect.any(Function),
			);
			expect(result.write("record")).toEqual({ kind: "written" });
			expect(result.write("123456789")).toEqual({ kind: "oversized" });
			expect(persistent.setItem).toHaveBeenCalledExactlyOnceWith(
				result.key,
				"record",
			);
		} finally {
			await result.release();
		}
	});

	it.each([origin + previewPath, "http://localhost:5173/"])(
		"uses session storage only at %s",
		async (url) => {
			const { context, local, temporary, session } = browser(url);
			const result = await open(config, context);
			expect(result.kind).toBe("ready");
			if (result.kind !== "ready") throw new Error(result.kind);
			try {
				expect(local).not.toHaveBeenCalled();
				expect(temporary).toHaveBeenCalledOnce();
				expect(result.write("record")).toEqual({ kind: "written" });
				expect(session.setItem).toHaveBeenCalledExactlyOnceWith(
					result.key,
					"record",
				);
			} finally {
				await result.release();
			}
		},
	);

	it("does not read either storage getter when the lock is contended", async () => {
		const { context, local, temporary, request } = browser(
			origin + productionPath,
			true,
		);
		expect(await open(config, context)).toEqual({
			kind: "contended",
		});
		expect(request).toHaveBeenCalledOnce();
		expect(local).not.toHaveBeenCalled();
		expect(temporary).not.toHaveBeenCalled();
	});
});
