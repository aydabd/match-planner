import type { MatchFile } from "../../core/matchFile.js";
import type { StoredReport } from "../../core/report.js";

/** Local match completion keeps the existing report even without valid history.
 * This is not a remote sync receipt or a guarantee of durable persistence. */
export interface MatchCompletion {
	keepCompletedMatch(
		teamId: string,
		report: StoredReport,
		file: MatchFile | null,
	): void;
}

/** One team-scoped local history snapshot. Raw legacy files stay on the device. */
export interface MatchHistory {
	filesFor(teamId: string): Promise<MatchFile[]>;
}
