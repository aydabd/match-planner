import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canAssignZone } from "../src/core/scheduler.js";
import type { PlayerState } from "../src/core/types.js";
import { basketballSourceDocuments } from "../src/sports/basketball/policySources.js";
import { getFormat, TEAM_SIZES } from "../src/sports/football/formations.js";
import {
	POLICY,
	POLICY_OVERLAYS,
	policyFor,
	REGIONS,
	RULES,
	SOURCES,
	SUBSTITUTION_KINDS,
	sourcesByPublisher,
} from "../src/sports/football/policy.js";
import { SOURCES as FOOTBALL_SOURCES } from "../src/sports/football/policySources.js";
import { handballSourceDocuments } from "../src/sports/handball/policySources.js";
import { TEXT } from "../src/ui/text.js";

const player = (zonesPlayed: string[]): PlayerState => ({
	id: "p",
	totalSeconds: 0,
	zonesPlayed,
	loadInARow: 0,
	unavailable: false,
});

describe("policy: every rule says where it comes from", () => {
	it("uses the canonical source catalogue for rule references", () => {
		expect(SOURCES).toBe(FOOTBALL_SOURCES);
	});

	it("gives each rule text and at least one source", () => {
		for (const rule of RULES) {
			expect(TEXT.policy.rules[rule.id].title).not.toBe("");
			expect(rule.sources.length).toBeGreaterThan(0);
			for (const id of rule.sources)
				expect(SOURCES[id].url).toMatch(/^https:\/\//);
		}
	});

	it("has a quote, a check date and a version for every rule labelled as policy", () => {
		for (const rule of RULES.filter((r) => r.origin === "policy")) {
			expect(rule.citations.length).toBeGreaterThan(0);
			for (const citation of rule.citations) {
				expect(rule.sources).toContain(citation.source);
				expect(citation).toMatchObject({
					quotes: expect.arrayContaining([expect.stringMatching(/\S/)]),
					checked: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
					documentVersion: expect.stringMatching(/\S/),
				});
			}
		}
	});

	it("does not attribute a quote to a rule that is MatchPlanner's own decision", () => {
		for (const rule of RULES.filter((r) => r.origin === "decision")) {
			expect("citations" in rule).toBe(false);
		}
	});

	it("says which kinds of substitution every rule applies to", () => {
		for (const rule of RULES) {
			expect(rule.appliesTo.length).toBeGreaterThan(0);
			expect(new Set(rule.appliesTo).size).toBe(rule.appliesTo.length);
			for (const kind of rule.appliesTo)
				expect(SUBSTITUTION_KINDS).toContain(kind);
		}
	});

	it("keeps the rules that assume free swaps away from limited ones", () => {
		const freeOnly = ["equalPlaytime", "loadInARow", "restTime", "swapTiming"];
		for (const rule of RULES) {
			if (freeOnly.includes(rule.id) || rule.id === "freeSubstitutions")
				expect(rule.appliesTo).toEqual(["free"]);
			if (rule.id === "limitedSubstitutions" || rule.id === "fairOverTime")
				expect(rule.appliesTo).toEqual(["limited"]);
		}
	});

	it("explains where a rule applies in Swedish", () => {
		expect(TEXT.policy.appliesTo(["free", "limited"])).toBe(
			"Appens byteslägen: fria och begränsade byten",
		);
		expect(TEXT.policy.appliesTo(["free"])).toBe(
			"Appens bytesläge: fria byten",
		);
		expect(TEXT.policy.appliesTo(["limited"])).toBe(
			"Appens bytesläge: begränsade byten",
		);
	});

	it("quotes the limited-substitution values the code applies", () => {
		const rule = RULES.find((r) => r.id === "limitedSubstitutions");
		const passage = rule?.citations[0]?.quotes[0] ?? "";
		const { substitutesIn, occasions, reEntry } = POLICY.limitedSubstitutions;
		expect([substitutesIn, occasions, reEntry]).toEqual([5, 3, false]);
		expect(passage).toContain("högst fem ersättare");
		expect(passage).toContain("vid högst tre tillfällen");
		expect(passage).toContain("halvtidsvilan således undantagen");
		expect(passage).toContain("får inte återinträda");
		expect(POLICY.breakIsOccasion).toBe(false);
	});

	it("links the official current printable RF guidelines", () => {
		expect(
			sourcesByPublisher().flatMap((group) => group.documents),
		).toContainEqual({
			title: "Riktlinjerna, kortversion (PDF)",
			url: "https://www.rf.se/download/18.3edd02ac19acf5b95a72df32/1764581104844/Riktlinjer_barn_ung_utskrift_2025.pdf",
		});
	});

	it("identifies the SvFF competition regulations effective November 27, 2026", () => {
		expect(
			sourcesByPublisher().flatMap((group) => group.documents),
		).toContainEqual({
			title: "Tävlingsbestämmelser 2027 (PDF)",
			url: "https://www.svenskfotboll.se/4ad4c2/globalassets/svff/dokumentdokumentblock/tavling/tavlingsforeskrifter/2027/tb-2027-v1-2026-11-27.pdf",
		});
		expect(
			RULES.find((rule) => rule.id === "limitedSubstitutions")?.citations[0],
		).toMatchObject({
			source: "svffCompetitionRules",
			checked: "2026-12-26",
			documentVersion:
				"Tävlingsbestämmelser 2027, version 1 (2026-11-27), 4 kap. 5 §",
		});
	});

	it("identifies the delayed youth regulations' club-organized competition scope", () => {
		const rule = RULES.find((entry) => entry.id === "freeSubstitutions");
		expect(
			rule?.citations.find(
				(citation) => citation.source === "svffYouthCompetitionRules",
			),
		).toMatchObject({
			checked: "2026-12-26",
			documentVersion:
				"Beslutad 2018-11-20, gäller från 2019-01-01 (föreningsarrangerade tävlingar och matcher från 2020-01-01), 5 § Avbytare",
		});
	});

	it("links the three organisations", () => {
		const publishers = sourcesByPublisher().map((g) => g.publisher);
		expect(publishers).toEqual([
			expect.stringContaining("RF"),
			expect.stringContaining("SvFF"),
			expect.stringContaining("Skånebollen"),
		]);
	});
});

describe("policy: the code uses the policy values", () => {
	it("gives the team sizes the match plan from POLICY", () => {
		for (const [id, size] of Object.entries(TEAM_SIZES)) {
			const plan = POLICY.formats[id as keyof typeof POLICY.formats];
			expect(size.periods).toBe(plan.periods);
			expect(size.periodMinutes).toBe(plan.periodMinutes);
		}
	});

	it("allows no more lines per player than POLICY.maxZonesPerPlayer", () => {
		const format = getFormat("9v9:3-3-2");
		const lines = format.zones.map((z) => z.id);
		expect(POLICY.maxZonesPerPlayer).toBe(2);
		// back, mid, fwd: back+mid is allowed, a third line never is.
		expect(
			canAssignZone(player([lines[0] as string]), lines[1] as string, format),
		).toBe(true);
		expect(
			canAssignZone(player(lines.slice(0, 2)), lines[2] as string, format),
		).toBe(false);
	});

	it("keeps neighbouring lines only", () => {
		const format = getFormat("9v9:3-3-2");
		const [back, , fwd] = format.zones.map((z) => z.id) as [
			string,
			string,
			string,
		];
		expect(POLICY.zonesMustBeAdjacent).toBe(true);
		expect(canAssignZone(player([back]), fwd, format)).toBe(false);
	});
});

describe("policy: regions", () => {
	it("resolves the national region to POLICY unchanged", () => {
		expect(policyFor("national")).toEqual(POLICY);
	});

	it("has a label for every region", () => {
		for (const region of Object.keys(REGIONS)) {
			expect(REGIONS[region as keyof typeof REGIONS].label).not.toBe("");
		}
	});

	it("merges a region's overlay onto the national baseline without mutating POLICY", () => {
		// Skåne has no overlay today: its own page confirms the national match
		// formats apply from season 2026 (see the "matchFormats" rule). This
		// guards that policyFor keeps returning the national values until a
		// region genuinely publishes a different, quoted number.
		expect(POLICY_OVERLAYS.skane ?? {}).toEqual({});
		expect(policyFor("skane")).toEqual(POLICY);
	});
});

describe("policy: documentation links the authoritative sources", () => {
	it("loads each sport's policy in the native Node tooling runtime", () => {
		expect(() =>
			execFileSync(
				process.execPath,
				[
					"--input-type=module",
					"-e",
					'await Promise.all([import("./src/sports/football/policy.ts"), import("./src/sports/basketball/policy.ts"), import("./src/sports/handball/policy.ts")]);',
				],
				{ stdio: "pipe" },
			),
		).not.toThrow();
	});

	it("links sport-owned guides and policies without copying external document URLs", () => {
		const readme = readFileSync("README.md", "utf8");
		const architecture = readFileSync("docs/ARCHITECTURE.md", "utf8");
		expect(readme).toContain("(docs/ARCHITECTURE.md)");
		const guides = [
			readme,
			architecture,
			readFileSync("CONTRIBUTING.md", "utf8"),
		];
		for (const sport of ["football", "basketball", "handball"]) {
			const directory = `src/sports/${sport}`;
			expect(readme).toContain(`(${directory}/README.md)`);
			expect(architecture).toContain(`(../${directory}/ARCHITECTURE.md)`);
			const sportArchitecture = readFileSync(
				`${directory}/ARCHITECTURE.md`,
				"utf8",
			);
			expect(sportArchitecture).toContain("(policy.ts)");
			expect(sportArchitecture).toContain("(policySources.ts)");
			guides.push(
				readFileSync(`${directory}/README.md`, "utf8"),
				sportArchitecture,
			);
		}
		const documentation = guides.join("\n");
		for (const { url } of [
			...Object.values(SOURCES),
			...Object.values(basketballSourceDocuments()),
			...handballSourceDocuments(),
		])
			expect(documentation).not.toContain(url);
	});
});

describe("football: sourced playing-time context without changing app mechanics", () => {
	it("labels historical season advice separately from one-match rotation decisions", () => {
		const cards = Object.entries(TEXT.policy.rules);
		const season = cards.find(([id]) => id === "seasonPlaytimeGuidance")?.[1]
			.text;
		const formats = cards.find(([id]) => id === "formatPlaytimeGuidance")?.[1]
			.text;
		expect(season).toBeDefined();
		expect(season).toContain("till och med 12 år");
		expect(season).toContain("över en säsong");
		expect(season).toContain("inte exakt lika minuter i varje match");
		expect(season).toContain("Träningsnärvaro får inte ensam avgöra");
		expect(formats).toContain("lika speltid i 5 mot 5");
		expect(formats).toContain("minst halva matchtiden i 11 mot 11");
		expect(formats).toContain("bedöms inte i appen");
		expect(TEXT.policy.rules.equalPlaytime.text).not.toContain(
			"inte ett krav i något dokument",
		);
		expect(TEXT.policy.rules.fairOverTime.text).not.toContain(
			"inte ett krav i något dokument",
		);
		expect(POLICY.minimumPlaytime).toEqual({ numerator: 2, denominator: 3 });
	});
	it("distinguishes Skåne 2026 avbytare from the national limited substitution preset", () => {
		const text = Object.entries(TEXT.policy.rules).find(
			([id]) => id === "skaneFreeSubstitutions2026",
		)?.[1].text;
		expect(text).toBeDefined();
		expect(text).toContain("2026");
		expect(text).toContain("Fem avbytare");
		expect(text).toContain("inte markeras på spelarförteckningen");
		expect(text).toContain("2027 är inte bekräftat");
		expect(POLICY.limitedSubstitutions).toEqual({
			substitutesIn: 5,
			occasions: 3,
			reEntry: false,
		});
	});
});
