import { describe, expect, it } from "vitest";
import {
	assessHandballSubstitution,
	getHandballProfile,
	HANDBALL_PROFILES,
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27,
} from "../../src/sports/handball/policy";
import {
	HANDBALL_POLICY_SOURCES,
	handballSourceDocuments,
} from "../../src/sports/handball/policySources";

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
			kickoffGoalkeeper: "required",
			teamTimeout: null,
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
			id: "shf-playing-rules-2025-dec",
			checked: "2026-12-26",
			url: "https://svenskhandboll.se/download/18.6a7c26cc19b2be02af720577/1766047323416/Handbollens_Spelregler_2025%20ny%20dec.pdf",
			section: "2:7–9, 4:1, 4:4",
		});
	});
});

describe("handball source document evidence", () => {
	it("retains the exact authority relationships without guessing publication dates", () => {
		const documents = handballSourceDocuments();
		expect(documents).toHaveLength(7);
		const evidence = [
			[
				HANDBALL_POLICY_SOURCES.hfSyd,
				"https://svenskhandboll.se/hf-syd/tavling/seriespel-2026-2027",
				"2026–27",
				"2026–27",
			],
			[
				HANDBALL_POLICY_SOURCES.tbbu,
				"https://svenskhandboll.se/handboll-i-sverige/tavling/tavlingsbestammelser/tavlingsbestammelser-for-barn--ungdom",
				"2026–27",
				"2026–27",
			],
			[
				HANDBALL_POLICY_SOURCES.playingRules,
				"https://svenskhandboll.se/handboll-i-sverige/domare--funktionar/spelregler",
				"December 2025",
				null,
			],
		] as const;
		for (const [source, indexUrl, edition, effectiveSeason] of evidence) {
			const document = documents.find(({ id }) => id === source.id);
			expect(document).toMatchObject({
				kind: "document",
				url: source.url,
				checkedAt: source.checked,
				edition: { kind: "identified", label: edition },
				publicationDate: null,
				effectiveSeason,
			});
			const index = documents.find(
				({ id }) => id === document?.authorityIndexId,
			);
			expect(index).toMatchObject({
				kind: "index",
				url: indexUrl,
				publisher: document?.publisher,
				checkedAt: "2026-12-26",
				edition: { kind: "undated", label: null },
				publicationDate: null,
				authorityIndexId: null,
			});
		}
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

describe("HF Syd full-court catalogue", () => {
	it("projects immutable sport-owned documents into every profile", () => {
		const sources = HANDBALL_POLICY_SOURCES;
		expect(Object.isFrozen(sources)).toBe(true);
		for (const key of ["hfSyd", "tbbu", "playingRules"] as const) {
			expect(Object.isFrozen(sources[key])).toBe(true);
			for (const profile of HANDBALL_PROFILES) {
				expect(profile.sources[key]).toMatchObject(sources[key]);
			}
		}
	});
	it("contains only the eight verified distinct season-scoped classes", () => {
		expect(HANDBALL_PROFILES.map(({ id }) => id)).toEqual([
			"handball.hf-syd-u11-2026-27.v1",
			"handball.hf-syd-u12-2026-27.v1",
			"handball.hf-syd-u13-2026-27.v1",
			"handball.hf-syd-u14-2026-27.v1",
			"handball.hf-syd-u15-2026-27.v1",
			"handball.hf-syd-u16-2026-27.v1",
			"handball.hf-syd-u17-2026-27.v1",
			"handball.hf-syd-u19-2026-27.v1",
		]);
		expect(getHandballProfile("handball.hf-syd-u11-2026-27.v1")).toBe(
			HF_SYD_U11_2026_27,
		);
	});
	it.each(["U12", "U13", "U14"])(
		"retains the official %s full-court season rules",
		(ageClass) => {
			const profile = getHandballProfile(
				`handball.hf-syd-${ageClass.toLowerCase()}-2026-27.v1`,
			);
			expect(profile).toMatchObject({
				applicability: {
					district: "HF Syd",
					ageClass,
					season: "2026-27",
					competition: "series-play",
					court: "full",
				},
				onCourt: 7,
				minStartingPlayers: 5,
				maxRoster: 16,
				goalkeepers: 1,
				periods: 2,
				periodSeconds: 1500,
				educationTimeoutDueSeconds: [750, 2250],
				educationTimeout: "referee-led-prompt-only",
				educationTimeoutPlayersLeaveCourt: false,
				publicResults: true,
				substitutions: "own-possession",
				clockMode: "official-observation",
				participationRecommendation: "position-development",
				sources: {
					tbbu: {
						sections: {
							participationRecommendation: "SHF youth policy p. 4, 2:9",
						},
					},
				},
			});
			expect(profile).not.toHaveProperty("minimumPlayingTimeFraction");
		},
	);
	it("keeps catalogue data immutable including source metadata and schedules", () => {
		function expectFrozen(value: unknown): void {
			if (value !== null && typeof value === "object") {
				expect(Object.isFrozen(value)).toBe(true);
				for (const child of Object.values(value)) expectFrozen(child);
			}
		}
		expectFrozen(HANDBALL_PROFILES);
	});
	it.each([
		undefined,
		null,
		{},
		"__proto__",
		"",
		"handball.hf-syd-u18-2026-27.v1",
		"handball.hf-syd-u20-2026-27.v1",
		"handball.hf-syd-u12-2025-26.v1",
		"HANDBALL.HF-SYD-U12-2026-27.V1",
	])("rejects unknown runtime profile %j", (id) => {
		expect(() => getHandballProfile(id)).toThrow("Unknown handball profile");
	});
});

it.each([
	["15", "position-development"],
	["16", "individual-development"],
] as const)(
	"U%s uses verified older competition rules",
	(age, recommendation) => {
		const profile = getHandballProfile(`handball.hf-syd-u${age}-2026-27.v1`);
		expect(profile).toMatchObject({
			applicability: {
				ageClass: `U${age}`,
				district: "HF Syd",
				season: "2026-27",
				court: "full",
				competition: "series-play",
			},
			onCourt: 7,
			minStartingPlayers: 5,
			maxRoster: 16,
			periods: 2,
			periodSeconds: 1500,
			educationTimeoutDueSeconds: [],
			educationTimeout: "none",
			kickoffGoalkeeper: "explicit-empty-allowed",
			teamTimeout: { perMatch: 2, perHalf: 1, seconds: 60 },
			substitutions: "exit-order",
			participationRecommendation: recommendation,
			sources: {
				tbbu: {
					sections: {
						participationRecommendation:
							age === "15"
								? "SHF youth policy p. 4 (younger youth), 2:9"
								: "SHF youth policy p. 4 (older youth), 2:9",
					},
				},
			},
			publicResults: true,
		});
	},
);

it.each([
	["17", 1],
	["19", 2],
] as const)(
	"U%s has its own verified older-youth full-court match format",
	(age, classSpanYears) => {
		const profile = getHandballProfile(`handball.hf-syd-u${age}-2026-27.v1`);
		expect(profile).toMatchObject({
			applicability: {
				ageClass: `U${age}`,
				district: "HF Syd",
				season: "2026-27",
				competition: "series-play",
				court: "full",
				classSpanYears,
			},
			onCourt: 7,
			minStartingPlayers: 5,
			maxRoster: 16,
			goalkeepers: 1,
			kickoffGoalkeeper: "explicit-empty-allowed",
			periods: 2,
			periodSeconds: 1800,
			educationTimeoutDueSeconds: [],
			educationTimeout: "none",
			educationTimeoutPlayersLeaveCourt: null,
			teamTimeout: {
				perMatch: 3,
				perHalf: 2,
				seconds: 60,
				finalMinutes: 5,
				perFinalMinutes: 1,
				opponentPossessionBetween: true,
				overtime: false,
			},
			substitutions: "exit-order",
			participationRecommendation: "individual-development",
			publicResults: true,
			sources: {
				tbbu: {
					sections: {
						teamTimeout: "2:8 b",
						participationRecommendation:
							"SHF youth policy p. 4 (older youth), 2:9",
					},
				},
				playingRules: {
					section: "2:5, 2:7–10, 4:1, 4:4, clarification 3 pp. 57–58",
				},
			},
		});
		expect(profile).not.toHaveProperty("minimumPlayingTimeFraction");
	},
);
