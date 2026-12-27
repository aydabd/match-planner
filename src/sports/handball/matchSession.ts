import {
	assessHandballSubstitution,
	getHandballProfile,
	type HandballProfile,
	type HandballProfileId,
	type HandballSubstitutionObservation,
	readHandballSubstitutionObservation,
} from "./policy.js";

type Phase = "ready" | "active-half" | "half-pause" | "complete" | "incomplete";
type Clock = "running" | "stopped" | "education-timeout";
type Goalkeeper = number | "empty" | "unknown";

interface Participation {
	readonly id: number;
	readonly playedSeconds: number;
	readonly goalkeeperSeconds: number;
}

interface Timestamp {
	readonly half: number;
	readonly elapsedSeconds: number;
}

type MatchEvent = Timestamp &
	(
		| {
				readonly type:
					| "start-half"
					| "stop-clock"
					| "resume-clock"
					| "education-timeout"
					| "abandon";
		  }
		| { readonly type: "end-half"; readonly early: boolean }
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
	| {
			readonly type: "set-lineup";
			readonly lineup: readonly number[];
			readonly goalkeeper: Goalkeeper;
			readonly observation?: HandballSubstitutionObservation;
	  }
);

function validateLineup(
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
		})),
		lineup: [...lineup],
		goalkeeper,
		events: [],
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
				: player,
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
	const roster = state.players.map(({ id }) => id);
	if (state.phase !== "ready" || !roster.includes(goalkeeper))
		throw new Error("Starting lineup requires a selected roster goalkeeper");
	const profile = getHandballProfile(state.profileId);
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
	const context = {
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
		state.phase === "active-half" &&
		outgoing.length === 1 &&
		incoming.length === 1 &&
		out !== undefined &&
		inPlayer !== undefined
	) {
		const observation = readHandballSubstitutionObservation(
			action.observation,
		) ?? {
			possession: "unknown",
			replacedPlayerExited: "unknown",
			officialException: "unknown",
		};
		return withEvent(updated, {
			...context,
			type: "substitution",
			outgoing: out,
			incoming: inPlayer,
			observation,
			substitutionAssessment: assessHandballSubstitution(observation),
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

	switch (action.type) {
		case "start-half": {
			if (
				active ||
				next !== 0 ||
				(state.phase === "ready" &&
					(state.lineup.length < profile.minStartingPlayers ||
						typeof state.goalkeeper !== "number"))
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
			return withEvent(updated, { ...timestamp(updated), type: "start-half" });
		}
		case "advance-clock":
			if (!active || state.clock !== "running")
				throw new Error("Handball clock is not running");
			return observe(state, next);
		case "stop-clock": {
			if (
				!active ||
				(action.reason !== "other" && action.reason !== "education") ||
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
					(event) => event.type === "end-half" && event.early,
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
		participationQuality: state.participationQuality,
		measuredSeconds: state.measuredSeconds,
		unknownGoalkeeperSeconds: state.unknownGoalkeeperSeconds,
		players: state.players.map((player) => ({
			...player,
			restSeconds: state.measuredSeconds - player.playedSeconds,
		})),
	};
}
