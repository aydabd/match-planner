import {
	type BasketballCheckpoint,
	MAX_CLOCK_RECOVERY_MS,
	readBasketballCheckpoint,
	wallTime,
} from "./clockRecovery.js";
import {
	applyEasyAvailabilityEvent,
	type EasyAvailabilityBaseline,
	EasyAvailabilityCapacityError,
	type EasyAvailabilityEvent,
	type EasyAvailabilityRecording,
	type EasyBasketballCheckpoint,
	MAX_EASY_AVAILABILITY_EVENTS,
	type ObservedEligibility,
	readEasyAvailability,
	readEasyBasketballCheckpoint,
} from "./easyAvailability.js";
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

function clockAnchor(
	initial: BasketballSession,
	now: () => number,
	initialElapsedMs: number,
	initialObservation: number,
) {
	const profile = basketballProfile(initial.profileId);
	let lastObservation = initialObservation;
	let elapsedAtStartMs = initialElapsedMs;
	let runningSince: number | undefined = initial.clockRunning
		? initialObservation
		: undefined;
	return {
		observe(state: BasketballSession) {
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
			return { time, elapsedMs };
		},
		commit(
			time: number,
			elapsedMs: number,
			before: BasketballSession,
			after: BasketballSession,
		) {
			if (after.clockRunning !== before.clockRunning) {
				elapsedAtStartMs = elapsedMs;
				runningSince = after.clockRunning ? time : undefined;
			}
			lastObservation = time;
		},
	};
}

function controllerFrom(
	initial: BasketballSession,
	now: () => number,
	initialElapsedMs: number,
	initialObservation: number,
) {
	let state = initial;
	const anchor = clockAnchor(
		initial,
		now,
		initialElapsedMs,
		initialObservation,
	);

	function observe() {
		const { time, elapsedMs } = anchor.observe(state);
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
			const { time, elapsedMs, observed } = observe();
			anchor.commit(time, elapsedMs, state, observed);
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
			anchor.commit(time, elapsedMs, state, observed);
			state = observed;
			return cp;
		},
		dispatch(action: CoachAction) {
			const { time, elapsedMs, observed } = observe();
			const next = applyBasketballAction(observed, action);
			anchor.commit(time, elapsedMs, observed, next);
			state = next;
			return state;
		},
	};
}

export type EasyCoachAction =
	| Exclude<CoachAction, { type: "set-lineup" }>
	| {
			type: "set-lineup";
			lineup: readonly number[];
			expectedEligibilityRevision?: number;
	  }
	| {
			type: "observe";
			id: number;
			status: ObservedEligibility;
			coverId?: number;
	  };

function appendEasyEvent(
	recording: EasyAvailabilityRecording,
	event: EasyAvailabilityEvent,
): EasyAvailabilityRecording {
	const previous = recording.events[recording.events.length - 1];
	const coalesce =
		event.type === "clock" &&
		event.action.type === "advance-clock" &&
		previous?.type === "clock" &&
		previous.action.type === "advance-clock";
	const projection = applyEasyAvailabilityEvent(recording.projection, event);
	if (!projection) throw new Error("Invalid Easy Basket observation");
	return {
		baseline: recording.baseline,
		events: coalesce
			? [
					...recording.events.slice(0, -1),
					{ ...event, revision: previous.revision },
				]
			: [...recording.events, event],
		projection: coalesce
			? { ...projection, revision: recording.projection.revision }
			: projection,
	};
}

function coachEvent(
	recording: EasyAvailabilityRecording,
	action: EasyCoachAction,
): EasyAvailabilityEvent {
	const { session, eligibility, revision } = recording.projection;
	const point = {
		revision,
		at: session.elapsedSeconds,
		period: session.period,
	};
	switch (action.type) {
		case "set-lineup":
			if (
				action.expectedEligibilityRevision !== undefined &&
				action.expectedEligibilityRevision !== eligibility.revision
			)
				throw new Error("Stale Easy Basket lineup proposal");
			return { ...point, type: "assignment", lineup: [...action.lineup] };
		case "observe": {
			const { id, status, coverId } = action;
			const leavingCourt =
				status !== "available" && session.lineup.includes(id);
			if (coverId !== undefined && !leavingCourt)
				throw new Error("Invalid Easy Basket cover");
			const lineup = leavingCourt
				? coverId === undefined
					? session.lineup.filter((current) => current !== id)
					: session.lineup.map((current) =>
							current === id ? coverId : current,
						)
				: [...session.lineup];
			return { ...point, type: "observed", id, status, lineup };
		}
		default:
			return {
				...point,
				type: "clock",
				action: { type: action.type },
				period:
					action.type === "start-period" ? point.period + 1 : point.period,
			};
	}
}

export function createEasyBasketballController(
	baseline: EasyAvailabilityBaseline,
	now: () => number,
) {
	const initial = readEasyAvailability({ baseline, events: [] });
	const time = now();
	if (!initial || !Number.isFinite(time) || time < 0)
		throw new Error("Invalid Easy Basket controller baseline");
	const elapsedMs =
		initial.baseline.kind === "legacy"
			? initial.baseline.checkpoint.elapsedMs
			: 0;
	return easyControllerFrom(initial, now, elapsedMs, time);
}

function advanceEasyRecording(
	recording: EasyAvailabilityRecording,
	elapsedMs: number,
): EasyAvailabilityRecording {
	const session = recording.projection.session;
	const elapsedSeconds = Math.floor(elapsedMs / 1000);
	return elapsedSeconds === session.elapsedSeconds
		? recording
		: appendEasyEvent(recording, {
				type: "clock",
				action: { type: "advance-clock", elapsedSeconds },
				revision: recording.projection.revision,
				at: elapsedSeconds,
				period: session.period,
			});
}

function easyControllerFrom(
	initial: EasyAvailabilityRecording,
	now: () => number,
	initialElapsedMs: number,
	initialObservation: number,
) {
	let recording = initial;
	const anchor = clockAnchor(
		initial.projection.session,
		now,
		initialElapsedMs,
		initialObservation,
	);
	function observe() {
		const { time, elapsedMs } = anchor.observe(recording.projection.session);
		return {
			time,
			elapsedMs,
			observed: advanceEasyRecording(recording, elapsedMs),
		};
	}

	return {
		read() {
			const { time, elapsedMs, observed } = observe();
			anchor.commit(
				time,
				elapsedMs,
				recording.projection.session,
				observed.projection.session,
			);
			recording = observed;
			return structuredClone(recording.projection);
		},
		observedActions() {
			return structuredClone(
				recording.events.filter((event) => event.type !== "clock"),
			);
		},
		checkpoint(savedWallMs: number): EasyBasketballCheckpoint {
			if (!wallTime(savedWallMs))
				throw new Error("Invalid checkpoint timestamp");
			const { time, elapsedMs, observed } = observe();
			anchor.commit(
				time,
				elapsedMs,
				recording.projection.session,
				observed.projection.session,
			);
			recording = observed;
			const { baseline, events } = recording;
			if (events.length > MAX_EASY_AVAILABILITY_EVENTS)
				throw new EasyAvailabilityCapacityError(
					"Easy Basket checkpoint is full",
				);
			return structuredClone({ baseline, events, elapsedMs, savedWallMs });
		},
		dispatch(action: EasyCoachAction) {
			const { time, elapsedMs, observed } = observe();
			const next = appendEasyEvent(observed, coachEvent(observed, action));
			anchor.commit(
				time,
				elapsedMs,
				observed.projection.session,
				next.projection.session,
			);
			recording = next;
			return structuredClone(recording.projection);
		},
	};
}

type RecoveryFailure = {
	kind: "invalid" | "clock-rollback" | "expired" | "needs-sync";
};

function recoveryElapsed(
	state: BasketballSession,
	elapsedMs: number,
	savedWallMs: number,
	currentWallMs: number,
	continuity: "confirmed" | "unconfirmed",
): RecoveryFailure | { kind: "ready"; elapsedMs: number } {
	if (
		!wallTime(currentWallMs) ||
		(continuity !== "confirmed" && continuity !== "unconfirmed")
	)
		return { kind: "invalid" };
	const gap = currentWallMs - savedWallMs;
	if (gap < 0) return { kind: "clock-rollback" };
	if (gap > MAX_CLOCK_RECOVERY_MS) return { kind: "expired" };
	if (state.clockRunning && gap > 0 && continuity !== "confirmed")
		return { kind: "needs-sync" };
	const profile = basketballProfile(state.profileId);
	return {
		kind: "ready",
		elapsedMs: state.clockRunning
			? Math.min(state.period * profile.periodSeconds * 1000, elapsedMs + gap)
			: elapsedMs,
	};
}

export function restoreEasyBasketballController(
	value: unknown,
	now: () => number,
	currentWallMs: number,
	continuity: "confirmed" | "unconfirmed",
):
	| {
			kind: "restored";
			controller: ReturnType<typeof easyControllerFrom>;
			caughtUpSeconds: number;
	  }
	| RecoveryFailure {
	const parsed = readEasyBasketballCheckpoint(value);
	if (!parsed) return { kind: "invalid" };
	const { recording, checkpoint } = parsed;
	const previous = recording.projection.session;
	const recovered = recoveryElapsed(
		previous,
		checkpoint.elapsedMs,
		checkpoint.savedWallMs,
		currentWallMs,
		continuity,
	);
	if (recovered.kind !== "ready") return recovered;
	const initialObservation = now();
	if (!Number.isFinite(initialObservation) || initialObservation < 0)
		return { kind: "invalid" };
	try {
		const next = advanceEasyRecording(recording, recovered.elapsedMs);
		return {
			kind: "restored",
			controller: easyControllerFrom(
				next,
				now,
				recovered.elapsedMs,
				initialObservation,
			),
			caughtUpSeconds:
				next.projection.session.elapsedSeconds - previous.elapsedSeconds,
		};
	} catch {
		return { kind: "invalid" };
	}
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
	if (!cp) return { kind: "invalid" };
	const recovered = recoveryElapsed(
		cp.state,
		cp.elapsedMs,
		cp.savedWallMs,
		currentWallMs,
		continuity,
	);
	if (recovered.kind !== "ready") return recovered;
	const { elapsedMs } = recovered;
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
