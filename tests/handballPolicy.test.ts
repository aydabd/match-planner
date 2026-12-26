import { describe, expect, it } from "vitest";
import {
	assessHandballSubstitution,
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27,
} from "../src/sports/handball/policy";

describe("HF Syd U11 2026–27 policy", () => {
	it("is scoped to the local full-court format and match-time prompts", () => {
		const profile = HF_SYD_U11_2026_27;
		expect(profile).toMatchObject({
			id: "handball.hf-syd-u11-2026-27.v1",
			applicability: {
				district: "HF Syd",
				ageClass: "U11",
				season: "2026-27",
				court: "full",
				competition: "series-play",
			},
			onCourt: 7,
			minStartingPlayers: 5,
			goalkeepers: 1,
			periods: 2,
			periodSeconds: 1200,
			educationTimeoutDueSeconds: [600, 1800],
			maxRoster: 16,
			publicResults: false,
			substitutions: "own-possession",
			clockMode: "official-observation",
			educationTimeout: "referee-led-prompt-only",
			educationTimeoutPlayersLeaveCourt: false,
			participationRecommendation: "equal-opportunities-and-playing-time",
		});
		expect(profile.periods * profile.periodSeconds).toBe(2400);
		expect(profile).not.toHaveProperty("minimumPlayingTimeFraction");
	});

	it("records dated evidence for competition rules and participation separately", () => {
		const { sources } = HF_SYD_U11_2026_27;
		expect(sources.hfSyd).toMatchObject({
			id: "hf-syd-series-2026-27",
			checked: "2026-12-26",
			url: "https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027/information-seriespel",
		});
		expect(sources.tbbu).toMatchObject({
			id: "shf-tbbu-2026-27",
			checked: "2026-12-26",
			url: "https://svenskhandboll.se/download/18.6db80a0119f17bc9b1e33482/1782936005569/2026-07-01%20TBBU%202026-2027%2C%20inklusive%20bilagor.pdf",
		});
		expect(sources.playingRules).toMatchObject({
			id: "shf-playing-rules-2025",
			checked: "2026-12-26",
			section: "2:7–9, 4:1, 4:4",
		});
	});
});

describe("observed handball substitutions", () => {
	// Columns correspond to explicit exception, explicit no exception, unknown.
	const cases = [
		["own", true, ["rule-matched", "rule-matched", "rule-matched"]],
		["opponent", true, ["official-exception", "deviation", "unassessed"]],
		["unknown", true, ["official-exception", "unassessed", "unassessed"]],
		["own", false, ["deviation", "deviation", "deviation"]],
		["opponent", false, ["deviation", "deviation", "deviation"]],
		["unknown", false, ["deviation", "deviation", "deviation"]],
		["own", "unknown", ["unassessed", "unassessed", "unassessed"]],
		["opponent", "unknown", ["unassessed", "unassessed", "unassessed"]],
		["unknown", "unknown", ["unassessed", "unassessed", "unassessed"]],
	] as const;

	for (const [possession, replacedPlayerExited, expected] of cases) {
		const exceptions = [true, false, "unknown"] as const;
		for (const [index, officialException] of exceptions.entries()) {
			it(`${possession}, exit ${replacedPlayerExited}, exception ${officialException}`, () => {
				expect(
					assessHandballSubstitution({
						possession,
						replacedPlayerExited,
						officialException,
					}),
				).toBe(expected[index]);
			});
		}
	}

	it("does not derive any required fact from a prototype", () => {
		const valid = {
			possession: "own",
			replacedPlayerExited: true,
			officialException: false,
		} as const;
		for (const key of Object.keys(valid) as (keyof typeof valid)[]) {
			const inherited = { ...valid };
			const ownFields: Partial<Record<keyof typeof valid, unknown>> = {
				...valid,
			};
			delete ownFields[key];
			const observation = Object.assign(Object.create(inherited), ownFields);
			expect(assessHandballSubstitution(observation)).toBe("unassessed");
		}
	});

	it.each([false, true])(
		"rejects own getter facts without executing them (throwing: %s)",
		(throwing) => {
			const valid = {
				possession: "own",
				replacedPlayerExited: true,
				officialException: false,
			} as const;
			for (const key of Object.keys(valid) as (keyof typeof valid)[]) {
				let calls = 0;
				const observation = { ...valid };
				Object.defineProperty(observation, key, {
					get() {
						calls++;
						if (throwing) throw new Error("not plain data");
						return valid[key];
					},
				});
				expect(assessHandballSubstitution(observation)).toBe("unassessed");
				expect(calls).toBe(0);
			}
		},
	);

	it("accepts equivalent own fields from a JSON observation", () => {
		const observation = JSON.parse(
			'{"possession":"own","replacedPlayerExited":true,"officialException":false}',
		) as HandballSubstitutionObservation;
		expect(assessHandballSubstitution(observation)).toBe("rule-matched");
	});

	it.each([
		null,
		undefined,
		[],
		"own",
		{},
		{
			possession: "other",
			replacedPlayerExited: false,
			officialException: true,
		},
		{ possession: "own", replacedPlayerExited: 1, officialException: false },
		{
			possession: "opponent",
			replacedPlayerExited: true,
			officialException: "yes",
		},
	])(
		"does not infer an outcome from invalid runtime observation %j",
		(value) => {
			expect(
				assessHandballSubstitution(value as HandballSubstitutionObservation),
			).toBe("unassessed");
		},
	);
});
