import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "vite";
import { describe, expect, it, vi } from "vitest";
import {
	cacheName,
	clearAppData,
	isOwnCache,
	readItem,
	removeItem,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../src/sports/football/appStorage.js";
import {
	BrokenStorage,
	MemoryStorage,
	useMemoryStorage,
} from "./support/memoryStorage.js";

const TEAM_SCOPED_KEYS = [
	STORAGE_KEYS.draft,
	STORAGE_KEYS.session,
	STORAGE_KEYS.matchSetup,
	STORAGE_KEYS.reports,
	STORAGE_KEYS.matches,
	STORAGE_KEYS.playerNotes,
	STORAGE_KEYS.driveFolderId,
	STORAGE_KEYS.driveFolderName,
];

describe("appStorage", () => {
	const { storage } = useMemoryStorage();

	it("keeps an explicit inventory of football storage keys", () => {
		expect(STORAGE_KEYS).toEqual({
			draft: "matchplanner:draft:v1",
			session: "matchplanner:session:v1",
			matchSetup: "matchplanner:matchSetup:v1",
			matchStartIntent: "matchplanner:matchStartIntent:v1",
			coachName: "matchplanner:coach:v1",
			reports: "matchplanner:reports:v1",
			matches: "matchplanner:matches:v1",
			playerNotes: "matchplanner:playerNotes:v1",
			driveFolderId: "matchplanner:driveFolderId:v1",
			driveFolderName: "matchplanner:driveFolderName:v1",
			teams: "matchplanner:teams:v1",
			deviceId: "matchplanner:deviceId:v1",
		});
	});

	it("reads back what it wrote", () => {
		writeItem(STORAGE_KEYS.draft, "hello");
		expect(readItem(STORAGE_KEYS.draft)).toBe("hello");
		removeItem(STORAGE_KEYS.draft);
		expect(readItem(STORAGE_KEYS.draft)).toBeNull();
	});

	it("scopes a key to a team by suffixing it with the team id", () => {
		expect(teamScoped(STORAGE_KEYS.matches, "t1")).toBe(
			"matchplanner:matches:v1:t1",
		);
	});

	it("clears every team's scoped data, the coach name and the teams list, and nothing else", () => {
		writeItem(STORAGE_KEYS.coachName, "x");
		for (const teamId of ["t1", "t2"]) {
			for (const key of TEAM_SCOPED_KEYS) {
				writeItem(teamScoped(key, teamId), "x");
			}
		}
		writeItem(STORAGE_KEYS.teams, "x");
		writeItem(STORAGE_KEYS.deviceId, "x");
		for (const key of [
			"another-app",
			"matchplanner:basketball:matches:v1:t1",
			"matchplanner:handball:matches:v1:t1",
		])
			storage().setItem(key, "keep me");

		clearAppData(["t1", "t2"]);

		expect(readItem(STORAGE_KEYS.coachName)).toBeNull();
		expect(readItem(STORAGE_KEYS.teams)).toBeNull();
		expect(readItem(STORAGE_KEYS.deviceId)).toBeNull();
		for (const teamId of ["t1", "t2"]) {
			for (const key of TEAM_SCOPED_KEYS) {
				expect(readItem(teamScoped(key, teamId))).toBeNull();
			}
		}
		for (const key of [
			"another-app",
			"matchplanner:basketball:matches:v1:t1",
			"matchplanner:handball:matches:v1:t1",
		])
			expect(storage().getItem(key)).toBe("keep me");
	});

	it("leaves a team's data alone when it is not in the given team ids", () => {
		writeItem(teamScoped(STORAGE_KEYS.matches, "t1"), "keep me");
		clearAppData(["t2"]);
		expect(readItem(teamScoped(STORAGE_KEYS.matches, "t1"))).toBe("keep me");
	});

	it("isolates preview data by immutable path and never touches production storage", () => {
		const preview = new MemoryStorage();
		vi.stubGlobal("sessionStorage", preview);
		vi.stubEnv("VITE_MATCHPLANNER_PREVIEW", "1");
		vi.stubEnv("BASE_URL", "/match-planner/pulls/12/commits/abc/");
		const key = teamScoped(STORAGE_KEYS.matches, "t1");
		const own = `preview:/match-planner/pulls/12/commits/abc/:${key}`;
		const sibling = `preview:/match-planner/pulls/12/commits/def/:${key}`;
		storage().setItem(key, "production");
		preview.setItem(sibling, "other preview");
		try {
			expect(readItem(key)).toBeNull();
			writeItem(key, "current preview");
			expect(preview.getItem(own)).toBe("current preview");
			expect(readItem(key)).toBe("current preview");
			clearAppData(["t1"]);
			expect(preview.getItem(own)).toBeNull();
			expect(preview.getItem(sibling)).toBe("other preview");
			expect(storage().getItem(key)).toBe("production");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("keeps working when the browser blocks storage", () => {
		vi.stubGlobal("localStorage", new BrokenStorage());
		expect(readItem(STORAGE_KEYS.draft)).toBeNull();
		expect(() => writeItem(STORAGE_KEYS.draft, "x")).not.toThrow();
		expect(() => removeItem(STORAGE_KEYS.draft)).not.toThrow();
		expect(() => clearAppData(["t1"])).not.toThrow();
	});
});

/** Static direct-name guard, not a runtime sandbox. The parser distinguishes
 * an actual storage identifier or exact string property from a module path. */
function directlyNamesBrowserStorage(path: string, source: string): boolean {
	const parsed = parseSync(path, source);
	if (parsed.errors.length) throw new Error(`Could not parse ${path}`);
	return /"(?:name|value|cooked)":"(?:localStorage|sessionStorage)"/.test(
		JSON.stringify(parsed.program),
	);
}

describe("explicit browser storage boundaries", () => {
	it("owns the browser storage boundaries outside the legacy UI", () => {
		expect(existsSync("src/sports/football/appStorage.ts")).toBe(true);
		expect(existsSync("src/shared/browserRecovery.ts")).toBe(true);
		expect(existsSync("src/ui/appStorage.ts")).toBe(false);
	});
	function sourceFiles(dir: string): string[] {
		return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
			const path = join(dir, entry.name);
			return entry.isDirectory() ? sourceFiles(path) : [path];
		});
	}

	it.each([
		"localStorage.getItem('key')",
		"const store = window.sessionStorage",
		"globalThis['sessionStorage'].clear()",
		"globalThis[`localStorage`].clear()",
		"globalThis[`sessionStorage`].clear()",
	])("rejects direct browser-storage access: %s", (source) => {
		expect(directlyNamesBrowserStorage("fixture.ts", source)).toBe(true);
	});

	it("allows module imports and comments with storage paths or names", () => {
		expect(
			directlyNamesBrowserStorage(
				"fixture.ts",
				'import { loadSession } from "./sessionStorage.js"; // localStorage',
			),
		).toBe(false);
	});

	it("only the explicit storage adapters directly name browser storage", () => {
		const adapters = sourceFiles("src")
			.filter((file) => /\.[cm]?[jt]sx?$/.test(file))
			.filter((file) =>
				directlyNamesBrowserStorage(file, readFileSync(file, "utf8")),
			);
		expect(adapters.sort()).toEqual([
			join("src", "shared", "board", "appearanceStore.ts"),
			join("src", "shared", "browserRecovery.ts"),
			join("src", "sports", "football", "appStorage.ts"),
		]);
	});
});

describe("offline cache names", () => {
	it("are named after the app version", () => {
		expect(cacheName("0.4.0")).toBe("matchplanner-v0.4.0");
	});

	it.each([
		["matchplanner-v0.4.0", true],
		["matchplanner-v0.3.1", true],
		["fotbollsbyten-v1", true],
		["another-app-cache", false],
		["matchplanner-basketball-v1.0.0", false],
		["matchplanner-handball-v1.0.0", false],
		["matchplanner", false],
	])("%s belongs to this app: %s", (name, own) => {
		expect(isOwnCache(name)).toBe(own);
	});
});
