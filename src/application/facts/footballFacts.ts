import {
	type MatchFile,
	matchFileToJson,
	parseMatchFile,
} from "../../core/matchFile.js";
import { teamSizeOf } from "../../sports/football/formations.js";
import {
	type PlayerMapping,
	resolvePlayer,
} from "../identity/scopedPlayers.js";
import {
	type MatchFactEvent,
	type MatchFacts,
	parseMatchFacts,
} from "./matchFacts.js";

/** Explicit, local-only conversion. No name-based fallback and no network.
 * An accepted server match ID must be chosen by the caller and reused on retry. */
export function footballFactsFromFile(
	input: MatchFile,
	mapping: PlayerMapping,
	matchId: string,
): MatchFacts {
	let file: MatchFile;
	try {
		file = parseMatchFile(JSON.parse(matchFileToJson(input)));
	} catch {
		throw new Error("invalid legacy match");
	}
	const identity = (id: string): string => {
		const ref = resolvePlayer(mapping, {
			matchId: file.audit.matchId,
			slotId: id,
		});
		if (!ref) throw new Error("missing player identity mapping");
		return ref.playerId;
	};
	const excluded = new Set(
		file.timeline.flatMap((e) =>
			e.type === "lateArrival" || e.type === "outForMatch" ? [e.playerId] : [],
		),
	);
	const participants = file.squad.players.map((p) => ({
		id: identity(p.id),
		eligibility: excluded.has(p.id)
			? ("excluded" as const)
			: ("eligible" as const),
	}));
	const events: MatchFactEvent[] = [];
	for (const e of file.timeline) {
		const seq = events.length + 1;
		if (e.type === "periodStart" || e.type === "periodEnd")
			events.push({ seq, type: e.type, period: e.period, at: e.at });
		else if (e.type === "lineup") {
			const active = Object.entries(e.zones).flatMap(([role, ids]) =>
				ids.map((id) => ({ id: identity(id), role })),
			);
			if (e.keeperId !== null)
				active.push({ id: identity(e.keeperId), role: "goal" });
			events.push({ seq, type: "lineup", at: e.at, active });
		} else if (e.type === "substitution")
			events.push({
				seq,
				type: "plan",
				at: e.at,
				plannedAt: e.plannedAt,
				outcome: "executed",
			});
		else if (e.type === "coachChange" && e.kind === "missed")
			events.push({
				seq,
				type: "plan",
				at: e.at,
				plannedAt: e.plannedAt,
				outcome: "missed",
			});
	}
	const data: MatchFacts = {
		version: 1,
		scope: mapping.scope,
		matchId,
		profile: `football-${teamSizeOf(file.setup.formatId)}`,
		profileVersion: 1,
		progression: "running-clock",
		ruleEvidence:
			file.setup.substitutions.kind === "free" ? "football-free" : "unassessed",
		periods: file.setup.periods,
		periodSeconds: file.setup.periodSeconds,
		endedAt: file.endedAt,
		evidence: "complete",
		participants,
		events,
	};
	try {
		return parseMatchFacts(data);
	} catch {
		return parseMatchFacts({ ...data, evidence: "partial" });
	}
}
