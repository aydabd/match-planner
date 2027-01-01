import { describe, expect, it, vi } from "vitest";
import { LIMITS } from "../../src/core/limits.js";
import {
	matchFileToJson,
	withDeviationNote,
} from "../../src/core/matchFile.js";
import {
	STORAGE_KEYS,
	teamScoped,
} from "../../src/sports/football/appStorage.js";
import {
	keepMatchFiles,
	loadMatchFiles,
	replaceMatchFile,
} from "../../src/ui/matchFileStorage.js";
import { activeTeamIsEmpty } from "../../src/ui/teamEmpty.js";
import { activeTeamId, createTeam } from "../../src/ui/teamStorage.js";
import { makeMatchFile, withSwap } from "../support/matchFiles.js";
import { MemoryStorage, useMemoryStorage } from "../support/memoryStorage.js";

describe("match history writes", () => {
	const { storage } = useMemoryStorage();
	const key = (teamId = activeTeamId()) =>
		teamScoped(STORAGE_KEYS.matches, teamId);
	const kept = () => withSwap(makeMatchFile({ matchId: "kept" }));
	const next = () => makeMatchFile({ matchId: "next" });

	it.each(["", "{", "{}", "[null]"])(
		"preserves damaged storage %j on a write",
		(raw) => {
			storage().setItem(key(), raw);
			expect(() => keepMatchFiles([next()])).toThrow();
			expect(storage().getItem(key())).toBe(raw);
			expect(activeTeamIsEmpty()).toBe(false);
		},
	);

	it("preserves distinct existing records with a duplicate match identity", () => {
		const first = kept();
		const second = makeMatchFile({ matchId: "kept", seed: 2 });
		const raw = `[${matchFileToJson(first)},${matchFileToJson(second)}]`;
		storage().setItem(key(), raw);
		expect(() => keepMatchFiles([next()])).toThrow();
		expect(storage().getItem(key())).toBe(raw);
	});

	it("reads valid records but refuses to rewrite an unsupported record", () => {
		const raw = `[${matchFileToJson(kept())}, {"schemaVersion":99,"audit":{"matchId":"future"}}]`;
		storage().setItem(key(), raw);
		expect(loadMatchFiles()).toHaveLength(1);
		expect(() => keepMatchFiles([next()])).toThrow();
		expect(storage().getItem(key())).toBe(raw);
	});

	it("does not rewrite an empty import", () => {
		const raw = `[ ${matchFileToJson(kept())} ]`;
		storage().setItem(key(), raw);
		expect(keepMatchFiles([])).toEqual({ newMatches: 0, alreadyKnown: 0 });
		expect(storage().getItem(key())).toBe(raw);
	});

	it("does not claim a match was saved when its write fails", () => {
		const teamId = activeTeamId();
		vi.spyOn(storage(), "setItem").mockImplementation(() => {
			throw new Error("QuotaExceededError");
		});
		expect(() => keepMatchFiles([next()], teamId)).toThrow();
		expect(storage().getItem(key(teamId))).toBeNull();
	});

	it("does not acknowledge a write which the store silently ignores", () => {
		const teamId = activeTeamId();
		const raw = `[${matchFileToJson(kept())}]`;
		storage().setItem(key(teamId), raw);
		vi.spyOn(storage(), "setItem").mockImplementation(() => {});
		expect(() => keepMatchFiles([next()], teamId)).toThrow();
		expect(storage().getItem(key(teamId))).toBe(raw);
	});

	it("treats inaccessible history as occupied and refuses writes", () => {
		const teamId = activeTeamId();
		const original = storage().getItem.bind(storage());
		vi.spyOn(storage(), "getItem").mockImplementation((name) => {
			if (name === key(teamId)) throw new Error("SecurityError");
			return original(name);
		});
		expect(activeTeamIsEmpty()).toBe(false);
		expect(() => keepMatchFiles([next()], teamId)).toThrow();
	});

	it("refuses a merge that would leave a note referring to an absent event", () => {
		const original = withDeviationNote(
			kept(),
			"swap-1",
			"note",
			"2026-09-05T13:00:00.000Z",
		);
		keepMatchFiles([original]);
		const replacement = makeMatchFile({ matchId: "kept" });
		const newer = {
			...replacement,
			audit: { ...replacement.audit, createdAt: "2027-01-01T00:00:00.000Z" },
		};
		const raw = storage().getItem(key());
		expect(() => keepMatchFiles([newer])).toThrow();
		expect(storage().getItem(key())).toBe(raw);
	});

	it("keeps only the newest valid matches at the existing storage cap", () => {
		const base = next();
		const files = Array.from({ length: LIMITS.storedMatches + 1 }, (_, i) => ({
			...base,
			audit: { ...base.audit, matchId: `m-${String(i).padStart(3, "0")}` },
		}));
		keepMatchFiles(files);
		const keptFiles = loadMatchFiles();
		expect(keptFiles).toHaveLength(LIMITS.storedMatches);
		expect(keptFiles[0]?.audit.matchId).toBe("m-001");
	});

	it("keeps checked preview writes separate from release history", () => {
		const teamId = activeTeamId();
		storage().setItem(key(teamId), "[null]");
		const preview = new MemoryStorage();
		vi.stubGlobal("sessionStorage", preview);
		vi.stubEnv("VITE_MATCHPLANNER_PREVIEW", "1");
		try {
			expect(keepMatchFiles([next()], teamId).newMatches).toBe(1);
			expect(loadMatchFiles(teamId)).toHaveLength(1);
			expect(storage().getItem(key(teamId))).toBe("[null]");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("isolates a damaged history from another team's valid writes", () => {
		const first = activeTeamId();
		storage().setItem(key(first), "[null]");
		const second = createTeam("Second").id;
		expect(keepMatchFiles([next()], second).newMatches).toBe(1);
		expect(storage().getItem(key(first))).toBe("[null]");
		expect(loadMatchFiles(second)).toHaveLength(1);
	});

	it("refuses stale note replacement without changing the saved note", () => {
		const original = kept();
		const teamId = activeTeamId();
		keepMatchFiles([original]);
		const first = withDeviationNote(
			original,
			"swap-1",
			"first",
			"2026-09-05T13:00:00.000Z",
		);
		const stale = withDeviationNote(
			original,
			"swap-1",
			"stale",
			"2026-09-05T14:00:00.000Z",
		);
		expect(replaceMatchFile(teamId, original, first)).toBe(true);
		expect(replaceMatchFile(teamId, original, stale)).toBe(false);
		expect(loadMatchFiles()[0]?.deviationNotes).toEqual(first.deviationNotes);
	});

	it("refuses changing immutable match facts through note replacement", () => {
		const original = kept();
		const teamId = activeTeamId();
		keepMatchFiles([original]);
		const raw = storage().getItem(key());
		expect(
			replaceMatchFile(teamId, original, {
				...original,
				endedAt: original.endedAt - 1,
			}),
		).toBe(false);
		expect(storage().getItem(key())).toBe(raw);
	});
});
