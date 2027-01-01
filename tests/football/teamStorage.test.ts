import { describe, expect, it, vi } from "vitest";
import { driveFileName } from "../../src/core/driveNames.js";
import {
	readItem,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../../src/sports/football/appStorage.js";
import {
	activeTeamId,
	activeTeamName,
	adoptTeamId,
	createTeam,
	createTeamWithId,
	listTeams,
	otherTeamIds,
	renameTeam,
	switchTeam,
	tryActiveTeamId,
} from "../../src/ui/teamStorage.js";
import { useMemoryStorage } from "../support/memoryStorage.js";

describe("teamStorage", () => {
	const { storage } = useMemoryStorage();

	it.each([
		"",
		"{bad",
		'{"schemaVersion":2}',
		'{"schemaVersion":1,"teams":[{"id":"old","name":"Old"}],"activeTeamId":"missing"}',
	])(
		"preserves an unreadable or invalid registry instead of initializing another team: %s",
		(raw) => {
			storage().setItem(STORAGE_KEYS.teams, raw);
			expect(tryActiveTeamId()).toBeNull();
			expect(() => listTeams()).toThrow();
			expect(() => createTeamWithId("imported", "Imported")).toThrow();
			expect(() => createTeam("New")).toThrow();
			expect(storage().getItem(STORAGE_KEYS.teams)).toBe(raw);
		},
	);

	it("does not return an unacknowledged default team", () => {
		vi.spyOn(storage(), "setItem").mockImplementation(() => {});
		expect(() => activeTeamId()).toThrow();
		expect(storage().getItem(STORAGE_KEYS.teams)).toBeNull();
	});

	it.each([
		STORAGE_KEYS.draft,
		STORAGE_KEYS.session,
		STORAGE_KEYS.matchSetup,
		STORAGE_KEYS.reports,
		STORAGE_KEYS.matches,
		STORAGE_KEYS.playerNotes,
		STORAGE_KEYS.driveFolderId,
		STORAGE_KEYS.driveFolderName,
		STORAGE_KEYS.matchStartIntent,
	])("refuses an occupied imported team destination: %s", (kind) => {
		const prior = activeTeamId();
		const registry = storage().getItem(STORAGE_KEYS.teams);
		const target = teamScoped(kind, "orphan");
		storage().setItem(target, "existing");
		expect(() => createTeamWithId("orphan", "Imported")).toThrow();
		expect(storage().getItem(STORAGE_KEYS.teams)).toBe(registry);
		expect(storage().getItem(target)).toBe("existing");
		expect(activeTeamId()).toBe(prior);
	});

	it("refuses imported creation if a destination read is denied", () => {
		const prior = activeTeamId();
		const target = teamScoped(STORAGE_KEYS.reports, "orphan");
		const get = storage().getItem.bind(storage());
		vi.spyOn(storage(), "getItem").mockImplementation((key) => {
			if (key === target) throw new Error("SecurityError");
			return get(key);
		});
		expect(() => createTeamWithId("orphan", "Imported")).toThrow();
		expect(activeTeamId()).toBe(prior);
	});

	it("creates a default team on first use, and it is the active one", () => {
		const teams = listTeams();
		expect(teams).toHaveLength(1);
		expect(activeTeamId()).toBe(teams[0]?.id);
	});

	it("creates a valid secure UUID and Drive namespace when randomUUID is unavailable", async () => {
		const native = globalThis.crypto;
		vi.stubGlobal("crypto", {
			getRandomValues: native.getRandomValues.bind(native),
			subtle: native.subtle,
		});
		try {
			const team = listTeams()[0];
			expect(team?.id).toMatch(
				/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
			);
			expect(createTeam("Second").id).not.toBe(team?.id);
			if (!team) throw new Error("Missing team");
			await expect(
				driveFileName("match", team.id, "match-id"),
			).resolves.toMatch(/^match-[a-f0-9-]+\.json$/);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("sets UUID version and variant bits in the secure fallback", () => {
		vi.stubGlobal("crypto", {
			getRandomValues: (bytes: Uint8Array) => bytes.fill(255),
		});
		try {
			expect(listTeams()[0]?.id).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("preserves previously saved team IDs without generating a replacement", () => {
		const old = activeTeamId();
		expect(adoptTeamId("legacy-team-id")).toBe(true);
		expect(old).not.toBe("legacy-team-id");
		vi.stubGlobal("crypto", undefined);
		try {
			expect(activeTeamId()).toBe("legacy-team-id");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("does not save a new team without secure randomness", () => {
		vi.stubGlobal("crypto", undefined);
		try {
			expect(() => listTeams()).toThrow();
			expect(readItem(STORAGE_KEYS.teams)).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it.each([null, '{"schemaVersion":1,"teams":[],"activeTeamId":null}'])(
		"reads no active team without initializing the absent or empty registry: %s",
		(raw) => {
			if (raw !== null) storage().setItem(STORAGE_KEYS.teams, raw);
			expect(tryActiveTeamId()).toBeNull();
			expect(storage().getItem(STORAGE_KEYS.teams)).toBe(raw);
			const teamId = activeTeamId();
			expect(tryActiveTeamId()).toBe(teamId);
		},
	);

	it("reads an absent registry without requiring secure randomness, while creation still requires it", () => {
		vi.stubGlobal("crypto", undefined);
		expect(tryActiveTeamId()).toBeNull();
		expect(() => activeTeamId()).toThrow();
		expect(storage().getItem(STORAGE_KEYS.teams)).toBeNull();
	});

	it("keeps returning the same default team across calls", () => {
		const first = listTeams();
		const second = listTeams();
		expect(second).toEqual(first);
	});

	it("creates a new team, named, and makes it the active one", () => {
		const defaultTeam = listTeams()[0];
		const created = createTeam("P11 7v7");
		expect(created.name).toBe("P11 7v7");
		expect(listTeams().map((t) => t.id)).toEqual([defaultTeam?.id, created.id]);
		expect(activeTeamId()).toBe(created.id);
	});

	it("switches the active team", () => {
		const defaultTeam = listTeams()[0];
		const created = createTeam("P11 7v7");
		expect(activeTeamId()).toBe(created.id);

		switchTeam(defaultTeam?.id ?? "");

		expect(activeTeamId()).toBe(defaultTeam?.id);
	});

	it("does nothing when switching to an id no team has", () => {
		const defaultTeam = listTeams()[0];
		switchTeam("no-such-team");
		expect(activeTeamId()).toBe(defaultTeam?.id);
	});

	it("renames a team", () => {
		const defaultTeam = listTeams()[0];
		renameTeam(defaultTeam?.id ?? "", "P8 5v5");
		expect(listTeams()).toEqual([{ id: defaultTeam?.id, name: "P8 5v5" }]);
	});

	describe("adoptTeamId (#135)", () => {
		it("does not overwrite an occupied destination history", () => {
			const old = activeTeamId();
			const source = teamScoped(STORAGE_KEYS.matches, old);
			const destination = teamScoped(STORAGE_KEYS.matches, "orphan");
			writeItem(source, "[old]");
			writeItem(destination, "[future]");
			expect(adoptTeamId("orphan")).toBe(false);
			expect(activeTeamId()).toBe(old);
			expect(readItem(source)).toBe("[old]");
			expect(readItem(destination)).toBe("[future]");
		});

		it("does not abandon source history when registry acknowledgement fails", () => {
			const old = activeTeamId();
			const source = teamScoped(STORAGE_KEYS.matches, old);
			writeItem(source, "[old]");
			const set = storage().setItem.bind(storage());
			const failing = vi
				.spyOn(storage(), "setItem")
				.mockImplementation((key, value) => {
					if (key === STORAGE_KEYS.teams) throw new Error("QuotaExceededError");
					set(key, value);
				});
			expect(adoptTeamId("new")).toBe(false);
			expect(activeTeamId()).toBe(old);
			expect(readItem(source)).toBe("[old]");
			failing.mockRestore();
			expect(adoptTeamId("new")).toBe(true);
			expect(readItem(source)).toBeNull();
			expect(readItem(teamScoped(STORAGE_KEYS.matches, "new"))).toBe("[old]");
		});

		it("does not remove source history if its checked move fails", () => {
			const old = activeTeamId();
			const source = teamScoped(STORAGE_KEYS.matches, old);
			const destination = teamScoped(STORAGE_KEYS.matches, "new");
			writeItem(source, "[old]");
			const set = storage().setItem.bind(storage());
			vi.spyOn(storage(), "setItem").mockImplementation((key, value) => {
				if (key === destination) throw new Error("QuotaExceededError");
				set(key, value);
			});
			expect(adoptTeamId("new")).toBe(false);
			expect(activeTeamId()).toBe(old);
			expect(readItem(source)).toBe("[old]");
			expect(readItem(destination)).toBeNull();
		});

		it("gives the active team the new id and moves its saved data along", () => {
			const old = activeTeamId();
			writeItem(teamScoped(STORAGE_KEYS.matches, old), "[matches]");
			writeItem(teamScoped(STORAGE_KEYS.driveFolderId, old), "folder-1");

			expect(adoptTeamId("adopted-id")).toBe(true);

			expect(activeTeamId()).toBe("adopted-id");
			expect(listTeams().map((t) => t.id)).toEqual(["adopted-id"]);
			expect(readItem(teamScoped(STORAGE_KEYS.matches, "adopted-id"))).toBe(
				"[matches]",
			);
			expect(
				readItem(teamScoped(STORAGE_KEYS.driveFolderId, "adopted-id")),
			).toBe("folder-1");
			expect(readItem(teamScoped(STORAGE_KEYS.matches, old))).toBeNull();
			expect(readItem(teamScoped(STORAGE_KEYS.driveFolderId, old))).toBeNull();
		});

		it("refuses an id another team on this device already has, changing nothing", () => {
			const first = listTeams()[0]?.id ?? "";
			const second = createTeam("P11 7v7");
			writeItem(teamScoped(STORAGE_KEYS.matches, second.id), "[second]");

			expect(adoptTeamId(first)).toBe(false);

			expect(activeTeamId()).toBe(second.id);
			expect(readItem(teamScoped(STORAGE_KEYS.matches, second.id))).toBe(
				"[second]",
			);
		});

		it("takes the folder's team name too when given one (#142)", () => {
			expect(adoptTeamId("adopted-id", "P11 Blå")).toBe(true);
			expect(listTeams()).toEqual([{ id: "adopted-id", name: "P11 Blå" }]);
		});

		it("does nothing when asked to adopt the id the team already has", () => {
			const id = activeTeamId();
			expect(adoptTeamId(id)).toBe(true);
			expect(activeTeamId()).toBe(id);
		});
	});

	it("lists the ids of the teams other than the active one", () => {
		const first = listTeams()[0]?.id ?? "";
		expect(otherTeamIds()).toEqual([]);
		const second = createTeam("P11 7v7");
		expect(otherTeamIds()).toEqual([first]);
		switchTeam(first);
		expect(otherTeamIds()).toEqual([second.id]);
	});

	it("reports the active team's name", () => {
		createTeam("P11 7v7");
		expect(activeTeamName()).toBe("P11 7v7");
	});

	it("refuses new imported team creation when its registry write is not acknowledged", () => {
		const prior = activeTeamId();
		const set = storage().setItem.bind(storage());
		vi.spyOn(storage(), "setItem").mockImplementation((key, value) => {
			if (key !== STORAGE_KEYS.teams) set(key, value);
		});
		expect(() =>
			createTeamWithId("33333333-3333-4333-8333-333333333333", "New"),
		).toThrow();
		expect(activeTeamId()).toBe(prior);
	});

	it("creates a team with a given id, named, and makes it active", () => {
		const id = "33333333-3333-4333-8333-333333333333";
		const created = createTeamWithId(id, "Från Drive");
		expect(created).toEqual({ id, name: "Från Drive" });
		expect(listTeams().map((t) => t.id)).toContain(id);
		expect(activeTeamId()).toBe(id);
	});

	it("refuses a team id that already exists and changes nothing", () => {
		const existing = listTeams()[0]?.id as string;
		const before = listTeams();
		expect(() => createTeamWithId(existing, "Dubblett")).toThrow();
		expect(listTeams()).toEqual(before);
	});

	it("gives a team created without a name a name, so the teams file stays valid", () => {
		const id = "44444444-4444-4444-8444-444444444444";
		expect(createTeamWithId(id, "  ").name).not.toBe("");
		expect(listTeams().find((t) => t.id === id)?.name).not.toBe("");
	});
});
