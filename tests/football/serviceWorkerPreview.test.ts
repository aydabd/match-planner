import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

it("owns the worker source in the football vertical", () => {
	expect(existsSync("src/sports/football/serviceWorker.js")).toBe(true);
	expect(existsSync("src/sw/serviceWorker.js")).toBe(false);
});

it("does not intercept a request to a preview beneath the production scope", async () => {
	const listeners = new Map<string, (event: unknown) => void>();
	const source = readFileSync("src/sports/football/serviceWorker.js", "utf8")
		.replace("__CACHE_NAME__", "matchplanner-v1.0.0")
		.replace("__LEGACY_CACHES__", "[]")
		.replace("__PRECACHE_PATHS__", '[".","index.html"]');
	const cacheMatch = vi.fn(async () => new Response("production"));
	const open = vi.fn(async () => ({ match: cacheMatch }));
	runInNewContext(source, {
		URL,
		caches: { open },
		self: {
			registration: { scope: "https://example.test/match-planner/" },
			addEventListener: (name: string, handler: (event: unknown) => void) =>
				listeners.set(name, handler),
		},
	});
	const respondWith = vi.fn<(response: Promise<Response>) => void>();
	listeners.get("fetch")?.({
		request: new Request(
			"https://example.test/match-planner/pulls/12/commits/sha-test/",
		),
		respondWith,
	});
	expect(respondWith).not.toHaveBeenCalled();
	expect(open).not.toHaveBeenCalled();
	expect(cacheMatch).not.toHaveBeenCalled();
	listeners.get("fetch")?.({
		request: new Request("https://example.test/match-planner/"),
		respondWith,
	});
	expect(respondWith).toHaveBeenCalledOnce();
	expect(await (await respondWith.mock.calls[0]?.[0])?.text()).toBe(
		"production",
	);
	expect(open).toHaveBeenCalledWith("matchplanner-v1.0.0");
	expect(cacheMatch).toHaveBeenCalledWith(
		"https://example.test/match-planner/",
	);
});
