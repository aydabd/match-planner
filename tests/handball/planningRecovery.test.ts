import { afterEach, expect, it, vi } from "vitest";
import {
	openRecovery,
	type RecoveryLease,
} from "../../src/shared/recoveryStorage.js";
import {
	applyHandballAction,
	availabilityObservation,
	createHandballSession,
} from "../../src/sports/handball/matchSession.js";
import { createPlanningRecovery } from "../../src/sports/handball/planningRecovery.js";
import {
	appendOrderedHandballAction,
	beginOrderedHandballJournal,
	prepareOrderedHandballAction,
} from "../../src/sports/handball/recoveryJournal.js";
import { readPlanningHandballSnapshot } from "../../src/sports/handball/recoverySnapshot.js";

const matchId = "a1234567-1234-4123-8123-123456789abc";
const profileId = "handball.hf-syd-u11-2026-27.v1";
const scope = { matchId, profileId } as const;
const roster = [1, 2, 3, 4, 5, 6, 7, 8];
const lineup = roster.slice(0, 7);
const session = createHandballSession(roster, lineup, 1, profileId);
const origin = "https://aydabd.github.io";
const location = {
	origin,
	productionOrigin: origin,
	mount: "/match-planner",
	sport: "handball",
	pathname: "/match-planner/handball/",
};
const plan = (goalkeeper = 1) => ({
	actionIndex: 0,
	participation: Object.fromEntries(roster.map((id) => [id, "available"])),
	lineup,
	goalkeeper,
});
const journal = JSON.parse(
	beginOrderedHandballJournal(
		matchId,
		JSON.stringify({
			version: 1,
			profileId,
			roster,
			lineup,
			goalkeeper: 1,
			actions: [],
		}),
	),
);
function raw(acceptedPlans: unknown = [plan()], extra: object = {}) {
	return JSON.stringify({
		version: 4,
		confirmed: true,
		journal,
		acceptedPlans,
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
		...extra,
	});
}
const leases: RecoveryLease[] = [];
afterEach(async () => {
	await Promise.all(leases.splice(0).map((lease) => lease.release()));
});
async function fixture(initial: string | null = null, maxCharacters = 300_000) {
	const records = new Map<string, string>();
	const storage = {
		getItem: vi.fn((key: string) => records.get(key) ?? null),
		setItem: vi.fn(
			(key: string, value: string) => void records.set(key, value),
		),
		removeItem: vi.fn((key: string) => void records.delete(key)),
	};
	const lease = await openRecovery(location, {
		persistent: () => storage,
		session: () => storage,
		locks: () => ({ request: async (name, _, callback) => callback({ name }) }),
		maxCharacters,
	});
	if (lease.kind !== "ready") throw new Error("Expected lease");
	leases.push(lease);
	if (initial !== null) records.set(lease.key, initial);
	return { lease, records, storage };
}
function stage(
	coordinator: ReturnType<typeof createPlanningRecovery>,
	candidate: string,
) {
	const result = coordinator.stage("planning", candidate, session);
	if (result.kind !== "staged") throw new Error(`Not staged: ${result.kind}`);
	return result.stage;
}
it("publishes a complete snapshot only after the lease acknowledges one write", async () => {
	const { lease, storage } = await fixture();
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: null,
	});
	const candidate = raw();
	const staged = stage(coordinator, candidate);
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(await coordinator.commit(staged)).toMatchObject({
		kind: "written",
		raw: candidate,
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
	expect(storage.removeItem).not.toHaveBeenCalled();
	expect(await coordinator.commit(staged)).toEqual({ kind: "conflict" });
	expect(storage.setItem).toHaveBeenCalledTimes(1);
});
it("rejects an equal-count divergent predecessor without writing or publishing", async () => {
	const predecessor = raw();
	const { lease, records, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const staged = stage(coordinator, raw([plan(), plan(2)]));
	records.set(lease.key, raw([plan(2)]));
	expect(await coordinator.commit(staged)).toEqual({ kind: "conflict" });
	expect(storage.setItem).not.toHaveBeenCalled();
});
it("uses explicit local-only acknowledgement with no lease", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: null,
	});
	const candidate = raw();
	expect(await coordinator.commit(stage(coordinator, candidate))).toMatchObject(
		{ kind: "local-only", raw: candidate },
	);
	expect(coordinator.stage("planning", candidate, session)).toEqual({
		kind: "unchanged",
	});
});
it("does not rewrite quarantined audit while actual recovery remains readable", async () => {
	const predecessor = raw({ damaged: true });
	const { lease, storage } = await fixture(predecessor);
	expect(readPlanningHandballSnapshot(predecessor)).toMatchObject({
		status: "valid",
		session,
		planning: { status: "damaged" },
	});
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	expect(coordinator.stage("planning", raw(), session)).toEqual({
		kind: "invalid",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
});
it("keeps prior state after quota and does not retry automatically", async () => {
	const predecessor = raw();
	const { lease, records, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const staged = stage(coordinator, raw([plan(), plan(2)]));
	storage.setItem.mockImplementationOnce(() => {
		throw Object.assign(new Error(), { name: "QuotaExceededError" });
	});
	expect(await coordinator.commit(staged)).toEqual({ kind: "quota" });
	expect(records.get(lease.key)).toBe(predecessor);
	expect(storage.setItem).toHaveBeenCalledTimes(1);
	expect(await coordinator.commit(staged)).toEqual({ kind: "conflict" });
});
it("pauses and releases after unacknowledged mutation", async () => {
	const predecessor = raw();
	const { lease, records, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const candidate = raw([plan(), plan(2)]);
	const staged = stage(coordinator, candidate);
	storage.getItem
		.mockReturnValueOnce(predecessor)
		.mockReturnValueOnce(predecessor);
	expect(await coordinator.commit(staged)).toEqual({ kind: "unavailable" });
	expect(records.get(lease.key)).toBe(candidate);
	expect(lease.read()).toEqual({ kind: "released" });
	expect(coordinator.stage("planning", candidate, session)).toEqual({
		kind: "unavailable",
	});
});
it("denies cross-coordinator and stale deletion", async () => {
	const predecessor = raw();
	const { lease, records, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const other = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const deletion = coordinator.stageDelete();
	if (deletion.kind !== "staged") throw new Error("Expected deletion stage");
	expect(await other.commit(deletion.stage)).toEqual({ kind: "conflict" });
	records.set(lease.key, raw([plan(2)]));
	expect(await coordinator.commit(deletion.stage)).toEqual({
		kind: "conflict",
	});
	expect(storage.removeItem).not.toHaveBeenCalled();
});

it("rejects a wrong expected lease key for writes and deletion", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location: {
			...location,
			pathname: `/match-planner/pulls/12/commits/sha-${"a".repeat(40)}/handball/`,
		},
		lease,
		raw: predecessor,
	});
	expect(
		coordinator.stage("planning", raw([plan(), plan(2)]), session),
	).toEqual({ kind: "invalid" });
	expect(coordinator.stageDelete()).toEqual({ kind: "invalid" });
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(storage.removeItem).not.toHaveBeenCalled();
});
it("does not resurrect a staged empty predecessor after explicit deletion", async () => {
	const { lease, storage } = await fixture();
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: null,
	});
	const first = stage(coordinator, raw());
	const stale = stage(coordinator, raw());
	expect(await coordinator.commit(first)).toMatchObject({ kind: "written" });
	const deletion = coordinator.stageDelete();
	if (deletion.kind !== "staged") throw new Error("Expected deletion stage");
	expect(await coordinator.commit(deletion.stage)).toEqual({ kind: "deleted" });
	expect(await coordinator.commit(stale)).toEqual({ kind: "conflict" });
	expect(storage.setItem).toHaveBeenCalledTimes(1);
	expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(lease.key);
});
it.each([
	"malformed",
	"unknown-plans",
	"missing-attack",
	"invalid-attack",
] as const)("rejects %s predecessor without overwriting", async (kind) => {
	let predecessor: string;
	switch (kind) {
		case "malformed":
			predecessor = "{}";
			break;
		case "unknown-plans":
			predecessor = raw(undefined, { acceptedPlans: undefined });
			break;
		case "missing-attack":
			predecessor = raw([plan()], { attackPlan: undefined });
			break;
		case "invalid-attack":
			predecessor = raw([plan()], {
				attackPlan: { enabled: true, placements: { V6: 999 } },
			});
			break;
	}
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: predecessor,
	});
	expect(coordinator.stage("planning", raw(), session)).toEqual({
		kind: "invalid",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
});
it("keeps prior snapshot when the lease is released or candidate oversized", async () => {
	const predecessor = raw();
	const oversized = await fixture(predecessor, predecessor.length);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease: oversized.lease,
		raw: predecessor,
	});
	const next = raw([plan(), plan(2)]);
	expect(await coordinator.commit(stage(coordinator, next))).toEqual({
		kind: "oversized",
	});
	expect(oversized.records.get(oversized.lease.key)).toBe(predecessor);
	const staged = stage(coordinator, next);
	await oversized.lease.release();
	expect(await coordinator.commit(staged)).toEqual({ kind: "released" });
	expect(oversized.storage.setItem).not.toHaveBeenCalled();
});
const kickoff = { type: "start-half", elapsedSeconds: 0 } as const;
const clock = { type: "advance-clock", elapsedSeconds: 30 } as const;
function append(
	before: unknown,
	action: Parameters<typeof prepareOrderedHandballAction>[1],
): unknown {
	const encoded = JSON.stringify(before);
	return JSON.parse(
		appendOrderedHandballAction(
			encoded,
			prepareOrderedHandballAction(encoded, action),
		),
	);
}
it("does not infer an accepted kickoff from an explicit empty history", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([]),
	});
	expect(
		coordinator.stage(
			"kickoff",
			raw([], { journal: append(journal, kickoff) }),
			applyHandballAction(session, kickoff),
		),
	).toEqual({ kind: "invalid" });
});
it("permits an exact accepted kickoff and later actual elapsed time", async () => {
	const observe = availabilityObservation(
		session,
		lineup,
		"unknown",
		"available",
		0,
		false,
	);
	const readyJournal = append(journal, observe);
	const ready = applyHandballAction(session, observe);
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { journal: readyJournal }),
	});
	const startedJournal = append(readyJournal, kickoff);
	const startedSession = applyHandballAction(ready, kickoff);
	const started = coordinator.stage(
		"kickoff",
		raw([plan()], { journal: startedJournal }),
		startedSession,
	);
	if (started.kind !== "staged") throw new Error("Expected kickoff stage");
	expect(await coordinator.commit(started.stage)).toMatchObject({
		kind: "local-only",
	});
	const advancedSession = applyHandballAction(startedSession, clock);
	const advanced = coordinator.stageActual(
		clock,
		raw([plan()], { journal: append(startedJournal, clock) }),
		advancedSession,
	);
	if (advanced.kind !== "staged") throw new Error("Expected actual stage");
	expect(await coordinator.commit(advanced.stage)).toMatchObject({
		kind: "local-only",
		recovery: { session: advancedSession },
	});
});
it("rejects new kickoff at revision capacity but does not stop actual officiating", async () => {
	const plans = Array.from({ length: 64 }, (_, i) => plan((i % 2) + 1));
	const full = raw(plans);
	const ready = createPlanningRecovery(scope, { kind: "disabled", raw: full });
	const startedJournal = append(journal, kickoff),
		startedSession = applyHandballAction(session, kickoff);
	const startedRaw = raw(plans, { journal: startedJournal });
	expect(ready.stage("kickoff", startedRaw, startedSession)).toEqual({
		kind: "full",
	});
	const active = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: startedRaw,
	});
	const advancedSession = applyHandballAction(startedSession, clock);
	const advanced = active.stageActual(
		clock,
		raw(plans, { journal: append(startedJournal, clock) }),
		advancedSession,
	);
	if (advanced.kind !== "staged")
		throw new Error("Actual time should still stage");
	expect(await active.commit(advanced.stage)).toMatchObject({
		kind: "local-only",
		recovery: { session: advancedSession },
	});
});

it("denies a captured empty predecessor when a record already exists", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: null,
	});
	expect(await coordinator.commit(stage(coordinator, predecessor))).toEqual({
		kind: "conflict",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
});
it("pauses before writing if the predecessor cannot be reread", async () => {
	const predecessor = raw();
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: predecessor,
	});
	const staged = stage(coordinator, raw([plan(), plan(2)]));
	storage.getItem.mockImplementationOnce(() => {
		throw new Error("Unavailable");
	});
	expect(await coordinator.commit(staged)).toEqual({ kind: "unavailable" });
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(predecessor);
	expect(lease.read()).toEqual({ kind: "released" });
});
it("rejects semantic no-op reserialization instead of rewriting bytes", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: predecessor,
	});
	const decoded = readPlanningHandballSnapshot(predecessor);
	if (decoded.status !== "valid") throw new Error("Expected valid predecessor");
	const reordered = JSON.stringify(decoded.snapshot);
	expect(reordered).not.toBe(predecessor);
	expect(coordinator.stage("planning", reordered, session)).toEqual({
		kind: "unchanged",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
});
it("does not alter a tactical history prefix during an actual action", () => {
	const startedJournal = append(journal, kickoff);
	const started = applyHandballAction(session, kickoff);
	const predecessor = raw([plan()], {
		journal: startedJournal,
		tacticalHistory: { coverage: "complete", revisions: [] },
	});
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	expect(
		coordinator.stageActual(
			clock,
			raw([plan()], {
				journal: append(startedJournal, clock),
				tacticalHistory: undefined,
			}),
			applyHandballAction(started, clock),
		),
	).toEqual({ kind: "invalid" });
});
it("rejects historical plan replacement, even with the same revision count", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	expect(coordinator.stage("planning", raw([plan(2)]), session)).toEqual({
		kind: "invalid",
	});
});
it("rejects explicit kickoff and planning writes after capacity is exhausted", () => {
	const plans = Array.from({ length: 64 }, (_, i) => plan((i % 2) + 1));
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(plans),
	});
	expect(
		coordinator.stage("planning", raw([...plans, plan()]), session),
	).toEqual({ kind: "full" });
});
it.each([undefined, { damaged: true }])(
	"retains separately recoverable actual history when planning audit is %j",
	async (acceptedPlans) => {
		const startedJournal = append(journal, kickoff);
		const started = applyHandballAction(session, kickoff);
		const predecessor = raw([], { journal: startedJournal, acceptedPlans });
		const { lease, storage, records } = await fixture(predecessor);
		const recovered = readPlanningHandballSnapshot(predecessor);
		expect(recovered).toMatchObject({
			status: "valid",
			session: started,
			planning: { status: acceptedPlans === undefined ? "unknown" : "damaged" },
		});
		const coordinator = createPlanningRecovery(scope, {
			kind: "leased",
			lease,
			location,
			raw: predecessor,
		});
		const actual = applyHandballAction(started, clock);
		expect(
			coordinator.stageActual(
				clock,
				raw([], { journal: append(startedJournal, clock), acceptedPlans }),
				actual,
			),
		).toEqual({
			kind: "actual-incomplete",
			reason: acceptedPlans === undefined ? "unknown-audit" : "damaged-audit",
			session: actual,
		});
		expect(actual).toMatchObject({ elapsedSeconds: 30, measuredSeconds: 30 });
		expect(storage.setItem).not.toHaveBeenCalled();
		expect(records.get(lease.key)).toBe(predecessor);
	},
);
it("does not write a planning candidate that changes settings without an action or revision", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	expect(
		coordinator.stage(
			"planning",
			raw([plan()], {
				review: { enabled: true, intervalMinutes: 5, estimateEnabled: false },
			}),
			session,
		),
	).toEqual({ kind: "invalid" });
});
it("does not delete a valid snapshot for another match", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(
		{ ...scope, matchId: "b1234567-1234-4123-8123-123456789abc" },
		{ kind: "leased", lease, location, raw: predecessor },
	);
	expect(coordinator.stageDelete()).toEqual({ kind: "invalid" });
	expect(storage.removeItem).not.toHaveBeenCalled();
});
it("writes a same-match roster amendment at the next ordered action", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const amendedJournal = append(journal, {
		type: "roster-amendment",
		outgoing: 8,
		incoming: 9,
	});
	const amended = raw([plan()], { journal: amendedJournal });
	const replay = readPlanningHandballSnapshot(amended);
	if (replay.status !== "valid")
		throw new Error("Expected valid amended actual session");
	const staged = coordinator.stage("planning", amended, replay.session);
	if (staged.kind !== "staged") throw new Error(`Not staged: ${staged.kind}`);
	expect(await coordinator.commit(staged.stage)).toMatchObject({
		kind: "written",
		recovery: {
			planning: {
				status: "valid",
				history: {
					scope: { rosterRevision: 2, roster: [1, 2, 3, 4, 5, 6, 7, 9] },
					revisions: [{ sequence: 1 }],
				},
			},
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, amended);
});

it("blocks unknown actual eligibility at accepted kickoff", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	expect(
		coordinator.stage(
			"kickoff",
			raw([plan()], { journal: append(journal, kickoff) }),
			applyHandballAction(session, kickoff),
		),
	).toEqual({ kind: "invalid" });
});
it("blocks unrelated review and attack settings piggybacked on a valid plan revision", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	for (const extra of [
		{ review: { enabled: true, intervalMinutes: 5, estimateEnabled: false } },
		{ attackPlan: { enabled: true, placements: { V6: 2 } } },
	]) {
		expect(
			coordinator.stage("planning", raw([plan(), plan(2)], extra), session),
		).toEqual({ kind: "invalid" });
	}
});
it("blocks unrelated attack and review settings on valid initial seed", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: null,
	});
	for (const extra of [
		{ review: { enabled: true, intervalMinutes: 5, estimateEnabled: false } },
		{ attackPlan: { enabled: true, placements: { V6: 2 } } },
	]) {
		expect(
			coordinator.stage("planning", raw([plan()], extra), session),
		).toEqual({ kind: "invalid" });
	}
});
it("stages observed ready availability without changing planned participation", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	const observe = availabilityObservation(
		session,
		lineup,
		"unknown",
		"available",
		0,
		false,
	);
	const observed = applyHandballAction(session, observe);
	const result = coordinator.stageActual(
		observe,
		raw([plan()], { journal: append(journal, observe) }),
		observed,
	);
	if (result.kind !== "staged") throw new Error(`Not staged: ${result.kind}`);
	expect(await coordinator.commit(result.stage)).toMatchObject({
		kind: "local-only",
		recovery: {
			session: observed,
			planning: { status: "valid", history: { revisions: [{ sequence: 1 }] } },
		},
	});
});
it("continues independently after a full action journal without rewriting audit", async () => {
	const actions = Array.from({ length: 1024 }, (_, actionIndex) => ({
		matchId,
		profileId,
		actionIndex,
		rosterRevision: 1,
		action:
			actionIndex === 0
				? kickoff
				: { type: "advance-clock", elapsedSeconds: actionIndex },
	}));
	const full = raw([plan()], { journal: { ...journal, actions } });
	const recovered = readPlanningHandballSnapshot(full);
	if (recovered.status !== "valid")
		throw new Error("Expected valid full journal");
	const { lease, storage, records } = await fixture(full);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: full,
	});
	const first = { type: "advance-clock", elapsedSeconds: 1024 } as const;
	const advanced = applyHandballAction(recovered.session, first);
	expect(coordinator.stageActual(first, null, advanced)).toEqual({
		kind: "actual-incomplete",
		reason: "capacity",
		session: advanced,
	});
	const next = { type: "advance-clock", elapsedSeconds: 1025 } as const;
	const continued = applyHandballAction(advanced, next);
	expect(coordinator.stageActual(next, null, continued)).toEqual({
		kind: "actual-incomplete",
		reason: "capacity",
		session: continued,
	});
	const stop = {
		type: "stop-clock",
		elapsedSeconds: 1025,
		reason: "other",
	} as const;
	const stopped = applyHandballAction(continued, stop);
	expect(coordinator.stageActual(stop, null, stopped)).toEqual({
		kind: "actual-incomplete",
		reason: "capacity",
		session: stopped,
	});
	const resume = { type: "resume-clock", elapsedSeconds: 1025 } as const;
	const resumed = applyHandballAction(stopped, resume);
	expect(coordinator.stageActual(resume, null, resumed)).toEqual({
		kind: "actual-incomplete",
		reason: "capacity",
		session: resumed,
	});
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(full);
});
it("does not infer an actual continuation from a forged session", () => {
	const startedJournal = append(journal, kickoff);
	const active = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([], { journal: startedJournal, acceptedPlans: undefined }),
	});
	expect(active.stageActual(clock, null, session)).toEqual({ kind: "invalid" });
});
it("blocks fabricated initial tactical revision", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: null,
	});
	const tacticalHistory = {
		coverage: "complete",
		revisions: [
			{
				sequence: 1,
				prior: 0,
				actionIndex: 0,
				provenance: "planned",
				before: {},
				after: { V6: 2 },
			},
		],
	};
	expect(
		coordinator.stage("planning", raw([plan()], { tacticalHistory }), session),
	).toEqual({ kind: "invalid" });
});

it("declines repeated ready lineup facts without consuming action or plan capacity", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const sameLineup = {
		type: "set-lineup",
		lineup,
		goalkeeper: 1,
		elapsedSeconds: 0,
	} as const;
	const reordered = { ...sameLineup, lineup: [...lineup].reverse() };
	for (const action of [sameLineup, reordered]) {
		const duplicateJournal = append(journal, action);
		expect(
			coordinator.stage(
				"planning",
				raw([plan()], { journal: duplicateJournal }),
				session,
			),
		).toEqual({ kind: "invalid" });
		expect(
			coordinator.stage(
				"planning",
				raw([plan(), { ...plan(2), actionIndex: 1 }], {
					journal: duplicateJournal,
				}),
				session,
			),
		).toEqual({ kind: "invalid" });
	}
	expect(storage.setItem).not.toHaveBeenCalled();
	const legitimate = raw([plan(), plan(2)]);
	expect(
		await coordinator.commit(stage(coordinator, legitimate)),
	).toMatchObject({ kind: "written", raw: legitimate });
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(
		lease.key,
		legitimate,
	);
});

it.each([
	{ lineup: [1, 2, 3, 4, 5, 6, 8], goalkeeper: 1 },
	{ lineup, goalkeeper: 2 },
])(
	"accepts a meaningful ready lineup or keeper change: %j",
	async ({ lineup, goalkeeper }) => {
		const coordinator = createPlanningRecovery(scope, {
			kind: "disabled",
			raw: raw(),
		});
		const change = {
			type: "set-lineup",
			lineup,
			goalkeeper,
			elapsedSeconds: 0,
		} as const;
		const actual = applyHandballAction(session, change);
		const candidate = raw([plan()], { journal: append(journal, change) });
		const staged = coordinator.stage("planning", candidate, actual);
		if (staged.kind !== "staged") throw new Error(`Not staged: ${staged.kind}`);
		expect(await coordinator.commit(staged.stage)).toMatchObject({
			kind: "local-only",
			recovery: { session: actual },
		});
	},
);

it("rejects an unchanged actual lineup yet retains a genuine elapsed-time observation", async () => {
	const startedJournal = append(journal, kickoff);
	const started = applyHandballAction(session, kickoff);
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { journal: startedJournal }),
	});
	const duplicate = {
		type: "set-lineup",
		lineup,
		goalkeeper: 1,
		elapsedSeconds: 0,
	} as const;
	expect(
		coordinator.stageActual(
			duplicate,
			raw([plan()], { journal: append(startedJournal, duplicate) }),
			started,
		),
	).toEqual({ kind: "invalid" });
	const elapsed = { ...duplicate, elapsedSeconds: 30 };
	const actual = applyHandballAction(started, elapsed);
	const staged = coordinator.stageActual(
		elapsed,
		raw([plan()], { journal: append(startedJournal, elapsed) }),
		actual,
	);
	if (staged.kind !== "staged") throw new Error(`Not staged: ${staged.kind}`);
	expect(await coordinator.commit(staged.stage)).toMatchObject({
		kind: "local-only",
		recovery: { session: { elapsedSeconds: 30, measuredSeconds: 30 } },
	});
});

it("rejects repeated or same-status readiness observations without changing the audit", async () => {
	const observe = availabilityObservation(
		session,
		lineup,
		"unknown",
		"available",
		0,
		false,
	);
	const observed = applyHandballAction(session, observe);
	const observedJournal = append(journal, observe);
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { journal: observedJournal }),
	});
	expect(coordinator.stageActual(observe, null, observed)).toEqual({
		kind: "invalid",
	});
	const noChange = {
		...availabilityObservation(
			observed,
			[2],
			"available",
			"available",
			0,
			false,
		),
	};
	expect(coordinator.stageActual(noChange, null, observed)).toEqual({
		kind: "invalid",
	});
});
