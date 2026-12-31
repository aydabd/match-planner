import {
	type EligibilityAssessment,
	type HandballSession,
	handballParticipation,
} from "./matchSession.js";
import {
	getHandballProfile,
	type HandballSubstitutionAssessment,
} from "./policy.js";

export function handballReport(state: HandballSession) {
	const participation = handballParticipation(state);
	const profile = getHandballProfile(participation.profileId);
	const times = participation.players.map(({ playedSeconds }) => playedSeconds);
	const substitutionAssessments: Record<
		HandballSubstitutionAssessment,
		number
	> = {
		"rule-matched": 0,
		"official-exception": 0,
		deviation: 0,
		unassessed: 0,
	};
	const eligibilityAssessments: Record<EligibilityAssessment, number> = {
		unknown: 0,
		conflict: 0,
		"confirmed-at-time": 0,
	};
	let otherLineupChanges = 0;
	let educationTimeouts = 0;
	let educationDepartureEvents = 0;
	for (const event of state.events) {
		if (event.type === "substitution")
			substitutionAssessments[event.substitutionAssessment]++;
		if (event.type === "lineup") otherLineupChanges++;
		if (
			event.type === "substitution" ||
			(event.type === "lineup" &&
				(event.incoming.length > 0 ||
					(typeof event.goalkeeper === "number" &&
						event.goalkeeper !== event.previousGoalkeeper)))
		)
			eligibilityAssessments[event.eligibilityAssessment]++;
		if (event.type === "education-timeout") educationTimeouts++;
		if (
			(event.type === "lineup" || event.type === "substitution") &&
			event.educationTimeoutDepartureObserved
		)
			educationDepartureEvents++;
	}
	return {
		...participation,
		nominalSeconds: profile.periods * profile.periodSeconds,
		playersWithTime: times.filter((seconds) => seconds > 0).length,
		spreadSeconds:
			participation.measuredSeconds === 0
				? undefined
				: Math.max(...times) - Math.min(...times),
		substitutionCount: Object.values(substitutionAssessments).reduce(
			(sum, count) => sum + count,
			0,
		),
		substitutionAssessments,
		eligibilityAssessments,
		otherLineupChanges,
		educationTimeouts,
		educationDepartureEvents,
	};
}
