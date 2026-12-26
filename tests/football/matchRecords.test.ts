import { describe, expect, it } from "vitest";
import { deviceMatchRecords } from "../../src/composition/deviceMatchRecords.js";
import type { MatchFile } from "../../src/core/matchFile.js";
import { buildReport, type StoredReport } from "../../src/core/report.js";
import { loadSeasonData } from "../../src/ui/historyData.js";
import { loadReports } from "../../src/ui/reportStorage.js";
import {
	activeTeamId,
	createTeam,
	switchTeam,
} from "../../src/ui/teamStorage.js";
import { makeMatchFile } from "../support/matchFiles.js";
import { useMemoryStorage } from "../support/memoryStorage.js";

function reportOf(file: MatchFile): StoredReport {
	return {
		schemaVersion: 1,
		matchId: file.audit.matchId,
		savedAt: file.audit.createdAt,
		createdBy: file.audit.createdBy,
		appVersion: file.audit.appVersion,
		formatLabel: "7v7",
		match: file.match,
		report: buildReport({
			timeline: file.timeline,
			players: file.squad.players,
			endedAt: file.endedAt,
			rules: file.setup.substitutions,
		}),
	};
}

describe("device match completion and history", () => {
	useMemoryStorage();

	it("keeps the report and validated file only for the requested team", async () => {
		const alpha = activeTeamId();
		const beta = createTeam("Beta").id;
		const file = makeMatchFile({ matchId: "match-1" });
		const report = reportOf(file);
		deviceMatchRecords.keepCompletedMatch(alpha, report, file);
		expect(loadReports(beta)).toEqual([]);
		expect(loadReports(alpha)).toEqual([report]);
		expect(await deviceMatchRecords.filesFor(beta)).toEqual([]);
		expect(await deviceMatchRecords.filesFor(alpha)).toEqual([file]);
		expect(activeTeamId()).toBe(beta);
	});

	it("keeps reports but excludes missing or invalid match files", async () => {
		const team = activeTeamId();
		const missing = makeMatchFile({ matchId: "missing" });
		const invalid = makeMatchFile({ matchId: "invalid" });
		deviceMatchRecords.keepCompletedMatch(team, reportOf(missing), null);
		deviceMatchRecords.keepCompletedMatch(team, reportOf(invalid), {
			...invalid,
			timeline: [],
		});
		expect(
			loadReports(team)
				.map((report) => report.matchId)
				.sort(),
		).toEqual(["invalid", "missing"]);
		expect(await deviceMatchRecords.filesFor(team)).toEqual([]);
	});

	it("derives history from one explicitly scoped snapshot even after team switching", async () => {
		const alpha = activeTeamId();
		const beta = createTeam("Beta").id;
		const file = makeMatchFile({ matchId: "alpha" });
		let calls = 0;
		const data = await loadSeasonData(
			{
				async filesFor(teamId) {
					calls++;
					expect(teamId).toBe(alpha);
					switchTeam(beta);
					return [file];
				},
			},
			alpha,
		);
		expect(calls).toBe(1);
		expect(data.files).toEqual([file]);
		expect(data.history.matches).toBe(1);
		expect(activeTeamId()).toBe(beta);
	});
});
