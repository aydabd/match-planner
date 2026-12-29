import {
	BLUE_U8_U9_SOURCES,
	BLUE_U10_SOURCES,
	ORANGE_U11_SOURCES,
	PURPLE_U12_SOURCES,
} from "./policySources.ts";

// National match mechanics common to the Easy Basket columns, not a local event guarantee.
const easyBasketDefaults = {
	season: "2026–27",
	periodSeconds: 240,
	clock: "running",
	substitutions: "period-pause",
	teamTimeouts: 0,
	publicResults: false,
} as const;

/**
 * National Easy Basket default for Orange U11, corroborated for Skåne.
 * A local competition may set another duration; selecting this profile
 * does not verify the rules of an individual match.
 */
export const EASY_BASKET_ORANGE_U11 = Object.freeze({
	...easyBasketDefaults,
	id: "basketball.easy-basket-orange-u11.v1",
	scope: "Orange U11, national default corroborated for Skåne",
	onCourt: 4,
	periods: 8,
	sources: ORANGE_U11_SOURCES,
} as const);

const blueDefaults = { ...easyBasketDefaults, periods: 6 } as const;

/** The current engine supports only these reviewed running-clock national defaults. */
export const BASKETBALL_PROFILES = Object.freeze([
	Object.freeze({
		...blueDefaults,
		id: "basketball.easy-basket-blue-u8-u9.v1",
		scope: "Blue U8–U9, national default; verify local event rules",
		onCourt: 3,
		sources: BLUE_U8_U9_SOURCES,
	} as const),
	Object.freeze({
		...blueDefaults,
		id: "basketball.easy-basket-blue-u10.v1",
		scope: "Blue U10, national default; Skåne Cup states 3 against 3 instead",
		onCourt: 4,
		sources: BLUE_U10_SOURCES,
	} as const),
	EASY_BASKET_ORANGE_U11,
	Object.freeze({
		...easyBasketDefaults,
		id: "basketball.easy-basket-purple-u12.v1",
		scope: "Purple U12, national default; verify local event rules",
		onCourt: 4,
		periods: 8,
		sources: PURPLE_U12_SOURCES,
	} as const),
] as const);

export type BasketballProfile = (typeof BASKETBALL_PROFILES)[number];
export type BasketballProfileId = BasketballProfile["id"];

/** Never silently substitute the default for an unsupported explicit selection. */
export function basketballProfile(id: unknown): BasketballProfile {
	const profile = BASKETBALL_PROFILES.find((candidate) => candidate.id === id);
	if (!profile) throw new Error("Unsupported basketball profile");
	return profile;
}

/** Assess only the observed phase, not whether an event may be recorded. */
export function assessBasketballSubstitution(
	phase: "period-pause" | "active-period" | "unknown",
	profileId: BasketballProfileId,
): "rule-matched" | "deviation" | "unassessed" {
	const profile = basketballProfile(profileId);
	if (phase === profile.substitutions) return "rule-matched";
	if (phase === "active-period") return "deviation";
	return "unassessed";
}

export const STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27 = Object.freeze({
	id: "basketball.standard-senior-smaland-blekinge-2026-27.v1",
	season: "2026–27",
	title: "Senior · Småland–Blekinge BDF",
	scope:
		"Distriktets seniorserier för damer och herrar, division 2/3, säsong 2026–27.",
	onCourt: 5,
	maxRoster: 12,
	regulationPeriods: 4,
	quarterTicks: 6000,
	overtimeTicks: 3000,
	intervalMinutes: Object.freeze([2, 15, 2] as const),
	overtimeIntervalMinutes: 2,
} as const);
