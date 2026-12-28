import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { BrowserContext } from "@playwright/test";

export async function canonicalHandballFixture(
	context: BrowserContext,
	exactPreview?: string,
) {
	const origin = "https://aydabd.github.io";
	const production = "/match-planner/handball/";
	const previewA =
		exactPreview ??
		"/match-planner/pulls/2147483647/commits/sha-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/handball/";
	const previewB =
		"/match-planner/pulls/2147483647/commits/sha-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/handball/";
	// Route these synthetic URLs only to the actual verified local Vite build.
	// Every other HTTP request is aborted; this test never contacts production.
	const directory = resolve("dist-handball");
	const files = new Map<string, { body: Buffer; contentType: string }>();
	files.set("index.html", {
		body: await readFile(resolve(directory, "index.html")),
		contentType: "text/html; charset=utf-8",
	});
	for (const asset of await readdir(resolve(directory, "assets"))) {
		const contentType = asset.endsWith(".js")
			? "text/javascript"
			: asset.endsWith(".css")
				? "text/css"
				: /^header-shot-[A-Za-z0-9_-]{8}\.webp$/.test(asset)
					? "image/webp"
					: undefined;
		if (!contentType)
			throw new Error(`Unexpected type of handball build asset: ${asset}`);
		files.set(`assets/${asset}`, {
			body: await readFile(resolve(directory, "assets", asset)),
			contentType,
		});
	}
	await context.route("**/*", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const mount = [production, previewA, previewB].find((value) =>
			url.pathname.startsWith(value),
		);
		const relativePath = mount ? url.pathname.slice(mount.length) : undefined;
		const file =
			relativePath === undefined
				? undefined
				: files.get(relativePath === "" ? "index.html" : relativePath);
		if (
			request.method() !== "GET" ||
			url.origin !== origin ||
			url.search ||
			url.hash ||
			!file
		) {
			await route.abort();
			return;
		}
		await route.fulfill({ status: 200, ...file });
	});
	return { origin, production, previewA, previewB };
}
