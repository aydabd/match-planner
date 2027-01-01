import { LIMITS } from "../core/limits.js";
import { randomId } from "../core/randomId.js";
import {
	EMPTY_TEAMS_FILE,
	parseTeamsFile,
	type Team,
	type TeamsFile,
	teamsFileToJson,
	withActiveTeam,
	withRenamedTeam,
	withTeam,
	withTeamIdChanged,
} from "../core/teams.js";
import {
	moveTeamScopedData,
	readItemChecked,
	replaceItemChecked,
	STORAGE_KEYS,
	teamScopeEmpty,
} from "../sports/football/appStorage.js";

export class TeamStorageError extends Error {}

const DEFAULT_TEAM_NAME = "Mitt lag";
/** A team read in from files or Drive that has no name of its own (#154). */
const IMPORTED_TEAM_NAME = "Importerat lag";

/** A new id for a team; unique across devices so teams never clash. */
function newTeamId(): string {
	return randomId();
}

interface TeamRegistry {
	file: TeamsFile;
	raw: string | null;
}

function loadRegistry(): TeamRegistry {
	const saved = readItemChecked(STORAGE_KEYS.teams);
	if (saved === null) throw new TeamStorageError();
	try {
		return {
			file:
				saved.value === null
					? EMPTY_TEAMS_FILE
					: parseTeamsFile(JSON.parse(saved.value)),
			raw: saved.value,
		};
	} catch {
		throw new TeamStorageError();
	}
}

function saveRegistry(expected: string | null, file: TeamsFile): TeamRegistry {
	const raw = teamsFileToJson(file);
	try {
		parseTeamsFile(JSON.parse(raw));
	} catch {
		throw new TeamStorageError();
	}
	if (!replaceItemChecked(STORAGE_KEYS.teams, expected, raw))
		throw new TeamStorageError();
	return { file, raw };
}

export function listTeams(): Team[] {
	return ensureDefaultTeam().file.teams;
}

export function activeTeamId(): string {
	const id = ensureDefaultTeam().file.activeTeamId;
	if (id === null) throw new TeamStorageError();
	return id;
}

export function tryActiveTeamId(): string | null {
	try {
		return loadRegistry().file.activeTeamId;
	} catch (error) {
		if (!(error instanceof TeamStorageError)) throw error;
		return null;
	}
}

function addTeam(registry: TeamRegistry, team: Team): TeamRegistry {
	if (
		registry.file.teams.some((t) => t.id === team.id) ||
		!teamScopeEmpty(team.id)
	)
		throw new TeamStorageError();
	return saveRegistry(
		registry.raw,
		withActiveTeam(withTeam(registry.file, team), team.id),
	);
}

function ensureDefaultTeam(): TeamRegistry {
	const registry = loadRegistry();
	if (registry.file.teams.length > 0) return registry;
	return addTeam(registry, { id: newTeamId(), name: DEFAULT_TEAM_NAME });
}

export function createTeam(name: string): Team {
	const team: Team = { id: newTeamId(), name };
	addTeam(loadRegistry(), team);
	return team;
}

/** Import explicitly into an empty destination, never into orphaned records. */
export function createTeamWithId(id: string, name: string): Team {
	const team: Team = {
		id,
		name: name.trim().slice(0, LIMITS.teamNameLength) || IMPORTED_TEAM_NAME,
	};
	addTeam(loadRegistry(), team);
	return team;
}

export function switchTeam(teamId: string): void {
	const { file, raw } = ensureDefaultTeam();
	if (!file.teams.some((t) => t.id === teamId)) return;
	saveRegistry(raw, withActiveTeam(file, teamId));
}

export function renameTeam(teamId: string, name: string): void {
	const { file, raw } = ensureDefaultTeam();
	saveRegistry(raw, withRenamedTeam(file, teamId, name));
}

/** The name of the active team. */
export function activeTeamName(): string {
	const { file } = ensureDefaultTeam();
	return file.teams.find((t) => t.id === file.activeTeamId)?.name ?? "";
}

/** The ids of every team except the active one. */
export function otherTeamIds(): string[] {
	const { file } = ensureDefaultTeam();
	return file.teams.map((t) => t.id).filter((id) => id !== file.activeTeamId);
}

/**
 * Give the active team the id `newId` and move its saved data to it (#135:
 * a device taking on the team id a Drive folder belongs to, so both
 * compute the same file names), and its name when one is given (#142).
 * Returns false, changing nothing, if
 * another team on this device already has that id.
 */
export function adoptTeamId(newId: string, name?: string): boolean {
	try {
		const { file, raw } = ensureDefaultTeam();
		const oldId = file.activeTeamId;
		if (oldId === null) return false;
		if (newId === oldId) return true;
		const changed = withTeamIdChanged(file, oldId, newId, name);
		return moveTeamScopedData(oldId, newId, () =>
			replaceItemChecked(STORAGE_KEYS.teams, raw, teamsFileToJson(changed)),
		);
	} catch {
		return false;
	}
}
