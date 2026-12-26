import { expect, it } from "vitest";
import {
	assignRole,
	clearRole,
	createPlan,
	eligiblePlayers,
	isAttackRole,
	reconcilePlan,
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
