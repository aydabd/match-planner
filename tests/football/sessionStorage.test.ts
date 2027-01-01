import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	commitTacticalPlan,
	newTacticalHistory,
} from "../../src/core/tacticalPlan.js";
import {
	STORAGE_KEYS,
	teamScoped,
} from "../../src/sports/football/appStorage.js";
import { getFormat } from "../../src/sports/football/formations.js";
import {
	captureSavedSession,
	clearSession,
	clearSessionForMatch,
	decodeSavedSession,
	discardSavedSession,
	hasSavedSession,
	isCurrentSavedSession,
	loadSession,
	type MatchSession,
	saveCompletedSession,
	saveSession,
} from "../../src/ui/sessionStorage.js";
import {
	activeTeamId,
	createTeam,
	switchTeam,
} from "../../src/ui/teamStorage.js";
import { BrokenStorage, useMemoryStorage } from "../support/memoryStorage.js";

const key = () => teamScoped(STORAGE_KEYS.session, activeTeamId());

function session(overrides: Partial<MatchSession> = {}): MatchSession {
	return {
		schemaVersion: 2,
		formatId: "7v7:2-3-1",
		plan: { periods: 3, periodSeconds: 1200, rotationSeconds: 600 },
		clock: {
			phase: "playing",
			period: 2,
			periodElapsed: 42,
			rotationElapsed: 42,
		},
		match: { opponent: "IFK Lund", venue: "", date: "" },
		substitutions: { kind: "free" },
		limited: null,
		playerNames: { p1: "Alva" },
		schedulerPlayers: {
			p1: {
				id: "p1",
				totalSeconds: 42,
				zonesPlayed: ["mid"],
				loadInARow: 0,
				unavailable: false,
			},
		},
		schedulerOrder: ["p1"],
		keeperId: null,
		goalkeepers: [],
		timeline: [],
		pendingSwap: null,
		rotationIndex: 2,
		currentAssignment: { zones: { mid: ["p1"] }, bench: [] },
		tempSwaps: [],
		...overrides,
	};
}

describe("match session storage", () => {
	const { storage } = useMemoryStorage();
	beforeEach(() => {
		activeTeamId();
	});

	it("drops a match saved before periods existed instead of guessing its plan", () => {
		storage().setItem(
			key(),
			JSON.stringify({
				schemaVersion: 1,
				formatId: "7v7",
				rotationSeconds: 600,
			}),
		);
		expect(loadSession()).toBeNull();
	});

	const completionAudit = {
		createdAt: "2026-09-05T13:00:00.000Z",
		createdBy: "Coach",
		appVersion: "1.0.0",
	};
	const finished = () =>
		session({
			matchId: "finished",
			clock: {
				phase: "finished",
				period: 2,
				periodElapsed: 42,
				rotationElapsed: 42,
			},
			completionAudit,
		});

	it("reads a finished session's exact completion audit and accepts legacy absence", () => {
		const complete = finished();
		expect(
			decodeSavedSession(JSON.stringify(complete))?.completionAudit,
		).toEqual(completionAudit);
		const { completionAudit: _legacy, ...legacy } = complete;
		expect(
			decodeSavedSession(JSON.stringify(legacy))?.completionAudit,
		).toBeUndefined();
	});

	it.each([
		null,
		{},
		{ ...completionAudit, createdAt: "invalid" },
		{ ...completionAudit, appVersion: "" },
		{ ...completionAudit, createdBy: 42 },
	])("refuses malformed terminal audit %j", (audit) => {
		expect(
			decodeSavedSession(
				JSON.stringify({ ...finished(), completionAudit: audit }),
			),
		).toBeNull();
	});

	it("refuses a completion audit on a running or unidentified session", () => {
		expect(
			decodeSavedSession(
				JSON.stringify(session({ matchId: "running", completionAudit })),
			),
		).toBeNull();
		expect(
			decodeSavedSession(JSON.stringify({ ...finished(), matchId: undefined })),
		).toBeNull();
	});

	it("requires exact terminal acknowledgement and never replaces an unrelated saved match", () => {
		const team = activeTeamId();
		saveSession(session({ matchId: "other" }));
		const raw = storage().getItem(key());
		expect(
			saveCompletedSession(team, finished(), captureSavedSession().raw),
		).toBeNull();
		expect(storage().getItem(key())).toBe(raw);
		saveSession(session({ matchId: "finished" }));
		expect(
			saveCompletedSession(team, finished(), captureSavedSession().raw),
		).toBe(JSON.stringify(finished()));
		expect(loadSession()?.completionAudit).toEqual(completionAudit);
		const saved = storage().getItem(key());
		const reloaded = loadSession();
		if (!reloaded) throw new Error("Missing terminal session");
		expect(saveCompletedSession(team, reloaded, saved)).toBe(saved);
		expect(storage().getItem(key())).toBe(saved);
		vi.spyOn(storage(), "setItem").mockImplementation(() => {});
		expect(
			saveCompletedSession(
				team,
				{
					...finished(),
					completionAudit: {
						...completionAudit,
						createdAt: "2026-09-05T14:00:00.000Z",
					},
				},
				saved,
			),
		).toBeNull();
		expect(storage().getItem(key())).toBe(saved);
	});

	it("can complete the exact captured running legacy session once a denied write recovers", () => {
		const teamId = activeTeamId();
		saveSession(session());
		const captured = captureSavedSession();
		const ignored = vi.spyOn(storage(), "setItem").mockImplementation(() => {});
		expect(saveSession(session({ matchId: "finished" }), captured)).toBe(false);
		expect(saveCompletedSession(teamId, finished(), captured.raw)).toBeNull();
		expect(storage().getItem(key())).toBe(captured.raw);
		ignored.mockRestore();
		expect(saveCompletedSession(teamId, finished(), "stale")).toBeNull();
		expect(storage().getItem(key())).toBe(captured.raw);
		const terminal = JSON.stringify(finished());
		expect(saveCompletedSession(teamId, finished(), captured.raw)).toBe(
			terminal,
		);
		expect(storage().getItem(key())).toBe(terminal);
		expect(saveCompletedSession(teamId, finished(), terminal)).toBe(terminal);
	});

	it("does not assign a new identity to an already finished legacy session", () => {
		const teamId = activeTeamId();
		const { matchId: _id, completionAudit: _audit, ...legacy } = finished();
		saveSession(legacy);
		const captured = captureSavedSession();
		expect(saveCompletedSession(teamId, finished(), captured.raw)).toBeNull();
		expect(storage().getItem(key())).toBe(captured.raw);
	});

	it("returns the exact acknowledged bytes of a noncanonical finished record and refuses stale raw", () => {
		const teamId = activeTeamId();
		const pretty = JSON.stringify(finished(), null, 2);
		storage().setItem(key(), pretty);
		expect(
			saveCompletedSession(teamId, finished(), JSON.stringify(finished())),
		).toBeNull();
		const captured = saveCompletedSession(teamId, finished(), pretty);
		expect(captured).toBe(pretty);
		expect(storage().getItem(key())).toBe(pretty);
		if (captured === null) throw new Error("Missing acknowledged raw");
		expect(clearSessionForMatch(teamId, "finished", captured)).toBe(true);
	});

	it("refuses an unacknowledged first terminal write and never adopts an audit into a legacy finished session", () => {
		const team = activeTeamId();
		saveSession(session({ matchId: "finished" }));
		const before = storage().getItem(key());
		const ignored = vi.spyOn(storage(), "setItem").mockImplementation(() => {});
		expect(
			saveCompletedSession(team, finished(), captureSavedSession().raw),
		).toBeNull();
		expect(storage().getItem(key())).toBe(before);
		ignored.mockRestore();
		const { completionAudit: _legacy, ...legacy } = finished();
		saveSession(legacy);
		const raw = storage().getItem(key());
		expect(
			saveCompletedSession(team, finished(), captureSavedSession().raw),
		).toBeNull();
		expect(storage().getItem(key())).toBe(raw);
	});

	it("returns nothing when no match has been saved", () => {
		expect(loadSession()).toBeNull();
	});

	it("rejects invalid current assignments without rewriting historical bytes", () => {
		for (const currentAssignment of [
			null,
			{ zones: { mid: ["p1", "p1"] }, bench: [] },
			{ zones: { mid: ["unknown"] }, bench: [] },
		]) {
			const raw = JSON.stringify(session({ currentAssignment }));
			storage().setItem(key(), raw);
			expect(loadSession()).toBeNull();
			expect(hasSavedSession()).toBe(true);
			expect(storage().getItem(key())).toBe(raw);
		}
	});

	it("blocks corrupted historical accounting and duplicate order without discarding raw bytes", () => {
		const invalid = [
			{ ...session(), schedulerOrder: ["p1", "p1"] },
			{
				...session(),
				schedulerPlayers: {
					p1: { ...session().schedulerPlayers.p1, totalSeconds: "42" },
				},
			},
		];
		for (const value of invalid) {
			const raw = JSON.stringify(value);
			storage().setItem(key(), raw);
			expect(loadSession()).toBeNull();
			expect(storage().getItem(key())).toBe(raw);
		}
	});

	it("discard refuses a replacement in the same team and succeeds only for the captured raw record", () => {
		saveSession(session({ matchId: "original" }));
		const captured = captureSavedSession();
		if (captured.raw === null) throw new Error("Missing saved match");
		saveSession(session({ matchId: "replacement" }));
		const replacement = storage().getItem(key());
		expect(discardSavedSession(captured)).toBe(false);
		expect(storage().getItem(key())).toBe(replacement);
		const current = captureSavedSession();
		if (current.raw === null) throw new Error("Missing replacement");
		expect(discardSavedSession(current)).toBe(true);
		expect(storage().getItem(key())).toBeNull();
	});

	it.each(["session", "matchStartIntent"] as const)(
		"discard does not acknowledge ignored %s removal",
		(kind) => {
			saveSession(finished());
			const captured = captureSavedSession();
			const intent = teamScoped(STORAGE_KEYS.matchStartIntent, captured.teamId);
			storage().setItem(intent, "pending");
			const blocked = teamScoped(STORAGE_KEYS[kind], captured.teamId);
			const remove = storage().removeItem.bind(storage());
			vi.spyOn(storage(), "removeItem").mockImplementation((key) => {
				if (key !== blocked) remove(key);
			});
			expect(discardSavedSession(captured)).toBe(false);
			expect(storage().getItem(key())).toBe(captured.raw);
			if (kind === "matchStartIntent")
				expect(storage().getItem(intent)).toBe("pending");
		},
	);

	it("resets only the current match, and only after removal is acknowledged", () => {
		const teamId = activeTeamId();
		saveSession(finished());
		const raw = storage().getItem(key());
		expect(clearSessionForMatch(teamId, "different", null)).toBe(false);
		expect(clearSessionForMatch("other-team", "finished", null)).toBe(false);
		const remove = storage().removeItem.bind(storage());
		const ignored = vi
			.spyOn(storage(), "removeItem")
			.mockImplementation(() => {});
		expect(clearSessionForMatch(teamId, "finished", raw)).toBe(false);
		expect(storage().getItem(key())).toBe(raw);
		ignored.mockImplementation(remove);
		expect(clearSessionForMatch(teamId, "finished", raw)).toBe(true);
		expect(storage().getItem(key())).toBeNull();
	});

	it("acknowledges only a saved update of the captured match record", () => {
		const teamId = activeTeamId();
		saveSession(session({ matchId: "finished" }));
		const before = captureSavedSession();
		const changed = session({ matchId: "finished", rotationIndex: 3 });
		expect(saveSession(changed, before)).toBe(true);
		const actual = captureSavedSession();
		expect(actual.raw).not.toBe(before.raw);
		expect(saveSession(session({ matchId: "finished" }), before)).toBe(false);
		expect(saveCompletedSession(teamId, finished(), before.raw)).toBeNull();
		expect(storage().getItem(key())).toBe(actual.raw);
		expect(saveCompletedSession(teamId, finished(), actual.raw)).toBe(
			JSON.stringify(finished()),
		);
	});

	it("refuses captured live writes and removals after the team registry disappears without creating a replacement", () => {
		const teamId = activeTeamId();
		const sessionKey = key();
		saveSession(session({ matchId: "finished" }));
		const captured = captureSavedSession();
		const registry = storage().getItem(STORAGE_KEYS.teams);
		if (registry === null) throw new Error("Missing test registry");
		storage().removeItem(STORAGE_KEYS.teams);
		expect(isCurrentSavedSession(captured)).toBe(false);
		expect(saveSession(session())).toBe(false);
		expect(
			saveSession(session({ matchId: "finished", rotationIndex: 3 }), captured),
		).toBe(false);
		expect(saveCompletedSession(teamId, finished(), captured.raw)).toBeNull();
		expect(clearSessionForMatch(teamId, "finished", captured.raw)).toBe(false);
		expect(discardSavedSession(captured)).toBe(false);
		expect(storage().getItem(STORAGE_KEYS.teams)).toBeNull();
		expect(storage().getItem(sessionKey)).toBe(captured.raw);
		storage().setItem(STORAGE_KEYS.teams, registry);
		expect(saveCompletedSession(teamId, finished(), captured.raw)).toBe(
			JSON.stringify(finished()),
		);
	});

	it("refuses a newer same-match record rather than claiming its bytes as the live view's own", () => {
		const teamId = activeTeamId();
		saveSession(finished());
		const captured = captureSavedSession();
		const newer = JSON.stringify({
			...finished(),
			match: { opponent: "Other", venue: "", date: "" },
		});
		storage().setItem(key(), newer);
		expect(clearSessionForMatch(teamId, "finished", captured.raw)).toBe(false);
		expect(storage().getItem(key())).toBe(newer);
	});

	it("does not interpret a denied session read as confirmed absence", () => {
		const sessionKey = key();
		const get = storage().getItem.bind(storage());
		vi.spyOn(storage(), "getItem").mockImplementation((key) => {
			if (key === sessionKey) throw new Error("SecurityError");
			return get(key);
		});
		expect(() => captureSavedSession()).toThrow();
		expect(() => hasSavedSession()).toThrow();
	});

	it("refuses an inaccessible session and allows only the exact original legacy match", () => {
		const teamId = activeTeamId();
		saveSession(session());
		const raw = storage().getItem(key());
		const sessionKey = key();
		const get = storage().getItem.bind(storage());
		const denied = vi.spyOn(storage(), "getItem").mockImplementation((key) => {
			if (key === sessionKey) throw new Error("SecurityError");
			return get(key);
		});
		expect(clearSessionForMatch(teamId, "generated", raw)).toBe(false);
		denied.mockRestore();
		expect(clearSessionForMatch(teamId, "generated", "old-record")).toBe(false);
		expect(clearSessionForMatch(teamId, "generated", raw)).toBe(true);
	});

	it("discard refuses a team switch and preserves both records", () => {
		const originalTeam = activeTeamId();
		saveSession(session({ matchId: "original" }));
		const captured = captureSavedSession();
		if (captured.raw === null) throw new Error("Missing original");
		createTeam("Other team");
		saveSession(session({ matchId: "other" }));
		const otherRaw = storage().getItem(key());
		expect(discardSavedSession(captured)).toBe(false);
		expect(storage().getItem(key())).toBe(otherRaw);
		switchTeam(originalTeam);
		expect(storage().getItem(key())).toBe(captured.raw);
	});

	it("classifies captured bytes only and refuses an initial replacement or newly present record", () => {
		const empty = captureSavedSession();
		expect(isCurrentSavedSession(empty)).toBe(true);
		saveSession(session({ currentAssignment: null }));
		expect(isCurrentSavedSession(empty)).toBe(false);
		const invalid = captureSavedSession();
		saveSession(session({ matchId: "replacement" }));
		const replacement = storage().getItem(key());
		expect(decodeSavedSession(invalid.raw)).toBeNull();
		expect(isCurrentSavedSession(invalid)).toBe(false);
		expect(decodeSavedSession(captureSavedSession().raw)?.matchId).toBe(
			"replacement",
		);
		expect(storage().getItem(key())).toBe(replacement);
	});

	it("restores a saved match exactly", () => {
		saveSession(session());
		expect(loadSession()).toEqual(session());
	});

	it("restores bounded tactical history independently of actual play", () => {
		const actual = session({ matchId: "test-match" });
		const tactics = newTacticalHistory(
			{ matchId: "test-match", formatId: actual.formatId },
			"0.28.0",
			"complete",
		);
		saveSession({ ...actual, tactics });
		expect(loadSession()).toEqual({ ...actual, tactics });
		storage().setItem(
			key(),
			JSON.stringify({ ...actual, tactics: { ...tactics, schemaVersion: 99 } }),
		);
		expect(loadSession()).toEqual({
			...actual,
			tactics: { status: "damaged" },
		});
		clearSession(captureSavedSession());
		expect(loadSession()).toBeNull();
	});

	it("recovers accepted decisions after lineup changes but marks future registration as damaged", () => {
		const actual = session({
			matchId: "test-match",
			schedulerOrder: ["p1", "p2"],
			playerNames: { p1: "Alva", p2: "Bo" },
			schedulerPlayers: {
				...session().schedulerPlayers,
				p2: {
					id: "p2",
					totalSeconds: 20,
					zonesPlayed: ["fwd"],
					loadInARow: 0,
					unavailable: false,
				},
			},
			currentAssignment: { zones: { mid: ["p1"] }, bench: ["p2"] },
		});
		const scope = { matchId: "test-match", formatId: actual.formatId };
		const before = getFormat(actual.formatId).zones.flatMap((zone) =>
			Array.from({ length: zone.count }, (_, slot) => ({
				zoneId: zone.id,
				slot,
				playerId:
					slot === 0 && zone.id === "back"
						? "p1"
						: slot === 0 && zone.id === "fwd"
							? "p2"
							: null,
			})),
		);
		const after = before.map((p) => ({
			...p,
			playerId: p.playerId === "p1" ? "p2" : p.playerId === "p2" ? "p1" : null,
		}));
		const result = commitTacticalPlan(
			newTacticalHistory(scope, "0.28.0", "unknown"),
			{ ...scope, at: 20, period: 1, phase: "playing", eligible: ["p1", "p2"] },
			{ expected: 0, before, after },
		);
		if (result.status !== "committed") throw new Error(result.status);
		saveSession({ ...actual, tactics: result.history });
		expect(loadSession()).toEqual({ ...actual, tactics: result.history });
		storage().setItem(
			key(),
			JSON.stringify({
				...actual,
				tactics: {
					...result.history,
					records: [{ ...result.history.records[0], at: 1243 }],
				},
			}),
		);
		expect(loadSession()).toEqual({
			...actual,
			tactics: { status: "damaged" },
		});
	});

	it("restores the original and edited next assignment independently", () => {
		const saved = session({
			pendingSwap: {
				plannedAt: 1800,
				next: { zones: { mid: ["p1"] }, bench: [] },
				automatic: { zones: { mid: ["p1"] }, bench: [] },
			},
		});
		saveSession(saved);
		expect(loadSession()).toEqual(saved);
	});
	it("discards a damaged proposal but preserves the actual match", () => {
		const saved = session({
			pendingSwap: {
				plannedAt: 1800,
				next: { zones: { mid: ["p1"] }, bench: ["p1"] },
				automatic: { zones: { mid: ["p1"] }, bench: [] },
			},
		});
		saveSession(saved);
		expect(loadSession()).toEqual({ ...saved, pendingSwap: null });
	});

	it("drops a proposal naming an unsupported actual zone without rewriting the saved record", () => {
		const saved = session({
			pendingSwap: {
				plannedAt: 1800,
				next: { zones: { unknown: ["p1"] }, bench: [] },
			},
		});
		const raw = JSON.stringify(saved);
		storage().setItem(key(), raw);
		expect(loadSession()).toEqual({ ...saved, pendingSwap: null });
		expect(storage().getItem(key())).toBe(raw);
	});

	it("restores a match with limited swaps and its plan", () => {
		const limited = session({
			substitutions: {
				kind: "limited",
				substitutesIn: 5,
				occasions: 3,
				reEntry: false,
			},
			limited: {
				sittingOut: ["p9"],
				ahead: { p9: 600 },
				occasions: [
					{
						at: 1200,
						atBreak: true,
						swaps: [{ outId: "p1", inId: "p8", zoneId: "mid" }],
					},
				],
				warnings: [],
				notice: null,
				kickoff: { zones: { mid: ["p1"] }, bench: ["p8"] },
			},
		});
		saveSession(limited);
		expect(loadSession()).toEqual(limited);
	});

	it("treats a match saved without a load in a row as rested", () => {
		const old = JSON.parse(JSON.stringify(session()));
		delete old.schedulerPlayers.p1.loadInARow;
		storage().setItem(key(), JSON.stringify(old));
		expect(loadSession()?.schedulerPlayers.p1?.loadInARow).toBe(0);
	});

	it.each([
		["-5", "a negative number"],
		['"much"', "text"],
		["null", "null"],
		// JSON has no Infinity, but a number too large to hold reads as one.
		["1e999", "a number too large to hold"],
	])("drops a match whose load in a row is %s (%s)", (bad) => {
		const damaged = JSON.stringify(session()).replace(
			'"loadInARow":0',
			`"loadInARow":${bad}`,
		);
		expect(damaged).toContain(`"loadInARow":${bad}`);
		storage().setItem(key(), damaged);
		expect(loadSession()).toBeNull();
	});

	it("forgets the match after clearing", () => {
		saveSession(session());
		clearSession(captureSavedSession());
		expect(loadSession()).toBeNull();
		expect(storage().getItem(key())).toBeNull();
	});

	it.each([
		["corrupted JSON", "{not json"],
		["a non-object", "42"],
		["null", "null"],
		["an unknown schema version", JSON.stringify({ schemaVersion: 99 })],
		[
			"a version 2 session without its clock",
			JSON.stringify({ schemaVersion: 2, formatId: "7v7:2-3-1" }),
		],
		["a missing schema version", JSON.stringify({ formatId: "7v7" })],
		[
			"a version 2 session without a format",
			JSON.stringify({ ...session(), formatId: undefined }),
		],
		[
			"a version 2 session with an unknown format",
			JSON.stringify(session({ formatId: "13v13:1-1" })),
		],
		[
			"a version 2 session whose plan has no swap interval",
			JSON.stringify(
				session({ plan: { periods: 3, periodSeconds: 1200 } as never }),
			),
		],
		[
			"a version 2 session whose clock has an unknown phase",
			JSON.stringify(
				session({ clock: { ...session().clock, phase: "halftime" as never } }),
			),
		],
		[
			"a session without substitution rules",
			JSON.stringify({ ...session(), substitutions: undefined }),
		],
		[
			"limited rules without their plan",
			JSON.stringify(
				session({
					substitutions: {
						kind: "limited",
						substitutesIn: 5,
						occasions: 3,
						reEntry: false,
					},
				}),
			),
		],
		[
			"free rules with a plan for limited ones",
			JSON.stringify({ ...session(), limited: { sittingOut: [] } }),
		],
		[
			"a session with unknown substitution rules",
			JSON.stringify(session({ substitutions: { kind: "flying" } as never })),
		],
		[
			"a version 2 session without its players",
			JSON.stringify({ ...session(), schedulerOrder: undefined }),
		],
	])("ignores %s instead of crashing", (_, raw) => {
		storage().setItem(key(), raw);
		expect(loadSession()).toBeNull();
	});

	it("keeps working when the browser blocks storage", () => {
		vi.stubGlobal("localStorage", new BrokenStorage());
		expect(() => saveSession(session())).not.toThrow();
		expect(loadSession()).toBeNull();
		expect(clearSession({ teamId: "unavailable", raw: null })).toBe(false);
	});
});
