import { expect, it } from "vitest";
import {
	ATTACK_ROLES,
	type AttackRole,
	startingAttackPlan,
} from "../../src/sports/handball/attackingPlan.js";
import {
	courtCoordinate,
	courtDisplay,
} from "../../src/sports/handball/courtLayout.js";

it("normalizes the existing schematic coordinates and explicit keeper", () => {
	expect(courtCoordinate("V6")).toEqual({
		x: (37 / 42) * 100,
		y: (2.5 / 21) * 100,
	});
	expect(courtCoordinate("keeper")).toEqual({ x: (3 / 42) * 100, y: 50 });
});

it("keeps the three advanced role centers outside the depicted goal area", () => {
	// The existing right goal-area arc reaches x=34 at center and y=2.5/17.5 at the goal line.
	expect(courtCoordinate("M6").x).toBeLessThan((35 / 42) * 100);
	expect(courtCoordinate("V6").y).toBeLessThan((3 / 21) * 100);
	expect(courtCoordinate("H6").y).toBeGreaterThan((18 / 21) * 100);
});

it("fits all seven controls without overlap at portrait and landscape size boundaries", () => {
	const roles = ["keeper", ...Object.keys(ATTACK_ROLES)] as (
		| "keeper"
		| AttackRole
	)[];
	for (const { width, portrait, markerWidth, markerHeight } of [
		{ width: 254, portrait: true, markerWidth: 46, markerHeight: 46 },
		{ width: 421, portrait: false, markerWidth: 46, markerHeight: 46 },
		{ width: 580, portrait: false, markerWidth: 56, markerHeight: 54 },
	]) {
		const height = portrait ? width * 2 : width / 2;
		const centers = roles.map(courtCoordinate).map(({ x, y }) => ({
			x: (width * (portrait ? y : x)) / 100,
			y: (height * (portrait ? 100 - x : y)) / 100,
		}));
		for (const [index, position] of centers.entries()) {
			expect(position.x).toBeGreaterThanOrEqual(markerWidth / 2);
			expect(position.y).toBeGreaterThanOrEqual(markerHeight / 2);
			expect(position.x).toBeLessThanOrEqual(width - markerWidth / 2);
			expect(position.y).toBeLessThanOrEqual(height - markerHeight / 2);
			for (const other of centers.slice(index + 1)) {
				expect(
					Math.abs(position.x - other.x) >= markerWidth ||
						Math.abs(position.y - other.y) >= markerHeight,
				).toBe(true);
			}
		}
	}
});

it("shows only explicitly assigned players and leaves unassigned players outside the court", () => {
	const lineup = { lineup: [1, 2, 3, 4, 5, 6, 7], goalkeeper: 1 } as const;
	expect(courtDisplay(lineup, { enabled: false, placements: {} })).toEqual({
		positioned: [{ id: 1, position: "keeper", role: "MV" }],
		unassigned: [2, 3, 4, 5, 6, 7],
		emptyRoles: [],
	});
	expect(
		courtDisplay(lineup, { enabled: true, placements: { V6: 2, M9: 5 } }),
	).toEqual({
		positioned: [
			{ id: 1, position: "keeper", role: "MV" },
			{ id: 2, position: "V6", role: "V6" },
			{ id: 5, position: "M9", role: "M9" },
		],
		unassigned: [3, 4, 6, 7],
		emptyRoles: ["M6", "H6", "V9", "H9"],
	});
});

it("does not invent a keeper, opponent, or replacement role", () => {
	for (const goalkeeper of ["unknown", "empty"] as const) {
		expect(
			courtDisplay(
				{ lineup: [2, 3], goalkeeper },
				{ enabled: true, placements: { V6: 1, H9: 3 } },
			),
		).toEqual({
			positioned: [{ id: 3, position: "H9", role: "H9" }],
			unassigned: [2],
			emptyRoles: ["V6", "M6", "H6", "V9", "M9"],
		});
	}
});

it("projects the explicit starting proposal without assigning a vacancy or changing its lineup", () => {
	const draft = { lineup: [1, 2, 3, 4, 8], goalkeeper: 8 } as const;
	expect(courtDisplay(draft, startingAttackPlan(draft))).toEqual({
		positioned: [
			{ id: 1, position: "V6", role: "V6" },
			{ id: 2, position: "M6", role: "M6" },
			{ id: 3, position: "H6", role: "H6" },
			{ id: 4, position: "V9", role: "V9" },
			{ id: 8, position: "keeper", role: "MV" },
		],
		unassigned: [],
		emptyRoles: ["M9", "H9"],
	});
	expect(draft).toEqual({ lineup: [1, 2, 3, 4, 8], goalkeeper: 8 });
});
