import { basketballMatchReport } from "./matchReport.js";
import type { BasketballSession } from "./matchSession.js";
import { type BasketballProfileId, basketballProfile } from "./policy.js";

interface MatchIdentity {
	readonly teamId: string;
	readonly seasonId: string;
	readonly matchId: string;
	readonly playedOn: string;
}

interface StatisticsScope {
	readonly teamId: string;
	readonly seasonId: string;
	readonly profileId: BasketballProfileId;
}

type Report = ReturnType<typeof basketballMatchReport>;

type BasketballMatchFacts = MatchIdentity &
	Pick<StatisticsScope, "profileId"> & {
		readonly schemaVersion: 1;
	} & (
		| { readonly status: "incomplete" }
		| {
				readonly status: "complete";
				readonly elapsedSeconds: number;
				readonly participation: Readonly<NonNullable<Report["participation"]>>;
				readonly substitutions: Readonly<NonNullable<Report["substitutions"]>>;
		  }
	);

function validateId(id: string) {
	if (
		typeof id !== "string" ||
		!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
			id,
		)
	) {
		throw new Error("Invalid basketball record identity");
	}
}

function validateDate(date: string) {
	if (
		!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ||
		!Number.isFinite(Date.parse(date)) ||
		new Date(date).toISOString().slice(0, 10) !== date
	) {
		throw new Error("Invalid basketball match date");
	}
}

/** Capture descriptive team facts, only when measurement coverage was explicitly confirmed. */
export function basketballMatchFacts(
	session: BasketballSession,
	identity: MatchIdentity,
	coverage: "observed" | "incomplete",
): BasketballMatchFacts {
	validateId(identity.teamId);
	validateId(identity.seasonId);
	validateId(identity.matchId);
	validateDate(identity.playedOn);
	if (coverage !== "observed" && coverage !== "incomplete")
		throw new Error("Invalid basketball measurement coverage");
	const profile = basketballProfile(session.profileId);
	const report = basketballMatchReport(session);
	if (report.status === "not-started")
		throw new Error("Basketball match has not started");

	const base = {
		schemaVersion: 1 as const,
		teamId: identity.teamId,
		seasonId: identity.seasonId,
		matchId: identity.matchId,
		playedOn: identity.playedOn,
		profileId: profile.id,
	};
	if (report.status === "partial" || coverage === "incomplete") {
		return Object.freeze({ ...base, status: "incomplete" });
	}
	if (
		!report.participation ||
		!report.substitutions ||
		session.elapsedSeconds !== profile.periods * profile.periodSeconds
	) {
		throw new Error("Invalid completed basketball measurement");
	}
	return Object.freeze({
		...base,
		status: "complete",
		elapsedSeconds: session.elapsedSeconds,
		participation: Object.freeze(report.participation),
		substitutions: Object.freeze(report.substitutions),
	});
}

/** Aggregate trusted domain facts only, not unvalidated transport or storage input. */
export function basketballStatistics(
	facts: readonly BasketballMatchFacts[],
	scope: StatisticsScope,
) {
	validateId(scope.teamId);
	validateId(scope.seasonId);
	basketballProfile(scope.profileId);
	const ids = new Set<string>();
	let completedMatches = 0;
	let incompleteMatches = 0;
	let matchSeconds = 0;
	let playedOpportunities = 0;
	let selectedOpportunities = 0;
	let maximumMatchSpreadSeconds = 0;
	const substitutions = { matched: 0, deviation: 0, unassessed: 0 };
	for (const match of facts) {
		if (
			match.teamId !== scope.teamId ||
			match.seasonId !== scope.seasonId ||
			match.profileId !== scope.profileId
		)
			continue;
		if (ids.has(match.matchId))
			throw new Error("Duplicate basketball match ID");
		ids.add(match.matchId);
		if (match.status === "incomplete") {
			incompleteMatches++;
			continue;
		}
		completedMatches++;
		matchSeconds += match.elapsedSeconds;
		playedOpportunities += match.participation.played;
		selectedOpportunities += match.participation.roster;
		maximumMatchSpreadSeconds = Math.max(
			maximumMatchSpreadSeconds,
			match.participation.spreadSeconds,
		);
		substitutions.matched += match.substitutions.matched;
		substitutions.deviation += match.substitutions.deviation;
		substitutions.unassessed += match.substitutions.unassessed;
	}
	return {
		completedMatches,
		incompleteMatches,
		measured:
			completedMatches === 0
				? null
				: {
						matchSeconds,
						playedOpportunities,
						selectedOpportunities,
						maximumMatchSpreadSeconds,
						substitutions,
					},
	};
}
