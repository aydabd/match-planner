import {
	ATTACK_ROLES,
	type AttackPlan,
	type AttackRole,
	isAttackRole,
} from "./attackingPlan.js";
import type { HandballSession } from "./matchSession.js";

/** Normalized centers in the existing landscape court viewBox (-1,-0.5,42,21). */
export function courtCoordinate(position: AttackRole | "keeper"): {
	x: number;
	y: number;
} {
	const { x, y } =
		position === "keeper" ? { x: 2, y: 10 } : ATTACK_ROLES[position];
	return { x: ((x + 1) / 42) * 100, y: ((y + 0.5) / 21) * 100 };
}

/** Project coach-selected roles only; no inferred positions or opponent players. */
export function courtDisplay(
	state: Pick<HandballSession, "lineup" | "goalkeeper">,
	plan: AttackPlan,
) {
	const roles = Object.keys(ATTACK_ROLES).filter(isAttackRole);
	const positioned: {
		id: number;
		position: AttackRole | "keeper";
		role: AttackRole | "MV";
	}[] = [];
	const unassigned: number[] = [];
	for (const id of state.lineup) {
		const position =
			id === state.goalkeeper
				? "keeper"
				: plan.enabled
					? roles.find((role) => plan.placements[role] === id)
					: undefined;
		if (position === undefined) unassigned.push(id);
		else
			positioned.push({
				id,
				position,
				role: position === "keeper" ? "MV" : position,
			});
	}
	const emptyRoles = plan.enabled
		? roles.filter(
				(role) => !positioned.some(({ position }) => position === role),
			)
		: [];
	return { positioned, unassigned, emptyRoles };
}
