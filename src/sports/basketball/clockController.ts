import {
	type BasketballCheckpoint,
	MAX_CLOCK_RECOVERY_MS,
	readBasketballCheckpoint,
	wallTime,
} from "./clockRecovery.js";
import {
	applyBasketballAction,
	type BasketballAction,
	type BasketballSession,
	createBasketballSession,
} from "./matchSession.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

type CoachAction = Exclude<BasketballAction, { type: "advance-clock" }>;

/** A local, monotonic time-source adapter, not the official match timekeeper. */
export function createBasketballController(
	roster: readonly number[],
	lineup: readonly number[],
	now: () => number,
	profileId: BasketballProfileId,
) {
	return controllerFrom(
		createBasketballSession(roster, lineup, profileId),
		now,
		0,
		0,
	);
}

function controllerFrom(
	initial: BasketballSession,
	now: () => number,
	initialElapsedMs: number,
	initialObservation: number,
) {
	let state = initial;
	const profile = basketballProfile(state.profileId);
	let lastObservation = initialObservation;
	let elapsedAtStartMs = initialElapsedMs;
	let runningSince: number | undefined = state.clockRunning
		? initialObservation
		: undefined;

	function observe() {
		const time = now();
		if (!Number.isFinite(time) || time < lastObservation)
			throw new Error("Invalid monotonic clock observation");
		const elapsedMs =
			runningSince === undefined
				? elapsedAtStartMs
				: Math.min(
						state.period * profile.periodSeconds * 1000,
						elapsedAtStartMs + (time - runningSince),
					);
		const observed = state.clockRunning
			? applyBasketballAction(state, {
					type: "advance-clock",
					elapsedSeconds: Math.floor(elapsedMs / 1000),
				})
			: state;
		return { time, elapsedMs, observed };
	}

	return {
		read() {
			const { time, observed } = observe();
			lastObservation = time;
			state = observed;
			return state;
		},
		checkpoint(savedWallMs: number): BasketballCheckpoint {
			if (!wallTime(savedWallMs))
				throw new Error("Invalid checkpoint timestamp");
			const { time, elapsedMs, observed } = observe();
			const cp = readBasketballCheckpoint({
				schemaVersion: 1,
				savedWallMs,
				elapsedMs,
				state: observed,
			});
			if (!cp) throw new Error("Invalid checkpoint state");
			lastObservation = time;
			state = observed;
			return cp;
		},
		dispatch(action: CoachAction) {
			const { time, elapsedMs, observed } = observe();
			// Validate the action before committing either observation or anchor changes.
			const next = applyBasketballAction(observed, action);
			if (next.clockRunning !== observed.clockRunning) {
				elapsedAtStartMs = elapsedMs;
				runningSince = next.clockRunning ? time : undefined;
			}
			lastObservation = time;
			state = next;
			return state;
		},
	};
}

export function restoreBasketballController(
	value: unknown,
	now: () => number,
	currentWallMs: number,
	continuity: "confirmed" | "unconfirmed",
):
	| {
			kind: "restored";
			controller: ReturnType<typeof controllerFrom>;
			caughtUpSeconds: number;
	  }
	| { kind: "invalid" | "clock-rollback" | "expired" | "needs-sync" } {
	const cp = readBasketballCheckpoint(value);
	if (
		!cp ||
		!wallTime(currentWallMs) ||
		(continuity !== "confirmed" && continuity !== "unconfirmed")
	)
		return { kind: "invalid" };
	const gap = currentWallMs - cp.savedWallMs;
	if (gap < 0) return { kind: "clock-rollback" };
	if (gap > MAX_CLOCK_RECOVERY_MS) return { kind: "expired" };
	if (cp.state.clockRunning && gap > 0 && continuity !== "confirmed")
		return { kind: "needs-sync" };
	const profile = basketballProfile(cp.state.profileId);
	const elapsedMs = cp.state.clockRunning
		? Math.min(
				cp.state.period * profile.periodSeconds * 1000,
				cp.elapsedMs + gap,
			)
		: cp.elapsedMs;
	const state = cp.state.clockRunning
		? applyBasketballAction(cp.state, {
				type: "advance-clock",
				elapsedSeconds: Math.floor(elapsedMs / 1000),
			})
		: cp.state;
	const initialObservation = now();
	if (!Number.isFinite(initialObservation) || initialObservation < 0)
		return { kind: "invalid" };
	return {
		kind: "restored",
		controller: controllerFrom(state, now, elapsedMs, initialObservation),
		caughtUpSeconds: state.elapsedSeconds - cp.state.elapsedSeconds,
	};
}
