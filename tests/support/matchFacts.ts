import type { MatchFacts } from "../../src/application/facts/matchFacts.js";

export const SCOPE = {
	tenantId: "10000000-0000-4000-8000-000000000001",
	teamId: "10000000-0000-4000-8000-000000000002",
};
export const MATCH = "10000000-0000-4000-8000-000000000003";
export const A = "20000000-0000-4000-8000-000000000001";
export const B = "20000000-0000-4000-8000-000000000002";
export const C = "20000000-0000-4000-8000-000000000003";

export function factsFor(profile: MatchFacts["profile"]): MatchFacts {
	const role = profile.startsWith("basketball")
		? "guard"
		: profile.startsWith("handball")
			? "wing"
			: "back";
	return {
		version: 1,
		scope: SCOPE,
		matchId: MATCH,
		profile,
		profileVersion: 1,
		progression: profile.startsWith("football")
			? "running-clock"
			: "stoppable-clock",
		ruleEvidence: "unassessed",
		periods: 1,
		periodSeconds: 300,
		endedAt: 300,
		evidence: "complete",
		participants: [
			{ id: A, eligibility: "eligible" },
			{ id: B, eligibility: "eligible" },
			{ id: C, eligibility: "excluded" },
		],
		events: [
			{ seq: 1, type: "periodStart", period: 1, at: 0 },
			{ seq: 2, type: "lineup", at: 0, active: [{ id: A, role }] },
			{ seq: 3, type: "lineup", at: 100, active: [{ id: B, role }] },
			{ seq: 4, type: "plan", at: 100, plannedAt: 120, outcome: "executed" },
			{ seq: 5, type: "lineup", at: 200, active: [{ id: A, role }] },
			{ seq: 6, type: "plan", at: 250, plannedAt: 240, outcome: "missed" },
			{ seq: 7, type: "periodEnd", period: 1, at: 300 },
		],
	};
}
