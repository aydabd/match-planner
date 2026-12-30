import { expect, it } from "vitest";
import { handballReport } from "../../src/sports/handball/handballReport.js";
import {
	finalizeHandballMatch,
	readHandballHistoryRecord,
} from "../../src/sports/handball/handballStatistics.js";
import {
	applyHandballAction as apply,
	createHandballSession,
	type HandballAction,
} from "../../src/sports/handball/matchSession.js";
import { practiceTime } from "../../src/sports/handball/practice.js";
import { readHandballJournal } from "../../src/sports/handball/recoveryJournal.js";

const roster = [1, 2, 3, 4, 5, 6, 7, 8];
const lineup = roster.slice(0, 7);
const start = { type: "start-half", elapsedSeconds: 0 } as const;
const end = { type: "end-half", elapsedSeconds: 1800 } as const;
const substitution = {
	type: "set-lineup",
	elapsedSeconds: 30,
	lineup: [1, 2, 3, 4, 5, 6, 8],
	goalkeeper: "empty",
	observation: {
		possession: "opponent",
		replacedPlayerExited: true,
		officialException: false,
	},
} as const;
const scope = {
	teamId: "00000000-0000-4000-8000-000000000001",
	seasonId: "00000000-0000-4000-8000-000000000002",
} as const;

it.each([
	"handball.hf-syd-u17-2026-27.v1",
	"handball.hf-syd-u19-2026-27.v1",
] as const)(
	"%s preserves observed play and profile identity through both halves, journal and archive",
	(profileId) => {
		const session = createHandballSession(roster, lineup, "empty", profileId);
		const running = apply(session, start);
		const knownKeeper = apply(
			apply(createHandballSession(roster, lineup, 1, profileId), start),
			{ type: "advance-clock", elapsedSeconds: 60 },
		);
		expect(knownKeeper.goalkeeper).toBe(1);
		expect(knownKeeper.unknownGoalkeeperSeconds).toBe(0);
		expect(knownKeeper.players[0]?.goalkeeperSeconds).toBe(60);
		expect(
			knownKeeper.players
				.slice(1)
				.every((player) => player.goalkeeperSeconds === 0),
		).toBe(true);

		const sixteen = Array.from({ length: 16 }, (_, index) => index + 1);
		expect(
			apply(
				createHandballSession(sixteen, sixteen.slice(0, 5), "empty", profileId),
				start,
			).phase,
		).toBe("active-half");
		expect(() =>
			apply(
				createHandballSession(sixteen, sixteen.slice(0, 4), "empty", profileId),
				start,
			),
		).toThrow();
		expect(() =>
			createHandballSession([...sixteen, 17], lineup, "empty", profileId),
		).toThrow();
		expect(practiceTime(running, "boundary")).toBe(1800);
		expect(() =>
			apply(running, { type: "advance-clock", elapsedSeconds: 1801 }),
		).toThrow();
		expect(() =>
			apply(createHandballSession(roster, lineup, "unknown", profileId), start),
		).toThrow();
		expect(() =>
			apply(running, {
				type: "stop-clock",
				elapsedSeconds: 750,
				reason: "education",
			}),
		).toThrow();
		const actions = [
			start,
			substitution,
			{ type: "stop-clock", elapsedSeconds: 40, reason: "other" },
			{ ...substitution, elapsedSeconds: 40, lineup },
			{ type: "resume-clock", elapsedSeconds: 40 },
			end,
			start,
			end,
		] satisfies HandballAction[];
		const complete = actions.reduce(apply, session);
		const boundary = apply(running, { ...substitution, elapsedSeconds: 1800 });
		expect(boundary.events[boundary.events.length - 1]).toMatchObject({
			substitutionAssessment: "unassessed",
		});
		expect(handballReport(complete)).toMatchObject({
			profileId,
			measuredSeconds: 3600,
			nominalSeconds: 3600,
			unknownGoalkeeperSeconds: 0,
			substitutionAssessments: {
				"rule-matched": 1,
				deviation: 0,
				"official-exception": 0,
				unassessed: 1,
			},
			educationTimeouts: 0,
		});
		expect(
			readHandballJournal(
				JSON.stringify({
					version: 1,
					profileId,
					roster,
					lineup,
					goalkeeper: "empty",
					actions,
				}),
			),
		).toMatchObject({ status: "valid", session: complete });
		for (const forgedActions of [
			[start, { type: "stop-clock", elapsedSeconds: 750, reason: "education" }],
			[
				start,
				{ type: "mark-recovered" },
				{
					type: "recover-sync",
					half: 1,
					phase: "active-half",
					clock: "education-timeout",
					elapsedSeconds: 750,
					lineup,
					goalkeeper: "empty",
				},
			],
		]) {
			expect(
				readHandballJournal(
					JSON.stringify({
						version: 1,
						profileId,
						roster,
						lineup,
						goalkeeper: "empty",
						actions: forgedActions,
					}),
				),
			).toEqual({ status: "invalid" });
		}
		const olderScope = { ...scope, profileId };
		const record = finalizeHandballMatch(
			complete,
			olderScope,
			"00000000-0000-4000-8000-000000000003",
		);
		expect(readHandballHistoryRecord(record, olderScope)).toMatchObject({
			scope: olderScope,
			measuredSeconds: 3600,
			playedSeconds: 25200,
			restSeconds: 3600,
			goalkeeperSeconds: 0,
			unknownGoalkeeperSeconds: 0,
		});
		for (const forged of [
			{ ...record, educationTimeouts: 1 },
			{ ...record, educationDepartureEvents: 1, recoveryGaps: 1 },
		])
			expect(() => readHandballHistoryRecord(forged, olderScope)).toThrow();
		expect(() =>
			readHandballHistoryRecord(record, {
				...scope,
				profileId: "handball.hf-syd-u16-2026-27.v1",
			}),
		).toThrow();
	},
);
