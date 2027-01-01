import { outfieldCount } from "./format.js";
import type { PlannedSwap } from "./limitedPlan.js";
import type { MatchPhase } from "./matchClock.js";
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

export function prospectiveMatchReset(
	state: SchedulerState,
	limited: {
		kickoff: MutableAssignment;
		kickoffKeeperId?: string | null;
		sittingOut: readonly string[];
	} | null,
): { state: SchedulerState; assignment: MutableAssignment } | null {
	if (
		new Set(state.order).size !== state.order.length ||
		Object.keys(state.players).length !== state.order.length ||
		!state.order.every(
			(id) =>
				typeof id === "string" &&
				id.length > 0 &&
				Object.getOwnPropertyDescriptor(state.players, id) !== undefined &&
				state.players[id]?.id === id,
		)
	)
		return null;
	const keeperId = limited ? limited.kickoffKeeperId : state.keeperId;
	if (keeperId === undefined) return null;
	const next = structuredClone(state);
	next.keeperId = keeperId;
	resetPlayers(next);
	if (keeperId !== null && !eligible(next, keeperId)) return null;
	const sittingOut = limited ? limited.sittingOut : [];
	let assignment: RotationAssignment;
	try {
		assignment = limited ? limited.kickoff : generateRotation(next);
	} catch (error) {
		if (!(error instanceof SchedulingError)) throw error;
		return null;
	}
	if (
		!actualAssignmentValid(next, assignment, sittingOut) ||
		!next.format.zones.every(
			(zone) => assignment.zones[zone.id]?.length === zone.count,
		) ||
		!sittingOut.every((id) => eligible(next, id))
	)
		return null;
	const members = [
		...Object.values(assignment.zones).flat(),
		...assignment.bench,
		...sittingOut,
		...(keeperId === null ? [] : [keeperId]),
	];
	return members.length === state.order.length &&
		new Set(members).size === members.length
		? { state: next, assignment: cloneAssignment(assignment) }
		: null;
}

interface KeeperAssignment {
	keeperId: string | null;
	assignment: MutableAssignment;
}

export function actualKeeperCandidateAllowed(
	state: SchedulerState,
	current: MutableAssignment,
	id: string,
	sittingOut: readonly unknown[] = [],
): boolean {
	return (
		actualAssignmentValid(state, current, sittingOut) &&
		eligible(state, id) &&
		!sittingOut.includes(id) &&
		(id === state.keeperId ||
			current.bench.includes(id) ||
			Object.values(current.zones).some((zone) => zone.includes(id)))
	);
}

/** A deliberate keeper exchange may move the old keeper, never infer a third cover. */
export function prospectiveKeeperChange(
	state: SchedulerState,
	current: MutableAssignment,
	newKeeperId: string,
	sittingOut: readonly unknown[] = [],
): KeeperAssignment | null {
	const old = state.keeperId;
	if (
		newKeeperId === old ||
		!actualKeeperCandidateAllowed(state, current, newKeeperId, sittingOut)
	)
		return null;
	const assignment = cloneAssignment(current);
	const bench = assignment.bench.indexOf(newKeeperId);
	if (bench !== -1) {
		assignment.bench.splice(bench, 1);
		if (old !== null) assignment.bench.push(old);
	} else {
		const seat = Object.entries(assignment.zones).find(([, ids]) =>
			ids.includes(newKeeperId),
		);
		if (!seat || old === null) return null;
		const [zone, players] = seat;
		const oldKeeper = state.players[old];
		if (!oldKeeper || !canAssignZone(oldKeeper, zone, state.format))
			return null;
		players[players.indexOf(newKeeperId)] = old;
	}
	return actualAssignmentValid(
		{ ...state, keeperId: newKeeperId },
		assignment,
		sittingOut,
	)
		? { keeperId: newKeeperId, assignment }
		: null;
}

export function changeKeeper(
	state: SchedulerState,
	assignment: MutableAssignment,
	newKeeperId: string,
	sittingOut: readonly unknown[] = [],
): boolean {
	const candidate = prospectiveKeeperChange(
		state,
		assignment,
		newKeeperId,
		sittingOut,
	);
	if (!candidate) return false;
	state.keeperId = candidate.keeperId;
	assignment.zones = candidate.assignment.zones;
	assignment.bench = candidate.assignment.bench;
	return true;
}

type FreePeriodCandidate =
	| ({ kind: "ready" | "retain-current" } & KeeperAssignment)
	| { kind: "invalid" };
/** The unchanged valid sparse group is only an explicit continuation option, not a fallback. */
export function prospectiveFreePeriod(
	state: SchedulerState,
	current: MutableAssignment,
	keeperId: string | null,
): FreePeriodCandidate {
	if (
		!actualAssignmentValid(state, current) ||
		(state.keeperId === null
			? keeperId !== null
			: keeperId === null ||
				!actualKeeperCandidateAllowed(state, current, keeperId))
	)
		return { kind: "invalid" };
	const candidate = { ...state, keeperId };
	try {
		const assignment = cloneAssignment(generateRotation(candidate));
		return actualAssignmentValid(candidate, assignment)
			? { kind: "ready", keeperId, assignment }
			: { kind: "invalid" };
	} catch (error) {
		if (!(error instanceof SchedulingError)) throw error;
		return keeperId === state.keeperId &&
			Object.values(current.zones).flat().length < outfieldCount(state.format)
			? {
					kind: "retain-current",
					keeperId,
					assignment: cloneAssignment(current),
				}
			: { kind: "invalid" };
	}
}

export function keeperSelectionAllowed(
	phase: MatchPhase,
	keeperId: string | null,
	free: boolean,
): boolean {
	return (
		phase !== "finished" &&
		(keeperId !== null || (phase === "beforeKickoff" && free))
	);
}

/** All exact planned break swaps must be valid; a stale later pair rejects the whole group. */
export function prospectiveBreakAssignment(
	state: SchedulerState,
	current: MutableAssignment,
	swaps: readonly PlannedSwap[],
	sittingOut: readonly unknown[] = [],
): MutableAssignment | null {
	if (
		!actualAssignmentValid(state, current, sittingOut) ||
		!Array.isArray(swaps)
	)
		return null;
	const candidate = cloneAssignment(current);
	const participants = new Set<string>();
	for (const swap of swaps) {
		if (
			!swap ||
			typeof swap.zoneId !== "string" ||
			typeof swap.outId !== "string" ||
			typeof swap.inId !== "string" ||
			!state.format.zones.some((zone) => zone.id === swap.zoneId) ||
			participants.has(swap.outId) ||
			participants.has(swap.inId)
		)
			return null;
		const zone = candidate.zones[swap.zoneId];
		if (!Array.isArray(zone)) return null;
		const pitch = zone.indexOf(swap.outId);
		const bench = candidate.bench.indexOf(swap.inId);
		if (
			pitch < 0 ||
			bench < 0 ||
			swapWithBench(candidate, swap.zoneId, pitch, bench, null) === undefined ||
			!actualAssignmentValid(state, candidate, sittingOut)
		)
			return null;
		participants.add(swap.inId);
		participants.add(swap.outId);
	}
	return candidate;
}
