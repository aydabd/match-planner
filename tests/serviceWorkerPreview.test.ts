import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

it("does not intercept a request to a preview beneath the production scope", () => {
	const listeners = new Map<string, (event: unknown) => void>();
	const source = readFileSync("src/sw/serviceWorker.js", "utf8")
		.replace("__LEGACY_CACHES__", "[]")
		.replace("__PRECACHE_PATHS__", "[]");
	const cacheMatch = vi.fn(() => new Promise(() => {}));
	runInNewContext(source, {
		URL,
		caches: { match: cacheMatch },
		self: {
			registration: { scope: "https://example.test/match-planner/" },
			addEventListener: (name: string, handler: (event: unknown) => void) =>
				listeners.set(name, handler),
		},
	});
	const respondWith = vi.fn();
	listeners.get("fetch")?.({
		request: {
			method: "GET",
			url: "https://example.test/match-planner/pulls/12/commits/sha-test/",
		},
		respondWith,
	});
	expect(respondWith).not.toHaveBeenCalled();
	expect(cacheMatch).not.toHaveBeenCalled();
	listeners.get("fetch")?.({
		request: { method: "GET", url: "https://example.test/match-planner/" },
		respondWith,
	});
	expect(respondWith).toHaveBeenCalledOnce();
	expect(cacheMatch).toHaveBeenCalledOnce();
});
