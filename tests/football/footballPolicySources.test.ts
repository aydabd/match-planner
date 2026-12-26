import { expect, it } from "vitest";
import { SOURCES } from "../../src/sports/football/policy.js";
import { footballSourceDocuments } from "../../src/sports/football/policySources.js";

it("returns independent tooling metadata without extending legacy source shapes", () => {
	const first = footballSourceDocuments();
	const second = footballSourceDocuments();
	expect(Object.keys(first)).toEqual(Object.keys(SOURCES));
	expect(first).toEqual(second);
	expect(first).not.toBe(second);
	expect(first.rfGuidelines).not.toBe(second.rfGuidelines);
	expect(
		Object.values(SOURCES).every((source) => Object.keys(source).length === 3),
	).toBe(true);
});
