import { expect, it } from "vitest";
import {
	ATTACK_ROLES,
	type AttackRole,
} from "../../src/sports/handball/attackingPlan.js";
import { courtCoordinate } from "../../src/sports/handball/courtLayout.js";

it("normalizes the existing schematic coordinates and explicit keeper", () => {
	expect(courtCoordinate("V6")).toEqual({
		x: (37 / 42) * 100,
		y: (2.5 / 21) * 100,
	});
	expect(courtCoordinate("keeper")).toEqual({ x: (3 / 42) * 100, y: 50 });
});

it("fits all seven 46px controls without overlap at the narrow and landscape boundaries", () => {
	const roles = ["keeper", ...Object.keys(ATTACK_ROLES)] as (
		| "keeper"
		| AttackRole
	)[];
	for (const { width, portrait } of [
		{ width: 254, portrait: true },
		{ width: 421, portrait: false },
	]) {
		const height = portrait ? width * 2 : width / 2;
		const centers = roles.map(courtCoordinate).map(({ x, y }) => ({
			x: (width * (portrait ? 100 - y : x)) / 100,
			y: (height * (portrait ? x : y)) / 100,
		}));
		for (const [index, position] of centers.entries()) {
			expect(position.x).toBeGreaterThanOrEqual(23);
			expect(position.y).toBeGreaterThanOrEqual(23);
			expect(position.x).toBeLessThanOrEqual(width - 23);
			expect(position.y).toBeLessThanOrEqual(height - 23);
			for (const other of centers.slice(index + 1)) {
				expect(
					Math.max(
						Math.abs(position.x - other.x),
						Math.abs(position.y - other.y),
					),
				).toBeGreaterThanOrEqual(46);
			}
		}
	}
});
