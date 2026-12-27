import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { clearAllSavedData } from "../src/ui/resetData.js";
import { useMemoryStorage } from "./support/memoryStorage.js";

const scope = "https://example.test/match-planner/";
const current = "matchplanner-v0.28.0";
const other = "matchplanner-basketball-v1.0.0";
const routes = [
	".",
	"index.html",
	"match/",
	"match/index.html",
	"report/",
	"report/index.html",
	"manifest.webmanifest",
];

type Key = string | Request;
const urlOf = (key: Key) => (typeof key === "string" ? key : key.url);

function memoryCache() {
	const entries = new Map<string, Response>();
	return {
		entries,
		match: async (key: Key) => entries.get(urlOf(key))?.clone(),
		put: async (key: Key, value: Response) => {
			entries.set(urlOf(key), value.clone());
		},
		keys: async () => [...entries.keys()].map((key) => new Request(key)),
		delete: async (key: Key) => entries.delete(urlOf(key)),
		addAll: async () => undefined,
	};
}

function worker() {
	const owned = memoryCache();
	const sibling = memoryCache();
	const old = memoryCache();
	const all = new Map([
		[current, owned],
		[other, sibling],
		["fotbollsbyten-v1", old],
	]);
	const handlers = new Map<string, (event: object) => void>();
	const network = vi.fn(
		async (_request: Key, _init?: RequestInit) => new Response("network"),
	);
	const source = readFileSync("src/sports/football/serviceWorker.js", "utf8")
		.replace("__CACHE_NAME__", current)
		.replace("__CACHE_PREFIX__", "matchplanner-v")
		.replace("__LEGACY_CACHES__", JSON.stringify(["fotbollsbyten-v1"]))
		.replace("__PRECACHE_PATHS__", JSON.stringify(routes));
	runInNewContext(source, {
		URL,
		self: {
			registration: { scope },
			addEventListener: (name: string, handler: (event: object) => void) =>
				handlers.set(name, handler),
			clients: { claim: async () => undefined },
		},
		caches: {
			open: async () => owned,
			match: async (key: Key) =>
				(await sibling.match(key)) ?? (await owned.match(key)),
			keys: async () => [...all.keys()],
			delete: async (name: string) => all.delete(name),
		},
		fetch: network,
	});
	return {
		owned,
		sibling,
		all,
		network,
		request: (
			url: string,
			mode: RequestMode = "cors",
			headers: HeadersInit = {},
			cache: RequestCache = "default",
		) => {
			let result: Promise<Response> | undefined;
			handlers.get("fetch")?.({
				request: {
					url,
					mode,
					method: "GET",
					headers: new Headers(headers),
					cache,
				},
				respondWith: (response: Promise<Response>) => {
					result = response;
				},
			});
			return result;
		},
		activate: () => {
			let result: Promise<unknown> | undefined;
			handlers.get("activate")?.({
				waitUntil: (promise: Promise<unknown>) => {
					result = promise;
				},
			});
			return result;
		},
	};
}

describe("football service worker cache boundary", () => {
	it.each([
		["https://example.test/another-app/index.html", {}],
		[`${scope}basketball/index.html`, {}],
		[`${scope}pulls/5/commits/sha-test/index.html`, {}],
		["https://api.example.test/private", { Authorization: "Bearer synthetic" }],
		[`${scope}match/`, { Authorization: "Bearer synthetic" }],
		[`${scope}assets/private.json`, {}],
		[`${scope}assets/private-Abc123_-.webp`, {}],
		[`${scope}assets/header-shot.webp`, {}],
		[`${scope}assets/header-shot-short.webp`, {}],
		[`${scope}assets/header-shot-toolonghash.webp`, {}],
		[`${scope}assets/nested/header-shot-Abc123_-.webp`, {}],
		[
			"https://other.example.test/match-planner/assets/header-shot-Abc123_-.webp",
			{},
		],
		[`${scope}assets/header-shot-Abc123_-.webp?matchId=synthetic`, {}],
		[
			`${scope}assets/header-shot-Abc123_-.webp`,
			{ Authorization: "Bearer synthetic" },
		],
		[`${scope}assets/header-shot-Abc123_-.webp`, { Range: "bytes=0-8" }],
		[`${scope}assets/%2f..%2fother-HASH.js`, {}],
		[`${scope}report/?matchId=synthetic`, {}],
		[`${scope}assets/page-HASH.js`, { Range: "bytes=0-8" }],
	] as const)(
		"does not intercept unowned or authenticated request %s",
		(url, headers) => {
			const sw = worker();
			expect(sw.request(url, "cors", headers)).toBeUndefined();
			expect(sw.owned.entries.size).toBe(0);
		},
	);

	it("reads from the active cache only, never another sport's cache", async () => {
		const sw = worker();
		const url = `${scope}assets/page-HASH.js`;
		await sw.sibling.put(url, new Response("sibling"));
		const result = await sw.request(url);
		expect(await result?.text()).toBe("network");
		expect(await (await sw.owned.match(url))?.text()).toBe("network");
	});

	it("serves the hashed public header image offline after a controlled online request", async () => {
		const sw = worker();
		const url = `${scope}assets/header-shot-Abc123_-.webp`;
		sw.network.mockResolvedValueOnce(
			new Response("public header photo", {
				headers: { "Content-Type": "image/webp" },
			}),
		);
		expect(await (await sw.request(url))?.text()).toBe("public header photo");
		expect(await (await sw.owned.match(url))?.text()).toBe(
			"public header photo",
		);
		sw.network.mockRejectedValueOnce(new Error("offline"));
		expect(await (await sw.request(url))?.text()).toBe("public header photo");
		expect(sw.network).toHaveBeenCalledOnce();
	});

	it("does not intercept a no-store header request", () => {
		const sw = worker();
		const url = `${scope}assets/header-shot-Abc123_-.webp`;
		expect(sw.request(url, "cors", {}, "no-store")).toBeUndefined();
		expect(sw.owned.entries.size).toBe(0);
	});

	it.each(["page-HASH.js", "header-shot-Abc123_-.webp"])(
		"does not cache a response marked private or no-store for %s",
		async (assetName) => {
			const sw = worker();
			const url = `${scope}assets/${assetName}`;
			sw.network.mockResolvedValueOnce(
				new Response("private synthetic", {
					headers: { "Cache-Control": "private, no-store" },
				}),
			);
			const result = await sw.request(url);
			expect(await result?.text()).toBe("private synthetic");
			expect(sw.owned.entries.size).toBe(0);
		},
	);

	it("serves query-based navigation from the canonical static page without storing the query", async () => {
		const sw = worker();
		await sw.owned.put(`${scope}report/`, new Response("report shell"));
		const result = await sw.request(
			`${scope}report/?matchId=synthetic`,
			"navigate",
		);
		expect(await result?.text()).toBe("report shell");
		expect(sw.owned.entries.has(`${scope}report/?matchId=synthetic`)).toBe(
			false,
		);
	});

	it("fetches the query-free public shell on a navigation cache miss", async () => {
		const sw = worker();
		const result = await sw.request(
			`${scope}report/?matchId=synthetic`,
			"navigate",
		);
		expect(await result?.text()).toBe("network");
		expect(sw.network).toHaveBeenCalledWith(`${scope}report/`, {
			cache: "no-store",
			credentials: "omit",
		});
	});

	it("does not serve a private response left at an owned static key by an older worker", async () => {
		const sw = worker();
		const url = `${scope}assets/page-HASH.js`;
		await sw.owned.put(
			url,
			new Response("synthetic private", {
				headers: { "Cache-Control": "private" },
			}),
		);
		const result = await sw.request(url);
		expect(await result?.text()).toBe("network");
		expect(await (await sw.owned.match(url))?.text()).toBe("network");
	});

	it("purges unowned current-cache entries at activation without touching the sibling cache", async () => {
		const sw = worker();
		await sw.owned.put(`${scope}match/`, new Response("local"));
		await sw.owned.put(
			`${scope}assets/header-shot-Abc123_-.webp`,
			new Response("public header photo"),
		);
		await sw.owned.put(
			`${scope}assets/private-Abc123_-.webp`,
			new Response("unowned image"),
		);
		await sw.owned.put(
			`${scope}assets/old-HASH.js`,
			new Response("synthetic private", {
				headers: { "Cache-Control": "private, no-store" },
			}),
		);
		await sw.owned.put(
			`${scope}assets/redirect-HASH.js`,
			Response.redirect(`${scope}match/`),
		);
		await sw.owned.put(
			"https://api.example.test/private",
			new Response("synthetic"),
		);
		await sw.owned.put(
			`${scope}report/?matchId=synthetic`,
			new Response("obsolete query"),
		);
		await sw.sibling.put(`${scope}basketball/index.html`, new Response("keep"));
		await sw.activate();
		expect([...sw.owned.entries.keys()]).toEqual([
			`${scope}match/`,
			`${scope}assets/header-shot-Abc123_-.webp`,
		]);
		expect(sw.all.has("fotbollsbyten-v1")).toBe(false);
		expect(
			await (await sw.sibling.match(`${scope}basketball/index.html`))?.text(),
		).toBe("keep");
	});
});

describe("football reset boundary", () => {
	useMemoryStorage();
	it("unregisters only its exact worker scope, not nested or sibling scopes", async () => {
		const own = vi.fn(async () => true);
		const nested = vi.fn(async () => true);
		const sibling = vi.fn(async () => true);
		vi.stubGlobal("navigator", {
			serviceWorker: {
				getRegistrations: async () => [
					{ scope, unregister: own },
					{ scope: `${scope}basketball/`, unregister: nested },
					{ scope: "https://example.test/other/", unregister: sibling },
				],
			},
		});
		await clearAllSavedData(new URL(scope));
		expect(own).toHaveBeenCalledOnce();
		expect(nested).not.toHaveBeenCalled();
		expect(sibling).not.toHaveBeenCalled();
	});
});
