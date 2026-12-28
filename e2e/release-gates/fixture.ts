import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	createSportArtifactManifest,
	reservedRoot,
	type SportArtifactManifest,
} from "../../scripts/sport-artifact.ts";
import { verifySportArtifactFile } from "../../scripts/sport-verify-artifact.ts";
import { compareVersions, stableVersion } from "../../scripts/versions.ts";

const LEGACY_VERSION = "0.28.0";
const LEGACY_COMMIT = "24014236a6dbff68d1067f2bee66591a9b686bb6";
const LEGACY_SHA =
	"ebecfc6ab416f1484835022621875dda67641a4de8bc110441d93a4bced095cd";
const BASE = "/match-planner/";
const hash = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");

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
		compareVersions(version, LEGACY_VERSION) <= 0
	)
		throw new Error("Expected higher stable candidate version");
	return { archive, root, manifest, version, commit, mode };
}

/** Exact historical raw bytes, never a rebuild or retrospective release sidecar. */
export function readLegacyArchive(path: string) {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.size !== 105702)
		throw new Error("Invalid legacy archive");
	const bytes = readFileSync(path);
	if (bytes.length !== 105702 || hash(bytes) !== LEGACY_SHA)
		throw new Error("Invalid legacy archive digest");
	return bytes;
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

/** Match the dormant release bundle's root ownership boundary. Include empty directories. */
export function assertCandidateRootPaths(paths: readonly string[]) {
	for (const path of paths) {
		const segments = path.split(/[/\\]/);
		if (
			reservedRoot(segments[0]?.toLowerCase() ?? "") ||
			(segments.at(-1)?.toLowerCase() === "sw.js" && path !== "sw.js")
		)
			throw new Error("Unexpected candidate root mount or worker");
	}
}

function snapshot(root: string, manifest: SportArtifactManifest) {
	return new Map(
		manifest.files.map(({ path, bytes, sha256 }) => {
			const content = readFileSync(join(root, path));
			if (content.length !== bytes || hash(content) !== sha256)
				throw new Error("Fixture bytes changed after verification");
			return [path, content];
		}),
	);
}

/** Copy verified files into memory; the server does not read arbitrary paths. */
export function prepareMigration(env: Record<string, string | undefined>) {
	const input = migrationInputs(env);
	const bytes = readLegacyArchive(input.archive);
	const temp = mkdtempSync(join(tmpdir(), "legacy-migration-"));
	try {
		const archive = join(temp, "legacy.zip");
		const oldRoot = join(temp, "old");
		writeFileSync(archive, bytes, { flag: "wx" });
		const extraction = spawnSync(
			"python3",
			[
				"-c",
				"import importlib.util,sys,pathlib; sys.dont_write_bytecode=True; s=importlib.util.spec_from_file_location('stage',sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.extract(pathlib.Path(sys.argv[2]),pathlib.Path(sys.argv[3]),preview=False)",
				resolve("scripts/stage-preview.py"),
				archive,
				oldRoot,
			],
			{ timeout: 30_000 },
		);
		if (extraction.status !== 0)
			throw new Error("Legacy archive extraction failed");
		// Retrospective inventory only; historical archive SHA is the trust anchor.
		const oldManifest = createSportArtifactManifest(oldRoot, {
			sport: "football",
			version: LEGACY_VERSION,
			commit: LEGACY_COMMIT,
			basePath: BASE,
		});
		if (oldManifest.files.length !== 36)
			throw new Error("Wrong legacy inventory");
		const candidateManifest = verifySportArtifactFile(
			input.root,
			input.manifest,
			{
				sport: "football",
				version: input.version,
				commit: input.commit,
				basePath: BASE,
			},
		);
		assertCandidateRootPaths(
			readdirSync(input.root, { recursive: true, encoding: "utf8" }),
		);
		const old = snapshot(oldRoot, oldManifest);
		const candidate = snapshot(input.root, candidateManifest);
		assertLegacyManifestScope(old.get("manifest.webmanifest"));
		assertLegacyManifestScope(candidate.get("manifest.webmanifest"));
		return { ...input, old, candidate };
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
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
