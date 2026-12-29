import { expect, it } from "vitest";
import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	reconcileSchematicPlan,
	schematicSpots,
	suggestSchematicDraft,
	swapSchematicSpots,
} from "../../src/sports/basketball/schematicPlan.js";

it("requires explicit enable and accepts incomplete, atomic assignments", () => {
	const disabled = disabledSchematicPlan;
	expect(reconcileSchematicPlan(disabled, [1, 2, 3])).toBe(disabled);
	const plan = enableSchematicPlan([1, 2, 3]);
	expect(plan.placements).toEqual([]);
	const draft = [
		{ player: 1, spot: "upper-left" },
		{ player: 2, spot: "lower-right" },
	] as const;
	const assigned = applySchematicDraft(plan, plan, draft);
	expect(assigned.placements).toEqual(draft);
	expect(plan.placements).toEqual([]);
	const swapped = applySchematicDraft(assigned, assigned, [
		{ player: 1, spot: "lower-right" },
		{ player: 2, spot: "upper-left" },
	]);
	expect(swapped.placements).toEqual([
		{ player: 1, spot: "lower-right" },
		{ player: 2, spot: "upper-left" },
	]);
	for (const invalid of [
		[
			{ player: 1, spot: "upper-left" },
			{ player: 2, spot: "upper-left" },
		],
		[
			{ player: 1, spot: "upper-left" },
			{ player: 1, spot: "middle-left" },
		],
		[{ player: 4, spot: "upper-left" }],
		[{ player: 1, spot: "unknown" }],
	])
		expect(() => applySchematicDraft(assigned, assigned, invalid)).toThrow();
	expect(assigned.placements).toEqual(draft);
});

it("exchanges two assigned spots without assigning unplaced players", () => {
	const plan = enableSchematicPlan([1, 2, 3, 4]);
	const assigned = applySchematicDraft(plan, plan, [
		{ player: 1, spot: "upper-left" },
		{ player: 2, spot: "lower-right" },
		{ player: 3, spot: "middle-middle" },
	]);
	const swapped = swapSchematicSpots(assigned, 1, 2);
	expect(swapped).toMatchObject({
		enabled: true,
		lineup: [1, 2, 3, 4],
		placements: [
			{ player: 1, spot: "lower-right" },
			{ player: 2, spot: "upper-left" },
			{ player: 3, spot: "middle-middle" },
		],
	});
	expect(assigned.placements[0]?.spot).toBe("upper-left");
	for (const target of [1, 4, 5])
		expect(swapSchematicSpots(assigned, 1, target)).toBe(assigned);
	expect(swapSchematicSpots(disabledSchematicPlan, 1, 2)).toBe(
		disabledSchematicPlan,
	);
});

it("transfers only an unambiguous single departing placement and rejects stale drafts", () => {
	const plan = enableSchematicPlan([1, 2, 3, 4]);
	const assigned = applySchematicDraft(plan, plan, [
		{ player: 1, spot: "upper-left" },
		{ player: 2, spot: "middle-middle" },
	]);
	expect(reconcileSchematicPlan(assigned, [1, 2, 3, 4])).toBe(assigned);
	const changed = reconcileSchematicPlan(assigned, [5, 2, 3, 4]);
	expect(changed.enabled && changed.placements).toEqual([
		{ player: 5, spot: "upper-left" },
		{ player: 2, spot: "middle-middle" },
	]);
	const returned = reconcileSchematicPlan(changed, [1, 2, 3, 4]);
	expect(returned.enabled && returned.placements).toEqual(assigned.placements);
	const unassigned = reconcileSchematicPlan(assigned, [1, 2, 5, 4]);
	expect(unassigned.enabled && unassigned.placements).toEqual(
		assigned.placements,
	);
	const multiple = reconcileSchematicPlan(assigned, [5, 2, 6, 4]);
	expect(multiple.enabled && multiple.placements).toEqual([
		{ player: 2, spot: "middle-middle" },
	]);
	expect(() => applySchematicDraft(returned, assigned, [])).toThrow();
	expect(() =>
		applySchematicDraft(disabledSchematicPlan, assigned, []),
	).toThrow();
	expect(() =>
		applySchematicDraft(enableSchematicPlan([1, 2, 3, 4]), assigned, []),
	).toThrow();
});

it("maps every existing coordinate to a distinct hoop-relative planning area", () => {
	expect(schematicSpots).toEqual({
		"upper-left": "Vänster hörn",
		"upper-middle": "Nära korg",
		"upper-right": "Höger hörn",
		"middle-left": "Vänster vinge",
		"middle-middle": "Högt i mitten",
		"middle-right": "Höger vinge",
		"lower-left": "Vänster yta",
		"lower-middle": "Toppen",
		"lower-right": "Höger yta",
	});
});

it("suggests stable, distinct illustrative spots without applying them", () => {
	const three = enableSchematicPlan([9, 2, 5]);
	const four = enableSchematicPlan([9, 2, 5, 1]);
	expect(suggestSchematicDraft(three)).toEqual([
		{ player: 2, spot: "middle-left" },
		{ player: 5, spot: "middle-right" },
		{ player: 9, spot: "lower-middle" },
	]);
	const draft = suggestSchematicDraft(four);
	expect(draft).toEqual([
		{ player: 1, spot: "middle-left" },
		{ player: 2, spot: "middle-right" },
		{ player: 5, spot: "lower-middle" },
		{ player: 9, spot: "upper-middle" },
	]);
	expect(four.placements).toEqual([]);
	const confirmed = applySchematicDraft(four, four, draft);
	expect(suggestSchematicDraft(confirmed)).toEqual(draft);
	expect(confirmed.placements).toEqual(draft);
	expect(() => applySchematicDraft(confirmed, four, draft)).toThrow();
	for (const plan of [
		disabledSchematicPlan,
		enableSchematicPlan([1, 2]),
		enableSchematicPlan([1, 1, 2]),
		enableSchematicPlan([0, 1, 2]),
		enableSchematicPlan([1, 2, 3, 4, 5, 6]),
	])
		expect(() => suggestSchematicDraft(plan)).toThrow();
});

it("suggests five distinct illustrative placements for a valid senior lineup", () => {
	const lineup = [9, 2, 5, 1, 7];
	const plan = enableSchematicPlan(lineup);
	const draft = suggestSchematicDraft(plan);
	expect(draft.map(({ player }) => player)).toEqual([1, 2, 5, 7, 9]);
	expect(new Set(draft.map(({ spot }) => spot)).size).toBe(5);
	expect(
		suggestSchematicDraft(enableSchematicPlan([...lineup].reverse())),
	).toEqual(draft);
	expect(plan.placements).toEqual([]);
	expect(applySchematicDraft(plan, plan, draft).placements).toEqual(draft);
});
