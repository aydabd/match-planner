import {
	newRoster,
	parseRosterFile,
	type RosterFile,
	rosterToJson,
} from "../core/storage.js";
import {
	clearMatchStartIntent,
	readItem,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../sports/football/appStorage.js";
import { DEFAULT_FORMAT } from "../sports/football/formations.js";
import { tryActiveTeamId } from "./teamStorage.js";

/** A new squad: no players, the default format and its default minutes. */
export function emptyDraft(): RosterFile {
	return newRoster({ formatId: DEFAULT_FORMAT.id });
}

/** Decode the captured draft without a fallback at the kickoff boundary. */
export function parseSavedDraft(raw: string | null): RosterFile | null {
	if (raw === null) return null;
	try {
		return parseRosterFile(JSON.parse(raw), { allowEmptySquad: true });
	} catch {
		return null;
	}
}

/** Load the saved draft, or an empty squad for editing if none is readable. */
export function loadDraft(): RosterFile {
	const teamId = tryActiveTeamId();
	if (teamId === null) return emptyDraft();
	return (
		parseSavedDraft(readItem(teamScoped(STORAGE_KEYS.draft, teamId))) ??
		emptyDraft()
	);
}

export function saveDraft(roster: RosterFile): void {
	const teamId = tryActiveTeamId();
	if (teamId === null || !clearMatchStartIntent(teamId)) return;
	writeItem(teamScoped(STORAGE_KEYS.draft, teamId), rosterToJson(roster));
}
