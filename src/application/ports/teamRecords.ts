import type { DeviationNote, MatchFile } from "../../core/matchFile.js";
import type { PlayerMatchSummary } from "../../core/standing.js";
import type { FairnessPeriod } from "../../core/substitutionRules.js";

/** Team-scoped record operations used by setup, match and reports.
 * Implementations can read local files or a remote API; callers choose the
 * adapter explicitly at composition time. */
export interface TeamRecords {
	/** One summary per player and match of the requested team and period. */
	matchSummaries(
		teamId: string,
		period: FairnessPeriod,
	): Promise<PlayerMatchSummary[]>;
	/** Store a note with its match; false if the match or note cannot be kept. */
	saveDeviationNote(
		teamId: string,
		note: DeviationNote,
		expected: MatchFile | null,
	): Promise<boolean>;
}
