import { beforeEach, describe, expect, it, vi } from "vitest";
import { newRoster, rosterToJson } from "../../src/core/storage.js";
import {
	clearAppData,
	clearMatchStartIntent,
	consumeMatchStartIntent,
	issueMatchStartIntent,
	moveTeamScopedData,
	readItem,
	readMatchStartSnapshot,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../../src/sports/football/appStorage.js";
import { saveDraft } from "../../src/ui/draftStorage.js";
import { saveMatchSetup } from "../../src/ui/matchSetupStorage.js";
import {
	activeTeamId,
	adoptTeamId,
	createTeam,
} from "../../src/ui/teamStorage.js";
import {
	BrokenStorage,
	MemoryStorage,
	useMemoryStorage,
} from "../support/memoryStorage.js";

const draft = newRoster({
	formatId: "11v11:4-4-2",
	periods: 2,
	periodSeconds: 40 * 60,
	players: Array.from({ length: 11 }, (_, i) => ({
		id: `p${i + 1}`,
		name: `Fiktiv ${i + 1}`,
	})),
});
const changedDraft = { ...draft, periodSeconds: 12 * 60 };
const snapshot = readMatchStartSnapshot;

describe("11v11 kickoff intent", () => {
	const { storage } = useMemoryStorage();
	beforeEach(() => {
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		activeTeamId();
		saveDraft(draft);
	});
	const issue = async () => {
		const team = activeTeamId();
		const current = snapshot(team);
		return current === null
			? null
			: issueMatchStartIntent(team, { ...current, draft: rosterToJson(draft) });
	};
	const consume = (teamId: string, token: string | null) =>
		consumeMatchStartIntent(teamId, token, snapshot(teamId));

	it("consumes only a fresh token from this team and tab, exactly once", async () => {
		const team = activeTeamId();
		const token = await issue();
		expect(token).not.toBeNull();
		const tab = sessionStorage;
		const key = teamScoped(STORAGE_KEYS.matchStartIntent, team);
		expect(storage().getItem(key)).toBe(token);
		expect(tab.getItem(`${key}:snapshot`)).toMatch(
			/^[a-f0-9-]{36}:[a-f0-9]{64}$/,
		);
		expect(tab.getItem(key)).toBeNull();
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		expect(await consume(team, token)).toBe(false);
		vi.stubGlobal("sessionStorage", tab);
		expect(await consume("other", token)).toBe(false);
		expect(await consume(team, token)).toBe(true);
		expect(await consume(team, token)).toBe(false);
		expect(
			storage().getItem(teamScoped(STORAGE_KEYS.matchStartIntent, team)),
		).toBeNull();
		expect(tab.getItem(`${key}:snapshot`)).toBeNull();
	});

	it("refuses an older token when a new one has been issued", async () => {
		const old = await issue();
		const fresh = await issue();
		expect(fresh).not.toBeNull();
		expect(fresh).not.toBe(old);
		expect(await consume(activeTeamId(), old)).toBe(false);
		expect(await consume(activeTeamId(), fresh)).toBe(false);
	});

	it("invalidates an outstanding intent on draft and match setup changes", async () => {
		const team = activeTeamId();
		const token = await issue();
		const originalTab = sessionStorage;
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		saveDraft({ ...draft, periodSeconds: 45 * 60 });
		vi.stubGlobal("sessionStorage", originalTab);
		expect(await consume(team, token)).toBe(false);
		expect(await issue()).toBeNull();
		saveDraft(draft);
		const next = await issue();
		expect(next).not.toBeNull();
		saveMatchSetup({ rules: null, choices: { p1: "sitOut" } });
		expect(await consume(team, next)).toBe(false);
	});

	it("does not migrate an outstanding intent with a team, and clears both storage markers", async () => {
		const team = activeTeamId();
		const token = await issue();
		moveTeamScopedData(team, "adopted", () => true);
		expect(await consume("adopted", token)).toBe(false);
		expect(await consume(team, token)).toBe(false);
		saveDraft(draft);
		const next = await issue();
		expect(next).not.toBeNull();
		clearAppData([team]);
		const key = teamScoped(STORAGE_KEYS.matchStartIntent, team);
		expect(storage().getItem(key)).toBeNull();
		expect(sessionStorage.getItem(`${key}:snapshot`)).toBeNull();
	});

	it("rejects an older app writing different valid match length without clearing the marker", async () => {
		const team = activeTeamId();
		const token = await issue();
		expect(token).not.toBeNull();
		writeItem(teamScoped(STORAGE_KEYS.draft, team), rosterToJson(changedDraft));
		expect(
			storage().getItem(teamScoped(STORAGE_KEYS.matchStartIntent, team)),
		).toBe(token);
		expect(await consume(team, token)).toBe(false);
	});

	it("rejects an older app writing different valid match setup without clearing the marker", async () => {
		const team = activeTeamId();
		const token = await issue();
		expect(token).not.toBeNull();
		writeItem(
			teamScoped(STORAGE_KEYS.matchSetup, team),
			JSON.stringify({ rules: null, choices: { p1: "bench" } }),
		);
		expect(
			storage().getItem(teamScoped(STORAGE_KEYS.matchStartIntent, team)),
		).toBe(token);
		expect(await consume(team, token)).toBe(false);
	});

	it("rejects clear-before-write interleaving that issues an intent between the two operations", async () => {
		const team = activeTeamId();
		const tabA = sessionStorage;
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		const tabB = sessionStorage;
		clearMatchStartIntent(team);
		vi.stubGlobal("sessionStorage", tabA);
		const token = await issue();
		expect(token).not.toBeNull();
		vi.stubGlobal("sessionStorage", tabB);
		writeItem(teamScoped(STORAGE_KEYS.draft, team), rosterToJson(changedDraft));
		vi.stubGlobal("sessionStorage", tabA);
		expect(await consume(team, token)).toBe(false);
	});

	it("does not issue if the saved pair changes while its digest is being computed", async () => {
		const team = activeTeamId();
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
			async (algorithm, bytes) => {
				writeItem(
					teamScoped(STORAGE_KEYS.draft, team),
					rosterToJson(changedDraft),
				);
				return digest(algorithm, bytes);
			},
		);
		expect(await issue()).toBeNull();
		expect(
			storage().getItem(teamScoped(STORAGE_KEYS.matchStartIntent, team)),
		).toBeNull();
	});

	it("does not consume if the captured pair changes during asynchronous verification", async () => {
		const team = activeTeamId();
		const token = await issue();
		expect(token).not.toBeNull();
		const captured = snapshot(team);
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(
			async (algorithm, bytes) => {
				writeItem(
					teamScoped(STORAGE_KEYS.matchSetup, team),
					JSON.stringify({ rules: null, choices: { p1: "bench" } }),
				);
				return digest(algorithm, bytes);
			},
		);
		expect(await consumeMatchStartIntent(team, token, captured)).toBe(false);
		expect(await consume(team, token)).toBe(false);
	});

	it("refuses team adoption before writing if a prior marker cannot be invalidated", async () => {
		const target = activeTeamId();
		const token = await issue();
		expect(token).not.toBeNull();
		const targetMarker = teamScoped(STORAGE_KEYS.matchStartIntent, target);
		const oldTab = sessionStorage;
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		const shared = storage();
		const remove = shared.removeItem.bind(shared);
		vi.spyOn(shared, "removeItem").mockImplementation((key) => {
			if (key === targetMarker) throw new Error("SecurityError");
			remove(key);
		});
		clearAppData([target]);
		const fresh = createTeam("Fiktivt lag").id;
		saveDraft(changedDraft);
		expect(adoptTeamId(target)).toBe(false);
		expect(activeTeamId()).toBe(fresh);
		expect(readItem(teamScoped(STORAGE_KEYS.draft, fresh))).toBe(
			rosterToJson(changedDraft),
		);
		expect(readItem(teamScoped(STORAGE_KEYS.draft, target))).toBeNull();
		vi.stubGlobal("sessionStorage", oldTab);
		expect(await consume(target, token)).toBe(false);
	});

	it("fails closed if storage cannot store or consume an intent", async () => {
		const team = activeTeamId();
		vi.stubGlobal("sessionStorage", new BrokenStorage());
		expect(await issue()).toBeNull();
		expect(await consume(team, "confirmed")).toBe(false);
		vi.stubGlobal("sessionStorage", new MemoryStorage());
		const token = await issue();
		expect(token).not.toBeNull();
		vi.spyOn(sessionStorage, "removeItem").mockImplementation(() => {
			throw new Error("SecurityError");
		});
		expect(await consume(team, token)).toBe(false);
		expect(
			storage().getItem(teamScoped(STORAGE_KEYS.matchStartIntent, team)),
		).toBeNull();
	});
});
