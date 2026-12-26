import {
	applyBasketballAction,
	type BasketballAction,
	createBasketballSession,
} from "./matchSession.js";
import { EASY_BASKET_ORANGE_U11 as profile } from "./policy.js";

type CoachAction = Exclude<BasketballAction, { type: "advance-clock" }>;

/** A local, monotonic time-source adapter, not the official match timekeeper. */
export function createBasketballController(
	roster: readonly number[],
	lineup: readonly number[],
	now: () => number,
) {
	let state = createBasketballSession(roster, lineup);
	let lastObservation = 0;
	let elapsedAtStartMs = 0;
	let runningSince: number | undefined;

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
