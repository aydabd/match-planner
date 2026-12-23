import type {
	MatchCompletion,
	MatchHistory,
} from "../../application/ports/matchRecords.js";
import {
	type MatchFile,
	matchFileToJson,
	parseMatchFile,
} from "../../core/matchFile.js";
import type { StoredReport } from "../../core/report.js";

interface DeviceRecords {
	loadMatchFiles(teamId: string): MatchFile[];
	keepMatchFiles(files: readonly MatchFile[], teamId: string): unknown;
	saveReport(report: StoredReport, teamId: string): void;
}

export function createDeviceMatchRecords(
	records: DeviceRecords,
): MatchCompletion & MatchHistory {
	return {
		keepCompletedMatch(teamId, report, file) {
			records.saveReport(report, teamId);
			if (file) {
				try {
					records.keepMatchFiles(
						[parseMatchFile(JSON.parse(matchFileToJson(file)))],
						teamId,
					);
				} catch {
					// Preserve the report even if the match never kicked off.
				}
			}
		},
		async filesFor(teamId) {
			return records.loadMatchFiles(teamId);
		},
	};
}
