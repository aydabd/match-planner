import { expect, it } from "vitest";
import * as rosterSelection from "../../src/sports/basketball/rosterLabels.js";
import {
	appendRosterName,
	playerLabel,
	rosterLabels,
} from "../../src/sports/basketball/rosterLabels.js";

it("keeps explicit numeric mode and validates named slots without inventing identities", () => {
	expect(rosterLabels("numbered", 3, [])).toEqual(new Map());
	const names = rosterLabels("named", 3, ["  Demo A ", "Demo A", "<Test>"]);
	expect(names).toEqual(
		new Map([
			[1, "Demo A"],
			[2, "Demo A"],
			[3, "<Test>"],
		]),
	);
	if (!names) throw new Error("Missing named roster");
	expect(playerLabel(names, 1)).toBe("Demo A (1)");
	expect(playerLabel(names, 2)).toBe("Demo A (2)");
	expect(() => playerLabel(names, 4)).toThrow("Missing named player");
	expect(playerLabel(new Map(), 2)).toBe("Spelare 2");
	for (const values of [
		["", "A", "B"],
		["   ", "A", "B"],
		["x".repeat(41), "A", "B"],
		["A", "B"],
	]) {
		expect(rosterLabels("named", 3, values)).toBeUndefined();
	}
	expect(rosterLabels("named", 1, ["x".repeat(40)])).toBeDefined();
	expect(rosterLabels("unknown", 3, [])).toBeUndefined();
	expect(rosterLabels("numbered", 0, [])).toBeUndefined();
	expect(rosterLabels("numbered", Number.NaN, [])).toBeUndefined();
});

it("adds only bounded, nonempty trimmed name drafts", () => {
	expect(appendRosterName(["A"], " B ", 2)).toEqual(["A", "B"]);
	expect(appendRosterName(["A"], "", 2)).toBeUndefined();
	expect(appendRosterName(["A"], "x".repeat(41), 2)).toBeUndefined();
	expect(appendRosterName(["A"], "B", 1)).toBeUndefined();
});

it("selects only bounded draft members while assigning contiguous match identities", () => {
	const rows = [
		{ id: 8, name: "Demo A", selected: true },
		{ id: 9, name: "Demo B", selected: false },
		{ id: 11, name: "Demo A", selected: true },
		{ id: 13, name: "Demo C", selected: true },
	];
	const selected = rosterSelection.projectRosterSelection("named", rows, 3, 5);
	expect(selected).toEqual({
		mode: "named",
		members: [8, 11, 13],
		labels: new Map([
			[1, "Demo A"],
			[2, "Demo A"],
			[3, "Demo C"],
		]),
	});
	expect(
		rosterSelection.projectRosterSelection("named", rows, 4, 5),
	).toBeUndefined();
	expect(
		rosterSelection.projectRosterSelection("named", rows, 1, 2),
	).toBeUndefined();
	expect(
		rosterSelection.projectRosterSelection("numbered", rows, 3, 5),
	).toEqual({ mode: "numbered", members: [8, 11, 13], labels: new Map() });
});

it("detects a same-size different draft membership even with duplicate labels and supports reversal", () => {
	const rows = [
		{ id: 1, name: "Kim", selected: true },
		{ id: 2, name: "Kim", selected: false },
		{ id: 3, name: "Alex", selected: true },
	];
	const initial = rosterSelection.projectRosterSelection("named", rows, 2, 5);
	const swapped = rosterSelection.projectRosterSelection(
		"named",
		rows.map((row) => ({ ...row, selected: row.id !== 1 })),
		2,
		5,
	);
	expect(initial?.labels).toEqual(swapped?.labels);
	expect(rosterSelection.sameRosterMembership(initial, swapped)).toBe(false);
	expect(
		rosterSelection.sameRosterMembership(
			initial,
			rosterSelection.projectRosterSelection("named", rows, 2, 5),
		),
	).toBe(true);
});

it("validates selected names and distinct draft rows without rejecting an excluded draft", () => {
	const rows = [
		{ id: 5, name: "Valid", selected: true },
		{ id: 7, name: "", selected: false },
	] as const;
	const selected = rosterSelection.projectRosterSelection("named", rows, 1, 2);
	expect(selected?.labels).toEqual(new Map([[1, "Valid"]]));
	expect(
		rosterSelection.projectRosterSelection(
			"named",
			rows.map((row) => ({ ...row, selected: true })),
			1,
			2,
		),
	).toBeUndefined();
	expect(
		rosterSelection.projectRosterSelection(
			"numbered",
			[rows[0], rows[0]],
			1,
			2,
		),
	).toBeUndefined();
	expect(
		rosterSelection.projectRosterSelection("unknown", rows, 1, 2),
	).toBeUndefined();
	expect(rosterSelection.sameRosterMembership(selected, undefined)).toBe(false);
	expect(rosterSelection.sameRosterMembership(undefined, selected)).toBe(false);
	expect(
		rosterSelection.sameRosterMembership(
			selected,
			rosterSelection.projectRosterSelection("numbered", rows, 1, 2),
		),
	).toBe(false);
});

it("describes numbered and named candidate selection and selected count in Swedish", () => {
	const messages = rosterSelection.rosterSelectionMessages;
	expect(messages.selection(1, "")).toBe("Välj spelare 1");
	expect(messages.selection(2, "  Kim  ")).toBe("Välj spelare 2: Kim");
	expect(messages.count(4, 6)).toBe("4 av 6 spelare valda");
	expect(messages.minimum(4)).toBe("Välj minst 4 spelare.");
});
