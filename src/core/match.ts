import {
	canAssignZone,
	generateRotation,
	SchedulingError,
	setUnavailable,
} from "./scheduler.js";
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
				bench: [...state.order],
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

/**
 * Put the original player back on the pitch and the substitute back on the
 * bench, in the original player's bench seat. Does nothing if the coach has
 * since changed that slot or already brought the original player back on
 * elsewhere, so a manual change is never overwritten and nobody is doubled.
 */
export function revertTempSwap(
	assignment: MutableAssignment,
	swap: Readonly<TempSwap>,
): void {
	const arr = assignment.zones[swap.zoneId];
	if (!arr || arr[swap.idx] !== swap.inId) return;
	const outIsOnPitch = Object.values(assignment.zones).some((zone) =>
		zone.includes(swap.outId),
	);
	if (outIsOnPitch) return;
	arr[swap.idx] = swap.outId;
	const benchIdx = assignment.bench.indexOf(swap.outId);
	if (benchIdx !== -1) assignment.bench[benchIdx] = swap.inId;
	else assignment.bench.push(swap.inId);
}

/**
 * Count temporary swaps down by `seconds`, reverting any that run out.
 * Returns new swap objects for the ones still running; the input is not
 * changed.
 */
export function tickTempSwaps(
	assignment: MutableAssignment,
	swaps: readonly Readonly<TempSwap>[],
	seconds: number,
): TempSwap[] {
	const running: TempSwap[] = [];
	for (const swap of swaps) {
		const remainingSeconds = swap.remainingSeconds - seconds;
		if (remainingSeconds <= 0) revertTempSwap(assignment, swap);
		else running.push({ ...swap, remainingSeconds });
	}
	return running;
}

/** Undo every running temporary swap at once. */
export function undoTempSwaps(
	assignment: MutableAssignment,
	swaps: readonly Readonly<TempSwap>[],
): void {
	for (const swap of swaps) revertTempSwap(assignment, swap);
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
