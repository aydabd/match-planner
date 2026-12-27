import type { HandballSession } from "./matchSession.js";

export const ATTACK_ROLES = {
	V6: { label: "Vänsterkant (V6)", x: 36, y: 2 },
	M6: { label: "Mittsexa (M6)", x: 32.5, y: 10 },
	H6: { label: "Högerkant (H6)", x: 36, y: 18 },
	V9: { label: "Vänsternia (V9)", x: 27.5, y: 4 },
	M9: { label: "Mittnia (M9)", x: 27.5, y: 10 },
	H9: { label: "Högernia (H9)", x: 27.5, y: 16 },
} as const;
export type AttackRole = keyof typeof ATTACK_ROLES;
export type AttackPlan = Readonly<{
	enabled: boolean;
	placements: Readonly<Partial<Record<AttackRole, number>>>;
}>;
type Lineup = Pick<HandballSession, "lineup" | "goalkeeper">;
export function createPlan(enabled: boolean): AttackPlan {
	return { enabled, placements: {} };
}
export function eligiblePlayers(state: Lineup): readonly number[] {
	return state.lineup.filter((id) => id !== state.goalkeeper);
}
export function isAttackRole(value: string): value is AttackRole {
	return Object.keys(ATTACK_ROLES).includes(value);
}
export function clearRole(plan: AttackPlan, player: number): AttackPlan {
	const placements = { ...plan.placements };
	for (const role of Object.keys(placements).filter(isAttackRole)) {
		if (placements[role] === player) delete placements[role];
	}
	return { ...plan, placements };
}
export function assignRole(
	plan: AttackPlan,
	state: Lineup,
	player: number,
	role: AttackRole,
): AttackPlan {
	if (!plan.enabled || !eligiblePlayers(state).includes(player))
		throw new Error("Player not eligible");
	if (plan.placements[role] !== undefined && plan.placements[role] !== player)
		throw new Error("Role occupied");
	return {
		...plan,
		placements: { ...clearRole(plan, player).placements, [role]: player },
	};
}
export function reconcilePlan(plan: AttackPlan, state: Lineup): AttackPlan {
	const eligible = eligiblePlayers(state);
	const placements = { ...plan.placements };
	let changed = false;
	for (const role of Object.keys(placements).filter(isAttackRole)) {
		const player = placements[role];
		if (player !== undefined && !eligible.includes(player)) {
			delete placements[role];
			changed = true;
		}
	}
	return changed ? { ...plan, placements } : plan;
}

export function suggestRoles(plan: AttackPlan, state: Lineup): AttackPlan {
	if (!plan.enabled || typeof state.goalkeeper !== "number")
		throw new Error("Select goalkeeper and activate plan first");
	let next = plan;
	const roles = Object.keys(ATTACK_ROLES).filter(isAttackRole);
	for (const player of eligiblePlayers(state)) {
		if (Object.values(next.placements).includes(player)) continue;
		const vacant = roles.find((role) => next.placements[role] === undefined);
		if (vacant === undefined) break;
		next = assignRole(next, state, player, vacant);
	}
	return next;
}

export function swapRoles(
	plan: AttackPlan,
	state: Lineup,
	player: number,
	target: AttackRole,
): AttackPlan {
	const previous = Object.keys(plan.placements)
		.filter(isAttackRole)
		.find((role) => plan.placements[role] === player);
	const occupant = plan.placements[target];
	if (
		!plan.enabled ||
		previous === undefined ||
		previous === target ||
		occupant === undefined ||
		!eligiblePlayers(state).includes(player) ||
		!eligiblePlayers(state).includes(occupant)
	)
		throw new Error("Choose two assigned outfield players");
	return {
		...plan,
		placements: { ...plan.placements, [previous]: occupant, [target]: player },
	};
}
