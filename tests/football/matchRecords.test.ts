import { describe, expect, it, vi } from "vitest";
import { deviceMatchRecords } from "../../src/composition/deviceMatchRecords.js";
import type { MatchFile } from "../../src/core/matchFile.js";
import { buildReport, type StoredReport } from "../../src/core/report.js";
import {
	STORAGE_KEYS,
	teamScoped,
} from "../../src/sports/football/appStorage.js";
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
	const { storage } = useMemoryStorage();

	it("reports a failed history write while preserving the independent report", async () => {
		const teamId = activeTeamId();
		const key = teamScoped(STORAGE_KEYS.matches, teamId);
		storage().setItem(key, "[null]");
		const file = makeMatchFile({ matchId: "blocked" });
		const report = reportOf(file);
		expect(deviceMatchRecords.keepCompletedMatch(teamId, report, file)).toEqual(
			{ historyStatus: "failed", reportSaved: true },
		);
		expect(loadReports(teamId)).toEqual([
			{ ...report, historyStatus: "failed" },
		]);
		expect(storage().getItem(key)).toBe("[null]");
	});

	it("marks a conflicting same-id completion unverified rather than treating older facts as its history", async () => {
		const teamId = activeTeamId();
		const existing = makeMatchFile({ matchId: "same", seed: 1 });
		const newer = {
			...existing,
			audit: { ...existing.audit, createdAt: "2027-01-01T00:00:00.000Z" },
		};
		deviceMatchRecords.keepCompletedMatch(teamId, reportOf(newer), newer);
		const attempted = makeMatchFile({ matchId: "same", seed: 2 });
		const report = reportOf(attempted);
		expect(
			deviceMatchRecords.keepCompletedMatch(teamId, report, attempted),
		).toEqual({ historyStatus: "failed", reportSaved: true });
		expect(loadReports(teamId)).toEqual([
			{ ...report, historyStatus: "failed" },
		]);
		expect(await deviceMatchRecords.filesFor(teamId)).toEqual([newer]);
	});

	it("never overwrites different acknowledged match facts from a local completion", async () => {
		const team = activeTeamId();
		const old = makeMatchFile({ matchId: "same", seed: 1 });
		deviceMatchRecords.keepCompletedMatch(team, reportOf(old), old);
		const file = makeMatchFile({ matchId: "same", seed: 2 });
		const newer = {
			...file,
			audit: { ...file.audit, createdAt: "2027-01-01T00:00:00.000Z" },
		};
		const raw = storage().getItem(teamScoped(STORAGE_KEYS.matches, team));
		expect(
			deviceMatchRecords.keepCompletedMatch(team, reportOf(newer), newer),
		).toEqual({ historyStatus: "failed", reportSaved: true });
		expect(storage().getItem(teamScoped(STORAGE_KEYS.matches, team))).toBe(raw);
	});

	it("does not acknowledge a report when its new history failure marker cannot replace the old report", () => {
		const teamId = activeTeamId();
		const old = makeMatchFile({ matchId: "same" });
		deviceMatchRecords.keepCompletedMatch(teamId, reportOf(old), old);
		const historyKey = teamScoped(STORAGE_KEYS.matches, teamId);
		const reportKey = teamScoped(STORAGE_KEYS.reports, teamId);
		const prior = storage().getItem(reportKey);
		storage().setItem(historyKey, "[null]");
		const set = storage().setItem.bind(storage());
		vi.spyOn(storage(), "setItem").mockImplementation((key, value) => {
			if (key !== reportKey) set(key, value);
		});
		const attempted = makeMatchFile({ matchId: "same", seed: 2 });
		expect(
			deviceMatchRecords.keepCompletedMatch(
				teamId,
				reportOf(attempted),
				attempted,
			),
		).toEqual({ historyStatus: "failed", reportSaved: false });
		expect(storage().getItem(reportKey)).toBe(prior);
		expect(storage().getItem(historyKey)).toBe("[null]");
	});

	it("keeps the report and validated file only for the requested team", async () => {
		const alpha = activeTeamId();
		const beta = createTeam("Beta").id;
		const file = makeMatchFile({ matchId: "match-1" });
		const report = reportOf(file);
		deviceMatchRecords.keepCompletedMatch(alpha, report, file);
		expect(loadReports(beta)).toEqual([]);
		expect(loadReports(alpha)).toEqual([{ ...report, historyStatus: "kept" }]);
		expect(await deviceMatchRecords.filesFor(beta)).toEqual([]);
		expect(await deviceMatchRecords.filesFor(alpha)).toEqual([file]);
		expect(activeTeamId()).toBe(beta);
	});

	it("recovers only the requested saved report after switching teams", () => {
		const alpha = activeTeamId();
		const beta = createTeam("Beta").id;
		const alphaFile = makeMatchFile({ matchId: "same", seed: 1 });
		const betaFile = makeMatchFile({ matchId: "same", seed: 2 });
		const unrelated = makeMatchFile({ matchId: "other" });
		const alphaReport = reportOf(alphaFile);
		const betaReport = reportOf(betaFile);
		deviceMatchRecords.keepCompletedMatch(alpha, alphaReport, alphaFile);
		deviceMatchRecords.keepCompletedMatch(beta, betaReport, null);
		deviceMatchRecords.keepCompletedMatch(
			alpha,
			reportOf(unrelated),
			unrelated,
		);
		expect(activeTeamId()).toBe(beta);
		expect(deviceMatchRecords.savedReportFor(alpha, "same")).toEqual({
			...alphaReport,
			historyStatus: "kept",
		});
		expect(deviceMatchRecords.savedReportFor(beta, "same")).toEqual({
			...betaReport,
			historyStatus: "notApplicable",
		});
		expect(deviceMatchRecords.savedReportFor(beta, "other")).toBeNull();
		expect(deviceMatchRecords.savedReportFor(alpha, "unknown")).toBeNull();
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
