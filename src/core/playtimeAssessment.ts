import { teamSizeOf } from "../sports/football/formations.js";
import { POLICY } from "../sports/football/policy.js";
import type { MatchFile } from "./matchFile.js";
import { secondsPlayed } from "./timeline.js";

export type PlaytimeAssessment =
	| { status: "missing" | "unsupported" }
	| {
			status: "assessed";
			size: "7v7" | "9v9";
			targetSeconds: number;
			reached: number;
			eligible: number;
			excluded: number;
			below: { name: string; seconds: number }[];
	  };

/** Compare registered play against the national recommendation, not team averages. */
export function assessPlaytime(
	file: MatchFile | undefined,
): PlaytimeAssessment {
	if (!file) return { status: "missing" };
	const { setup, timeline, endedAt, squad } = file;
	const size = teamSizeOf(setup.formatId);
	if ((size !== "7v7" && size !== "9v9") || setup.substitutions.kind !== "free")
		return { status: "unsupported" };
	const standard = POLICY.formats[size];
	const fullLength = setup.periods * setup.periodSeconds;
	if (
		setup.periods !== standard.periods ||
		setup.periodSeconds !== standard.periodMinutes * 60
	)
		return { status: "unsupported" };
	const starts = timeline.filter((event) => event.type === "periodStart");
	const ends = timeline.filter((event) => event.type === "periodEnd");
	if (
		endedAt !== fullLength ||
		starts.length !== setup.periods ||
		ends.length !== setup.periods ||
		!starts.every(
			(event, i) =>
				event.period === i + 1 && event.at === i * setup.periodSeconds,
		) ||
		!ends.every(
			(event, i) =>
				event.period === i + 1 && event.at === (i + 1) * setup.periodSeconds,
		) ||
		!timeline.some((event) => event.type === "lineup" && event.at === 0)
	)
		return { status: "missing" };
	const excludedIds = new Set(
		timeline.flatMap((event) =>
			event.type === "lateArrival" || event.type === "outForMatch"
				? [event.playerId]
				: [],
		),
	);
	const eligible = squad.players.filter(
		(player) => !excludedIds.has(player.id),
	);
	if (eligible.length === 0) return { status: "missing" };
	const played = secondsPlayed(timeline, endedAt);
	const { numerator, denominator } = POLICY.minimumPlaytime;
	const below = eligible
		.map((player) => ({
			name: player.name,
			seconds: played[player.id]?.total ?? 0,
		}))
		.filter(({ seconds }) => seconds * denominator < endedAt * numerator);
	return {
		status: "assessed",
		size,
		targetSeconds: Math.ceil((endedAt * numerator) / denominator),
		reached: eligible.length - below.length,
		eligible: eligible.length,
		excluded: squad.players.length - eligible.length,
		below,
	};
}
