import {
	assessHandballSubstitution,
	getHandballProfile,
	type HandballProfile,
	type HandballProfileId,
	type HandballSubstitutionObservation,
	hasObservedStartingKeeper,
	readHandballSubstitutionObservation,
} from "./policy.js";

type Phase = "ready" | "active-half" | "half-pause" | "complete" | "incomplete";
type Clock = "running" | "stopped" | "education-timeout";
type LivePhase = "active-half" | "half-pause";
type Goalkeeper = number | "empty" | "unknown";

export type Availability = "unknown" | "expected" | "available" | "unavailable";
export type EligibilityAssessment =
	"unknown" | "conflict" | "confirmed-at-time";
export interface AvailabilityObservation {
	readonly type: "observe-availability";
	readonly ids: readonly number[];
	readonly from: Availability;
	readonly to: Exclude<Availability, "unknown">;
	readonly remove: boolean;
	readonly half: number;
	readonly phase: Phase;
	readonly clock: Clock;
	readonly previousElapsedSeconds: number;
	readonly eventCount: number;
	readonly lineup: readonly number[];
	readonly goalkeeper: Goalkeeper;
	readonly elapsedSeconds: number;
}
interface Participation {
	readonly id: number;
	readonly playedSeconds: number;
	readonly goalkeeperSeconds: number;
	readonly availability: Availability;
	readonly eligibleBenchSeconds: number;
	readonly expectedSeconds: number;
	readonly unavailableSeconds: number;
	readonly unknownAvailabilitySeconds: number;
}

interface Timestamp {
	readonly half: number;
	readonly elapsedSeconds: number;
}

interface RecoveryObservation {
	readonly half: number;
	readonly phase: LivePhase;
	readonly clock: Clock;
	readonly lineup: readonly number[];
	readonly goalkeeper: Goalkeeper;
}

type MatchEvent = Timestamp &
	(
		| {
				readonly type:
					| "stop-clock"
					| "resume-clock"
					| "education-timeout"
					| "abandon";
		  }
		| {
				readonly type: "start-half";
				readonly eligibilityAssessment: EligibilityAssessment;
		  }
		| { readonly type: "end-half"; readonly early: boolean }
		| {
				readonly type: "availability";
				readonly ids: readonly number[];
				readonly from: Availability;
				readonly to: Availability;
		  }
		| (RecoveryObservation & {
				readonly type: "recovery-gap";
				readonly previousPhase: LivePhase;
				readonly previousHalf: number;
				readonly previousElapsedSeconds: number;
		  })
		| {
				readonly type: "clock-correction";
				readonly previousElapsedSeconds: number;
		  }
		| ({
				readonly previousGoalkeeper: Goalkeeper;
				readonly goalkeeper: Goalkeeper;
				readonly clock: Clock;
				/** Departure from the stay-on-court rule; not a referee decision or sanction. */
				readonly educationTimeoutDepartureObserved: boolean;
				readonly eligibilityAssessment: EligibilityAssessment;
		  } & (
				| {
						readonly type: "lineup";
						readonly outgoing: readonly number[];
						readonly incoming: readonly number[];
				  }
				| {
						readonly type: "substitution";
						readonly outgoing: number;
						readonly incoming: number;
						readonly observation: Readonly<HandballSubstitutionObservation>;
						readonly substitutionAssessment: ReturnType<
							typeof assessHandballSubstitution
						>;
				  }
		  ))
	);

export interface HandballSession {
	/** Immutable catalogue identity selected at setup, never changed by actions. */
	readonly profileId: HandballProfileId;
	readonly phase: Phase;
	/** Reopened live match must be synchronized to actual observations before recording events. */
	readonly recoveryPending: boolean;
	readonly half: number;
	readonly clock: Clock;
	/** Official elapsed seconds in the observed half, not wall time. */
	readonly elapsedSeconds: number;
	/** Accumulated observed intervals, independent of official corrections. */
	readonly measuredSeconds: number;
	readonly participationQuality: "measured" | "partial";
	readonly unknownGoalkeeperSeconds: number;
	readonly players: readonly Participation[];
	readonly lineup: readonly number[];
	readonly goalkeeper: Goalkeeper;
	readonly events: readonly MatchEvent[];
}

export type HandballAction = { readonly elapsedSeconds: number } & (
	| {
			readonly type:
				| "start-half"
				| "advance-clock"
				| "resume-clock"
				| "end-half"
				| "correct-clock"
				| "abandon";
	  }
	| { readonly type: "stop-clock"; readonly reason: "education" | "other" }
	| AvailabilityObservation
	| (RecoveryObservation & { readonly type: "recover-sync" })
	| {
			readonly type: "set-lineup";
			readonly lineup: readonly number[];
			readonly goalkeeper: Goalkeeper;
			readonly observation?: HandballSubstitutionObservation;
	  }
);

export function availabilityObservation(
	state: HandballSession,
	ids: readonly number[],
	from: Availability,
	to: Exclude<Availability, "unknown">,
	elapsedSeconds: number,
	remove: boolean,
): AvailabilityObservation {
	return {
		type: "observe-availability",
		ids: [...ids],
		from,
		to,
		elapsedSeconds,
		remove,
		half: state.half,
		phase: state.phase,
		clock: state.clock,
		previousElapsedSeconds: state.elapsedSeconds,
		eventCount: state.events.length,
		lineup: [...state.lineup],
		goalkeeper: state.goalkeeper,
	};
}
export function validateLineup(
	profile: HandballProfile,
	roster: readonly number[],
	lineup: readonly number[],
	goalkeeper: Goalkeeper,
) {
	if (
		!Array.isArray(lineup) ||
		lineup.length > profile.onCourt ||
		new Set(lineup).size !== lineup.length ||
		[...lineup].some((id) => !roster.includes(id)) ||
		(goalkeeper !== "empty" &&
			goalkeeper !== "unknown" &&
			!lineup.includes(goalkeeper))
	)
		throw new Error("Invalid handball lineup");
}

/** Fixed local roster for the session; identifiers are opaque, not player identities. */
export function createHandballSession(
	roster: readonly number[],
	lineup: readonly number[],
	goalkeeper: Goalkeeper,
	profileId: HandballProfileId,
): HandballSession {
	const profile = getHandballProfile(profileId);
	if (
		!Array.isArray(roster) ||
		roster.length < profile.minStartingPlayers ||
		roster.length > profile.maxRoster ||
		new Set(roster).size !== roster.length ||
		[...roster].some((id) => !Number.isSafeInteger(id) || id <= 0)
	)
		throw new Error("Invalid handball roster");
	validateLineup(profile, roster, lineup, goalkeeper);
	return Object.freeze({
		profileId: profile.id,
		phase: "ready",
		recoveryPending: false,
		half: 0,
		clock: "stopped",
		elapsedSeconds: 0,
		measuredSeconds: 0,
		participationQuality: "measured",
		unknownGoalkeeperSeconds: 0,
		players: roster.map((id) => ({
			id,
			playedSeconds: 0,
			goalkeeperSeconds: 0,
			availability: "unknown" as const,
			eligibleBenchSeconds: 0,
			expectedSeconds: 0,
			unavailableSeconds: 0,
			unknownAvailabilitySeconds: 0,
		})),
		lineup: [...lineup],
		goalkeeper,
		events: [],
	});
}

export const MAX_HANDBALL_ROSTER_AMENDMENTS = 64;

export function replaceReadyHandballMember(
	state: HandballSession,
	usedIds: ReadonlySet<number>,
	outgoing: number,
	incoming: number,
): HandballSession {
	if (
		state.phase !== "ready" ||
		state.recoveryPending ||
		state.half !== 0 ||
		state.clock !== "stopped" ||
		state.elapsedSeconds !== 0 ||
		state.measuredSeconds !== 0 ||
		state.unknownGoalkeeperSeconds !== 0 ||
		state.participationQuality !== "measured" ||
		!Number.isSafeInteger(incoming) ||
		incoming <= 0 ||
		usedIds.has(incoming) ||
		!state.players.some((p) => p.id === outgoing) ||
		state.players.some(
			(p) =>
				p.id === incoming ||
				p.playedSeconds !== 0 ||
				p.goalkeeperSeconds !== 0 ||
				p.eligibleBenchSeconds !== 0 ||
				p.expectedSeconds !== 0 ||
				p.unavailableSeconds !== 0 ||
				p.unknownAvailabilitySeconds !== 0,
		)
	)
		throw new Error("Invalid ready handball roster amendment");
	const roster = state.players.map((p) =>
		p.id === outgoing ? incoming : p.id,
	);
	const lineup = Object.freeze(state.lineup.filter((id) => id !== outgoing));
	const goalkeeper =
		state.goalkeeper === outgoing ? "unknown" : state.goalkeeper;
	const replacement = createHandballSession(
		roster,
		lineup,
		goalkeeper,
		state.profileId,
	).players.find((p) => p.id === incoming);
	if (!replacement) throw new Error("Invalid handball replacement");
	const events = Object.freeze(
		state.events.map((event) => {
			if (
				event.type !== "availability" ||
				event.half !== 0 ||
				event.elapsedSeconds !== 0
			)
				throw new Error("Invalid ready handball observations");
			return Object.freeze({ ...event, ids: Object.freeze([...event.ids]) });
		}),
	);
	return Object.freeze({
		...state,
		lineup,
		goalkeeper,
		events,
		players: Object.freeze(
			state.players.map((p) =>
				Object.freeze({ ...(p.id === outgoing ? replacement : p) }),
			),
		),
	});
}

function livePhase(phase: Phase): phase is LivePhase {
	return phase === "active-half" || phase === "half-pause";
}

/** Preserve saved facts while requiring new observations when reopening a live match. */
export function markHandballSessionRecovered(
	state: HandballSession,
): HandballSession {
	if (state.recoveryPending || !livePhase(state.phase)) return state;
	return Object.freeze({
		...state,
		recoveryPending: true,
		players: state.players.map((p) => ({
			...p,
			availability: "unknown" as const,
		})),
	});
}

/** Measure only the interval up to an explicit official observation. */
function observe(state: HandballSession, next: number): HandballSession {
	if (
		next < state.elapsedSeconds ||
		(state.clock !== "running" && next !== state.elapsedSeconds)
	)
		throw new Error("Invalid handball clock observation");
	const delta = next - state.elapsedSeconds;
	if (delta === 0) return state;
	return {
		...state,
		elapsedSeconds: next,
		measuredSeconds: state.measuredSeconds + delta,
		unknownGoalkeeperSeconds:
			state.unknownGoalkeeperSeconds +
			(state.goalkeeper === "unknown" ? delta : 0),
		players: state.players.map((player) =>
			state.lineup.includes(player.id)
				? {
						...player,
						playedSeconds: player.playedSeconds + delta,
						goalkeeperSeconds:
							player.goalkeeperSeconds +
							(player.id === state.goalkeeper ? delta : 0),
					}
				: {
						...player,
						eligibleBenchSeconds:
							player.eligibleBenchSeconds +
							(player.availability === "available" ? delta : 0),
						expectedSeconds:
							player.expectedSeconds +
							(player.availability === "expected" ? delta : 0),
						unavailableSeconds:
							player.unavailableSeconds +
							(player.availability === "unavailable" ? delta : 0),
						unknownAvailabilitySeconds:
							player.unknownAvailabilitySeconds +
							(player.availability === "unknown" ? delta : 0),
					},
		),
	};
}

function timestamp(state: HandballSession): Timestamp {
	return { half: state.half, elapsedSeconds: state.elapsedSeconds };
}

export function suggestStartingLineup(
	state: HandballSession,
	goalkeeper: number,
) {
	const roster = state.players
		.filter((p) => p.availability === "available")
		.map(({ id }) => id);
	if (state.phase !== "ready" || !roster.includes(goalkeeper))
		throw new Error("Starting lineup requires a selected roster goalkeeper");
	const profile = getHandballProfile(state.profileId);
	if (roster.length < profile.minStartingPlayers)
		throw new Error("Insufficient confirmed available players");
	const outfield = roster
		.filter((id) => id !== goalkeeper)
		.slice(0, profile.onCourt - 1);
	return {
		lineup: roster.filter((id) => id === goalkeeper || outfield.includes(id)),
		goalkeeper,
	};
}

function withEvent(state: HandballSession, event: MatchEvent): HandballSession {
	return { ...state, events: [...state.events, event] };
}

export function assessAvailability(
	state: HandballSession,
	ids: readonly number[],
): EligibilityAssessment {
	const availability = ids.map(
		(id) => state.players.find((p) => p.id === id)?.availability,
	);
	if (availability.some((a) => a === "unavailable" || a === "expected"))
		return "conflict";
	return availability.length > 0 && availability.every((a) => a === "available")
		? "confirmed-at-time"
		: "unknown";
}

function setLineup(
	state: HandballSession,
	action: Extract<HandballAction, { type: "set-lineup" }>,
	profile: HandballProfile,
): HandballSession {
	validateLineup(
		profile,
		state.players.map(({ id }) => id),
		action.lineup,
		action.goalkeeper,
	);
	const observed = observe(state, action.elapsedSeconds);
	const outgoing = state.lineup.filter((id) => !action.lineup.includes(id));
	const incoming = action.lineup.filter((id) => !state.lineup.includes(id));
	if (
		!outgoing.length &&
		!incoming.length &&
		state.goalkeeper === action.goalkeeper
	)
		return observed;
	const updated = {
		...observed,
		lineup: [...action.lineup],
		goalkeeper: action.goalkeeper,
	};
	if (state.phase === "ready") return updated;
	const entrants = [...incoming];
	if (
		typeof action.goalkeeper === "number" &&
		action.goalkeeper !== state.goalkeeper &&
		!entrants.includes(action.goalkeeper)
	)
		entrants.push(action.goalkeeper);
	const eligibilityAssessment = assessAvailability(state, entrants);
	const context = {
		eligibilityAssessment,
		...timestamp(observed),
		previousGoalkeeper: state.goalkeeper,
		goalkeeper: action.goalkeeper,
		clock: state.clock,
		educationTimeoutDepartureObserved:
			state.clock === "education-timeout" &&
			outgoing.length > 0 &&
			!profile.educationTimeoutPlayersLeaveCourt,
	};
	const [out] = outgoing;
	const [inPlayer] = incoming;
	// Only an observed one-out/one-in change can be assessed as a substitution.
	if (
		(state.phase === "active-half" ||
			(state.phase === "half-pause" &&
				profile.substitutions === "exit-order")) &&
		outgoing.length === 1 &&
		incoming.length === 1 &&
		out !== undefined &&
		inPlayer !== undefined
	) {
		const facts = readHandballSubstitutionObservation(action.observation) ?? {
			possession: "unknown",
			replacedPlayerExited: "unknown",
			officialException: "unknown",
		};
		const observation: HandballSubstitutionObservation =
			profile.substitutions === "own-possession"
				? facts
				: { ...facts, possession: "unknown", officialException: "unknown" };
		return withEvent(updated, {
			...context,
			type: "substitution",
			outgoing: out,
			incoming: inPlayer,
			observation,
			substitutionAssessment:
				profile.substitutions === "own-possession"
					? assessHandballSubstitution(observation)
					: state.phase !== "active-half" ||
							state.clock !== "running" ||
							action.elapsedSeconds >= profile.periodSeconds ||
							observation.replacedPlayerExited === "unknown"
						? "unassessed"
						: observation.replacedPlayerExited
							? "rule-matched"
							: "deviation",
		});
	}
	return withEvent(updated, { ...context, type: "lineup", outgoing, incoming });
}

/** Apply coach-observed match facts; only the official clock supplies time. */
export function applyHandballAction(
	state: HandballSession,
	action: HandballAction,
): HandballSession {
	// Every public transition keeps the selected profile immutable at runtime.
	return Object.freeze(reduceHandballAction(state, action));
}

function reduceHandballAction(
	state: HandballSession,
	action: HandballAction,
): HandballSession {
	if (state.phase === "complete" || state.phase === "incomplete")
		throw new Error("Handball match is finished");
	const profile = getHandballProfile(state.profileId);
	const active = state.phase === "active-half";
	const next = action.elapsedSeconds;
	if (!Number.isSafeInteger(next) || next < 0 || next > profile.periodSeconds)
		throw new Error("Invalid handball elapsed time");

	if (
		state.recoveryPending &&
		action.type !== "recover-sync" &&
		!(action.type === "abandon" && next === state.elapsedSeconds)
	)
		throw new Error("Synchronize the recovered handball match first");

	switch (action.type) {
		case "observe-availability": {
			if (
				action.half !== state.half ||
				action.phase !== state.phase ||
				action.clock !== state.clock ||
				action.previousElapsedSeconds !== state.elapsedSeconds ||
				action.eventCount !== state.events.length ||
				action.goalkeeper !== state.goalkeeper ||
				action.lineup.length !== state.lineup.length ||
				action.lineup.some((id, i) => id !== state.lineup[i]) ||
				action.from === action.to ||
				!["unknown", "expected", "available", "unavailable"].includes(
					action.from,
				) ||
				!["expected", "available", "unavailable"].includes(action.to) ||
				!Array.isArray(action.ids) ||
				!action.ids.length ||
				new Set(action.ids).size !== action.ids.length ||
				action.ids.some(
					(id) =>
						!state.players.some(
							(p) => p.id === id && p.availability === action.from,
						),
				) ||
				(action.ids.length > 1 &&
					(state.phase !== "ready" ||
						action.from !== "unknown" ||
						action.to !== "available")) ||
				(state.phase !== "ready" && action.to === "expected") ||
				typeof action.remove !== "boolean"
			)
				throw new Error("Invalid handball availability observation");
			const removes =
				action.to !== "available" &&
				action.ids.some((id) => state.lineup.includes(id));
			if (action.remove !== removes)
				throw new Error("Confirm observed removal");
			const observed = observe(state, next);
			const lineup = state.lineup.filter(
				(id) => !removes || !action.ids.includes(id),
			);
			const keeper =
				typeof state.goalkeeper === "number" &&
				!lineup.includes(state.goalkeeper)
					? "unknown"
					: state.goalkeeper;
			const updated = removes
				? setLineup(
						observed,
						{
							type: "set-lineup",
							elapsedSeconds: next,
							lineup,
							goalkeeper: keeper,
						},
						profile,
					)
				: observed;
			return withEvent(
				{
					...updated,
					players: updated.players.map((p) =>
						action.ids.includes(p.id) ? { ...p, availability: action.to } : p,
					),
				},
				{
					...timestamp(updated),
					type: "availability",
					ids: [...action.ids],
					from: action.from,
					to: action.to,
				},
			);
		}
		case "recover-sync": {
			if (
				!state.recoveryPending ||
				!livePhase(state.phase) ||
				!Number.isSafeInteger(action.half) ||
				action.half < state.half ||
				action.half > profile.periods ||
				!livePhase(action.phase) ||
				(action.clock !== "running" &&
					action.clock !== "stopped" &&
					action.clock !== "education-timeout") ||
				(action.clock === "education-timeout" &&
					profile.educationTimeout === "none") ||
				(action.phase === "half-pause" &&
					(action.half === profile.periods || action.clock !== "stopped")) ||
				(state.phase === "half-pause" &&
					action.half === state.half &&
					action.phase !== "half-pause")
			)
				throw new Error("Invalid handball recovery observation");
			validateLineup(
				profile,
				state.players.map(({ id }) => id),
				action.lineup,
				action.goalkeeper,
			);
			// A gap is not a measured interval or an observed substitution.
			const noUnobservedPlay =
				state.phase === "half-pause" &&
				((action.phase === "half-pause" &&
					action.half === state.half &&
					next === state.elapsedSeconds) ||
					(action.phase === "active-half" &&
						action.half === state.half + 1 &&
						next === 0));
			const updated: HandballSession = {
				...state,
				recoveryPending: false,
				players: state.players.map((p) => ({ ...p, availability: "unknown" })),
				phase: action.phase,
				half: action.half,
				clock: action.clock,
				elapsedSeconds: next,
				lineup: [...action.lineup],
				goalkeeper: action.goalkeeper,
				participationQuality: noUnobservedPlay
					? state.participationQuality
					: "partial",
			};
			return withEvent(updated, {
				...timestamp(updated),
				type: "recovery-gap",
				previousPhase: state.phase,
				previousHalf: state.half,
				previousElapsedSeconds: state.elapsedSeconds,
				phase: action.phase,
				clock: action.clock,
				lineup: [...action.lineup],
				goalkeeper: action.goalkeeper,
			});
		}
		case "start-half": {
			if (
				active ||
				next !== 0 ||
				(state.phase === "ready" &&
					(state.lineup.length < profile.minStartingPlayers ||
						!hasObservedStartingKeeper(profile, state.goalkeeper)))
			) {
				throw new Error("Invalid handball kickoff observation");
			}
			const updated: HandballSession = {
				...state,
				phase: "active-half",
				half: state.half + 1,
				clock: "running",
				elapsedSeconds: next,
			};
			return withEvent(updated, {
				...timestamp(updated),
				type: "start-half",
				eligibilityAssessment: assessAvailability(state, state.lineup),
			});
		}
		case "advance-clock":
			if (!active || state.clock !== "running")
				throw new Error("Handball clock is not running");
			return observe(state, next);
		case "stop-clock": {
			if (
				!active ||
				(action.reason !== "other" && action.reason !== "education") ||
				(action.reason === "education" &&
					profile.educationTimeout === "none") ||
				(state.clock !== "running" &&
					!(state.clock === "stopped" && action.reason === "education"))
			) {
				throw new Error("Invalid handball stop observation");
			}
			const observed = observe(state, next);
			const education = action.reason === "education";
			return withEvent(
				{ ...observed, clock: education ? "education-timeout" : "stopped" },
				{
					...timestamp(observed),
					type: education ? "education-timeout" : "stop-clock",
				},
			);
		}
		case "resume-clock":
			if (!active || state.clock === "running" || next !== state.elapsedSeconds)
				throw new Error("Invalid handball resume observation");
			return withEvent(
				{ ...state, clock: "running" },
				{ ...timestamp(state), type: "resume-clock" },
			);
		case "set-lineup":
			return setLineup(state, action, profile);
		case "correct-clock":
			if (!active)
				throw new Error("Handball correction requires an active half");
			if (next === state.elapsedSeconds) return state;
			return withEvent(
				{ ...state, elapsedSeconds: next, participationQuality: "partial" },
				{
					half: state.half,
					elapsedSeconds: next,
					previousElapsedSeconds: state.elapsedSeconds,
					type: "clock-correction",
				},
			);
		case "end-half": {
			if (!active) throw new Error("No active handball half");
			const observed = observe(state, next);
			const early = next !== profile.periodSeconds;
			const incomplete =
				early ||
				observed.events.some(
					(event) =>
						(event.type === "end-half" && event.early) ||
						(event.type === "recovery-gap" &&
							event.previousPhase === "active-half" &&
							(event.previousHalf !== event.half ||
								event.phase === "half-pause")),
				);
			return withEvent(
				{
					...observed,
					phase:
						state.half === profile.periods
							? incomplete
								? "incomplete"
								: "complete"
							: "half-pause",
					clock: "stopped",
					participationQuality: early
						? "partial"
						: observed.participationQuality,
				},
				{ ...timestamp(observed), type: "end-half", early },
			);
		}
		case "abandon": {
			if (state.phase === "ready")
				throw new Error("Handball match has not started");
			const observed = observe(state, next);
			return withEvent(
				{
					...observed,
					phase: "incomplete",
					recoveryPending: false,
					clock: "stopped",
					participationQuality: "partial",
				},
				{
					...timestamp(observed),
					type: "abandon",
				},
			);
		}
	}
	throw new Error("Unknown handball action");
}

/** Include measurement completeness alongside playing/rest facts. */
export function handballParticipation(state: HandballSession) {
	return {
		profileId: state.profileId,
		phase: state.phase,
		recoveryPending: state.recoveryPending,
		participationQuality: state.participationQuality,
		measuredSeconds: state.measuredSeconds,
		unknownGoalkeeperSeconds: state.unknownGoalkeeperSeconds,
		players: state.players.map((player) => ({
			...player,
			restSeconds: state.measuredSeconds - player.playedSeconds,
		})),
	};
}
