import {
	type HandballMatchRecord,
	type HandballStatisticsScope,
	MAX_HANDBALL_HISTORY_CHARACTERS,
	MAX_HANDBALL_HISTORY_RECORDS,
	readHandballHistoryRecord,
} from "./handballStatistics.js";
import { isHandballIdentity } from "./matchIdentity.js";
import { getHandballProfile, type HandballProfileId } from "./policy.js";

type Scope = HandballStatisticsScope;
type DatedRecord = Readonly<{
	playedOn: string;
	coverage: "observed" | "incomplete";
	facts: HandballMatchRecord;
}>;
type Profile = { profileId: HandballProfileId; records: DatedRecord[] };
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

export class HandballHistoryConflict extends Error {}

function invalid(): never {
	throw new Error("Invalid handball history envelope");
}

function fields(
	value: unknown,
	keys: readonly string[],
): asserts value is Record<string, unknown> {
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		Reflect.ownKeys(value).length !== keys.length ||
		!keys.every((key) => {
			const descriptor = Object.getOwnPropertyDescriptor(value, key);
			return (
				descriptor?.enumerable === true &&
				Object.getOwnPropertyDescriptor(descriptor, "value") !== undefined
			);
		})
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
	if (!isHandballIdentity(value)) return invalid();
	return unique(ids, value);
}

function read(raw: unknown): Envelope {
	if (typeof raw !== "string" || raw.length > MAX_HANDBALL_HISTORY_CHARACTERS)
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
			const profileIds = new Set<HandballProfileId>();
			const profiles = list(season.profiles).map((profile) => {
				node();
				fields(profile, ["profileId", "records"]);
				const profileId = unique(
					profileIds,
					getHandballProfile(profile.profileId).id,
				);
				if (
					!Array.isArray(profile.records) ||
					profile.records.length > MAX_HANDBALL_HISTORY_RECORDS
				)
					return invalid();
				const records = profile.records.map((value: unknown) => {
					const match = dated(value, { teamId, seasonId, profileId });
					if (matchIds.has(match.facts.matchId))
						throw new HandballHistoryConflict("Conflicting handball match");
					matchIds.add(match.facts.matchId);
					if (matchIds.size > MAX_HANDBALL_HISTORY_RECORDS) invalid();
					return match;
				});
				return { profileId, records };
			});
			return { seasonId, number, profiles };
		});
		return { teamId, number, seasons };
	});
	const envelope = { schemaVersion: 1 as const, teams };
	if (JSON.stringify(envelope) !== raw) return invalid();
	return envelope;
}

export function emptyHandballHistoryEnvelope(): string {
	return JSON.stringify({ schemaVersion: 1, teams: [] });
}

export function parseHandballHistoryEnvelope(raw: unknown) {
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
									season.profiles.map((profile) =>
										Object.freeze({
											...profile,
											records: Object.freeze(profile.records),
										}),
									),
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
	if (item === undefined) throw new Error("Handball history context not found");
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
export function updateHandballHistoryEnvelope(
	raw: unknown,
	command: Command,
): string {
	const envelope = read(raw);
	switch (command.kind) {
		case "create-team":
			if (!isHandballIdentity(command.teamId)) return invalid();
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
			if (!isHandballIdentity(command.seasonId)) return invalid();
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
				records: [],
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
			requireItem(
				profile.records.find((record) => record.facts.matchId === matchId),
			);
			profile.records = profile.records.filter(
				(record) => record.facts.matchId !== matchId,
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
			const candidate = dated(command.record, scope);
			const prior = profile.records.find(
				(record) => record.facts.matchId === candidate.facts.matchId,
			);
			if (prior) {
				if (JSON.stringify(prior) !== JSON.stringify(candidate))
					throw new HandballHistoryConflict("Conflicting handball match");
				return JSON.stringify(envelope);
			}
			profile.records.push(candidate);
			break;
		}
		default:
			return invalid();
	}
	const encoded = JSON.stringify(envelope);
	read(encoded);
	return encoded;
}

function validateHandballMatchDate(value: unknown): asserts value is string {
	if (
		typeof value !== "string" ||
		value.length !== 10 ||
		!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) ||
		!Number.isFinite(Date.parse(value)) ||
		new Date(value).toISOString().slice(0, 10) !== value
	)
		invalid();
}

function dated(value: unknown, scope: Scope): DatedRecord {
	fields(value, ["playedOn", "coverage", "facts"]);
	validateHandballMatchDate(value.playedOn);
	if (value.coverage !== "observed" && value.coverage !== "incomplete")
		return invalid();
	const facts = readHandballHistoryRecord(value.facts, scope);
	if (
		value.coverage === "observed" &&
		(facts.phase !== "complete" || facts.participationQuality !== "measured")
	)
		return invalid();
	return Object.freeze({
		playedOn: value.playedOn,
		coverage: value.coverage,
		facts,
	});
}

export function selectHandballHistory(
	raw: unknown,
	scope: Scope,
	range: { from: string; to: string },
): readonly DatedRecord[] {
	if (range.from !== "") validateHandballMatchDate(range.from);
	if (range.to !== "") validateHandballMatchDate(range.to);
	if (range.from !== "" && range.to !== "" && range.from > range.to)
		return invalid();
	const profile = requireItem(
		seasonAt(read(raw), scope).profiles.find(
			(item) => item.profileId === scope.profileId,
		),
	);
	return Object.freeze(
		profile.records.filter(
			(record) =>
				(range.from === "" || record.playedOn >= range.from) &&
				(range.to === "" || record.playedOn <= range.to),
		),
	);
}
