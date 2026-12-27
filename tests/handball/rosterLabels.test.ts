import { describe, expect, it } from "vitest";
import {
	appendRosterName,
	playerLabel,
	playerName,
	rosterNames,
} from "../../src/sports/handball/rosterLabels.js";

describe("local roster display labels", () => {
	it("appends one explicit named player without mutating the draft or exceeding the maximum", () => {
		const draft = ["Alex"];
		expect(appendRosterName(draft, " Alex ", 2)).toEqual(["Alex", "Alex"]);
		expect(draft).toEqual(["Alex"]);
		for (const name of ["", " ", "A".repeat(41)]) {
			expect(() => appendRosterName(draft, name, 2)).toThrow();
		}
		expect(() => appendRosterName(draft, "Kim", 1)).toThrow();
	});

	it("retains numeric identity with trimmed duplicate names", () => {
		const names = rosterNames("named", 2, ["  Alex ", "Alex"]);
		expect(names).toEqual(["Alex", "Alex"]);
		expect(playerLabel(1, names)).toBe("Spelare 1 · Alex");
		expect(playerLabel(2, names)).toBe("Spelare 2 · Alex");
	});
	it("supplies the exact local marker name without guessing or shortening it", () => {
		const long = "A".repeat(40);
		const names = rosterNames("named", 3, [" Alex ", "Alex", long]);
		expect(playerName(1, names)).toBe("Alex");
		expect(playerName(2, names)).toBe("Alex");
		expect(playerName(3, names)).toBe(long);
		expect(playerName(1, [])).toBeUndefined();
		expect(() => playerName(4, names)).toThrow("Missing player name");
	});
	it("rejects missing, blank, oversized and miscounted labels", () => {
		for (const values of [[], [" "], ["a".repeat(41)], ["A", "B"]]) {
			expect(() => rosterNames("named", 1, values)).toThrow();
		}
		expect(rosterNames("named", 1, ["a".repeat(40)])).toEqual(["a".repeat(40)]);
	});
	it("requires an explicit known mode and never uses names in numbered mode", () => {
		expect(() => rosterNames("other", 1, ["Alex"])).toThrow();
		expect(() => rosterNames("named", 0, [])).toThrow();
		expect(() => playerLabel(2, ["Alex"])).toThrow();
		expect(rosterNames("numbered", 1, ["Alex"])).toEqual([]);
		expect(playerLabel(1, [])).toBe("Spelare 1");
	});
});
