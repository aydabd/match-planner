import { type MatchFile, startersOf } from "../../core/matchFile.js";
import type { TimelineEvent } from "../../core/timeline.js";
import { getFormat } from "./formations.js";

/** A small deterministic random number generator, so failures can be replayed. */
export function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export const NAMED_SQUAD = [
	"Alva",
	"Bo",
	"Cleo",
	"Dino",
	"Ebba",
	"Filip",
	"Greta",
	"Hugo",
	"Ines",
];
export const NAMES = [...NAMED_SQUAD, "Jonas"];

function shuffled<T>(items: readonly T[], random: () => number): T[] {
	const copy = [...items];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
	}
	return copy;
}

interface Options {
	matchId?: string;
	/** "YYYY-MM-DD" or with time. */
	date?: string;
	createdAt?: string;
	opponent?: string;
	/** Player names in the squad (default: 9 of NAMES). */
	names?: readonly string[];
	seed?: number;
	periods?: number;
	periodMinutes?: number;
}

/**
 * A valid 7v7 (2-3-1) match file with random lineups. Player ids differ from
 * file to file, as they do between real squads, and lineups change several
 * times per period, so the statistics have something to add up.
 */
export function makeMatchFile(options: Options = {}): MatchFile {
	const random = seeded(options.seed ?? 1);
	const format = getFormat("7v7");
	const periods = options.periods ?? 2;
	const periodSeconds = (options.periodMinutes ?? 10) * 60;
	const names = options.names ?? NAMED_SQUAD;
	const ids = shuffled(
		names.map((_, i) => `p${i + 1}`),
		random,
	);
	const players = names.map((name, i) => ({
		id: ids[i] as string,
		name,
		goalkeeper: i === 0,
	}));
	const keeperId = players[0]?.id ?? null;
	const outfield = players.slice(1).map((p) => p.id);

	const lineup = (at: number): TimelineEvent => {
		const pool = shuffled(outfield, random);
		const zones: Record<string, string[]> = {};
		for (const zone of format.zones)
			zones[zone.id] = pool.splice(0, zone.count);
		return { type: "lineup", at, zones, keeperId };
	};

	const timeline: TimelineEvent[] = [];
	for (let period = 1; period <= periods; period++) {
		const start = (period - 1) * periodSeconds;
		timeline.push({ type: "periodStart", at: start, period });
		timeline.push(lineup(start));
		const changes = 1 + Math.floor(random() * 3);
		for (let i = 1; i <= changes; i++) {
			timeline.push(
				lineup(start + Math.floor((periodSeconds * i) / (changes + 1))),
			);
		}
		timeline.push({ type: "periodEnd", at: start + periodSeconds, period });
	}
	const matchId = options.matchId ?? `match-${options.seed ?? 1}`;
	return {
		schemaVersion: 1,
		audit: {
			matchId,
			createdAt: options.createdAt ?? "2026-09-05T12:00:00.000Z",
			createdBy: "Tränare",
			appVersion: "0.7.0",
		},
		match: {
			opponent: options.opponent ?? "IFK Test",
			venue: "Hemmaplan",
			date: options.date ?? "2026-09-05",
		},
		setup: {
			formatId: format.id,
			periods,
			periodSeconds,
			rotationSeconds: 300,
			substitutions: { kind: "free" },
		},
		squad: { players, startingIds: startersOf(timeline) },
		timeline,
		endedAt: periods * periodSeconds,
		deviationNotes: [],
	};
}

export function monthExampleMatches(
	name: string,
	count: number,
	first = 1,
): MatchFile[] {
	return Array.from({ length: count }, (_, i) => {
		const seed = first + i;
		return makeMatchFile({
			matchId: `${name}-${seed}`,
			seed,
			names: NAMED_SQUAD,
			date: `2026-09-${String(seed).padStart(2, "0")}`,
		});
	});
}

export function seasonExampleMatches(): MatchFile[] {
	return Array.from({ length: 6 }, (_, i) =>
		makeMatchFile({
			matchId: `match-${i}`,
			seed: 10 + i,
			date: `2026-${String(3 + i).padStart(2, "0")}-14`,
			opponent: `Lag ${i + 1}`,
			names: NAMED_SQUAD,
		}),
	);
}
