import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	lstatSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createSportArtifactManifest,
	type SportArtifactManifest,
} from "./sport-artifact.ts";

export const LEGACY_IDENTITY = {
	sport: "football",
	version: "0.28.0",
	commit: "24014236a6dbff68d1067f2bee66591a9b686bb6",
	basePath: "/match-planner/",
} as const;
const LEGACY_SHA =
	"ebecfc6ab416f1484835022621875dda67641a4de8bc110441d93a4bced095cd";
const LEGACY_BYTES = 105702;
const hash = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");

/** Exact historical raw bytes, never a rebuild or retrospective release sidecar. */
export function readLegacyArchive(path: string) {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.size !== LEGACY_BYTES)
		throw new Error("Invalid legacy archive");
	const bytes = readFileSync(path);
	if (bytes.length !== LEGACY_BYTES || hash(bytes) !== LEGACY_SHA)
		throw new Error("Invalid legacy archive digest");
	return bytes;
}

export function snapshotArtifactFiles(
	root: string,
	manifest: SportArtifactManifest,
) {
	return new Map(
		manifest.files.map(({ path, bytes, sha256 }) => {
			const content = readFileSync(join(root, path));
			if (content.length !== bytes || hash(content) !== sha256)
				throw new Error("Fixture bytes changed after verification");
			return [path, content];
		}),
	);
}

/** Historical inventory only; the raw pinned archive is the trust anchor. */
export function readLegacyArchiveInventory(path: string) {
	const bytes = readLegacyArchive(path);
	const temp = mkdtempSync(join(tmpdir(), "legacy-release-"));
	try {
		const archive = join(temp, "legacy.zip"),
			root = join(temp, "old");
		writeFileSync(archive, bytes, { flag: "wx" });
		const extraction = spawnSync(
			"python3",
			[
				"-I",
				"-c",
				"import importlib.util,sys,pathlib; sys.dont_write_bytecode=True; s=importlib.util.spec_from_file_location('stage',sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.extract(pathlib.Path(sys.argv[2]),pathlib.Path(sys.argv[3]),preview=False)",
				fileURLToPath(new URL("./stage-preview.py", import.meta.url)),
				archive,
				root,
			],
			{ timeout: 30_000 },
		);
		if (extraction.status !== 0)
			throw new Error("Legacy archive extraction failed");
		const manifest = createSportArtifactManifest(root, LEGACY_IDENTITY);
		if (manifest.files.length !== 36) throw new Error("Wrong legacy inventory");
		return { manifest, files: snapshotArtifactFiles(root, manifest) };
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
}
