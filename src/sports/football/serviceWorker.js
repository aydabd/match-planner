// Minimal cache-first service worker. Vite injects this football build's cache
// name, legacy cache ownership and static page inventory.
const CACHE_NAME = "__CACHE_NAME__";
const CACHE_PREFIX = "__CACHE_PREFIX__";
const LEGACY_CACHES = __LEGACY_CACHES__;
const PRECACHE_PATHS = __PRECACHE_PATHS__;
const isOwnCache = (name) =>
	(name.startsWith(CACHE_PREFIX) && name.length > CACHE_PREFIX.length) ||
	LEGACY_CACHES.includes(name);

const scope = new URL(self.registration.scope);
const pages = new Set(
	PRECACHE_PATHS.map((path) => new URL(path, scope).pathname),
);
const assets = new URL("assets/", scope).pathname;
// Vite emits content-hashed JS/CSS and the single editorial photo.
// Limit WebP caching to the top-level, eight-character hashed photo name.
const assetName =
	/^(?:(?:[\w-]+\/)*[\w-]+-[\w-]+\.(?:js|css)|header-shot-[\w-]{8}\.webp)$/;
const icons = new Set(
	["icon-192.svg", "icon-512.svg"].map((path) => new URL(path, scope).pathname),
);

// A scope's controlled pages can initiate requests anywhere, including Drive
// and nested sport apps. Only public, owned static resources enter this cache.
function cacheKey(request) {
	if (
		request.method !== "GET" ||
		request.headers.has("Authorization") ||
		request.headers.has("Range") ||
		request.cache === "no-store"
	)
		return null;
	const url = new URL(request.url);
	if (url.origin !== scope.origin) return null;
	if (pages.has(url.pathname)) {
		if (url.search && request.mode !== "navigate") return null;
		// The same static HTML shell renders query-selected reports locally.
		// Do not retain match identifiers in cache URLs.
		url.search = "";
	} else if (
		url.search ||
		(!icons.has(url.pathname) &&
			!(
				url.pathname.startsWith(assets) &&
				assetName.test(url.pathname.slice(assets.length))
			))
	) {
		return null;
	}
	return url.href;
}

function isCacheableResponse(response, key) {
	return (
		response?.status === 200 &&
		!response.redirected &&
		(!response.url || response.url === key) &&
		!/\b(?:no-store|private)\b/i.test(
			response.headers.get("Cache-Control") ?? "",
		)
	);
}

self.addEventListener("install", (event) => {
	self.skipWaiting();
	event.waitUntil(
		caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_PATHS)),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const names = await caches.keys();
			await Promise.all(
				names
					.filter((name) => name !== CACHE_NAME && isOwnCache(name))
					.map((name) => caches.delete(name)),
			);
			// Clean any records made by an earlier worker using the same build version.
			const cache = await caches.open(CACHE_NAME);
			const requests = await cache.keys();
			await Promise.all(
				requests.map(async (request) => {
					if (
						cacheKey(request) !== request.url ||
						!isCacheableResponse(await cache.match(request), request.url)
					) {
						await cache.delete(request);
					}
				}),
			);
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const key = cacheKey(event.request);
	if (key === null) return;
	event.respondWith(
		(async () => {
			let cache;
			try {
				cache = await caches.open(CACHE_NAME);
				const cached = await cache.match(key);
				if (isCacheableResponse(cached, key)) return cached;
				if (cached) await cache.delete(key);
			} catch {
				// The app remains usable online if browser storage is unavailable.
			}
			// Static HTML never needs the query on the network. Fetch the canonical
			// public shell so the stored response URL also contains no identifiers.
			const response =
				key === event.request.url
					? await fetch(event.request)
					: await fetch(key, { cache: "no-store", credentials: "omit" });
			if (cache && isCacheableResponse(response, key)) {
				try {
					await cache.put(key, response.clone());
				} catch {
					/* online fallback */
				}
			}
			return response;
		})(),
	);
});
