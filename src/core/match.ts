import {
	canAssignZone,
	generateRotation,
	SchedulingError,
	setUnavailable,
} from "./scheduler.js";
import { applyChain, type SubstitutionChain } from "./substitutions.js";
import type {
	MutableAssignment,
	RotationAssignment,
	SchedulerState,
	TempSwap,
} from "./types.js";

/**
 * Match-day operations on the coach's live lineup. Everything here is pure
 * data manipulation with no DOM access, so the UI (src/ui/match.ts) only
 * wires buttons to these functions and renders the result.
 */

/** Format seconds as mm:ss, e.g. 75 -> "01:15". */
export function formatTime(totalSeconds: number): string {
	const m = Math.floor(totalSeconds / 60)
		.toString()
		.padStart(2, "0");
	const s = Math.floor(totalSeconds % 60)
		.toString()
		.padStart(2, "0");
	return `${m}:${s}`;
}

/** Deep-copy a rotation into the mutable shape the UI edits in place. */
export function cloneAssignment(a: RotationAssignment): MutableAssignment {
	const zones: Record<string, string[]> = {};
	for (const zoneId of Object.keys(a.zones))
		zones[zoneId] = [...(a.zones[zoneId] ?? [])];
	return { zones, bench: [...a.bench] };
}

/**
 * Like generateRotation, but never throws a SchedulingError: when no fair
 * rotation exists every available player is put on the bench so the coach
 * can still make manual swaps.
 */
export function generateRotationSafe(
	state: SchedulerState,
): RotationAssignment {
	try {
		return generateRotation(state);
	} catch (err) {
		if (err instanceof SchedulingError) {
			return {
				zones: Object.fromEntries(state.format.zones.map((z) => [z.id, []])),
				bench: state.order.filter(
					(id) => eligible(state, id) && id !== state.keeperId,
				),
			};
		}
		throw err;
	}
}

/** Who enters and who leaves the pitch when going from `current` to `next`. */
export function lineupChanges(
	current: MutableAssignment | RotationAssignment,
	next: MutableAssignment | RotationAssignment,
): { comingIn: string[]; goingOut: string[] } {
	const currentOnPitch = new Set(Object.values(current.zones).flat());
	const nextOnPitch = new Set(Object.values(next.zones).flat());
	return {
		comingIn: [...nextOnPitch].filter((id) => !currentOnPitch.has(id)),
		goingOut: [...currentOnPitch].filter((id) => !nextOnPitch.has(id)),
	};
}

/** Exchange two occupied outfield positions without touching the bench. */
export function swapPitchPositions(
	assignment: MutableAssignment,
	first: { readonly zoneId: string; readonly idx: number },
	second: { readonly zoneId: string; readonly idx: number },
): boolean {
	const firstZone = assignment.zones[first.zoneId];
	const secondZone = assignment.zones[second.zoneId];
	const firstId = firstZone?.[first.idx];
	const secondId = secondZone?.[second.idx];
	if (
		!firstZone ||
		!secondZone ||
		firstId === undefined ||
		secondId === undefined ||
		firstId === secondId
	)
		return false;
	firstZone[first.idx] = secondId;
	secondZone[second.idx] = firstId;
	return true;
}

/** Exchange two planned players, preserving every occupied seat and roster membership. */
export function exchangeAssignmentPlayers(
	assignment: MutableAssignment,
	first: string,
	second: string,
): boolean {
	if (first === second) return false;
	const slots = Object.values(assignment.zones);
	const firstZone = slots.find((ids) => ids.includes(first));
	const secondZone = slots.find((ids) => ids.includes(second));
	if (!firstZone && !secondZone) return false;
	const a = firstZone ?? assignment.bench;
	const b = secondZone ?? assignment.bench;
	const i = a.indexOf(first);
	const j = b.indexOf(second);
	if (i < 0 || j < 0) return false;
	a[i] = second;
	b[j] = first;
	return true;
}

/**
 * Swap a pitch player with a bench player. With a duration the swap is
 * temporary and returned so the clock can undo it later; `null` means it
 * lasts until the next rotation. Returns undefined if either slot is empty.
 */
export function swapWithBench(
	assignment: MutableAssignment,
	zoneId: string,
	idx: number,
	benchIdx: number,
	durationSeconds: number | null,
): TempSwap | null | undefined {
	const zonePlayers = assignment.zones[zoneId];
	const outId = zonePlayers?.[idx];
	const inId = assignment.bench[benchIdx];
	if (!zonePlayers || outId === undefined || inId === undefined)
		return undefined;
	zonePlayers[idx] = inId;
	assignment.bench[benchIdx] = outId;
	if (durationSeconds === null) return null;
	return { zoneId, idx, outId, inId, remainingSeconds: durationSeconds };
}

function eligible(state: SchedulerState, id: unknown): id is string {
	return (
		typeof id === "string" &&
		id.length > 0 &&
		state.order.includes(id) &&
		Object.getOwnPropertyDescriptor(state.players, id) !== undefined &&
		state.players[id]?.id === id &&
		state.players[id]?.unavailable === false
	);
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Validate known actual membership, not tactical completeness or suitability. */
export function actualAssignmentValid(
	state: SchedulerState,
	assignment: unknown,
	sittingOut: readonly unknown[] = [],
): assignment is MutableAssignment {
	if (
		!record(assignment) ||
		!record(assignment.zones) ||
		!Array.isArray(assignment.bench) ||
		!Array.isArray(state.order) ||
		!Array.isArray(sittingOut)
	)
		return false;
	const seen = new Set<string>();
	function accept(id: unknown): boolean {
		if (!eligible(state, id) || sittingOut.includes(id) || seen.has(id))
			return false;
		seen.add(id);
		return true;
	}
	if (state.keeperId !== null && !accept(state.keeperId)) return false;
	for (const [zone, players] of Object.entries(assignment.zones)) {
		const capacity = state.format.zones.find((item) => item.id === zone)?.count;
		if (
			capacity === undefined ||
			!Array.isArray(players) ||
			players.length > capacity ||
			!players.every(accept)
		)
			return false;
	}
	return assignment.bench.every(accept);
}

export function actualChainAssignment(
	state: SchedulerState,
	current: MutableAssignment,
	chain: SubstitutionChain,
	sittingOut: readonly unknown[] = [],
): MutableAssignment | null {
	if (!actualAssignmentValid(state, current, sittingOut)) return null;
	const candidate = cloneAssignment(current);
	applyChain(candidate, chain);
	const changes = lineupChanges(current, candidate);
	return changes.comingIn.length === 1 &&
		changes.comingIn[0] === chain.inId &&
		changes.goingOut.length === 1 &&
		changes.goingOut[0] === chain.outId &&
		actualAssignmentValid(state, candidate, sittingOut)
		? candidate
		: null;
}

export function canCompleteActualRotation(
	state: SchedulerState,
	current: MutableAssignment,
	next: MutableAssignment,
	sittingOut: readonly unknown[] = [],
): boolean {
	if (
		!actualAssignmentValid(state, current, sittingOut) ||
		!actualAssignmentValid(state, next, sittingOut)
	)
		return false;
	const changes = lineupChanges(current, next);
	return changes.comingIn.length === 0 && changes.goingOut.length === 0;
}

function isTempSwap(value: unknown): value is TempSwap {
	return (
		record(value) &&
		typeof value.zoneId === "string" &&
		typeof value.idx === "number" &&
		Number.isSafeInteger(value.idx) &&
		value.idx >= 0 &&
		typeof value.outId === "string" &&
		typeof value.inId === "string" &&
		value.outId !== value.inId &&
		typeof value.remainingSeconds === "number" &&
		Number.isSafeInteger(value.remainingSeconds) &&
		value.remainingSeconds > 0
	);
}

/** Drop stale or conflicting metadata without creating an actual lineup observation. */
export function reconcileTempSwaps(
	assignment: MutableAssignment,
	swaps: readonly unknown[],
	state: SchedulerState,
	sittingOut: readonly unknown[] = [],
): TempSwap[] {
	if (!actualAssignmentValid(state, assignment, sittingOut)) return [];
	const candidates = swaps.filter(isTempSwap);
	const participants = new Map<string, number>();
	for (const swap of candidates)
		for (const id of [swap.outId, swap.inId])
			participants.set(id, (participants.get(id) ?? 0) + 1);
	return candidates.filter(
		(swap) =>
			participants.get(swap.outId) === 1 &&
			participants.get(swap.inId) === 1 &&
			assignment.zones[swap.zoneId]?.[swap.idx] === swap.inId &&
			assignment.bench.includes(swap.outId),
	);
}

/** Revert only an exact, currently eligible rest pair. */
export function revertTempSwap(
	assignment: MutableAssignment,
	swap: Readonly<TempSwap>,
	state: SchedulerState,
	sittingOut: readonly unknown[] = [],
): boolean {
	if (reconcileTempSwaps(assignment, [swap], state, sittingOut).length !== 1)
		return false;
	const arr = assignment.zones[swap.zoneId];
	const benchIdx = assignment.bench.indexOf(swap.outId);
	if (!arr || benchIdx < 0) return false;
	arr[swap.idx] = swap.outId;
	assignment.bench[benchIdx] = swap.inId;
	return true;
}

/** Count down only valid, disjoint temporary swaps. */
export function tickTempSwaps(
	assignment: MutableAssignment,
	swaps: readonly Readonly<TempSwap>[],
	seconds: number,
	state: SchedulerState,
	sittingOut: readonly unknown[] = [],
): TempSwap[] {
	const running: TempSwap[] = [];
	for (const swap of reconcileTempSwaps(assignment, swaps, state, sittingOut)) {
		const remainingSeconds = swap.remainingSeconds - seconds;
		if (remainingSeconds <= 0)
			revertTempSwap(assignment, swap, state, sittingOut);
		else running.push({ ...swap, remainingSeconds });
	}
	return running;
}

/** Undo every valid running rest, returning whether actual membership changed. */
export function undoTempSwaps(
	assignment: MutableAssignment,
	swaps: readonly Readonly<TempSwap>[],
	state: SchedulerState,
	sittingOut: readonly unknown[] = [],
): boolean {
	let changed = false;
	for (const swap of reconcileTempSwaps(assignment, swaps, state, sittingOut))
		changed = revertTempSwap(assignment, swap, state, sittingOut) || changed;
	return changed;
}

/**
 * Take a pitch player out for the rest of the match. The available bench
 * player with the least playtime covers the slot; with nobody on the bench
 * the team plays one short. Returns the covering player's id, if any.
 */
export function takeOutForMatch(
	state: SchedulerState,
	assignment: MutableAssignment,
	zoneId: string,
	idx: number,
): string | undefined {
	const zonePlayers = assignment.zones[zoneId];
	const outId = zonePlayers?.[idx];
	if (!zonePlayers || outId === undefined) return undefined;
	setUnavailable(state, outId, true);
	const benchCandidates = assignment.bench.filter(
		(id) => !state.players[id]?.unavailable,
	);
	benchCandidates.sort((a, b) => {
		const playerA = state.players[a];
		const playerB = state.players[b];
		if (!playerA || !playerB) return 0;
		return playerA.totalSeconds - playerB.totalSeconds;
	});
	const cover = benchCandidates[0];
	if (cover !== undefined) {
		zonePlayers[idx] = cover;
		assignment.bench = assignment.bench.filter((id) => id !== cover);
	} else {
		zonePlayers.splice(idx, 1);
	}
	return cover;
}

/** Wipe all playtime, zone history and injuries, keeping the squad. */
export function resetPlayers(state: SchedulerState): void {
	for (const id of state.order) {
		const player = state.players[id];
		if (!player) continue;
		player.totalSeconds = 0;
		player.zonesPlayed = [];
		player.loadInARow = 0;
		player.unavailable = false;
	}
}

/**
 * Put another player in goal during play. The old keeper becomes an outfield
 * player: if the new keeper came off the pitch, the old keeper takes that
 * seat when the zone rule allows, otherwise the least-played bench player
 * who may play there does and the old keeper goes to the bench. If nobody
 * may take the seat, nothing changes and false is returned: the team never
 * silently plays one short. Nobody ends up in two places.
 */
export function changeKeeper(
	state: SchedulerState,
	assignment: MutableAssignment,
	newKeeperId: string,
): boolean {
	const oldKeeperId = state.keeperId;
	const newKeeper = state.players[newKeeperId];
	if (newKeeperId === oldKeeperId || !newKeeper || newKeeper.unavailable) {
		return false;
	}

	const benchIdx = assignment.bench.indexOf(newKeeperId);
	if (benchIdx !== -1) {
		assignment.bench.splice(benchIdx, 1);
		if (oldKeeperId !== null) assignment.bench.push(oldKeeperId);
		state.keeperId = newKeeperId;
		return true;
	}

	for (const [zoneId, zonePlayers] of Object.entries(assignment.zones)) {
		const seat = zonePlayers.indexOf(newKeeperId);
		if (seat === -1) continue;
		const oldKeeper =
			oldKeeperId !== null ? state.players[oldKeeperId] : undefined;
		if (oldKeeper && canAssignZone(oldKeeper, zoneId, state.format)) {
			zonePlayers[seat] = oldKeeper.id;
			state.keeperId = newKeeperId;
			return true;
		}
		const cover = assignment.bench
			.filter((id) => {
				const player = state.players[id];
				return (
					player !== undefined &&
					!player.unavailable &&
					canAssignZone(player, zoneId, state.format)
				);
			})
			.sort(
				(a, b) =>
					(state.players[a]?.totalSeconds ?? 0) -
					(state.players[b]?.totalSeconds ?? 0),
			)[0];
		if (cover === undefined) return false;
		zonePlayers[seat] = cover;
		assignment.bench = assignment.bench.filter((id) => id !== cover);
		if (oldKeeperId !== null) assignment.bench.push(oldKeeperId);
		state.keeperId = newKeeperId;
		return true;
	}
	return false;
}

/**
 * Choose who is in goal before the next lineup is built (at a period
 * break), so the old keeper simply joins the rotation. Refuses a player who
 * is unknown or out of the match.
 */
export function assignKeeper(state: SchedulerState, keeperId: string): boolean {
	const player = state.players[keeperId];
	if (!player || player.unavailable) return false;
	state.keeperId = keeperId;
	return true;
}
