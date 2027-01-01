import type {
	MatchCompletion,
	MatchHistory,
} from "../../application/ports/matchRecords.js";
import {
	type MatchFile,
	matchFileToJson,
	parseMatchFile,
	sameMatchFacts,
} from "../../core/matchFile.js";
import type { MatchHistoryStatus, StoredReport } from "../../core/report.js";

interface DeviceRecords {
	loadMatchFiles(teamId: string): MatchFile[];
	keepCompletedMatchFile(file: MatchFile, teamId: string): void;
	saveReport(report: StoredReport, teamId: string): boolean;
	loadReports(teamId: string): StoredReport[];
}

export function createDeviceMatchRecords(
	records: DeviceRecords,
): MatchCompletion & MatchHistory {
	return {
		savedReportFor(teamId, matchId) {
			return (
				records
					.loadReports(teamId)
					.find((report) => report.matchId === matchId) ?? null
			);
		},
		keepCompletedMatch(teamId, report, file) {
			let historyStatus: MatchHistoryStatus = "notApplicable";
			if (file) {
				try {
					const validated = parseMatchFile(JSON.parse(matchFileToJson(file)));
					records.keepCompletedMatchFile(validated, teamId);
					const saved = records
						.loadMatchFiles(teamId)
						.find((f) => f.audit.matchId === validated.audit.matchId);
					historyStatus =
						saved && sameMatchFacts(saved, validated) ? "kept" : "failed";
				} catch {
					historyStatus = "failed";
				}
			}
			const reportSaved = records.saveReport(
				{ ...report, historyStatus },
				teamId,
			);
			return { historyStatus, reportSaved };
		},
		async filesFor(teamId) {
			return records.loadMatchFiles(teamId);
		},
	};
}
