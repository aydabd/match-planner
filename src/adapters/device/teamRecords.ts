import type { TeamRecords } from "../../application/ports/teamRecords.js";
import {
	type MatchFile,
	matchFileToJson,
	parseMatchFile,
	withDeviationNote,
} from "../../core/matchFile.js";
import { buildPlayerIdMap } from "../../core/playerIdentity.js";
import { inPeriod, summariesOf } from "../../core/standing.js";

/** Existing device file operations stay injectable while their storage is
 * migrated in later slices. This adapter does not depend on UI or DOM. */
interface DeviceMatchFiles {
	loadMatchFiles(teamId: string): MatchFile[];
	replaceMatchFile(
		teamId: string,
		expected: MatchFile,
		updated: MatchFile,
	): boolean;
}

export function createDeviceTeamRecords(files: DeviceMatchFiles): TeamRecords {
	return {
		async matchSummaries(teamId, period) {
			const kept = files.loadMatchFiles(teamId);
			const map = await buildPlayerIdMap(
				kept.flatMap((f) => f.squad.players.map((p) => p.name)),
			);
			return inPeriod(
				kept.flatMap((f) => summariesOf(f, teamId, map)),
				period,
			);
		},
		async saveDeviationNote(teamId, note, expected) {
			if (!expected || expected.audit.matchId !== note.matchId) return false;
			const updated = withDeviationNote(
				expected,
				note.eventId,
				note.note,
				note.writtenAt,
			);
			try {
				parseMatchFile(JSON.parse(matchFileToJson(updated)));
			} catch {
				return false;
			}
			return files.replaceMatchFile(teamId, expected, updated);
		},
	};
}
