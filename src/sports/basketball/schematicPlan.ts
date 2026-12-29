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
	const outgoing = plan.lineup.filter((id) => !lineup.includes(id));
	const incoming = lineup.filter((id) => !plan.lineup.includes(id));
	const replacement =
		outgoing.length === 1 && incoming.length === 1 ? incoming[0] : undefined;
	return Object.freeze({
		...plan,
		lineup: Object.freeze([...lineup]),
		placements: Object.freeze(
			plan.placements.flatMap((placement) =>
				lineup.includes(placement.player)
					? [placement]
					: replacement !== undefined && placement.player === outgoing[0]
						? [Object.freeze({ ...placement, player: replacement })]
						: [],
			),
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

export function swapSchematicSpots(
	plan: SchematicPlan,
	first: number,
	second: number,
): SchematicPlan {
	if (!plan.enabled || first === second) return plan;
	const from = plan.placements.find(({ player }) => player === first);
	const to = plan.placements.find(({ player }) => player === second);
	if (!from || !to) return plan;
	return applySchematicDraft(
		plan,
		plan,
		plan.placements.map((placement) =>
			placement === from
				? { ...from, spot: to.spot }
				: placement === to
					? { ...to, spot: from.spot }
					: placement,
		),
	);
}

export function suggestSchematicDraft(
	plan: SchematicPlan,
): readonly Placement[] {
	if (
		!plan.enabled ||
		plan.lineup.length < 3 ||
		plan.lineup.length > 5 ||
		new Set(plan.lineup).size !== plan.lineup.length ||
		plan.lineup.some((id) => !Number.isSafeInteger(id) || id < 1)
	)
		throw new Error("Invalid lineup for schematic suggestion");
	const spots: readonly Spot[] = [
		"middle-left",
		"middle-right",
		"lower-middle",
		"upper-middle",
		"middle-middle",
	];
	return [...plan.lineup]
		.sort((a, b) => a - b)
		.map((player, index) => {
			const spot = spots[index];
			if (!spot) throw new Error("Missing schematic spot");
			return { player, spot };
		});
}
