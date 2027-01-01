import { expect, it, vi } from "vitest";
import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../src/shared/recoveryStorage.js";
import { createEasyBasketballController } from "../../src/sports/basketball/clockController.js";
import { createBasketballHistoryFlow } from "../../src/sports/basketball/historyFlow.js";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";

const id = (n: number) =>
	`00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const scope = {
	teamId: id(1),
	seasonId: id(2),
	profileId: "basketball.easy-basket-orange-u11.v1",
} as const;
const identity = { schemaVersion: 2, matchId: id(3) } as const;
const ready = {
	kind: "legacy",
	session: createBasketballSession(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		scope.profileId,
	),
} as const;
function finish() {
	let state = ready.session;
	for (let period = 1; period <= 8; period++) {
		state = act(state, { type: "start-period" });
		state = act(state, { type: "advance-clock", elapsedSeconds: period * 240 });
		state = act(state, { type: "end-period" });
		if (period === 4)
			state = act(state, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	}
	return { kind: "legacy", session: state } as const;
}
function fixture(initial?: string) {
	let raw = initial;
	const lease: RecoveryLease = {
		kind: "ready",
		key: "history",
		read: vi.fn<RecoveryLease["read"]>(() =>
			raw === undefined ? { kind: "empty" } : { kind: "record", raw },
		),
		write: vi.fn<RecoveryLease["write"]>((value) => {
			raw = String(value);
			return { kind: "written" };
		}),
		remove: vi.fn<RecoveryLease["remove"]>(() => {
			raw = undefined;
			return { kind: "deleted" };
		}),
		release: vi.fn<RecoveryLease["release"]>(async () => ({
			kind: "released",
		})),
	};
	const open = vi.fn<() => Promise<RecoveryOpenResult>>(async () => lease);
	let next = 0;
	const uuid = vi.fn(() => id(++next));
	const flow = createBasketballHistoryFlow({ open, uuid });
	return { flow, lease, open, uuid, raw: () => raw };
}
type Flow = ReturnType<typeof createBasketballHistoryFlow>;
async function prepare(flow: Flow) {
	await flow.open();
	expect(flow.createTeam()).toBe(scope.teamId);
	expect(flow.createSeason(scope.teamId)).toBe(scope.seasonId);
	expect(flow.edit({ kind: "create-profile", scope })).toBe("written");
}
it("does not read, write or generate IDs before explicit opt-in; opening empty is read-only", async () => {
	const { flow, lease, open, uuid, raw } = fixture();
	expect(flow.view()).toEqual({ status: "off", archive: null });
	expect(flow.createTeam()).toBeNull();
	expect(flow.edit({ kind: "create-profile", scope })).toBe("unavailable");
	expect(flow.save(scope, ready, identity, "2026-12-28", "observed")).toBe(
		"unavailable",
	);
	expect(flow.deleteAll()).toBe("unavailable");
	expect(open).not.toHaveBeenCalled();
	expect(uuid).not.toHaveBeenCalled();
	expect(lease.read).not.toHaveBeenCalled();
	await flow.open();
	expect(flow.view()).toMatchObject({
		status: "ready",
		archive: { teams: [] },
	});
	expect(raw()).toBeUndefined();
	expect(lease.write).not.toHaveBeenCalled();
	await flow.close();
	expect(flow.view()).toEqual({ status: "off", archive: null });
	expect(lease.release).toHaveBeenCalledOnce();
});
it("archives only terminal stable-identity matches with explicit valid date and coverage, never raw player data", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const complete = finish();
	const original = raw();
	const writes = vi.mocked(lease.write).mock.calls.length;
	expect(flow.save(scope, ready, identity, "2026-12-28", "observed")).toBe(
		"invalid",
	);
	expect(
		flow.save(scope, complete, { schemaVersion: 1 }, "2026-12-28", "observed"),
	).toBe("invalid");
	expect(
		flow.save(
			scope,
			complete,
			{ schemaVersion: 2, matchId: null },
			"2026-12-28",
			"observed",
		),
	).toBe("invalid");
	expect(flow.save(scope, complete, identity, "", "observed")).toBe("invalid");
	expect(flow.save(scope, complete, identity, "2026-02-31", "observed")).toBe(
		"invalid",
	);
	expect(flow.save(scope, complete, identity, "2026-12-28", "" as never)).toBe(
		"invalid",
	);
	expect(
		flow.save(
			{ ...scope, profileId: "basketball.easy-basket-purple-u12.v1" },
			complete,
			identity,
			"2026-12-28",
			"observed",
		),
	).toBe("invalid");
	expect(raw()).toBe(original);
	expect(lease.write).toHaveBeenCalledTimes(writes);
	expect(flow.save(scope, complete, identity, "2026-12-28", "observed")).toBe(
		"written",
	);
	expect(raw()).not.toContain("playedSeconds");
	expect(raw()).not.toContain("lineup");
	expect(raw()).not.toContain("players");
	expect(flow.statistics(scope, { from: "", to: "" })).toMatchObject({
		completedMatches: 1,
		incompleteMatches: 0,
		measured: {
			playedOpportunities: 5,
			selectedOpportunities: 5,
			maximumMatchSpreadSeconds: 960,
			substitutions: { matched: 1, deviation: 0, unassessed: 0 },
		},
	});
	const saved = raw();
	expect(flow.save(scope, complete, identity, "2026-12-28", "observed")).toBe(
		"unchanged",
	);
	expect(flow.save(scope, complete, identity, "2026-12-27", "observed")).toBe(
		"conflict",
	);
	expect(raw()).toBe(saved);
	expect(lease.write).toHaveBeenCalledTimes(writes + 1);
});
it("separates incomplete facts and filters only the selected scope and inclusive valid period", async () => {
	const { flow, raw } = fixture();
	await prepare(flow);
	const complete = finish();
	expect(flow.save(scope, complete, identity, "2026-12-28", "incomplete")).toBe(
		"written",
	);
	expect(raw()).not.toContain("participation");
	expect(
		flow.save(
			scope,
			complete,
			{ ...identity, matchId: id(4) },
			"2026-12-29",
			"observed",
		),
	).toBe("written");
	expect(
		flow.statistics(scope, { from: "2026-12-28", to: "2026-12-28" }),
	).toEqual({ completedMatches: 0, incompleteMatches: 1, measured: null });
	expect(
		flow.statistics(scope, { from: "2026-12-29", to: "" })?.completedMatches,
	).toBe(1);
	expect(
		flow.statistics(scope, { from: "2026-12-30", to: "2026-12-29" }),
	).toBeNull();
	expect(flow.statistics(scope, { from: "2026-02-31", to: "" })).toBeNull();
	expect(
		flow.statistics({ ...scope, seasonId: id(9) }, { from: "", to: "" }),
	).toBeNull();
	const prior = raw();
	await flow.close();
	expect(raw()).toBe(prior);
	expect(flow.statistics(scope, { from: "", to: "" })).toBeNull();
	await flow.open();
	expect(flow.statistics(scope, { from: "", to: "" })?.incompleteMatches).toBe(
		1,
	);
});
it("preserves bytes and prior view when a write fails; only explicit deletion changes stored history", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const original = raw();
	const previous = flow.view().archive;
	vi.mocked(lease.write).mockReturnValueOnce({ kind: "quota" });
	expect(flow.save(scope, finish(), identity, "2026-12-28", "observed")).toBe(
		"quota",
	);
	expect(flow.view().archive).toEqual(previous);
	expect(raw()).toBe(original);
	expect(flow.save(scope, finish(), identity, "2026-12-28", "observed")).toBe(
		"written",
	);
	expect(
		flow.edit({ kind: "delete-match", scope, matchId: identity.matchId }),
	).toBe("written");
	expect(flow.statistics(scope, { from: "", to: "" })).toEqual({
		completedMatches: 0,
		incompleteMatches: 0,
		measured: null,
	});
	expect(flow.deleteAll()).toBe("deleted");
	expect(raw()).toBeUndefined();
	expect(flow.view().archive?.teams).toEqual([]);
});
it("never silently resets malformed or oversized prior records", async () => {
	for (const initial of ["{", "x".repeat(1024 * 1024 + 1)]) {
		const { flow, lease, raw } = fixture(initial);
		await flow.open();
		expect(flow.view().archive).toBeNull();
		expect(flow.view().status).toBe("invalid");
		expect(flow.createTeam()).toBeNull();
		expect(lease.write).not.toHaveBeenCalled();
		expect(raw()).toBe(initial);
		expect(flow.deleteAll()).toBe("deleted");
		expect(raw()).toBeUndefined();
	}
});
it("handles contended and unavailable open, rejected promise and stale lease after close", async () => {
	const { flow, lease, open } = fixture();
	for (const kind of ["denied", "contended", "unavailable"] as const) {
		open.mockResolvedValueOnce({ kind });
		await flow.open();
		expect(flow.view()).toEqual({ status: kind, archive: null });
	}
	open.mockRejectedValueOnce(new Error("unavailable"));
	await flow.open();
	expect(flow.view().status).toBe("unavailable");
	let resolve!: (value: RecoveryOpenResult) => void;
	open.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done;
		}),
	);
	const pending = flow.open();
	await flow.close();
	resolve(lease);
	await pending;
	expect(lease.release).toHaveBeenCalledOnce();
	expect(lease.read).not.toHaveBeenCalled();
	expect(flow.view()).toEqual({ status: "off", archive: null });
});
it("does not generate a fallback ID when secure generation fails", async () => {
	const { flow, lease, uuid } = fixture();
	await flow.open();
	uuid.mockImplementationOnce(() => {
		throw new Error("crypto");
	});
	expect(flow.createTeam()).toBeNull();
	uuid.mockReturnValueOnce("not-a-uuid");
	expect(flow.createTeam()).toBeNull();
	expect(lease.write).not.toHaveBeenCalled();
});

it("does not delete an unreadable record, but allows an explicitly requested removal of a recognized oversized record", async () => {
	const { flow, lease } = fixture("untouched");
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "unavailable" });
	await flow.open();
	expect(flow.view()).toEqual({ status: "unavailable", archive: null });
	expect(flow.deleteAll()).toBe("unavailable");
	expect(lease.remove).not.toHaveBeenCalled();
	expect(lease.release).toHaveBeenCalledOnce();
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "oversized" });
	await flow.open();
	expect(flow.view()).toEqual({ status: "oversized", archive: null });
	expect(flow.deleteAll()).toBe("deleted");
});

it("rejects externally supplied create/append commands, missing parent and deletion failures without overwriting", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const before = raw();
	expect(flow.edit({ kind: "create-team", teamId: id(9) } as never)).toBe(
		"invalid",
	);
	expect(flow.edit({ kind: "append", scope, record: {} } as never)).toBe(
		"invalid",
	);
	expect(flow.createSeason(id(9))).toBeNull();
	vi.mocked(lease.remove).mockReturnValueOnce({ kind: "unavailable" });
	expect(flow.deleteAll()).toBe("unavailable");
	expect(raw()).toBe(before);
	expect(flow.view()).toEqual({ status: "unavailable", archive: null });
	await flow.open();
	expect(flow.view().archive?.teams).toHaveLength(1);
});

it("does not replace a competing open request while an opening is pending", async () => {
	const { flow, lease, open } = fixture();
	let resolve!: (value: RecoveryOpenResult) => void;
	open.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done;
		}),
	);
	const pending = flow.open();
	await flow.open();
	expect(open).toHaveBeenCalledOnce();
	resolve(lease);
	await pending;
	await flow.open();
	expect(open).toHaveBeenCalledOnce();
	expect(flow.view().status).toBe("ready");
});

it("distinguishes an already archived match in another scope from malformed input", async () => {
	const { flow, raw } = fixture();
	await prepare(flow);
	const complete = finish();
	expect(flow.save(scope, complete, identity, "2026-12-28", "observed")).toBe(
		"written",
	);
	const teamId = flow.createTeam();
	if (teamId === null) throw new Error("team creation failed");
	const seasonId = flow.createSeason(teamId);
	if (seasonId === null) throw new Error("season creation failed");
	const other = { ...scope, teamId, seasonId };
	expect(flow.edit({ kind: "create-profile", scope: other })).toBe("written");
	const before = raw();
	expect(flow.save(other, complete, identity, "2026-12-28", "observed")).toBe(
		"conflict",
	);
	expect(raw()).toBe(before);
	expect(flow.statistics(other, { from: "", to: "" })?.completedMatches).toBe(
		0,
	);
});

it("requires fresh history reconciliation after an unacknowledged mutation", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const write = lease.write;
	const persist = vi.mocked(write).getMockImplementation();
	if (!persist) throw new Error("Missing fixture storage");
	vi.mocked(write).mockImplementationOnce((value) => {
		persist(value);
		return { kind: "unavailable" };
	});
	const before = raw();
	expect(flow.save(scope, finish(), identity, "2026-12-28", "incomplete")).toBe(
		"unavailable",
	);
	const actual = raw();
	expect(actual).not.toBe(before);
	expect(flow.view()).toEqual({ status: "unavailable", archive: null });
	const writes = vi.mocked(write).mock.calls.length;
	expect(flow.edit({ kind: "create-profile", scope })).toBe("unavailable");
	expect(flow.createTeam()).toBeNull();
	expect(flow.deleteAll()).toBe("unavailable");
	expect(lease.remove).not.toHaveBeenCalled();
	expect(write).toHaveBeenCalledTimes(writes);
	expect(raw()).toBe(actual);
	await flow.close();
	await flow.open();
	expect(flow.save(scope, finish(), identity, "2026-12-28", "incomplete")).toBe(
		"unchanged",
	);
	vi.mocked(lease.remove).mockImplementationOnce(() => ({
		kind: "unavailable",
	}));
	expect(flow.deleteAll()).toBe("unavailable");
	expect(flow.view()).toEqual({ status: "unavailable", archive: null });
	expect(flow.deleteAll()).toBe("unavailable");
	expect(lease.remove).toHaveBeenCalledOnce();
	expect(raw()).toBe(actual);
});

function finishAvailability(missedOpportunity: boolean, vacancy = false) {
	let now = 0;
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: scope.profileId,
			selected: [1, 3, 7, 9, 12],
			expectedLater: [20],
			observed: {
				1: "available",
				3: "available",
				7: "available",
				9: "available",
				12: "available",
				20: missedOpportunity ? "notArrived" : "available",
			},
			lineup: [1, 3, 7, 9],
		},
		() => now,
	);
	for (let period = 1; period <= 8; period++) {
		controller.dispatch({ type: "start-period" });
		if (period === 1 && missedOpportunity) {
			now = 5000;
			controller.dispatch({
				type: "observe",
				id: 3,
				status: "unavailable",
				...(vacancy ? {} : { coverId: 12 }),
			});
			now = 10000;
			if (vacancy)
				controller.dispatch({ type: "set-lineup", lineup: [1, 12, 7, 9] });
			controller.dispatch({ type: "observe", id: 3, status: "available" });
			controller.dispatch({ type: "observe", id: 20, status: "available" });
		}
		now = period * 240000;
		controller.dispatch({ type: "end-period" });
	}
	return controller.read();
}

it("archives availability-aware matches with missed opportunity as explicitly incomplete even when the coach requests measured totals", async () => {
	const { flow, raw } = fixture();
	await prepare(flow);
	const measured = finishAvailability(true);
	expect(
		measured.session.players.reduce(
			(sum, player) => sum + player.playedSeconds,
			0,
		),
	).toBe(7680);
	expect(
		flow.save(
			scope,
			{ kind: "availability", projection: measured },
			identity,
			"2026-12-28",
			"observed",
		),
	).toBe("written");
	expect(raw()).not.toContain("playedSeconds");
	expect(raw()).not.toContain("participation");
	expect(flow.statistics(scope, { from: "", to: "" })).toEqual({
		completedMatches: 0,
		incompleteMatches: 1,
		measured: null,
	});
});

it("retains complete v1 archive semantics only for equivalent measured full-court all-present opportunity", async () => {
	const { flow } = fixture();
	await prepare(flow);
	const measured = finishAvailability(false);
	expect(
		flow.save(
			scope,
			{ kind: "availability", projection: measured },
			identity,
			"2026-12-28",
			"observed",
		),
	).toBe("written");
	expect(flow.statistics(scope, { from: "", to: "" })).toMatchObject({
		completedMatches: 1,
		incompleteMatches: 0,
		measured: {
			matchSeconds: 1920,
			playedOpportunities: 4,
			selectedOpportunities: 6,
		},
	});
});

it("cannot fabricate a full-court denominator from a sparse availability projection", async () => {
	const { flow } = fixture();
	await prepare(flow);
	const measured = finishAvailability(true, true);
	expect(
		measured.session.players.reduce(
			(sum, player) => sum + player.playedSeconds,
			0,
		),
	).toBe(7675);
	expect(
		flow.save(
			scope,
			{ kind: "availability", projection: measured },
			identity,
			"2026-12-28",
			"observed",
		),
	).toBe("written");
	expect(flow.statistics(scope, { from: "", to: "" })).toEqual({
		completedMatches: 0,
		incompleteMatches: 1,
		measured: null,
	});
});

it("rejects raw availability sessions that omit measured exclusion despite full-court seconds", async () => {
	const { flow, raw } = fixture();
	await prepare(flow);
	const measured = finishAvailability(true);
	expect(measured.seconds[3]?.unavailable).toBe(5);
	expect(
		measured.session.players.reduce(
			(sum, player) => sum + player.playedSeconds,
			0,
		),
	).toBe(7680);
	const before = raw();
	for (const source of [
		measured.session,
		{ kind: "availability", session: measured.session },
		{ kind: "unknown", session: measured.session },
	]) {
		expect(
			flow.save(scope, source as never, identity, "2026-12-28", "observed"),
		).toBe("invalid");
		expect(raw()).toBe(before);
	}
});
