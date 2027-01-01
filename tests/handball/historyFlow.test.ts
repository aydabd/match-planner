import { expect, it, vi } from "vitest";
import type {
	RecoveryLease,
	RecoveryOpenResult,
} from "../../src/shared/recoveryStorage.js";
import { createHandballHistoryFlow } from "../../src/sports/handball/historyFlow.js";
import {
	applyHandballAction as apply,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";

const id = (n: number) =>
	`00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const scope = {
	teamId: id(1),
	seasonId: id(2),
	profileId: "handball.hf-syd-u11-2026-27.v1",
} as const;
const identity = { version: 2, matchId: id(3) } as const;
const ready = () =>
	createHandballSession(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4, 5, 6, 7],
		1,
		scope.profileId,
	);
const finish = () =>
	apply(apply(ready(), { type: "start-half", elapsedSeconds: 0 }), {
		type: "abandon",
		elapsedSeconds: 30,
	});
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
	let counter = 0;
	const uuid = vi.fn<() => string | null>(() => id(++counter));
	return {
		flow: createHandballHistoryFlow({ open, uuid }),
		open,
		uuid,
		lease,
		raw: () => raw,
	};
}
async function prepare(flow: ReturnType<typeof createHandballHistoryFlow>) {
	await flow.open();
	expect(flow.createTeam()).toBe(scope.teamId);
	expect(flow.createSeason(scope.teamId)).toBe(scope.seasonId);
	expect(flow.edit({ kind: "create-profile", scope })).toBe("written");
}
it("opens only explicitly and does not initialize storage until an edit", async () => {
	const { flow, lease, open, uuid, raw } = fixture();
	expect(flow.view()).toEqual({ status: "off", archive: null });
	expect(flow.createTeam()).toBeNull();
	expect(flow.createSeason(scope.teamId)).toBeNull();
	expect(flow.edit({ kind: "create-profile", scope })).toBe("unavailable");
	expect(flow.save(scope, finish(), identity, "2026-12-28", "incomplete")).toBe(
		"unavailable",
	);
	expect(flow.records(scope, { from: "", to: "" })).toBeNull();
	expect(flow.deleteAll()).toBe("unavailable");
	expect(open).not.toHaveBeenCalled();
	expect(uuid).not.toHaveBeenCalled();
	await flow.open();
	await flow.open();
	expect(raw()).toBeUndefined();
	expect(lease.write).not.toHaveBeenCalled();
	await flow.close();
	expect(flow.view()).toEqual({ status: "off", archive: null });
	expect(lease.release).toHaveBeenCalledOnce();
});
it("saves only stable terminal identities and exact scoped dates and coverage, retries without writes", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const complete = finish();
	const prior = raw();
	expect(flow.save(scope, ready(), identity, "2026-12-28", "incomplete")).toBe(
		"invalid",
	);
	expect(
		flow.save(scope, complete, { version: 1 }, "2026-12-28", "incomplete"),
	).toBe("invalid");
	expect(
		flow.save(
			scope,
			complete,
			{ version: 2, matchId: null },
			"2026-12-28",
			"incomplete",
		),
	).toBe("invalid");
	expect(flow.save(scope, complete, identity, "2026-02-31", "incomplete")).toBe(
		"invalid",
	);
	expect(flow.save(scope, complete, identity, "2026-12-28", "observed")).toBe(
		"invalid",
	);
	expect(raw()).toBe(prior);
	expect(flow.save(scope, complete, identity, "2026-12-28", "incomplete")).toBe(
		"written",
	);
	const saved = raw();
	const writes = vi.mocked(lease.write).mock.calls.length;
	expect(flow.save(scope, complete, identity, "2026-12-28", "incomplete")).toBe(
		"unchanged",
	);
	expect(flow.save(scope, complete, identity, "2026-12-29", "incomplete")).toBe(
		"conflict",
	);
	expect(raw()).toBe(saved);
	expect(lease.write).toHaveBeenCalledTimes(writes);
	expect(
		flow.records(scope, { from: "2026-12-28", to: "2026-12-28" }),
	).toMatchObject([
		{
			playedOn: "2026-12-28",
			coverage: "incomplete",
			facts: { measuredSeconds: 30, phase: "incomplete" },
		},
	]);
	expect(flow.records(scope, { from: "2026-12-29", to: "" })).toEqual([]);
	expect(
		flow.records(scope, { from: "2026-12-30", to: "2026-12-28" }),
	).toBeNull();
	expect(
		flow.edit({ kind: "delete-match", scope, matchId: identity.matchId }),
	).toBe("written");
	expect(flow.records(scope, { from: "", to: "" })).toEqual([]);
});
it("preserves previous bytes on quota and invalid stored data until explicit deletion", async () => {
	const { flow, lease, raw } = fixture();
	await prepare(flow);
	const before = raw();
	const view = flow.view();
	vi.mocked(lease.write).mockReturnValueOnce({ kind: "quota" });
	expect(flow.save(scope, finish(), identity, "2026-12-28", "incomplete")).toBe(
		"quota",
	);
	expect(flow.view()).toEqual(view);
	expect(raw()).toBe(before);
	const bad = fixture('{"schemaVersion":2,"teams":[]}');
	await bad.flow.open();
	expect(bad.flow.view().status).toBe("invalid");
	expect(bad.raw()).toContain('"schemaVersion":2');
	expect(bad.flow.createTeam()).toBeNull();
	expect(bad.lease.write).not.toHaveBeenCalled();
	expect(bad.flow.deleteAll()).toBe("deleted");
	expect(bad.flow.view().status).toBe("ready");
});
it("releases a stale asynchronous lease after closing and never installs it", async () => {
	const { flow, lease, open } = fixture();
	let resolve: (value: RecoveryOpenResult) => void = () => {
		throw new Error("not pending");
	};
	open.mockImplementationOnce(
		() =>
			new Promise((done) => {
				resolve = done;
			}),
	);
	const pending = flow.open();
	await flow.close();
	resolve(lease);
	await pending;
	expect(flow.view()).toEqual({ status: "off", archive: null });
	expect(lease.release).toHaveBeenCalledOnce();
	expect(lease.read).not.toHaveBeenCalled();
});
it("reports unavailable and contended leases without touching bytes, and never invents identities", async () => {
	const { flow, lease, open, uuid } = fixture();
	open.mockRejectedValueOnce(new Error("unavailable"));
	await flow.open();
	expect(flow.view().status).toBe("unavailable");
	open.mockResolvedValueOnce({ kind: "contended" });
	await flow.open();
	expect(flow.view().status).toBe("contended");
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "unavailable" });
	await flow.open();
	expect(flow.view().status).toBe("unavailable");
	expect(lease.release).toHaveBeenCalledOnce();
	await flow.open();
	uuid.mockReturnValueOnce(null);
	expect(flow.createTeam()).toBeNull();
	uuid.mockImplementationOnce(() => {
		throw new Error("no crypto");
	});
	expect(flow.createTeam()).toBeNull();
	expect(lease.write).not.toHaveBeenCalled();
	expect(flow.records(scope, { from: "", to: "" })).toBeNull();
});
it("allows only explicit oversized deletion and reports lease removal failure", async () => {
	const { flow, lease } = fixture();
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "oversized" });
	vi.mocked(lease.remove).mockReturnValueOnce({ kind: "unavailable" });
	await flow.open();
	expect(flow.view().status).toBe("oversized");
	expect(flow.deleteAll()).toBe("unavailable");
	expect(flow.view().status).toBe("unavailable");
	expect(flow.deleteAll()).toBe("unavailable");
	expect(lease.remove).toHaveBeenCalledOnce();
	vi.mocked(lease.read).mockReturnValueOnce({ kind: "oversized" });
	await flow.open();
	expect(flow.view().status).toBe("oversized");
	expect(flow.deleteAll()).toBe("deleted");
	expect(flow.view().status).toBe("ready");
});
it("retains fully observed facts and explicit incomplete coverage without inventing match facts", async () => {
	const { flow } = fixture();
	await prepare(flow);
	const complete = apply(
		apply(
			apply(apply(ready(), { type: "start-half", elapsedSeconds: 0 }), {
				type: "end-half",
				elapsedSeconds: 1200,
			}),
			{ type: "start-half", elapsedSeconds: 0 },
		),
		{ type: "end-half", elapsedSeconds: 1200 },
	);
	expect(flow.save(scope, complete, identity, "2026-12-28", "observed")).toBe(
		"written",
	);
	expect(
		flow.save(
			scope,
			complete,
			{ version: 2, matchId: id(4) },
			"2026-12-29",
			"incomplete",
		),
	).toBe("written");
	expect(flow.records(scope, { from: "", to: "" })).toMatchObject([
		{
			coverage: "observed",
			facts: { measuredSeconds: 2400, participationQuality: "measured" },
		},
		{
			coverage: "incomplete",
			facts: { measuredSeconds: 2400, participationQuality: "measured" },
		},
	]);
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
