import { expect, it } from "vitest";
import {
	assignRole,
	clearRole,
	createPlan,
	eligiblePlayers,
	exchangePlayers,
	isAttackRole,
	reconcilePlan,
	suggestRoles,
	swapRoles,
} from "../../src/sports/handball/attackingPlan";

it("requires explicit opt-in, eligible player and vacant role", () => {
	const lineup = { lineup: [1, 2, 3, 4, 5, 6, 7], goalkeeper: 1 } as const;
	const off = createPlan(false);
	expect(() => assignRole(off, lineup, 2, "V6")).toThrow();
	const on = createPlan(true);
	expect(() => assignRole(on, lineup, 1, "V6")).toThrow();
	expect(() => assignRole(on, lineup, 8, "V6")).toThrow();
	const assigned = assignRole(on, lineup, 2, "V6");
	expect(assigned).toEqual({ enabled: true, placements: { V6: 2 } });
	expect(on.placements).toEqual({});
	expect(() => assignRole(assigned, lineup, 3, "V6")).toThrow();
	expect(assignRole(assigned, lineup, 2, "H6").placements).toEqual({ H6: 2 });
	expect(clearRole(assigned, 2).placements).toEqual({});
	expect(createPlan(false).placements).toEqual({});
});

it("keeps an existing eligible role assignment exactly unchanged", () => {
	const lineup = { lineup: [1, 2, 3, 4], goalkeeper: 1 } as const;
	const plan = assignRole(
		assignRole(createPlan(true), lineup, 2, "V6"),
		lineup,
		3,
		"M6",
	);
	expect(assignRole(plan, lineup, 2, "V6")).toBe(plan);
});

it("retains only continuously eligible assignments, without inferring keeper or filling slots", () => {
	const lineup = {
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: "unknown",
	} as const;
	expect(eligiblePlayers(lineup)).toEqual(lineup.lineup);
	const plan = assignRole(
		assignRole(assignRole(createPlan(true), lineup, 1, "V6"), lineup, 2, "H6"),
		lineup,
		3,
		"M9",
	);
	const next = { lineup: [1, 3, 4, 5, 6, 7, 8], goalkeeper: 3 } as const;
	expect(reconcilePlan(plan, next).placements).toEqual({ V6: 1 });
	expect(reconcilePlan(reconcilePlan(plan, next), lineup).placements).toEqual({
		V6: 1,
	});
	expect(reconcilePlan(plan, lineup)).toBe(plan);
});

it("recognizes only explicitly supported roles", () => {
	expect(isAttackRole("V9")).toBe(true);
	expect(isAttackRole("")).toBe(false);
	expect(isAttackRole("constructor")).toBe(false);
});

it("suggests vacant planned roles only after opt-in and explicit keeper selection", () => {
	const lineup = { lineup: [1, 2, 3, 4, 5], goalkeeper: 5 } as const;
	expect(() => suggestRoles(createPlan(false), lineup)).toThrow();
	expect(() =>
		suggestRoles(createPlan(true), { ...lineup, goalkeeper: "unknown" }),
	).toThrow();
	const manual = assignRole(createPlan(true), lineup, 3, "M9");
	const next = suggestRoles(manual, lineup);
	expect(next.placements).toEqual({ M9: 3, V6: 1, M6: 2, H6: 4 });
	expect(manual.placements).toEqual({ M9: 3 });
	expect(suggestRoles(next, lineup)).toEqual(next);
	expect(lineup.lineup).toEqual([1, 2, 3, 4, 5]);
});

it("swaps two assigned outfield players without affecting the lineup", () => {
	const lineup = { lineup: [1, 2, 3, 4, 5, 6, 7], goalkeeper: 1 } as const;
	const draft = suggestRoles(createPlan(true), lineup);
	const next = swapRoles(draft, lineup, 2, "M6");
	expect(next.placements).toEqual({ ...draft.placements, V6: 3, M6: 2 });
	expect(draft.placements.V6).toBe(2);
	expect(() => swapRoles(draft, lineup, 1, "M6")).toThrow();
	expect(() => swapRoles(draft, lineup, 2, "V6")).toThrow();
	expect(() => swapRoles(createPlan(false), lineup, 2, "M6")).toThrow();
});

it("retains a role on an explicitly recorded one-for-one outfield substitution", () => {
	const before = { lineup: [1, 2, 3, 4, 5, 6, 7], goalkeeper: 1 } as const;
	const plan = suggestRoles(createPlan(true), before);
	const after = { lineup: [1, 8, 3, 4, 5, 6, 7], goalkeeper: 1 } as const;
	expect(reconcilePlan(plan, after, before).placements).toEqual({
		...plan.placements,
		V6: 8,
	});
	expect(plan.placements.V6).toBe(2);
	expect(reconcilePlan(plan, after).placements.V6).toBeUndefined();
	expect(
		reconcilePlan(plan, { ...after, goalkeeper: "unknown" }, before).placements
			.V6,
	).toBeUndefined();
	expect(
		reconcilePlan(
			plan,
			{ lineup: [8, 2, 3, 4, 5, 6, 7], goalkeeper: 8 },
			before,
		).placements,
	).toEqual(plan.placements);
	expect(
		reconcilePlan(
			plan,
			{ lineup: [1, 8, 9, 4, 5, 6, 7], goalkeeper: 1 },
			before,
		).placements.V6,
	).toBeUndefined();
	expect(reconcilePlan(createPlan(false), after, before).placements).toEqual(
		{},
	);
	expect(
		reconcilePlan(assignRole(createPlan(true), before, 3, "M6"), after, before)
			.placements,
	).toEqual({ M6: 3 });
});

it("exchanges two eligible players' planned roles, including an unassigned player", () => {
	const lineup = { lineup: [1, 2, 3, 4], goalkeeper: 1 } as const;
	const draft = assignRole(
		assignRole(createPlan(true), lineup, 2, "V6"),
		lineup,
		3,
		"M6",
	);
	expect(exchangePlayers(draft, lineup, 2, 3).placements).toEqual({
		V6: 3,
		M6: 2,
	});
	expect(exchangePlayers(draft, lineup, 2, 4).placements).toEqual({
		V6: 4,
		M6: 3,
	});
	expect(exchangePlayers(draft, lineup, 4, 2).placements).toEqual({
		V6: 4,
		M6: 3,
	});
	const empty = createPlan(true);
	expect(exchangePlayers(empty, lineup, 2, 3)).toBe(empty);
	expect(exchangePlayers(draft, lineup, 2, 1)).toBe(draft);
	expect(exchangePlayers(draft, lineup, 2, 8)).toBe(draft);
	expect(exchangePlayers(draft, lineup, 2, 2)).toBe(draft);
	expect(exchangePlayers(createPlan(false), lineup, 2, 3)).toEqual(
		createPlan(false),
	);
	expect(draft.placements).toEqual({ V6: 2, M6: 3 });
});

it("keeps existing manual empty-goal roles only while eligible, without auto-inheritance", () => {
	const before = {
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: "empty",
	} as const;
	const after = { lineup: [8, 2, 3, 4, 5, 6, 7], goalkeeper: "empty" } as const;
	const oldPlan = assignRole(createPlan(true), before, 1, "V6");
	expect(reconcilePlan(oldPlan, after, before).placements).toEqual({});
	expect(() => suggestRoles(createPlan(true), before)).toThrow();
});
it("suggests six roles for a known empty goal and inherits a single outgoing role without inventing a seventh", () => {
	const before = {
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: "empty",
	} as const;
	const plan = suggestRoles(createPlan(true), before, true);
	expect(Object.values(plan.placements)).toEqual([1, 2, 3, 4, 5, 6]);
	expect(
		reconcilePlan(
			plan,
			{ lineup: [8, 2, 3, 4, 5, 6, 7], goalkeeper: "empty" },
			before,
			true,
		).placements.V6,
	).toBe(8);
});
