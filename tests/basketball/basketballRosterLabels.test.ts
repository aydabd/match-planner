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

it("prepares selected and explicitly expected players with stable nonconsecutive identities and local duplicate-name labels", () => {
	const rows = [
		{ id: 8, name: " Kim ", selected: true },
		{ id: 9, name: "", selected: false },
		{ id: 11, name: "Kim", selected: true },
		{ id: 13, name: "Alex", selected: true },
		{ id: 20, name: "Sam", selected: false },
	];
	const profileId = "basketball.easy-basket-blue-u8-u9.v1";
	const selection = rosterSelection.projectEasyRosterSelection(
		"named",
		rows,
		[20],
		profileId,
	);
	expect(selection).toEqual({
		mode: "named",
		profileId,
		selected: [8, 11, 13],
		expectedLater: [20],
		labels: new Map([
			[8, "Kim"],
			[11, "Kim"],
			[13, "Alex"],
			[20, "Sam"],
		]),
	});
	if (!selection) throw Error("missing selection");
	expect(playerLabel(selection.labels, 8)).toBe("Kim (8)");
	expect(playerLabel(selection.labels, 11)).toBe("Kim (11)");
	expect(selection.labels.has(9)).toBe(false);
	const baseline = rosterSelection.prepareEasyAvailability(selection, {
		8: "available",
		11: "available",
		13: "available",
		20: "notArrived",
	});
	expect(baseline).toEqual({
		kind: "fresh",
		profileId,
		selected: [8, 11, 13],
		expectedLater: [20],
		observed: {
			8: "available",
			11: "available",
			13: "available",
			20: "notArrived",
		},
		lineup: [8, 11, 13],
	});
	expect(
		rosterSelection.prepareEasyAvailability(selection, {
			8: "available",
			11: "available",
			13: "available",
		}),
	).toBeUndefined();
	expect(
		rosterSelection.prepareEasyAvailability(selection, {
			8: "available",
			11: "available",
			13: "available",
			20: "notArrived",
			9: "unknown",
		}),
	).toBeUndefined();
});

it("keeps explicitly observed unknown and unavailable players out of the initial court without inventing substitutes", () => {
	const rows = [
		{ id: 8, name: "", selected: true },
		{ id: 11, name: "", selected: true },
		{ id: 13, name: "", selected: false },
		{ id: 20, name: "", selected: false },
	];
	const profileId = "basketball.easy-basket-blue-u8-u9.v1";
	const selection = rosterSelection.projectEasyRosterSelection(
		"numbered",
		rows,
		[13, 20],
		profileId,
	);
	if (!selection) throw Error("missing selection");
	expect(selection.labels.size).toBe(0);
	const baseline = rosterSelection.prepareEasyAvailability(selection, {
		8: "available",
		11: "unknown",
		13: "notArrived",
		20: "unavailable",
	});
	expect(baseline?.lineup).toEqual([8]);
	expect(baseline?.observed).toEqual({
		8: "available",
		11: "unknown",
		13: "notArrived",
		20: "unavailable",
	});
});

it("refuses ambiguous or unsupported selected and expected identities and detects changes to the exact roster membership", () => {
	const rows = [
		{ id: 8, name: "A", selected: true },
		{ id: 11, name: "B", selected: true },
		{ id: 13, name: "C", selected: false },
		{ id: 20, name: "D", selected: false },
	];
	const profileId = "basketball.easy-basket-blue-u8-u9.v1";
	const project = (expected: readonly number[]) =>
		rosterSelection.projectEasyRosterSelection(
			"named",
			rows,
			expected,
			profileId,
		);
	for (const expected of [[8, 13], [13, 13], [99], []])
		expect(project(expected)).toBeUndefined();
	const first = project([13]);
	const second = project([20]);
	expect(rosterSelection.sameEasyRosterMembership(first, project([13]))).toBe(
		true,
	);
	expect(rosterSelection.sameEasyRosterMembership(first, second)).toBe(false);
	const anotherProfile = rosterSelection.projectEasyRosterSelection(
		"named",
		rows,
		[13, 20],
		"basketball.easy-basket-blue-u10.v1",
	);
	const blueProfile = project([13, 20]);
	expect(
		rosterSelection.sameEasyRosterMembership(blueProfile, anotherProfile),
	).toBe(false);
	expect(rosterSelection.sameEasyRosterMembership(first, undefined)).toBe(
		false,
	);
	expect(
		rosterSelection.projectEasyRosterSelection(
			"named",
			[...rows, { id: 20, name: "", selected: false }],
			[13],
			profileId,
		),
	).toBeUndefined();
	expect(
		rosterSelection.projectEasyRosterSelection(
			"numbered",
			rows.map((row) => ({ ...row, id: row.id === 8 ? 0 : row.id })),
			[13],
			profileId,
		),
	).toBeUndefined();
	expect(
		rosterSelection.projectEasyRosterSelection(
			"named",
			rows.map((row) => ({ ...row, name: row.id === 13 ? "" : row.name })),
			[13],
			profileId,
		),
	).toBeUndefined();
	expect(
		rosterSelection.projectEasyRosterSelection(
			"unknown",
			rows,
			[13],
			profileId,
		),
	).toBeUndefined();
});
