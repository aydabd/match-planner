import { describe, expect, it } from "vitest";
import { newMatchFile } from "../../src/core/matchFile.js";
import { assessPlaytime } from "../../src/core/playtimeAssessment.js";
import { buildReport } from "../../src/core/report.js";
import type { TimelineEvent } from "../../src/core/timeline.js";

const keeperId = "keeper";
const ids = Array.from({ length: 10 }, (_, index) => `p${index}`);
const players = [keeperId, ...ids].map((id) => ({
	id,
	name: id,
	goalkeeper: id === keeperId,
}));
function match(
	timeline: TimelineEvent[],
	formatId = "7v7:2-3-1",
	periodSeconds = 1200,
) {
	for (let period = 1; period <= 3; period++) {
		timeline.push({
			type: "periodStart",
			period,
			at: (period - 1) * periodSeconds,
		});
		timeline.push({ type: "periodEnd", period, at: period * periodSeconds });
	}
	return newMatchFile({
		audit: {
			matchId: "fixture",
			createdAt: "2026-12-21T10:00:00Z",
			createdBy: "",
			appVersion: "test",
		},
		match: { opponent: "", venue: "", date: "" },
		setup: {
			formatId,
			periods: 3,
			periodSeconds,
			rotationSeconds: 360,
			substitutions: { kind: "free" },
		},
		players,
		timeline: timeline.sort((a, b) => a.at - b.at),
		endedAt: periodSeconds * 3,
	});
}
function lineup(at: number, outfield: string[]): TimelineEvent {
	return {
		type: "lineup",
		at,
		keeperId,
		zones: {
			back: outfield.slice(0, 2),
			mid: outfield.slice(2, 5),
			fwd: outfield.slice(5),
		},
	};
}

describe("registered playtime versus the SvFF recommendation", () => {
	it("distinguishes ten equally played 36-minute players from the 40-minute target", () => {
		const file = match(
			ids.map((_, index) =>
				lineup(index * 360, ids.concat(ids).slice(index, index + 6)),
			),
		);
		const report = buildReport({
			timeline: file.timeline,
			players,
			endedAt: file.endedAt,
			rules: file.setup.substitutions,
		});
		expect(report.feedback).toContainEqual({
			code: "evenPlaytime",
			spreadSeconds: 0,
		});
		expect(assessPlaytime(file)).toEqual({
			status: "assessed",
			size: "7v7",
			targetSeconds: 2400,
			reached: 1,
			eligible: 11,
			excluded: 0,
			below: ids.map((name) => ({ name, seconds: 2160 })),
		});
	});
	it("counts exactly 40 minutes, the goalkeeper and zero-minute eligible players", () => {
		const file = match([
			lineup(0, ids.slice(0, 6)),
			lineup(2400, ids.slice(1, 7)),
			{ type: "lateArrival", at: 2400, period: 3, playerId: "p9" },
			{ type: "outForMatch", at: 2400, period: 3, playerId: "p8" },
		]);
		expect(assessPlaytime(file)).toEqual({
			status: "assessed",
			size: "7v7",
			targetSeconds: 2400,
			reached: 7,
			eligible: 9,
			excluded: 2,
			below: [
				{ name: "p6", seconds: 1200 },
				{ name: "p7", seconds: 0 },
			],
		});
	});
	it("does not assess a missing or incomplete record", () => {
		const file = match([lineup(0, ids.slice(0, 6))]);
		expect(assessPlaytime(undefined)).toEqual({ status: "missing" });
		expect(assessPlaytime({ ...file, endedAt: 2400 })).toEqual({
			status: "missing",
		});
		expect(
			assessPlaytime({
				...file,
				timeline: file.timeline.filter((e) => e.type !== "lineup"),
			}),
		).toEqual({ status: "missing" });
		expect(
			assessPlaytime({ ...file, squad: { players: [], startingIds: [] } }),
		).toEqual({ status: "missing" });
	});
	it("does not apply the 2/3 check to 5v5, limited swaps or custom duration", () => {
		expect(
			assessPlaytime(match([lineup(0, ids.slice(0, 4))], "5v5:1-2-1", 900)),
		).toEqual({ status: "unsupported" });
		expect(
			assessPlaytime(match([lineup(0, ids.slice(0, 6))], "7v7:2-3-1", 900)),
		).toEqual({ status: "unsupported" });
		const file = match([lineup(0, ids.slice(0, 6))]);
		expect(
			assessPlaytime({
				...file,
				setup: {
					...file.setup,
					substitutions: {
						kind: "limited",
						substitutesIn: 5,
						occasions: 3,
						reEntry: false,
					},
				},
			}),
		).toEqual({ status: "unsupported" });
	});
	it("uses the 50-minute threshold in a standard 9v9 match", () => {
		expect(
			assessPlaytime(match([lineup(0, ids.slice(0, 8))], "9v9:3-3-2", 1500)),
		).toMatchObject({ status: "assessed", size: "9v9", targetSeconds: 3000 });
	});
});
