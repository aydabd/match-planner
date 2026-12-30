import { HANDBALL_POLICY_SOURCES } from "./policySources.ts";

/** Freeze the owned catalogue data, including nested rule/source metadata. */
function freezeProfile<P extends object>(profile: P): Readonly<P> {
	for (const value of Object.values(profile)) {
		if (value !== null && typeof value === "object") freezeProfile(value);
	}
	return Object.freeze(profile);
}

/**
 * Local HF Syd U11 2026–27 series play, not a tournament or universal profile.
 * These are observed match facts, not permission to substitute or sanctions.
 */
export const HF_SYD_U11_2026_27 = freezeProfile({
	id: "handball.hf-syd-u11-2026-27.v1",
	applicability: {
		district: "HF Syd",
		ageClass: "U11",
		season: "2026-27",
		court: "full",
		competition: "series-play",
	},
	onCourt: 7,
	minStartingPlayers: 5,
	goalkeepers: 1,
	kickoffGoalkeeper: "required",
	teamTimeout: null,
	periods: 2,
	periodSeconds: 1200,
	educationTimeoutDueSeconds: [600, 1800],
	educationTimeout: "referee-led-prompt-only",
	// TBBU 2:8 a: players stay on court; future UI must not infer
	// substitution permission from an education timeout.
	educationTimeoutPlayersLeaveCourt: false,
	maxRoster: 16,
	publicResults: false,
	substitutions: "own-possession",
	participationRecommendation: "equal-opportunities-and-playing-time",
	clockMode: "official-observation",
	sources: {
		hfSyd: {
			...HANDBALL_POLICY_SOURCES.hfSyd,
			section: "U10 and U11 series play",
		},
		tbbu: {
			...HANDBALL_POLICY_SOURCES.tbbu,
			sections: {
				format: "2:1, 2:7",
				minimumStartingPlayers: "1:5 b",
				substitutions: "2:6",
				educationTimeout: "2:8 a",
				maxRoster: "2:9",
				publicResults: "1:10",
				participationRecommendation: "SHF youth policy p. 3, 2:9",
			},
		},
		playingRules: {
			...HANDBALL_POLICY_SOURCES.playingRules,
			section: "2:7–9, 4:1, 4:4",
		},
	},
} as const);

/** HF Syd full-court U12–U14 series all have the same observed match rules. */
function youngerYouthProfile<const Age extends "12" | "13" | "14">(age: Age) {
	const ageClass = `U${age}` as const;
	const child = HF_SYD_U11_2026_27;
	return freezeProfile({
		...child,
		id: `handball.hf-syd-u${age}-2026-27.v1` as const,
		applicability: { ...child.applicability, ageClass },
		periodSeconds: 1500,
		educationTimeoutDueSeconds: [750, 2250],
		// TBBU 1:10 allows competition results for younger youth. This does not
		// authorize publication by this local application.
		publicResults: true,
		// SHF youth policy p.4 recommends varied positions. Goalkeeper/lineup
		// observations alone do not measure positions in attack and defence.
		participationRecommendation: "position-development",
		sources: {
			...child.sources,
			hfSyd: { ...child.sources.hfSyd, section: `${ageClass} series play` },
			tbbu: {
				...child.sources.tbbu,
				sections: {
					...child.sources.tbbu.sections,
					participationRecommendation: "SHF youth policy p. 4, 2:9",
				},
			},
		},
	} as const);
}

function seniorRuleYouthProfile<const Age extends "15" | "16">(age: Age) {
	const ageClass = `U${age}` as const;
	const base = youngerYouthProfile("14");
	return freezeProfile({
		...base,
		id: `handball.hf-syd-u${age}-2026-27.v1` as const,
		applicability: { ...base.applicability, ageClass },
		educationTimeoutDueSeconds: [],
		kickoffGoalkeeper: "explicit-empty-allowed",
		educationTimeout: "none",
		educationTimeoutPlayersLeaveCourt: null,
		teamTimeout: { perMatch: 2, perHalf: 1, seconds: 60 },
		substitutions: "exit-order",
		participationRecommendation:
			age === "15" ? "position-development" : "individual-development",
		sources: {
			...base.sources,
			hfSyd: { ...base.sources.hfSyd, section: `${ageClass} series play` },
			tbbu: {
				...base.sources.tbbu,
				sections: {
					...base.sources.tbbu.sections,
					educationTimeout: "2:8 a",
					teamTimeout: "2:8 b",
					participationRecommendation:
						age === "15"
							? "SHF youth policy p. 4 (younger youth), 2:9"
							: "SHF youth policy p. 4 (older youth), 2:9",
				},
			},
			playingRules: {
				...base.sources.playingRules,
				section: "2:5, 2:7–10, 4:1, 4:4, clarification 3",
			},
		},
	} as const);
}

function longerYouthProfile<const Age extends "17" | "19">(age: Age) {
	const ageClass = `U${age}` as const;
	const base = seniorRuleYouthProfile("16");
	return freezeProfile({
		...base,
		id: `handball.hf-syd-u${age}-2026-27.v1` as const,
		applicability: {
			...base.applicability,
			ageClass,
			classSpanYears: age === "19" ? 2 : 1,
		},
		periodSeconds: 1800,
		teamTimeout: {
			...base.teamTimeout,
			perMatch: 3,
			perHalf: 2,
			finalMinutes: 5,
			perFinalMinutes: 1,
			opponentPossessionBetween: true,
			overtime: false,
		},
		sources: {
			...base.sources,
			hfSyd: {
				...base.sources.hfSyd,
				section: `U16, U17 and U19 series play (${ageClass})`,
			},
			playingRules: {
				...base.sources.playingRules,
				section: "2:5, 2:7–10, 4:1, 4:4, clarification 3 pp. 57–58",
			},
		},
	} as const);
}

export const HANDBALL_PROFILES = Object.freeze([
	HF_SYD_U11_2026_27,
	youngerYouthProfile("12"),
	youngerYouthProfile("13"),
	youngerYouthProfile("14"),
	seniorRuleYouthProfile("15"),
	seniorRuleYouthProfile("16"),
	longerYouthProfile("17"),
	longerYouthProfile("19"),
] as const);

export type HandballProfile = (typeof HANDBALL_PROFILES)[number];
export type HandballProfileId = HandballProfile["id"];

/** Resolve only exact registered profile identities. No arbitrary policy override. */
export function getHandballProfile(id: unknown): HandballProfile {
	const profile = HANDBALL_PROFILES.find((candidate) => candidate.id === id);
	if (!profile) throw new Error("Unknown handball profile");
	return profile;
}

export function hasObservedStartingKeeper(
	profile: HandballProfile,
	keeper: number | "unknown" | "empty",
) {
	return (
		typeof keeper === "number" ||
		(profile.kickoffGoalkeeper === "explicit-empty-allowed" &&
			keeper === "empty")
	);
}

/**
 * A plain data/JSON observation; all three facts must be own data properties.
 * Proxies are outside this contract.
 */
export interface HandballSubstitutionObservation {
	possession: "own" | "opponent" | "unknown";
	// True only if verified that the outgoing player left BEFORE entry.
	// False if entry preceded exit; unknown if the order was not observed.
	replacedPlayerExited: boolean | "unknown";
	// Explicitly observed acceptance of the TBBU 2:6 exception; no diagnosis,
	// injury details or identity. Never block an urgent safety response.
	officialException: boolean | "unknown";
}

export type HandballSubstitutionAssessment =
	"rule-matched" | "official-exception" | "deviation" | "unassessed";

function readOwnFact(
	observation: object,
	key: keyof HandballSubstitutionObservation,
): unknown {
	const descriptor = Object.getOwnPropertyDescriptor(observation, key);
	// The descriptor must itself contain an own value, not an accessor.
	return descriptor && Object.getOwnPropertyDescriptor(descriptor, "value")
		? descriptor.value
		: undefined;
}

/** Copy only established evidence fields; malformed input supplies no facts. */
export function readHandballSubstitutionObservation(
	observation: unknown,
): HandballSubstitutionObservation | undefined {
	if (
		!observation ||
		typeof observation !== "object" ||
		Array.isArray(observation)
	) {
		return undefined;
	}
	const possession = readOwnFact(observation, "possession");
	const replacedPlayerExited = readOwnFact(observation, "replacedPlayerExited");
	const officialException = readOwnFact(observation, "officialException");
	if (
		(possession !== "own" &&
			possession !== "opponent" &&
			possession !== "unknown") ||
		(typeof replacedPlayerExited !== "boolean" &&
			replacedPlayerExited !== "unknown") ||
		(typeof officialException !== "boolean" && officialException !== "unknown")
	) {
		return undefined;
	}
	return { possession, replacedPlayerExited, officialException };
}

/** Assess possession and exit order only, not full substitution legality. */
export function assessHandballSubstitution(
	observation: HandballSubstitutionObservation,
): HandballSubstitutionAssessment {
	const facts = readHandballSubstitutionObservation(observation);
	if (!facts) return "unassessed";
	const { possession, replacedPlayerExited, officialException } = facts;
	// Rule 4:4: exit must precede entry. An accepted possession exception
	// does not remove that requirement.
	if (replacedPlayerExited === false) return "deviation";
	if (replacedPlayerExited === "unknown") return "unassessed";
	if (possession === "own") return "rule-matched";
	if (officialException === true) return "official-exception";
	if (possession === "opponent" && officialException === false) {
		return "deviation";
	}
	return "unassessed";
}
