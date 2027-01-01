import { mergeMatchFiles } from "../core/history.js";
import {
	type MatchFile,
	matchFileToJson,
	parseMatchFile,
	sameMatchFacts,
} from "../core/matchFile.js";
import {
	readItem,
	readItemChecked,
	replaceItemChecked,
	STORAGE_KEYS,
	teamScoped,
} from "../sports/football/appStorage.js";
import { activeTeamId } from "./teamStorage.js";

export class MatchFileStorageError extends Error {}

function readMatchFilesForWrite(teamId: string): {
	raw: string | null;
	files: MatchFile[];
} {
	const saved = readItemChecked(teamScoped(STORAGE_KEYS.matches, teamId));
	if (saved === null) throw new MatchFileStorageError();
	if (saved.value === null) return { raw: null, files: [] };
	try {
		const data: unknown = JSON.parse(saved.value);
		if (!Array.isArray(data)) throw new MatchFileStorageError();
		const files = data.map(parseMatchFile);
		if (new Set(files.map((file) => file.audit.matchId)).size !== files.length)
			throw new MatchFileStorageError();
		return { raw: saved.value, files };
	} catch {
		throw new MatchFileStorageError();
	}
}

export function requireMatchFiles(teamId = activeTeamId()): MatchFile[] {
	return readMatchFilesForWrite(teamId).files;
}

export function hasStoredMatchData(teamId = activeTeamId()): boolean {
	try {
		return requireMatchFiles(teamId).length > 0;
	} catch {
		return true;
	}
}

function writeMatchFiles(
	teamId: string,
	raw: string | null,
	files: readonly MatchFile[],
): void {
	let serialized: string;
	try {
		serialized = JSON.stringify(files.map(parseMatchFile));
	} catch {
		throw new MatchFileStorageError();
	}
	if (
		!replaceItemChecked(
			teamScoped(STORAGE_KEYS.matches, teamId),
			raw,
			serialized,
		)
	) {
		throw new MatchFileStorageError();
	}
}

/**
 * The kept match files of `teamId` (the active team unless given), oldest
 * first. A damaged entry is left out.
 */
export function loadMatchFiles(teamId: string = activeTeamId()): MatchFile[] {
	const raw = readItem(teamScoped(STORAGE_KEYS.matches, teamId));
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((entry) => {
			try {
				return [parseMatchFile(entry)];
			} catch {
				return [];
			}
		});
	} catch {
		return [];
	}
}

/**
 * Keep match files on this device. A match that is already kept is not added
 * again (mergeMatchFiles). Returns how many were new.
 */
export function keepMatchFiles(
	added: readonly MatchFile[],
	teamId = activeTeamId(),
): {
	newMatches: number;
	alreadyKnown: number;
} {
	if (added.length === 0) return { newMatches: 0, alreadyKnown: 0 };
	const { raw, files: kept } = readMatchFilesForWrite(teamId);
	const { files, newMatches, alreadyKnown } = mergeMatchFiles(
		kept,
		added.map(parseMatchFile),
	);
	writeMatchFiles(teamId, raw, files);
	return { newMatches, alreadyKnown };
}

export function keepCompletedMatchFile(file: MatchFile, teamId: string): void {
	const { raw, files: kept } = readMatchFilesForWrite(teamId);
	const validated = parseMatchFile(file);
	const prior = kept.find(
		(entry) => entry.audit.matchId === validated.audit.matchId,
	);
	if (prior) {
		if (!sameMatchFacts(prior, validated)) throw new MatchFileStorageError();
		return;
	}
	const { files } = mergeMatchFiles(kept, [validated]);
	writeMatchFiles(teamId, raw, files);
}

export function replaceMatchFile(
	teamId: string,
	expected: MatchFile,
	updated: MatchFile,
): boolean {
	try {
		const { raw, files } = readMatchFilesForWrite(teamId);
		const prior = parseMatchFile(expected);
		const next = parseMatchFile(updated);
		const index = files.findIndex(
			(f) => f.audit.matchId === prior.audit.matchId,
		);
		const current = files[index];
		if (
			!current ||
			matchFileToJson(current) !== matchFileToJson(prior) ||
			!sameMatchFacts(prior, next)
		)
			return false;
		files[index] = next;
		writeMatchFiles(teamId, raw, files);
		return true;
	} catch {
		return false;
	}
}
