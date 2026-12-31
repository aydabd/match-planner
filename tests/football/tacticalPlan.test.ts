import { describe, expect, it } from "vitest";
import {
	commitTacticalPlan,
	invalidateTacticalPlan,
	newTacticalHistory,
	readTacticalHistory,
	type TacticalContext,
	type TacticalPlacement,
} from "../../src/core/tacticalPlan.js";

const scope = { matchId: "match-1", formatId: "7v7:2-3-1" };
const players = ["a", "b", "c", "d", "e", "f"];
const before: TacticalPlacement[] = [
	{ zoneId: "back", slot: 0, playerId: "a" },
	{ zoneId: "back", slot: 1, playerId: "b" },
	{ zoneId: "mid", slot: 0, playerId: "c" },
	{ zoneId: "mid", slot: 1, playerId: "d" },
	{ zoneId: "mid", slot: 2, playerId: "e" },
	{ zoneId: "fwd", slot: 0, playerId: "f" },
];
const after = before.map((p) => ({
	...p,
	playerId: p.playerId === "a" ? "f" : p.playerId === "f" ? "a" : p.playerId,
}));
const context: TacticalContext = {
	...scope,
	phase: "playing",
	period: 1,
	at: 20,
	eligible: players,
};
const empty = () => newTacticalHistory(scope, "v1", "complete");
const first = () =>
	commitTacticalPlan(empty(), context, { expected: 0, before, after });

describe("accepted planned decisions", () => {
	it("records one normalized planned revision, independent of input array mutation", () => {
		const proposal = structuredClone(after).reverse();
		const result = commitTacticalPlan(empty(), context, {
			expected: 0,
			before,
			after: proposal,
		});
		expect(result.status).toBe("committed");
		if (result.status !== "committed") throw new Error("not committed");
		proposal[0] = { zoneId: "fwd", slot: 0, playerId: "foreign" };
		expect(result.history.records).toEqual([
			{
				sequence: 1,
				prior: 0,
				continued: false,
				provenance: "planned",
				phase: "playing",
				period: 1,
				at: 20,
				before,
				after,
				reverses: null,
			},
		]);
		expect(readTacticalHistory(result.history, scope, players)).toEqual(
			result.history,
		);
	});

	it("never silently revives accepted placement after eligibility changed and returned", () => {
		const accepted = first();
		if (accepted.status !== "committed") throw new Error(accepted.status);
		const unavailable = invalidateTacticalPlan(accepted.history, [
			"b",
			"c",
			"d",
			"e",
			"f",
		]);
		const returned = invalidateTacticalPlan(unavailable, players);
		expect(returned.active).toBe(false);
		expect(returned.records).toEqual(accepted.history.records);
		expect(readTacticalHistory(returned, scope, players)).toEqual(returned);
		expect(
			commitTacticalPlan(returned, context, {
				expected: 1,
				before: after,
				after: before,
				reverses: 1,
			}).status,
		).toBe("invalid");
		const reapplied = commitTacticalPlan(returned, context, {
			expected: 1,
			before,
			after,
		});
		if (reapplied.status !== "committed") throw new Error(reapplied.status);
		expect(reapplied.history.active).toBe(true);
		expect(readTacticalHistory(reapplied.history, scope, players)).toEqual(
			reapplied.history,
		);
	});

	it("does not commit reorder-only or stale replay", () => {
		expect(
			commitTacticalPlan(empty(), context, {
				expected: 0,
				before,
				after: [...before].reverse(),
			}).status,
		).toBe("noChange");
		const result = first();
		if (result.status !== "committed") throw new Error("not committed");
		expect(
			commitTacticalPlan(result.history, context, {
				expected: 0,
				before,
				after,
			}).status,
		).toBe("stale");
	});

	it("rejects foreign, unavailable, keeper, duplicated players and invalid slots", () => {
		for (const invalid of ["foreign", "unavailable", "keeper", "b"]) {
			const changed = after.map((p, i) =>
				i === 0 ? { ...p, playerId: invalid } : p,
			);
			expect(
				commitTacticalPlan(empty(), context, {
					expected: 0,
					before,
					after: changed,
				}).status,
			).toBe("invalid");
		}
		expect(
			commitTacticalPlan(empty(), context, {
				expected: 0,
				before,
				after: after.map((p, i) => (i === 0 ? { ...p, slot: 3 } : p)),
			}).status,
		).toBe("invalid");
	});

	it("rejects another match scope and finished or unsupported formats", () => {
		for (const invalid of [
			{ ...context, matchId: "other" },
			{ ...context, phase: "finished" as const },
			{ ...context, formatId: "9v9:3-3-2" },
		]) {
			expect(
				commitTacticalPlan(empty(), invalid, { expected: 0, before, after })
					.status,
			).toBe("invalid");
		}
	});

	it("accepts only a deliberate two-identified-player exchange in this scope", () => {
		const rotatingThree = before.map((p) => ({
			...p,
			playerId:
				p.playerId === "a"
					? "b"
					: p.playerId === "b"
						? "c"
						: p.playerId === "c"
							? "a"
							: p.playerId,
		}));
		expect(
			commitTacticalPlan(empty(), context, {
				expected: 0,
				before,
				after: rotatingThree,
			}).status,
		).toBe("invalid");
		const partial = before.map((p) =>
			p.playerId === "b" ? { ...p, playerId: null } : p,
		);
		const moveIntoVacancy = partial.map((p) =>
			p.playerId === "a"
				? { ...p, playerId: null }
				: p.playerId === null
					? { ...p, playerId: "a" }
					: p,
		);
		expect(
			commitTacticalPlan(
				empty(),
				{ ...context, eligible: players.filter((id) => id !== "b") },
				{ expected: 0, before: partial, after: moveIntoVacancy },
			).status,
		).toBe("invalid");
	});

	it("rejects known times and phases that contradict an earlier accepted decision", () => {
		const result = first();
		if (result.status !== "committed") throw new Error("not committed");
		for (const invalid of [
			{ ...context, at: 19 },
			{ ...context, phase: "beforeKickoff" as const, at: 0 },
		]) {
			expect(
				commitTacticalPlan(result.history, invalid, {
					expected: 1,
					before: after,
					after: before,
				}).status,
			).toBe("invalid");
		}
		expect(
			commitTacticalPlan(
				empty(),
				{ ...context, phase: "beforeKickoff", at: 20 },
				{ expected: 0, before, after },
			).status,
		).toBe("invalid");
	});

	it("links undo only to the compatible latest original revision", () => {
		const result = first();
		if (result.status !== "committed") throw new Error("not committed");
		expect(
			commitTacticalPlan(result.history, context, {
				expected: 1,
				before: after,
				after: before,
				reverses: 2,
			}).status,
		).toBe("invalid");
		const undone = commitTacticalPlan(result.history, context, {
			expected: 1,
			before: after,
			after: before,
			reverses: 1,
		});
		expect(undone.status).toBe("committed");
		if (undone.status !== "committed") throw new Error("not committed");
		expect(undone.history.records[1]?.reverses).toBe(1);
		expect(undone.history.records[0]).toEqual(result.history.records[0]);
	});

	it("rejects exactly at capacity without truncating accepted facts", () => {
		let history = empty();
		for (let i = 0; i < 64; i++) {
			const result = commitTacticalPlan(history, context, {
				expected: i,
				before: i % 2 ? after : before,
				after: i % 2 ? before : after,
			});
			if (result.status !== "committed") throw new Error(result.status);
			history = result.history;
		}
		expect(
			commitTacticalPlan(history, context, { expected: 64, before, after })
				.status,
		).toBe("full");
		expect(history.records).toHaveLength(64);
	});

	it("keeps absent history unknown and rejects corrupted independent history", () => {
		expect(readTacticalHistory(undefined, scope, players)).toBeUndefined();
		const result = first();
		if (result.status !== "committed") throw new Error("not committed");
		expect(
			readTacticalHistory(
				{
					...result.history,
					records: [{ ...result.history.records[0], provenance: "observed" }],
				},
				scope,
				players,
			),
		).toEqual({ status: "damaged" });
		expect(readTacticalHistory(result.history, scope, ["a", "b"])).toEqual({
			status: "damaged",
		});
	});
});
