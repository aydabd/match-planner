import { expect, it } from "vitest";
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
