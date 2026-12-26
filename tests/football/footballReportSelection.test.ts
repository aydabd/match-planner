import { describe, expect, it } from "vitest";
import { buildReport, type StoredReport } from "../../src/core/report.js";
import { selectReport } from "../../src/sports/football/reportSelection.js";

function report(matchId: string): StoredReport {
	return {
		schemaVersion: 1,
		matchId,
		savedAt: "2026-12-26T08:00:00.000Z",
		createdBy: "",
		appVersion: "0.28.0",
		formatLabel: "7v7",
		match: { opponent: matchId, venue: "", date: "" },
		report: buildReport({
			timeline: [],
			players: [],
			endedAt: 0,
			rules: { kind: "free" },
		}),
	};
}

describe("football report selection", () => {
	const latest = report("newest");
	const older = report("older");
	const reports = [latest, older];

	it("shows the latest report only without a match selector", () => {
		expect(selectReport(reports, new URLSearchParams("from=match"))).toBe(
			latest,
		);
	});

	it("selects exactly an older match irrespective of query metadata", () => {
		expect(
			selectReport(reports, new URLSearchParams("matchId=older&from=match")),
		).toBe(older);
	});

	it.each([
		"matchId=unknown",
		"matchId=",
		"matchId",
		"matchId=older&matchId=newest",
		"matchId=older&matchId=older",
	])("does not substitute another report for %s", (query) => {
		expect(selectReport(reports, new URLSearchParams(query))).toBeNull();
	});

	it.each(["", "matchId=older"])(
		"does not invent a report without records (%s)",
		(query) => {
			expect(selectReport([], new URLSearchParams(query))).toBeNull();
		},
	);
});
