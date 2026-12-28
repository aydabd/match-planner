import { isBasketballIdentity } from "./matchIdentity.js";
import {
	encodeBasketballHistory,
	parseBasketballHistory,
} from "./matchStatistics.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

type Scope = {
	readonly teamId: string;
	readonly seasonId: string;
	readonly profileId: BasketballProfileId;
};
type Profile = { profileId: BasketballProfileId; history: string };
type Season = { seasonId: string; number: number; profiles: Profile[] };
type Team = { teamId: string; number: number; seasons: Season[] };
type Envelope = { schemaVersion: 1; teams: Team[] };
type Command =
	| { kind: "create-team" | "delete-team"; teamId: string }
	| {
			kind: "create-season" | "delete-season";
			teamId: string;
			seasonId: string;
	  }
	| { kind: "create-profile" | "delete-profile"; scope: Scope }
	| { kind: "append"; scope: Scope; record: unknown }
	| { kind: "delete-match"; scope: Scope; matchId: string };

const MAX_NODES = 64;
const MAX_RECORDS = 1000;
export const MAX_BASKETBALL_HISTORY_CHARACTERS = 1024 * 1024;

export class BasketballHistoryConflict extends Error {}

function invalid(): never {
	throw new Error("Invalid basketball history envelope");
}

function fields(
	value: unknown,
	keys: readonly string[],
): asserts value is Record<string, unknown> {
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		Object.keys(value).length !== keys.length ||
		!keys.every((key) => Object.keys(value).includes(key))
	)
		invalid();
}

function list(value: unknown): unknown[] {
	if (!Array.isArray(value) || value.length > MAX_NODES) return invalid();
	return value;
}

function unique<T>(values: Set<T>, value: T): T {
	if (values.has(value)) return invalid();
	values.add(value);
	return value;
}

function ordinal(value: unknown, numbers: Set<number>): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
		return invalid();
	return unique(numbers, value);
}

function contextId(value: unknown, ids: Set<string>): string {
	if (!isBasketballIdentity(value)) return invalid();
	return unique(ids, value);
}

function read(raw: unknown): Envelope {
	if (typeof raw !== "string" || raw.length > MAX_BASKETBALL_HISTORY_CHARACTERS)
		return invalid();
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return invalid();
	}
	fields(value, ["schemaVersion", "teams"]);
	if (value.schemaVersion !== 1) return invalid();
	const ids = new Set<string>();
	const matchIds = new Set<string>();
	let nodes = 0;
	function node() {
		if (++nodes > MAX_NODES) invalid();
	}
	const teamNumbers = new Set<number>();
	const teams = list(value.teams).map((team) => {
		node();
		fields(team, ["teamId", "number", "seasons"]);
		const teamId = contextId(team.teamId, ids);
		const number = ordinal(team.number, teamNumbers);
		const seasonNumbers = new Set<number>();
		const seasons = list(team.seasons).map((season) => {
			node();
			fields(season, ["seasonId", "number", "profiles"]);
			const seasonId = contextId(season.seasonId, ids);
			const number = ordinal(season.number, seasonNumbers);
			const profileIds = new Set<BasketballProfileId>();
			const profiles = list(season.profiles).map((profile) => {
				node();
				fields(profile, ["profileId", "history"]);
				const profileId = unique(
					profileIds,
					basketballProfile(profile.profileId).id,
				);
				const history = profile.history;
				if (typeof history !== "string") return invalid();
				for (const match of parseBasketballHistory(history, {
					teamId,
					seasonId,
					profileId,
				})) {
					if (matchIds.has(match.matchId))
						throw new BasketballHistoryConflict("Conflicting basketball match");
					matchIds.add(match.matchId);
					if (matchIds.size > MAX_RECORDS) invalid();
				}
				return { profileId, history };
			});
			return { seasonId, number, profiles };
		});
		return { teamId, number, seasons };
	});
	const envelope = { schemaVersion: 1 as const, teams };
	if (JSON.stringify(envelope) !== raw) return invalid();
	return envelope;
}

export function emptyBasketballHistoryEnvelope(): string {
	return JSON.stringify({ schemaVersion: 1, teams: [] });
}

export function parseBasketballHistoryEnvelope(raw: unknown) {
	const { teams } = read(raw);
	return Object.freeze({
		schemaVersion: 1 as const,
		teams: Object.freeze(
			teams.map((team) =>
				Object.freeze({
					...team,
					seasons: Object.freeze(
						team.seasons.map((season) =>
							Object.freeze({
								...season,
								profiles: Object.freeze(
									season.profiles.map((profile) => Object.freeze(profile)),
								),
							}),
						),
					),
				}),
			),
		),
	});
}

function nextNumber(values: readonly { number: number }[]): number {
	const number = Math.max(0, ...values.map((value) => value.number)) + 1;
	if (!Number.isSafeInteger(number)) return invalid();
	return number;
}

function requireItem<T>(item: T | undefined): T {
	if (item === undefined)
		throw new Error("Basketball history context not found");
	return item;
}

function teamAt(envelope: Envelope, teamId: string): Team {
	return requireItem(envelope.teams.find((team) => team.teamId === teamId));
}
function seasonAt(
	envelope: Envelope,
	scope: Pick<Scope, "teamId" | "seasonId">,
): Season {
	return requireItem(
		teamAt(envelope, scope.teamId).seasons.find(
			(season) => season.seasonId === scope.seasonId,
		),
	);
}

/** Edits a fresh validated draft. The previous raw envelope is never replaced on failure. */
export function updateBasketballHistoryEnvelope(
	raw: unknown,
	command: Command,
): string {
	const envelope = read(raw);
	switch (command.kind) {
		case "create-team":
			if (!isBasketballIdentity(command.teamId)) return invalid();
			envelope.teams.push({
				teamId: command.teamId,
				number: nextNumber(envelope.teams),
				seasons: [],
			});
			break;
		case "delete-team": {
			teamAt(envelope, command.teamId);
			envelope.teams = envelope.teams.filter(
				(team) => team.teamId !== command.teamId,
			);
			break;
		}
		case "create-season": {
			if (!isBasketballIdentity(command.seasonId)) return invalid();
			const team = teamAt(envelope, command.teamId);
			team.seasons.push({
				seasonId: command.seasonId,
				number: nextNumber(team.seasons),
				profiles: [],
			});
			break;
		}
		case "delete-season": {
			const team = teamAt(envelope, command.teamId);
			seasonAt(envelope, command);
			team.seasons = team.seasons.filter(
				(season) => season.seasonId !== command.seasonId,
			);
			break;
		}
		case "create-profile": {
			const { scope } = command;
			seasonAt(envelope, scope).profiles.push({
				profileId: scope.profileId,
				history: encodeBasketballHistory([], scope),
			});
			break;
		}
		case "delete-profile": {
			const { scope } = command;
			const season = seasonAt(envelope, scope);
			requireItem(
				season.profiles.find(
					(profile) => profile.profileId === scope.profileId,
				),
			);
			season.profiles = season.profiles.filter(
				(profile) => profile.profileId !== scope.profileId,
			);
			break;
		}
		case "delete-match": {
			const { scope, matchId } = command;
			const profile = requireItem(
				seasonAt(envelope, scope).profiles.find(
					(candidate) => candidate.profileId === scope.profileId,
				),
			);
			const records = parseBasketballHistory(profile.history, scope);
			requireItem(records.find((record) => record.matchId === matchId));
			profile.history = encodeBasketballHistory(
				records.filter((record) => record.matchId !== matchId),
				scope,
			);
			break;
		}
		case "append": {
			const { scope } = command;
			const profile = requireItem(
				seasonAt(envelope, scope).profiles.find(
					(profile) => profile.profileId === scope.profileId,
				),
			);
			const [match] = parseBasketballHistory(
				encodeBasketballHistory([command.record], scope),
				scope,
			);
			const candidate = requireItem(match);
			const matches = parseBasketballHistory(profile.history, scope);
			const prior = matches.find(
				(value) => value.matchId === candidate.matchId,
			);
			if (prior) {
				if (JSON.stringify(prior) !== JSON.stringify(candidate))
					throw new BasketballHistoryConflict("Conflicting basketball match");
				return JSON.stringify(envelope);
			}
			profile.history = encodeBasketballHistory([...matches, candidate], scope);
			break;
		}
		default:
			return invalid();
	}
	const encoded = JSON.stringify(envelope);
	read(encoded);
	return encoded;
}
