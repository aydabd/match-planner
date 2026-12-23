import { POLICY } from "../../sports/football/policy.js";
import {
	type Eligibility,
	type MatchFacts,
	parseMatchFacts,
} from "./matchFacts.js";

export interface PlayerMetrics {
	id: string;
	eligibility: Eligibility;
	playedSeconds: number | null;
	positionSeconds: Record<string, number> | null;
	restSeconds: number | null;
	longestRestSeconds: number | null;
	started: boolean | null;
}
export type Recommendation =
	| { status: "missing" | "unsupported" }
	| {
			status: "assessed";
			rule: "svff-minimum-playtime";
			profileVersion: 1;
			targetSeconds: number;
			eligible: number;
			reached: number;
			excluded: number;
			unknown: number;
	  };
export interface MatchMetrics {
	version: 1;
	unit: "seconds";
	profile: MatchFacts["profile"];
	profileVersion: 1;
	evidence: MatchFacts["evidence"];
	players: PlayerMetrics[];
	planDeltas: {
		seq: number;
		outcome: "executed" | "missed";
		delaySeconds: number | null;
	}[];
	recommendation: Recommendation;
}

function assess(f: MatchFacts, players: PlayerMetrics[]): Recommendation {
	if (f.evidence !== "complete") return { status: "missing" };
	const size =
		f.profile === "football-7v7"
			? "7v7"
			: f.profile === "football-9v9"
				? "9v9"
				: null;
	if (!size || f.ruleEvidence !== "football-free")
		return { status: "unsupported" };
	const standard = POLICY.formats[size];
	if (
		f.periods !== standard.periods ||
		f.periodSeconds !== standard.periodMinutes * 60
	)
		return { status: "unsupported" };
	if (f.endedAt !== f.periods * f.periodSeconds) return { status: "missing" };
	const starts = f.events.filter((e) => e.type === "periodStart");
	const ends = f.events.filter((e) => e.type === "periodEnd");
	if (
		starts.length !== f.periods ||
		ends.length !== f.periods ||
		!starts.every((e, i) => e.at === i * f.periodSeconds) ||
		!ends.every((e, i) => e.at === (i + 1) * f.periodSeconds)
	)
		return { status: "missing" };
	const eligible = players.filter((p) => p.eligibility === "eligible");
	if (!eligible.length) return { status: "missing" };
	const { numerator, denominator } = POLICY.minimumPlaytime;
	const targetSeconds = Math.ceil((f.endedAt * numerator) / denominator);
	return {
		status: "assessed",
		rule: "svff-minimum-playtime",
		profileVersion: 1,
		targetSeconds,
		eligible: eligible.length,
		reached: eligible.filter(
			(p) =>
				p.playedSeconds !== null &&
				p.playedSeconds * denominator >= f.endedAt * numerator,
		).length,
		excluded: players.filter((p) => p.eligibility === "excluded").length,
		unknown: players.filter((p) => p.eligibility === "unknown").length,
	};
}

/** Deterministic projection; incomplete evidence never becomes a zero score.
 * Rest is only interpretable for fully eligible players; excluded/unknown
 * availability still permits reporting observed play when evidence is complete. */
export function calculateMatchMetrics(input: unknown): MatchMetrics {
	const f = parseMatchFacts(input);
	const complete = f.evidence === "complete";
	const players: PlayerMetrics[] = f.participants.map((p) => ({
		id: p.id,
		eligibility: p.eligibility,
		playedSeconds: complete ? 0 : null,
		positionSeconds: complete ? {} : null,
		restSeconds: complete && p.eligibility === "eligible" ? 0 : null,
		longestRestSeconds: complete && p.eligibility === "eligible" ? 0 : null,
		started: complete ? false : null,
	}));
	const planDeltas: MatchMetrics["planDeltas"] = [];
	const active = new Map<string, string>();
	const restStreak = new Map<string, number>();
	let from: number | null = null;
	let firstLineup = true;
	const credit = (at: number) => {
		if (from === null || at <= from || !complete) return;
		const seconds = at - from;
		for (const player of players) {
			const role = active.get(player.id);
			if (
				role !== undefined &&
				player.playedSeconds !== null &&
				player.positionSeconds !== null
			) {
				player.playedSeconds += seconds;
				player.positionSeconds[role] =
					(player.positionSeconds[role] ?? 0) + seconds;
				restStreak.set(player.id, 0);
			} else if (
				player.restSeconds !== null &&
				player.longestRestSeconds !== null
			) {
				player.restSeconds += seconds;
				const streak = (restStreak.get(player.id) ?? 0) + seconds;
				restStreak.set(player.id, streak);
				player.longestRestSeconds = Math.max(player.longestRestSeconds, streak);
			}
		}
	};
	for (const event of f.events) {
		if (event.type === "periodStart") from = event.at;
		else if (event.type === "periodEnd") {
			credit(event.at);
			from = null;
		} else if (event.type === "lineup") {
			credit(event.at);
			active.clear();
			for (const p of event.active) active.set(p.id, p.role);
			if (firstLineup && complete)
				for (const player of players) player.started = active.has(player.id);
			firstLineup = false;
			if (from !== null) from = event.at;
		} else {
			planDeltas.push({
				seq: event.seq,
				outcome: event.outcome,
				delaySeconds:
					event.outcome === "executed" ? event.at - event.plannedAt : null,
			});
		}
	}
	return {
		version: 1,
		unit: "seconds",
		profile: f.profile,
		profileVersion: f.profileVersion,
		evidence: f.evidence,
		players,
		planDeltas,
		recommendation: assess(f, players),
	};
}
