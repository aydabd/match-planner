import { afterEach, expect, it, vi } from "vitest";
import {
	openRecovery,
	type RecoveryLease,
} from "../../src/shared/recoveryStorage.js";
import {
	createPlan,
	suggestRoles,
} from "../../src/sports/handball/attackingPlan.js";
import { restoreMatchPlanDraft } from "../../src/sports/handball/matchPlan.js";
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
		const availability = availabilityObservation(
			started,
			[8],
			"unknown",
			"available",
			0,
			false,
		);
		expect(
			coordinator.stageActual(
				availability,
				null,
				applyHandballAction(started, availability),
			),
		).toEqual({ kind: "invalid" });
		expect(
			coordinator.stageActual(
				availability,
				raw([], {
					journal: append(startedJournal, availability),
					acceptedPlans,
				}),
				applyHandballAction(started, availability),
			),
		).toEqual({ kind: "invalid" });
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
	const availability = availabilityObservation(
		recovered.session,
		[8],
		"unknown",
		"available",
		1024,
		false,
	);
	expect(
		coordinator.stageActual(
			availability,
			null,
			applyHandballAction(recovered.session, availability),
		),
	).toEqual({ kind: "invalid" });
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

it("acknowledges the accepted lineup and first kickoff in one complete write", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const readyJournal = append(journal, observed);
	const predecessor = raw([accepted], { journal: readyJournal });
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const change = {
		type: "set-lineup",
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const started = applyHandballAction(
		applyHandballAction(ready, change),
		kickoff,
	);
	const candidate = raw([accepted], {
		journal: append(append(readyJournal, change), kickoff),
	});
	const pending = coordinator.stage("kickoff", candidate, started);
	expect(pending.kind).toBe("staged");
	if (pending.kind !== "staged") throw new Error("Expected atomic kickoff");
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: { session: started },
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
	expect(started.measuredSeconds).toBe(0);
	expect(started.events[started.events.length - 1]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "confirmed-at-time",
	});
	expect(await coordinator.commit(pending.stage)).toEqual({ kind: "conflict" });
});

it("records explicit observed kickoff with unknown eligibility without promoting it", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const predecessor = raw([accepted]);
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const change = {
		type: "set-lineup",
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const started = applyHandballAction(
		applyHandballAction(session, change),
		kickoff,
	);
	const candidate = raw([accepted], {
		journal: append(append(journal, change), kickoff),
	});
	expect(coordinator.stage("kickoff", candidate, started)).toEqual({
		kind: "invalid",
	});
	const observed = coordinator.stage("observed-kickoff", candidate, started);
	if (observed.kind !== "staged")
		throw new Error("Expected explicit observed kickoff");
	expect(await coordinator.commit(observed.stage)).toMatchObject({
		kind: "written",
		recovery: { session: started },
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
	expect(started.events[started.events.length - 1]).toMatchObject({
		type: "start-half",
		eligibilityAssessment: "unknown",
	});
	expect(
		started.players.every((player) => player.availability === "unknown"),
	).toBe(true);
});

it("does not write any partial or stale kickoff after a failed acknowledgement", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const readyJournal = append(journal, observed);
	const predecessor = raw([accepted], { journal: readyJournal });
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const change = {
		type: "set-lineup",
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const selected = applyHandballAction(ready, change);
	const selectedJournal = append(readyJournal, change);
	expect(
		coordinator.stage(
			"kickoff",
			raw([accepted], { journal: selectedJournal }),
			selected,
		),
	).toEqual({ kind: "invalid" });
	const started = applyHandballAction(selected, kickoff);
	const candidate = raw([accepted], {
		journal: append(selectedJournal, kickoff),
	});
	const pending = coordinator.stage("kickoff", candidate, started);
	if (pending.kind !== "staged") throw new Error("Expected kickoff stage");
	storage.setItem.mockImplementationOnce(() => {
		throw Object.assign(new Error(), { name: "QuotaExceededError" });
	});
	expect(await coordinator.commit(pending.stage)).toEqual({ kind: "quota" });
	expect(records.get(lease.key)).toBe(predecessor);
	expect(
		readPlanningHandballSnapshot(records.get(lease.key) ?? ""),
	).toMatchObject({ status: "valid", session: ready });
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
	expect(await coordinator.commit(pending.stage)).toEqual({ kind: "conflict" });
});

it("declines a two-action kickoff when the journal has space for only one", async () => {
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const actions = Array.from({ length: 1023 }, (_, actionIndex) => ({
		matchId,
		profileId,
		actionIndex,
		rosterRevision: 1,
		action:
			actionIndex === 0
				? observed
				: {
						type: "set-lineup",
						lineup,
						goalkeeper: actionIndex % 2 === 0 ? 1 : 2,
						elapsedSeconds: 0,
					},
	}));
	const readyJournal = { ...journal, actions };
	const predecessor = raw([accepted], { journal: readyJournal });
	const recovered = readPlanningHandballSnapshot(predecessor);
	if (recovered.status !== "valid")
		throw new Error("Expected valid near-cap journal");
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const change = {
		type: "set-lineup",
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const selected = applyHandballAction(recovered.session, change);
	const partial = append(readyJournal, change);
	expect(
		coordinator.stage(
			"kickoff",
			raw([accepted], { journal: partial }),
			selected,
		),
	).toEqual({ kind: "invalid" });
	expect(() => append(partial, kickoff)).toThrow();
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(predecessor);
});

it("promotes a verified ready legacy record only together with the first explicitly accepted plan", async () => {
	const predecessor = JSON.stringify({
		version: 2,
		matchId,
		confirmed: true,
		journal: journal.legacy,
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
	});
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	expect(coordinator.stage("planning", raw(), session)).toEqual({
		kind: "invalid",
	});
	expect(coordinator.stage("promote", raw([]), session)).toEqual({
		kind: "invalid",
	});
	const pending = coordinator.stage("promote", raw(), session);
	if (pending.kind !== "staged")
		throw new Error("Expected explicit legacy promotion");
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: raw(),
		recovery: {
			session,
			planning: { status: "valid", history: { revisions: [{ sequence: 1 }] } },
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, raw());
});

it("retains the exact ready observations and existing review and tactical settings during promotion", async () => {
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const legacy = { ...journal.legacy, version: 2, actions: [observed] };
	const old = {
		version: 3,
		identity: { version: 2, matchId },
		confirmed: true,
		journal: legacy,
		attackPlan: { enabled: true, placements: { V6: 2 } },
		review: { enabled: true, intervalMinutes: 5, estimateEnabled: false },
		tacticalHistory: { coverage: "complete", revisions: [] },
	};
	const predecessor = JSON.stringify(old);
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const upgraded = {
		journal: JSON.parse(
			beginOrderedHandballJournal(matchId, JSON.stringify(legacy)),
		),
		attackPlan: old.attackPlan,
		review: old.review,
		tacticalHistory: old.tacticalHistory,
	};
	expect(coordinator.stage("promote", raw([plan()], upgraded), ready)).toEqual({
		kind: "invalid",
	});
	const accepted = [{ ...plan(), actionIndex: 1 }];
	expect(
		coordinator.stage(
			"promote",
			raw(accepted, {
				...upgraded,
				review: {
					enabled: false,
					intervalMinutes: null,
					estimateEnabled: false,
				},
			}),
			ready,
		),
	).toEqual({ kind: "invalid" });
	const candidate = raw(accepted, upgraded);
	const pending = coordinator.stage("promote", candidate, ready);
	if (pending.kind !== "staged")
		throw new Error("Expected preserved legacy promotion");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: { session: ready, planning: { status: "valid", anchors: [1] } },
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it.each([
	"unidentified",
	"null-identity",
	"wrong-match",
	"damaged-tactics",
	"active",
] as const)("does not promote a %s legacy record", async (kind) => {
	const old = {
		version: 2,
		matchId,
		confirmed: true,
		journal: journal.legacy,
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
	};
	const { matchId: _, ...unidentified } = old;
	const previous =
		kind === "unidentified"
			? { ...unidentified, version: 1 }
			: kind === "null-identity"
				? { ...old, matchId: null }
				: kind === "wrong-match"
					? { ...old, matchId: "b1234567-1234-4123-8123-123456789abc" }
					: kind === "damaged-tactics"
						? {
								...unidentified,
								version: 3,
								identity: { version: 2, matchId },
								tacticalHistory: { damaged: true },
							}
						: { ...old, journal: { ...journal.legacy, actions: [kickoff] } };
	const predecessor = JSON.stringify(previous);
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	expect(coordinator.stage("promote", raw(), session)).toEqual({
		kind: "invalid",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(predecessor);
});

it("enables saving only by acknowledging the exact locally committed snapshot into an empty scoped lease", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: null,
		location,
	});
	const local = raw();
	const committed = await coordinator.commit(stage(coordinator, local));
	expect(committed.kind).toBe("local-only");
	const stale = stage(coordinator, raw([plan(), plan(2)]));
	const { lease, storage } = await fixture();
	expect(await coordinator.enableSaving(lease, location)).toMatchObject({
		kind: "written",
		raw: local,
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, local);
	expect(await coordinator.commit(stale)).toEqual({ kind: "conflict" });
	const next = raw([plan(), plan(2)]);
	expect(await coordinator.commit(stage(coordinator, next))).toMatchObject({
		kind: "written",
		raw: next,
	});
	expect(storage.setItem).toHaveBeenCalledTimes(2);
});

it("disables saving explicitly without erasing or rewriting the acknowledged snapshot", async () => {
	const predecessor = raw();
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const next = raw([plan(), plan(2)]);
	const stale = stage(coordinator, next);
	expect(await coordinator.disableSaving()).toEqual({ kind: "disabled" });
	expect(lease.read()).toEqual({ kind: "released" });
	expect(await coordinator.commit(stale)).toEqual({ kind: "conflict" });
	expect(await coordinator.commit(stage(coordinator, next))).toMatchObject({
		kind: "local-only",
		raw: next,
	});
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(storage.removeItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(predecessor);
});

it("declines saving a local snapshot without the original mount binding or across mounts", async () => {
	const { lease, storage } = await fixture();
	const noMount = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	expect(await noMount.enableSaving(lease, location)).toEqual({
		kind: "invalid",
	});
	const previewLocation = {
		...location,
		pathname: `/match-planner/pulls/12/commits/sha-${"a".repeat(40)}/handball/`,
	};
	const local = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
		location: previewLocation,
	});
	expect(await local.enableSaving(lease, location)).toEqual({
		kind: "invalid",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
});

it("does not overwrite an existing record when saving is explicitly enabled", async () => {
	const predecessor = raw([plan(2)]);
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
		location,
	});
	expect(await coordinator.enableSaving(lease, location)).toEqual({
		kind: "conflict",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(predecessor);
});

it("pauses after ambiguous enable-save acknowledgment rather than assuming rollback or retry", async () => {
	const local = raw();
	const { lease, storage, records } = await fixture();
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: local,
		location,
	});
	storage.getItem.mockReturnValueOnce(null).mockReturnValueOnce(null);
	expect(await coordinator.enableSaving(lease, location)).toEqual({
		kind: "unavailable",
	});
	expect(records.get(lease.key)).toBe(local);
	expect(lease.read()).toEqual({ kind: "released" });
	expect(
		coordinator.stage("planning", raw([plan(), plan(2)]), session),
	).toEqual({ kind: "unavailable" });
	expect(await coordinator.disableSaving()).toEqual({ kind: "unavailable" });
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, local);
});

it("stages a review preference change without changing actual or accepted planning history", async () => {
	const predecessor = raw();
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const review = { enabled: true, intervalMinutes: 5, estimateEnabled: false };
	const candidate = raw([plan()], { review });
	const attempted = coordinator.stage("review-settings", candidate, session);
	if (attempted.kind !== "staged")
		throw new Error("Expected explicit review setting stage");
	expect(await coordinator.commit(attempted.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: { session, planning: { status: "valid", anchors: [0] } },
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it("stages existing tactical placement and reversal without changing actual or planning facts", async () => {
	const attackPlan = { enabled: true, placements: { V6: 2 } };
	const tacticalHistory = { coverage: "complete", revisions: [] };
	const predecessor = raw([plan()], { attackPlan, tacticalHistory });
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const edit = {
		sequence: 1,
		prior: 0,
		actionIndex: 0,
		provenance: "planned",
		before: { V6: 2 },
		after: { V6: 3 },
	};
	const edited = raw([plan()], {
		attackPlan: { enabled: true, placements: edit.after },
		tacticalHistory: { coverage: "complete", revisions: [edit] },
	});
	const pending = coordinator.stage("tactical-edit", edited, session);
	if (pending.kind !== "staged")
		throw new Error("Expected explicit tactical edit");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: edited,
		recovery: { session },
	});
	const reverse = {
		sequence: 2,
		prior: 1,
		actionIndex: 0,
		provenance: "planned",
		before: edit.after,
		after: edit.before,
		reversalOf: 1,
	};
	const reversed = raw([plan()], {
		attackPlan,
		tacticalHistory: { coverage: "complete", revisions: [edit, reverse] },
	});
	const next = coordinator.stage("tactical-reverse", reversed, session);
	if (next.kind !== "staged")
		throw new Error("Expected explicit tactical reversal");
	expect(await coordinator.commit(next.stage)).toMatchObject({
		kind: "written",
		raw: reversed,
		recovery: { session },
	});
	expect(storage.setItem).toHaveBeenCalledTimes(2);
});

it("stages only the existing deterministic tactical toggle, not arbitrary placements", async () => {
	const tacticalHistory = { coverage: "complete", revisions: [] };
	const predecessor = raw([plan()], { tacticalHistory });
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const on = suggestRoles(createPlan(true), session);
	const enabled = raw([plan()], { attackPlan: on, tacticalHistory });
	expect(
		coordinator.stage(
			"tactical-toggle",
			raw([plan()], {
				attackPlan: { enabled: true, placements: { V6: 2 } },
				tacticalHistory,
			}),
			session,
		),
	).toEqual({ kind: "invalid" });
	const staged = coordinator.stage("tactical-toggle", enabled, session);
	if (staged.kind !== "staged") throw new Error("Expected explicit toggle");
	expect(await coordinator.commit(staged.stage)).toMatchObject({
		kind: "local-only",
		raw: enabled,
	});
	const disabled = coordinator.stage("tactical-toggle", predecessor, session);
	if (disabled.kind !== "staged") throw new Error("Expected explicit disable");
	expect(await coordinator.commit(disabled.stage)).toMatchObject({
		kind: "local-only",
		raw: predecessor,
	});
});

it("allows explicit unknown-prefix tactical restart without inventing prior edits", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	const restarted = raw([plan()], {
		tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
	});
	const staged = coordinator.stage("tactical-restart", restarted, session);
	if (staged.kind !== "staged")
		throw new Error("Expected explicit unknown-prefix start");
	expect(await coordinator.commit(staged.stage)).toMatchObject({
		kind: "local-only",
		raw: restarted,
		recovery: { session },
	});
});

it.each(["quota", "unavailable"] as const)(
	"keeps live clock facts explicitly incomplete after %s save acknowledgment",
	async (failure) => {
		const startedJournal = append(journal, kickoff);
		const started = applyHandballAction(session, kickoff);
		const predecessor = raw([plan()], { journal: startedJournal });
		const { lease, storage, records } = await fixture(predecessor);
		const coordinator = createPlanningRecovery(scope, {
			kind: "leased",
			lease,
			location,
			raw: predecessor,
		});
		const advanced = applyHandballAction(started, clock);
		const candidate = raw([plan()], { journal: append(startedJournal, clock) });
		const pending = coordinator.stageActual(clock, candidate, advanced);
		if (pending.kind !== "staged")
			throw new Error("Expected valid observed clock");
		if (failure === "quota")
			storage.setItem.mockImplementationOnce(() => {
				throw Object.assign(new Error(), { name: "QuotaExceededError" });
			});
		else
			storage.getItem
				.mockReturnValueOnce(predecessor)
				.mockReturnValueOnce(predecessor);
		expect(await coordinator.commit(pending.stage)).toEqual({
			kind: "actual-incomplete",
			reason: failure,
			session: advanced,
		});
		expect(records.get(lease.key)).toBe(
			failure === "quota" ? predecessor : candidate,
		);
		const change = availabilityObservation(
			advanced,
			[8],
			"unknown",
			"available",
			30,
			false,
		);
		const changed = applyHandballAction(advanced, change);
		expect(coordinator.stageActual(change, null, changed)).toEqual({
			kind: "invalid",
		});
		const stop = {
			type: "stop-clock",
			elapsedSeconds: 30,
			reason: "other",
		} as const;
		const stopped = applyHandballAction(advanced, stop);
		expect(coordinator.stageActual(stop, null, stopped)).toEqual({
			kind: "actual-incomplete",
			reason: failure,
			session: stopped,
		});
		expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(
			lease.key,
			candidate,
		);
	},
);

it("does not publish an actual availability change when its required save is rejected", async () => {
	const predecessor = raw();
	const { lease, storage, records } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const observed = availabilityObservation(
		session,
		lineup,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const candidate = raw([plan()], { journal: append(journal, observed) });
	const pending = coordinator.stageActual(observed, candidate, ready);
	if (pending.kind !== "staged")
		throw new Error("Expected actual availability stage");
	storage.setItem.mockImplementationOnce(() => {
		throw Object.assign(new Error(), { name: "QuotaExceededError" });
	});
	expect(await coordinator.commit(pending.stage)).toEqual({ kind: "quota" });
	expect(records.get(lease.key)).toBe(predecessor);
	expect(coordinator.stageActual(observed, candidate, ready).kind).toBe(
		"staged",
	);
});

it("does not permit a review preference action to rewrite an accepted plan or tactical state", () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw(),
	});
	const review = { enabled: true, intervalMinutes: 5, estimateEnabled: false };
	expect(
		coordinator.stage(
			"review-settings",
			raw([plan(), plan(2)], { review }),
			session,
		),
	).toEqual({ kind: "invalid" });
	expect(
		coordinator.stage(
			"review-settings",
			raw([plan()], {
				review,
				attackPlan: { enabled: true, placements: { V6: 2 } },
			}),
			session,
		),
	).toEqual({ kind: "invalid" });
});

it("preserves damaged tactical audit even on explicit restart and otherwise valid review change", async () => {
	const predecessor = raw([plan()], { tacticalHistory: { damaged: true } });
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	expect(
		coordinator.stage(
			"tactical-restart",
			raw([plan()], {
				tacticalHistory: { coverage: "unknown-prefix", revisions: [] },
			}),
			session,
		),
	).toEqual({ kind: "invalid" });
	expect(
		coordinator.stage(
			"review-settings",
			raw([plan()], {
				review: { enabled: true, intervalMinutes: 5, estimateEnabled: false },
			}),
			session,
		),
	).toEqual({ kind: "invalid" });
	expect(storage.setItem).not.toHaveBeenCalled();
});

it("declines incomplete local availability but permits a clean explicitly local-only acknowledged observation", async () => {
	const observed = availabilityObservation(
		session,
		lineup,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const clean = createPlanningRecovery(scope, { kind: "disabled", raw: raw() });
	expect(clean.stageActual(observed, null, ready)).toEqual({ kind: "invalid" });
	const stage = clean.stageActual(
		observed,
		raw([plan()], { journal: append(journal, observed) }),
		ready,
	);
	if (stage.kind !== "staged")
		throw new Error("Expected valid local-only observation");
	expect(await clean.commit(stage.stage)).toMatchObject({
		kind: "local-only",
		recovery: { session: ready },
	});
	const damaged = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw({ damaged: true }),
	});
	expect(damaged.stageActual(observed, null, ready)).toEqual({
		kind: "invalid",
	});
});

it("does not switch ordered recovery versions by piggybacking a planning revision", () => {
	const predecessor = raw();
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const next = raw([plan(), plan(2)], { version: 5 });
	expect(coordinator.stage("planning", next, session)).toEqual({
		kind: "invalid",
	});
});

it("stages named tactical edits on the accepted v5 plan without changing actual lineup", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const attackPlan = { enabled: true, placements: { V6: 8 } };
	const tacticalHistory = { coverage: "complete", revisions: [] };
	const predecessor = raw([accepted], {
		version: 5,
		attackPlan,
		tacticalHistory,
	});
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const edit = {
		sequence: 1,
		prior: 0,
		actionIndex: 0,
		planSequence: 1,
		provenance: "planned",
		before: attackPlan.placements,
		after: { V6: 7 },
	};
	const candidate = raw([accepted], {
		version: 5,
		attackPlan: { enabled: true, placements: edit.after },
		tacticalHistory: { coverage: "complete", revisions: [edit] },
	});
	const pending = coordinator.stage("tactical-edit", candidate, session);
	if (pending.kind !== "staged")
		throw new Error("Expected plan-anchored tactical edit");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: {
			session,
			tactical: { status: "valid", history: { revisions: [edit] } },
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it("retains pre-match v5 tactical roles through an atomic start without adding a tactical revision", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const ready = applyHandballAction(session, observed);
	const readyJournal = append(journal, observed);
	const tactic = {
		coverage: "complete",
		revisions: [
			{
				sequence: 1,
				prior: 0,
				actionIndex: 0,
				planSequence: 1,
				provenance: "planned",
				before: {},
				after: { V6: 8 },
			},
		],
	};
	const attackPlan = { enabled: true, placements: { V6: 8 } };
	const predecessor = raw([accepted], {
		version: 5,
		journal: readyJournal,
		attackPlan,
		tacticalHistory: tactic,
	});
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const change = {
		type: "set-lineup",
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
		elapsedSeconds: 0,
	} as const;
	const started = applyHandballAction(
		applyHandballAction(ready, change),
		kickoff,
	);
	const candidate = raw([accepted], {
		version: 5,
		journal: append(append(readyJournal, change), kickoff),
		attackPlan,
		tacticalHistory: tactic,
	});
	const pending = coordinator.stage("kickoff", candidate, started);
	if (pending.kind !== "staged")
		throw new Error("Expected same planned roles on atomic kickoff");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "local-only",
		raw: candidate,
		recovery: {
			session: started,
			currentAttack: { status: "valid", plan: attackPlan },
			tactical: { status: "valid", history: tactic },
		},
	});
	expect(started.measuredSeconds).toBe(0);
});

it("promotes historical legacy ready tactics into v5 without restamping anchors", async () => {
	const attackPlan = { enabled: true, placements: { V6: 2 } };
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
	const predecessor = JSON.stringify({
		version: 3,
		identity: { version: 2, matchId },
		confirmed: true,
		journal: journal.legacy,
		attackPlan,
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
		tacticalHistory,
	});
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const candidate = raw([accepted], {
		version: 5,
		attackPlan: { enabled: true, placements: {} },
		tacticalHistory,
	});
	const pending = coordinator.stage("promote", candidate, session);
	if (pending.kind !== "staged")
		throw new Error("Expected verified legacy role reconciliation");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: {
			session,
			tactical: { status: "valid", history: tacticalHistory },
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it("retains historical planned roles after replacement and reconciles only the explicitly reapplied plan", async () => {
	const first = { ...plan(2), lineup: roster.slice(1) };
	const attackPlan = { enabled: true, placements: { V6: 8 } };
	const tacticalHistory = {
		coverage: "complete",
		revisions: [
			{
				sequence: 1,
				prior: 0,
				actionIndex: 0,
				planSequence: 1,
				provenance: "planned",
				before: {},
				after: { V6: 8 },
			},
		],
	};
	const predecessor = raw([first], { version: 5, attackPlan, tacticalHistory });
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const amendedJournal = append(journal, {
		type: "roster-amendment",
		outgoing: 8,
		incoming: 9,
	});
	const staleRaw = raw([first], {
		version: 5,
		journal: amendedJournal,
		attackPlan,
		tacticalHistory,
	});
	const stale = readPlanningHandballSnapshot(staleRaw);
	if (stale.status !== "valid")
		throw new Error("Expected valid historical plan");
	const amendment = coordinator.stage("planning", staleRaw, stale.session);
	if (amendment.kind !== "staged") throw new Error("Expected roster amendment");
	expect(await coordinator.commit(amendment.stage)).toMatchObject({
		kind: "local-only",
		raw: staleRaw,
	});
	expect(
		coordinator.stage(
			"tactical-toggle",
			raw([first], {
				version: 5,
				journal: amendedJournal,
				attackPlan: { enabled: false, placements: {} },
				tacticalHistory,
			}),
			stale.session,
		),
	).toEqual({ kind: "invalid" });
	const second = {
		...first,
		actionIndex: 1,
		lineup: [2, 3, 4, 5, 6, 7, 9],
		participation: Object.fromEntries(
			[1, 2, 3, 4, 5, 6, 7, 9].map((id) => [id, "available"]),
		),
	};
	const candidate = raw([first, second], {
		version: 5,
		journal: amendedJournal,
		attackPlan: { enabled: true, placements: { V6: 9 } },
		tacticalHistory,
	});
	const reapplied = coordinator.stage("planning", candidate, stale.session);
	if (reapplied.kind !== "staged")
		throw new Error("Expected explicit plan reapply");
	expect(await coordinator.commit(reapplied.stage)).toMatchObject({
		kind: "local-only",
		raw: candidate,
		recovery: {
			session: stale.session,
			tactical: { status: "valid", history: tacticalHistory },
			currentAttack: {
				status: "valid",
				plan: { enabled: true, placements: { V6: 9 } },
			},
		},
	});
});

it("applies a first v5 lineup and explicit draft roles together with one acknowledgement", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const history = { coverage: "complete", revisions: [] };
	const predecessor = raw([], { version: 5, tacticalHistory: history });
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const before = suggestRoles(createPlan(true), {
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
	}).placements;
	const after = { V6: 8 };
	const edit = {
		sequence: 1,
		prior: 0,
		actionIndex: 0,
		planSequence: 1,
		provenance: "planned",
		before,
		after,
	};
	const candidate = raw([accepted], {
		version: 5,
		attackPlan: { enabled: true, placements: after },
		tacticalHistory: { coverage: "complete", revisions: [edit] },
	});
	expect(coordinator.stage("planning", candidate, session)).toEqual({
		kind: "invalid",
	});
	const pending = coordinator.stage("planning-tactical", candidate, session);
	if (pending.kind !== "staged")
		throw new Error("Expected combined accepted plan and role intent");
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: {
			session,
			planning: { status: "valid", anchors: [0] },
			tactical: { status: "valid", history: { revisions: [edit] } },
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it("promotes a verified legacy ready plan and first explicit draft tactic atomically without inventing legacy history", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const predecessor = JSON.stringify({
		version: 2,
		matchId,
		confirmed: true,
		journal: journal.legacy,
		attackPlan: { enabled: false, placements: {} },
		review: { enabled: false, intervalMinutes: null, estimateEnabled: false },
	});
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const before = suggestRoles(createPlan(true), {
		lineup: accepted.lineup,
		goalkeeper: accepted.goalkeeper,
	}).placements;
	const after = { V6: 8 };
	const edit = {
		sequence: 1,
		prior: 0,
		actionIndex: 0,
		planSequence: 1,
		provenance: "planned",
		before,
		after,
	};
	const candidate = raw([accepted], {
		version: 5,
		attackPlan: { enabled: true, placements: after },
		tacticalHistory: { coverage: "unknown-prefix", revisions: [edit] },
	});
	expect(coordinator.stage("promote", candidate, session)).toEqual({
		kind: "invalid",
	});
	const pending = coordinator.stage("promote-tactical", candidate, session);
	if (pending.kind !== "staged")
		throw new Error("Expected explicit combined promotion");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		raw: candidate,
		recovery: {
			session,
			tactical: {
				status: "valid",
				history: { coverage: "unknown-prefix", revisions: [edit] },
			},
		},
	});
	expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(lease.key, candidate);
});

it("exposes a typed v5 seed and plan intent without requiring a caller to assemble a journal", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: null,
		location,
	});
	const initial = coordinator.stageSeed(session);
	if (initial.kind !== "staged") throw new Error("Expected explicit seed");
	const seeded = await coordinator.commit(initial.stage);
	if (
		seeded.kind !== "local-only" ||
		seeded.recovery.status !== "valid" ||
		!("currentAttack" in seeded.recovery) ||
		seeded.recovery.planning.status !== "valid"
	)
		throw new Error("Expected valid seeded plan history");
	expect(seeded.recovery.snapshot.version).toBe(5);
	const draft = {
		...restoreMatchPlanDraft(seeded.recovery.planning.history),
		participation: Object.fromEntries(
			roster.map((id) => [id, "available"] as const),
		),
		lineup: roster.slice(1),
		goalkeeper: 2,
	};
	const desired = { enabled: true, placements: { V6: 8 } } as const;
	const pending = coordinator.stagePlan(
		draft,
		desired,
		coordinator.captureIntent(),
	);
	if (pending.kind !== "staged")
		throw new Error("Expected one typed plan stage");
	const accepted = await coordinator.commit(pending.stage);
	expect(accepted).toMatchObject({
		kind: "local-only",
		recovery: {
			session,
			planning: { status: "valid", history: { revisions: [{ sequence: 1 }] } },
			tactical: {
				status: "valid",
				history: {
					revisions: [{ planSequence: 1, after: desired.placements }],
				},
			},
		},
	});
	expect(
		coordinator.stagePlan(draft, desired, coordinator.captureIntent()),
	).toEqual({ kind: "unchanged" });
});

it("uses typed actual and atomic kickoff intents without an external journal builder", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([accepted], { version: 5 }),
	});
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const observationStage = coordinator.stageObserved(
		observed,
		coordinator.captureIntent(),
	);
	if (observationStage.kind !== "staged")
		throw new Error("Expected availability stage");
	expect(await coordinator.commit(observationStage.stage)).toMatchObject({
		kind: "local-only",
	});
	const kickoffStage = coordinator.stageKickoff(
		"kickoff",
		coordinator.captureIntent(),
	);
	if (kickoffStage.kind !== "staged")
		throw new Error("Expected atomic kickoff stage");
	const kickoffResult = await coordinator.commit(kickoffStage.stage);
	expect(kickoffResult).toMatchObject({
		kind: "local-only",
		recovery: {
			session: {
				lineup: accepted.lineup,
				goalkeeper: accepted.goalkeeper,
				measuredSeconds: 0,
				phase: "active-half",
				events: expect.arrayContaining([
					expect.objectContaining({
						type: "start-half",
						eligibilityAssessment: "confirmed-at-time",
					}),
				]),
			},
		},
	});
	const sameTime = { type: "advance-clock", elapsedSeconds: 0 } as const;
	expect(
		coordinator.stageObserved(sameTime, coordinator.captureIntent()),
	).toEqual({ kind: "unchanged" });
	const clockStage = coordinator.stageObserved(
		clock,
		coordinator.captureIntent(),
	);
	if (clockStage.kind !== "staged")
		throw new Error("Expected observed clock stage");
	expect(await coordinator.commit(clockStage.stage)).toMatchObject({
		kind: "local-only",
		recovery: { session: { lineup: accepted.lineup, measuredSeconds: 30 } },
	});
});

it("same-time clock confirmation does not write or accept a mismatched recovery scope", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { version: 5 }),
	});
	const kickoff = coordinator.stageKickoff(
		"observed-kickoff",
		coordinator.captureIntent(),
	);
	if (kickoff.kind !== "staged") throw new Error("Expected kickoff");
	const active = await coordinator.commit(kickoff.stage);
	if (active.kind !== "local-only") throw new Error("Expected active match");
	const { lease, storage, records } = await fixture(active.raw);
	const matching = createPlanningRecovery(scope, {
		kind: "leased",
		location,
		lease,
		raw: active.raw,
	});
	const mismatched = createPlanningRecovery(scope, {
		kind: "leased",
		location: {
			...location,
			pathname: `/match-planner/pulls/12/commits/sha-${"a".repeat(40)}/handball/`,
		},
		lease,
		raw: active.raw,
	});
	const action = { type: "advance-clock", elapsedSeconds: 0 } as const;
	expect(matching.stageObserved(action, matching.captureIntent())).toEqual({
		kind: "unchanged",
	});
	expect(mismatched.stageObserved(action, mismatched.captureIntent())).toEqual({
		kind: "invalid",
	});
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(records.get(lease.key)).toBe(active.raw);
});

it("uses typed review, tactical and membership intents while preserving the accepted plan", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const tacticalHistory = { coverage: "complete", revisions: [] };
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([accepted], { version: 5, tacticalHistory }),
	});
	const prefs = coordinator.stageReview(
		{ enabled: true, intervalMinutes: 5, estimateEnabled: false },
		coordinator.captureIntent(),
	);
	if (prefs.kind !== "staged") throw new Error("Expected review stage");
	expect(await coordinator.commit(prefs.stage)).toMatchObject({
		kind: "local-only",
	});
	const toggle = coordinator.stageTactical(
		"tactical-toggle",
		undefined,
		coordinator.captureIntent(),
	);
	if (toggle.kind !== "staged") throw new Error("Expected named tactic toggle");
	const toggled = await coordinator.commit(toggle.stage);
	expect(toggled).toMatchObject({
		kind: "local-only",
		recovery: {
			session,
			currentAttack: {
				status: "valid",
				plan: suggestRoles(createPlan(true), accepted),
			},
		},
	});
	const amended = coordinator.stageAmend(8, 9, coordinator.captureIntent());
	if (amended.kind !== "staged")
		throw new Error("Expected actual roster amendment");
	expect(await coordinator.commit(amended.stage)).toMatchObject({
		kind: "local-only",
		recovery: {
			planning: {
				status: "valid",
				history: { scope: { rosterRevision: 2 }, revisions: [{ sequence: 1 }] },
			},
			session: {
				players: expect.arrayContaining([
					expect.objectContaining({ id: 9, availability: "unknown" }),
				]),
			},
		},
	});
	expect(
		coordinator.stageTactical(
			"tactical-toggle",
			undefined,
			coordinator.captureIntent(),
		),
	).toEqual({
		kind: "invalid",
	});
});

it("does not add a match-plan revision for a role-only Apply and rejects stale draft role changes", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const attackPlan = { enabled: true, placements: { V6: 8 } };
	const predecessor = raw([accepted], {
		version: 5,
		attackPlan,
		tacticalHistory: { coverage: "complete", revisions: [] },
	});
	const recovery = readPlanningHandballSnapshot(predecessor);
	if (
		recovery.status !== "valid" ||
		!("currentAttack" in recovery) ||
		recovery.planning.status !== "valid"
	)
		throw new Error("Expected valid plan");
	const draft = restoreMatchPlanDraft(recovery.planning.history);
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const desired = { enabled: true, placements: { V6: 7 } } as const;
	expect(
		coordinator.stagePlan(
			{ ...draft, prior: 0 },
			desired,
			coordinator.captureIntent(),
		),
	).toEqual({
		kind: "invalid",
	});
	const pending = coordinator.stagePlan(
		draft,
		desired,
		coordinator.captureIntent(),
	);
	if (pending.kind !== "staged") throw new Error("Expected tactic-only Apply");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "written",
		recovery: {
			session,
			planning: {
				status: "valid",
				history: { revisions: [expect.objectContaining({ sequence: 1 })] },
			},
			tactical: {
				status: "valid",
				history: {
					revisions: [
						expect.objectContaining({
							planSequence: 1,
							after: desired.placements,
						}),
					],
				},
			},
		},
	});
	expect(storage.setItem).toHaveBeenCalledTimes(1);
});

it("does not restamp a stale tactical target after another accepted tactical change on the same plan", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const attackPlan = { enabled: true, placements: { V6: 8 } };
	const predecessor = raw([accepted], {
		version: 5,
		attackPlan,
		tacticalHistory: { coverage: "complete", revisions: [] },
	});
	const recovery = readPlanningHandballSnapshot(predecessor);
	if (
		recovery.status !== "valid" ||
		!("currentAttack" in recovery) ||
		recovery.planning.status !== "valid"
	)
		throw new Error("Expected valid plan");
	const draft = restoreMatchPlanDraft(recovery.planning.history);
	const { lease, storage } = await fixture(predecessor);
	const coordinator = createPlanningRecovery(scope, {
		kind: "leased",
		lease,
		location,
		raw: predecessor,
	});
	const intent = coordinator.captureIntent();
	const changed = coordinator.stageTactical(
		"tactical-edit",
		{ enabled: true, placements: { V6: 6 } },
		coordinator.captureIntent(),
	);
	if (changed.kind !== "staged")
		throw new Error("Expected accepted competing tactical edit");
	expect(await coordinator.commit(changed.stage)).toMatchObject({
		kind: "written",
	});
	expect(
		coordinator.stageTactical(
			"tactical-edit",
			{ enabled: true, placements: { V6: 7 } },
			intent,
		),
	).toEqual({ kind: "invalid" });
	expect(
		coordinator.stagePlan(
			draft,
			{ enabled: true, placements: { V6: 7 } },
			intent,
		),
	).toEqual({ kind: "invalid" });
	expect(storage.setItem).toHaveBeenCalledTimes(1);
});

it("does not revive a draft role intent after a tactical toggle ABA", async () => {
	const accepted = { ...plan(2), lineup: roster.slice(1) };
	const attackPlan = suggestRoles(createPlan(true), accepted);
	const predecessor = raw([accepted], {
		version: 5,
		attackPlan,
		tacticalHistory: { coverage: "complete", revisions: [] },
	});
	const recovery = readPlanningHandballSnapshot(predecessor);
	if (
		recovery.status !== "valid" ||
		!("currentAttack" in recovery) ||
		recovery.planning.status !== "valid"
	)
		throw new Error("Expected valid plan");
	const draft = restoreMatchPlanDraft(recovery.planning.history);
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const intent = coordinator.captureIntent();
	for (let i = 0; i < 2; i++) {
		const pending = coordinator.stageTactical(
			"tactical-toggle",
			undefined,
			coordinator.captureIntent(),
		);
		if (pending.kind !== "staged") throw new Error("Expected separate toggle");
		expect(await coordinator.commit(pending.stage)).toMatchObject({
			kind: "local-only",
		});
	}
	expect(
		coordinator.stagePlan(
			draft,
			{ enabled: true, placements: { V6: 8 } },
			intent,
		),
	).toEqual({ kind: "invalid" });
});

it("retains an independent planned draft through actual readiness but rejects a stale kickoff intent", async () => {
	const predecessor = raw([], {
		version: 5,
		tacticalHistory: { coverage: "complete", revisions: [] },
	});
	const recovery = readPlanningHandballSnapshot(predecessor);
	if (
		recovery.status !== "valid" ||
		!("currentAttack" in recovery) ||
		recovery.planning.status !== "valid"
	)
		throw new Error("Expected valid plan");
	const draft = {
		...restoreMatchPlanDraft(recovery.planning.history),
		participation: Object.fromEntries(
			roster.map((id) => [id, "available"] as const),
		),
		lineup,
		goalkeeper: 1,
	};
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: predecessor,
	});
	const intent = coordinator.captureIntent();
	const observed = availabilityObservation(
		session,
		roster,
		"unknown",
		"available",
		0,
		false,
	);
	const pending = coordinator.stageObserved(
		observed,
		coordinator.captureIntent(),
	);
	if (pending.kind !== "staged")
		throw new Error("Expected actual readiness stage");
	expect(await coordinator.commit(pending.stage)).toMatchObject({
		kind: "local-only",
	});
	const applied = coordinator.stagePlan(
		draft,
		{ enabled: true, placements: { V6: 2 } },
		intent,
	);
	if (applied.kind !== "staged")
		throw new Error("Expected independent draft after actual observation");
	expect(await coordinator.commit(applied.stage)).toMatchObject({
		kind: "local-only",
	});
	expect(coordinator.stageKickoff("kickoff", intent)).toEqual({
		kind: "invalid",
	});
	expect(
		coordinator.stageKickoff("kickoff", coordinator.captureIntent()).kind,
	).toBe("staged");
});

it("continues actual time as incomplete after explicit deletion without recreating data or accepting availability", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { version: 5 }),
		location,
	});
	const start = coordinator.stageKickoff(
		"observed-kickoff",
		coordinator.captureIntent(),
	);
	if (start.kind !== "staged") throw new Error("Expected kickoff");
	const started = await coordinator.commit(start.stage);
	if (started.kind !== "local-only" || started.recovery.status !== "valid")
		throw new Error("Expected match");
	const { lease, storage } = await fixture();
	expect(await coordinator.enableSaving(lease, location)).toMatchObject({
		kind: "written",
	});
	const deletion = coordinator.stageDelete();
	if (deletion.kind !== "staged") throw new Error("Expected deletion");
	expect(await coordinator.commit(deletion.stage)).toEqual({ kind: "deleted" });
	expect(await coordinator.disableSaving()).toEqual({ kind: "disabled" });
	const advance = coordinator.stageObserved(
		{ type: "advance-clock", elapsedSeconds: 30 },
		coordinator.captureIntent(),
	);
	expect(advance).toMatchObject({
		kind: "actual-incomplete",
		reason: "deleted-audit",
		session: { elapsedSeconds: 30, measuredSeconds: 30 },
	});
	expect(
		coordinator.stageObserved(
			availabilityObservation(
				started.recovery.session,
				[8],
				"unknown",
				"available",
				0,
				false,
			),
			coordinator.captureIntent(),
		),
	).toEqual({ kind: "invalid" });
	expect(storage.setItem).toHaveBeenCalledTimes(1);
	expect(storage.removeItem).toHaveBeenCalledTimes(1);
});

it("retains acknowledged actual facts and continues official time after ambiguous live availability", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { version: 5 }),
		location,
	});
	const start = coordinator.stageKickoff(
		"observed-kickoff",
		coordinator.captureIntent(),
	);
	if (start.kind !== "staged") throw new Error("Expected kickoff");
	const started = await coordinator.commit(start.stage);
	if (started.kind !== "local-only" || started.recovery.status !== "valid")
		throw new Error("Expected match");
	const { lease, storage } = await fixture();
	expect(await coordinator.enableSaving(lease, location)).toMatchObject({
		kind: "written",
	});
	const action = availabilityObservation(
		started.recovery.session,
		[8],
		"unknown",
		"available",
		0,
		false,
	);
	const observed = coordinator.stageObserved(
		action,
		coordinator.captureIntent(),
	);
	if (observed.kind !== "staged") throw new Error("Expected availability");
	storage.getItem.mockImplementationOnce(() => {
		throw new Error("Unavailable");
	});
	expect(await coordinator.commit(observed.stage)).toEqual({
		kind: "unavailable",
	});
	const next = coordinator.stageObserved(
		{ type: "advance-clock", elapsedSeconds: 30 },
		coordinator.captureIntent(),
	);
	expect(next).toMatchObject({
		kind: "actual-incomplete",
		reason: "unavailable",
		session: {
			elapsedSeconds: 30,
			measuredSeconds: 30,
			players: expect.arrayContaining([
				expect.objectContaining({ id: 8, availability: "unknown" }),
			]),
		},
	});
	expect(
		coordinator.stageObserved(action, coordinator.captureIntent()),
	).toEqual({ kind: "invalid" });
	expect(storage.setItem).toHaveBeenCalledTimes(1);
});

it("retains live actual facts when deletion is not acknowledged and never rewrites the record", async () => {
	const coordinator = createPlanningRecovery(scope, {
		kind: "disabled",
		raw: raw([plan()], { version: 5 }),
		location,
	});
	const start = coordinator.stageKickoff(
		"observed-kickoff",
		coordinator.captureIntent(),
	);
	if (start.kind !== "staged") throw new Error("Expected kickoff");
	const started = await coordinator.commit(start.stage);
	if (started.kind !== "local-only") throw new Error("Expected local match");
	const { lease, storage, records } = await fixture();
	await coordinator.enableSaving(lease, location);
	const deletion = coordinator.stageDelete();
	if (deletion.kind !== "staged") throw new Error("Expected staged deletion");
	storage.removeItem.mockImplementationOnce(() => undefined);
	expect(await coordinator.commit(deletion.stage)).toEqual({
		kind: "unavailable",
	});
	expect(records.get(lease.key)).toBe(started.raw);
	expect(
		coordinator.stageObserved(
			{ type: "advance-clock", elapsedSeconds: 30 },
			coordinator.captureIntent(),
		),
	).toMatchObject({
		kind: "actual-incomplete",
		reason: "unavailable",
		session: { elapsedSeconds: 30 },
	});
	expect(storage.setItem).toHaveBeenCalledTimes(1);
});
