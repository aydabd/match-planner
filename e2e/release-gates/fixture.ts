import { createServer } from "node:http";
import {
	LEGACY_IDENTITY,
	readLegacyArchiveInventory,
	snapshotArtifactFiles,
} from "../../scripts/legacy-release.ts";
import { verifySportArtifactFile } from "../../scripts/sport-verify-artifact.ts";
import { compareVersions, stableVersion } from "../../scripts/versions.ts";

const BASE = LEGACY_IDENTITY.basePath;

export function migrationInputs(env: Record<string, string | undefined>) {
	const {
		MP_LEGACY_ZIP: archive,
		MP_CANDIDATE_ROOT: root,
		MP_CANDIDATE_MANIFEST: manifest,
		MP_CANDIDATE_VERSION: version,
		MP_CANDIDATE_COMMIT: commit,
		MP_MIGRATION_MODE: mode,
	} = env;
	if (
		!archive ||
		!root ||
		!manifest ||
		!version ||
		!commit ||
		(mode !== "rehearsal" && mode !== "release")
	)
		throw new Error("Expected explicit migration inputs");
	if (
		!stableVersion(version) ||
		version.includes("+") ||
		compareVersions(version, LEGACY_IDENTITY.version) <= 0
	)
		throw new Error("Expected higher stable candidate version");
	return { archive, root, manifest, version, commit, mode };
}

/** Preserve the installed legacy root until a separate cutover is approved. */
export function assertLegacyManifestScope(content: Buffer | undefined) {
	if (!content) throw new Error("Missing legacy manifest scope");
	const manifest = JSON.parse(content.toString("utf8"));
	if (
		manifest?.start_url !== "./" ||
		manifest.scope !== "./" ||
		manifest.display !== "standalone" ||
		manifest.id !== undefined
	)
		throw new Error("Unexpected legacy manifest scope");
}

/** Copy verified files into memory; the server does not read arbitrary paths. */
export function prepareMigration(env: Record<string, string | undefined>) {
	const input = migrationInputs(env);
	const { files: old } = readLegacyArchiveInventory(input.archive);
	const candidateManifest = verifySportArtifactFile(
		input.root,
		input.manifest,
		{
			sport: "football",
			version: input.version,
			commit: input.commit,
			basePath: LEGACY_IDENTITY.basePath,
		},
	);
	const candidate = snapshotArtifactFiles(input.root, candidateManifest);
	assertLegacyManifestScope(old.get("manifest.webmanifest"));
	assertLegacyManifestScope(candidate.get("manifest.webmanifest"));
	return { ...input, old, candidate };
}

const MIME: Record<string, string> = {
	html: "text/html; charset=utf-8",
	js: "application/javascript",
	css: "text/css",
	svg: "image/svg+xml",
	webp: "image/webp",
	webmanifest: "application/manifest+json",
};

export async function migrationServer(
	old: ReadonlyMap<string, Buffer>,
	candidate: ReadonlyMap<string, Buffer>,
) {
	let upgraded = false;
	const server = createServer((request, response) => {
		// Absolute-form proxy requests are never forwarded, and the server has no CONNECT handler.
		if (!request.url?.startsWith("/") || request.url.startsWith("//")) {
			response.writeHead(403).end();
			return;
		}
		const pathname = new URL(request.url, "http://127.0.0.1").pathname;
		const rel = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : "";
		if (request.method !== "GET" || !pathname.startsWith(BASE)) {
			response.writeHead(404).end();
			return;
		}
		// Sibling route sentinels deliberately have cacheable responses; a worker
		// that still caches arbitrary requests is caught, even though no real sibling is mounted.
		if (
			upgraded &&
			["directory/", "basketball/", "handball/", "pulls/1/"].includes(rel)
		) {
			response
				.writeHead(200, { "Content-Type": "text/plain" })
				.end(`${rel.slice(0, -1)}-sentinel`);
			return;
		}
		const path = !rel || rel.endsWith("/") ? `${rel}index.html` : rel;
		const body = (upgraded ? candidate : old).get(path);
		if (!body) {
			response.writeHead(404).end();
			return;
		}
		response
			.writeHead(200, {
				"Content-Type":
					MIME[path.split(".").at(-1) ?? ""] ?? "application/octet-stream",
				...(path === "sw.js" ? { "Cache-Control": "no-cache" } : {}),
			})
			.end(body);
	});
	await new Promise<void>((ok, fail) => {
		server.once("error", fail);
		server.listen(0, "127.0.0.1", ok);
	});
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("Missing loopback server address");
	return {
		url: `http://127.0.0.1:${address.port}${BASE}`,
		upgrade() {
			upgraded = true;
		},
		close: () =>
			new Promise<void>((ok, fail) => {
				server.close((error) => (error ? fail(error) : ok()));
			}),
	};
}
