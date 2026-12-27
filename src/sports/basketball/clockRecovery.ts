import type { BasketballSession } from "./matchSession.js";
import { basketballProfile } from "./policy.js";

export const MAX_CLOCK_RECOVERY_MS = 24 * 60 * 60 * 1000;
const MAX_CHECKPOINT_PLAYERS = 20;
const MAX_CHECKPOINT_SUBSTITUTIONS = 4096;

export interface BasketballCheckpoint {
	readonly schemaVersion: 1;
	readonly state: BasketballSession;
	readonly elapsedMs: number;
	readonly savedWallMs: number;
}

const record = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
function fields(v: Record<string, unknown>, keys: readonly string[]) {
	const own = Object.keys(v);
	return own.length === keys.length && keys.every((key) => own.includes(key));
}
export const wallTime = (v: unknown): v is number =>
	typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function ids(v: unknown): number[] | undefined {
	if (!Array.isArray(v) || v.length > MAX_CHECKPOINT_PLAYERS) return undefined;
	const result: number[] = [];
	for (const id of v) {
		if (!wallTime(id) || id === 0 || result.includes(id)) return undefined;
		result.push(id);
	}
	return result;
}

export function readBasketballCheckpoint(
	value: unknown,
): BasketballCheckpoint | undefined {
	if (
		!record(value) ||
		!fields(value, ["schemaVersion", "state", "elapsedMs", "savedWallMs"]) ||
		value.schemaVersion !== 1 ||
		!wallTime(value.savedWallMs) ||
		typeof value.elapsedMs !== "number" ||
		!Number.isFinite(value.elapsedMs) ||
		value.elapsedMs < 0
	)
		return undefined;
	const s = value.state;
	if (
		!record(s) ||
		!fields(s, [
			"profileId",
			"phase",
			"period",
			"clockRunning",
			"elapsedSeconds",
			"players",
			"lineup",
			"substitutions",
		]) ||
		!wallTime(s.period) ||
		!wallTime(s.elapsedSeconds) ||
		typeof s.clockRunning !== "boolean" ||
		!Array.isArray(s.players) ||
		s.players.length > MAX_CHECKPOINT_PLAYERS ||
		!Array.isArray(s.substitutions) ||
		s.substitutions.length > MAX_CHECKPOINT_SUBSTITUTIONS
	)
		return undefined;
	let profile: ReturnType<typeof basketballProfile>;
	try {
		profile = basketballProfile(s.profileId);
	} catch {
		return undefined;
	}
	const { periodSeconds, periods, onCourt } = profile;
	const { period, elapsedSeconds, clockRunning, phase } = s;
	if (
		Math.floor(value.elapsedMs / 1000) !== elapsedSeconds ||
		value.elapsedMs > period * periodSeconds * 1000
	)
		return undefined;
	switch (phase) {
		case "ready":
			if (
				period !== 0 ||
				clockRunning ||
				elapsedSeconds !== 0 ||
				s.substitutions.length !== 0
			)
				return undefined;
			break;
		case "active-period":
			if (
				period < 1 ||
				period > periods ||
				elapsedSeconds < (period - 1) * periodSeconds
			)
				return undefined;
			break;
		case "period-pause":
			if (
				period < 1 ||
				period >= periods ||
				clockRunning ||
				elapsedSeconds !== period * periodSeconds
			)
				return undefined;
			break;
		case "complete":
			if (
				period !== periods ||
				clockRunning ||
				elapsedSeconds !== period * periodSeconds
			)
				return undefined;
			break;
		default:
			return undefined;
	}
	const players: BasketballSession["players"][number][] = [];
	for (const row of s.players) {
		if (
			!record(row) ||
			!fields(row, ["id", "playedSeconds"]) ||
			!wallTime(row.id) ||
			row.id < 1 ||
			!wallTime(row.playedSeconds) ||
			row.playedSeconds > elapsedSeconds
		)
			return undefined;
		players.push({ id: row.id, playedSeconds: row.playedSeconds });
	}
	const roster = ids(players.map((p) => p.id));
	const lineup = ids(s.lineup);
	if (
		!roster ||
		!lineup ||
		lineup.length !== onCourt ||
		lineup.some((id) => !roster.includes(id))
	)
		return undefined;

	const events: BasketballSession["substitutions"][number][] = [];
	let last = 0;
	let lastPeriod = 0;
	let lastPausePeriod = 0;
	for (const e of s.substitutions) {
		if (
			!record(e) ||
			!fields(e, [
				"period",
				"elapsedSeconds",
				"outgoing",
				"incoming",
				"assessment",
			]) ||
			!wallTime(e.period) ||
			e.period < 1 ||
			e.period < lastPeriod ||
			e.period > period ||
			!wallTime(e.elapsedSeconds) ||
			e.elapsedSeconds < last ||
			e.elapsedSeconds > elapsedSeconds ||
			e.elapsedSeconds < (e.period - 1) * periodSeconds ||
			e.elapsedSeconds > e.period * periodSeconds
		)
			return undefined;
		const outgoing = ids(e.outgoing),
			incoming = ids(e.incoming);
		if (
			!outgoing ||
			!incoming ||
			outgoing.length === 0 ||
			outgoing.length !== incoming.length ||
			outgoing.length > onCourt ||
			[...outgoing, ...incoming].some((id) => !roster.includes(id)) ||
			outgoing.some((id) => incoming.includes(id))
		)
			return undefined;
		const assessment = e.assessment;
		if (assessment !== "deviation" && assessment !== "rule-matched")
			return undefined;
		if (assessment === "deviation" && e.period === lastPausePeriod)
			return undefined;
		if (
			assessment === "rule-matched" &&
			(e.period === periods ||
				e.elapsedSeconds !== e.period * periodSeconds ||
				(e.period === period && phase !== "period-pause"))
		)
			return undefined;
		if (assessment === "rule-matched") lastPausePeriod = e.period;
		events.push({
			period: e.period,
			elapsedSeconds: e.elapsedSeconds,
			outgoing,
			incoming,
			assessment,
		});
		last = e.elapsedSeconds;
		lastPeriod = e.period;
	}

	// Reverse the observed substitutions to recover the starting group,
	// then verify measured participation against that history.
	const active = new Set(lineup);
	for (const e of [...events].reverse()) {
		if (
			e.incoming.some((id) => !active.has(id)) ||
			e.outgoing.some((id) => active.has(id))
		)
			return undefined;
		for (const id of e.incoming) active.delete(id);
		for (const id of e.outgoing) active.add(id);
	}
	const observed = new Map(roster.map((id) => [id, 0]));
	last = 0;
	function credit(end: number) {
		for (const [id, seconds] of observed) {
			if (active.has(id)) observed.set(id, seconds + end - last);
		}
		last = end;
	}
	for (const e of events) {
		credit(e.elapsedSeconds);
		for (const id of e.outgoing) active.delete(id);
		for (const id of e.incoming) active.add(id);
	}
	credit(elapsedSeconds);
	if (players.some((p) => observed.get(p.id) !== p.playedSeconds))
		return undefined;
	return {
		schemaVersion: 1,
		savedWallMs: value.savedWallMs,
		elapsedMs: value.elapsedMs,
		state: Object.freeze({
			profileId: profile.id,
			phase,
			period,
			clockRunning,
			elapsedSeconds,
			players,
			lineup,
			substitutions: events,
		}),
	};
}
