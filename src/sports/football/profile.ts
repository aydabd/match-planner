import { DEFAULT_FORMAT, getFormat, TEAM_SIZES } from "./formations.js";
import { POLICY } from "./policy.js";

/** Only football is implemented today. The profile explicitly identifies its
 * catalogue and time-based progression without changing legacy file IDs.
 * A second, verified sport will drive extraction of a shared profile contract. */
export const FOOTBALL_PROFILE = {
	id: "football",
	progression: "running-clock",
	defaultFormat: DEFAULT_FORMAT,
	teamSizes: TEAM_SIZES,
	policy: POLICY,
	getFormat,
} as const;
