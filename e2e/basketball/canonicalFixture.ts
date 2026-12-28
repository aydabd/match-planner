import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type BrowserContext, expect } from "@playwright/test";

export async function canonicalBasketballFixture(
	context: BrowserContext,
	selectedPreview?: string,
) {
	const origin = "https://aydabd.github.io";
	const production = "/match-planner/basketball/";
	const preview =
		selectedPreview ??
		`/match-planner/pulls/42/commits/sha-${"a".repeat(40)}/basketball/`;
	const otherPreview = `/match-planner/pulls/42/commits/sha-${"b".repeat(40)}/basketball/`;
	const headerAsset = readFileSync("dist-basketball/index.html", "utf8").match(
		/<img class="basketball-header-shot" src="\.\/(assets\/header-shot-[A-Za-z0-9_-]+\.webp)"/,
	)?.[1];
	if (!headerAsset) throw new Error("Missing built basketball header asset");
	expect(readFileSync(resolve("dist-basketball", headerAsset))).toEqual(
		readFileSync("src/sports/basketball/header-shot.webp"),
	);
	// Serve exact already-built assets on the canonical origin. Every other request is aborted.
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		const mount = [production, preview, otherPreview].find((path) =>
			url.pathname.startsWith(path),
		);
		if (url.origin !== origin || !mount) {
			await route.abort();
			return;
		}
		const asset = url.pathname.slice(mount.length);
		if (asset === "") {
			await route.fulfill({
				path: resolve("dist-basketball/index.html"),
				contentType: "text/html",
			});
			return;
		}
		if (asset === headerAsset) {
			await route.fulfill({
				path: resolve("dist-basketball", headerAsset),
				contentType: "image/webp",
			});
			return;
		}
		if (!/^assets\/index-[A-Za-z0-9_-]+\.(js|css)$/.test(asset)) {
			await route.abort();
			return;
		}
		await route.fulfill({
			path: resolve("dist-basketball", asset),
			contentType: asset.endsWith(".css") ? "text/css" : "text/javascript",
		});
	});
	return { origin, production, preview, otherPreview };
}
