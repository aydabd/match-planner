import { ATTACK_ROLES, type AttackRole } from "./attackingPlan.js";

/** Normalized centers in the existing landscape court viewBox (-1,-0.5,42,21). */
export function courtCoordinate(position: AttackRole | "keeper"): {
	x: number;
	y: number;
} {
	const { x, y } =
		position === "keeper" ? { x: 2, y: 10 } : ATTACK_ROLES[position];
	return { x: ((x + 1) / 42) * 100, y: ((y + 0.5) / 21) * 100 };
}
