export const schematicSpots = Object.freeze({
	"upper-left": "Vänster hörn",
	"upper-middle": "Nära korg",
	"upper-right": "Höger hörn",
	"middle-left": "Vänster vinge",
	"middle-middle": "Högt i mitten",
	"middle-right": "Höger vinge",
	"lower-left": "Vänster yta",
	"lower-middle": "Toppen",
	"lower-right": "Höger yta",
} as const);

type Spot = keyof typeof schematicSpots;
type Placement = Readonly<{ player: number; spot: Spot }>;
type EnabledPlan = Readonly<{
	enabled: true;
	lineup: readonly number[];
	placements: readonly Placement[];
}>;
export type SchematicPlan = Readonly<{ enabled: false }> | EnabledPlan;
export const disabledSchematicPlan = Object.freeze({ enabled: false } as const);

export function enableSchematicPlan(lineup: readonly number[]): EnabledPlan {
	return Object.freeze({
		enabled: true,
		lineup: Object.freeze([...lineup]),
		placements: Object.freeze([]),
	});
}

export function reconcileSchematicPlan(
	plan: SchematicPlan,
	lineup: readonly number[],
): SchematicPlan {
	if (
		!plan.enabled ||
		(plan.lineup.length === lineup.length &&
			plan.lineup.every((id, index) => id === lineup[index]))
	)
		return plan;
	return Object.freeze({
		...plan,
		lineup: Object.freeze([...lineup]),
		placements: Object.freeze(
			plan.placements.filter(({ player }) => lineup.includes(player)),
		),
	});
}

export function applySchematicDraft(
	plan: SchematicPlan,
	base: SchematicPlan,
	draft: readonly Readonly<{ player: number; spot: string }>[],
): EnabledPlan {
	if (!plan.enabled || plan !== base) throw new Error("Stale schematic plan");
	const players = new Set<number>();
	const spots = new Set<string>();
	const placements: Placement[] = [];
	for (const { player, spot } of draft) {
		if (
			!plan.lineup.includes(player) ||
			players.has(player) ||
			spots.has(spot) ||
			!Object.keys(schematicSpots).includes(spot)
		)
			throw new Error("Invalid schematic placement");
		players.add(player);
		spots.add(spot);
		placements.push(Object.freeze({ player, spot: spot as Spot }));
	}
	return Object.freeze({ ...plan, placements: Object.freeze(placements) });
}
