import type { PlayerChoice } from "../core/limitedPlan.js";
import {
	parseSubstitutionRules,
	type SubstitutionRules,
} from "../core/substitutionRules.js";
import {
	clearMatchStartIntent,
	readItem,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../sports/football/appStorage.js";
import { activeTeamId } from "./teamStorage.js";

/**
 * What the setup screen decided about the next match beyond the squad
 * (#171): its own substitution rules when they differ from the team's (a
 * cup), and the coach's changes to the proposal. The match page reads it
 * when the match starts.
 */
export interface MatchSetupChoices {
	/** null: the match uses the team's rules. */
	rules: SubstitutionRules | null;
	/** By squad player id. */
	choices: Record<string, PlayerChoice>;
}

const NONE: MatchSetupChoices = { rules: null, choices: {} };
const CHOICES: readonly string[] = ["start", "bench", "sitOut"];

/** Decode the captured setup; an absent optional setup means no overrides. */
export function parseSavedMatchSetup(
	raw: string | null,
): MatchSetupChoices | null {
	if (raw === null) return { ...NONE, choices: {} };
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		const rules =
			parsed.rules === null ? null : parseSubstitutionRules(parsed.rules);
		const choices = parsed.choices;
		if (
			(rules === null && parsed.rules !== null) ||
			typeof choices !== "object" ||
			choices === null ||
			Array.isArray(choices) ||
			!Object.values(choices).every(
				(c) => typeof c === "string" && CHOICES.includes(c),
			)
		) {
			return null;
		}
		return { rules, choices: choices as Record<string, PlayerChoice> };
	} catch {
		return null;
	}
}

/** The saved choices, or none when nothing valid is saved for editing. */
export function loadMatchSetup(): MatchSetupChoices {
	return (
		parseSavedMatchSetup(
			readItem(teamScoped(STORAGE_KEYS.matchSetup, activeTeamId())),
		) ?? { ...NONE, choices: {} }
	);
}

export function saveMatchSetup(setup: MatchSetupChoices): void {
	const teamId = activeTeamId();
	if (!clearMatchStartIntent(teamId)) return;
	writeItem(teamScoped(STORAGE_KEYS.matchSetup, teamId), JSON.stringify(setup));
}
