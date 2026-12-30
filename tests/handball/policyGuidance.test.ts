import { describe, expect, it } from "vitest";
import { handballPolicyGuidance } from "../../src/sports/handball/policyGuidance.js";

const u11 = "handball.hf-syd-u11-2026-27.v1";
const u15 = "handball.hf-syd-u15-2026-27.v1";
const u16 = "handball.hf-syd-u16-2026-27.v1";

describe("read-only handball policy guidance", () => {
	it("offers scoped general guidance without implying a profile", () => {
		const view = handballPolicyGuidance(undefined, undefined);
		expect(view.profiles).toEqual([]);
		expect(view.general).toHaveLength(5);
		expect(view.purpose).toContain("lagets ålder");
		expect(view.measurement.join(" ")).toContain("Ofullständig tid");
		expect(
			view.general.map(({ source, scope, kind }) => [source.id, scope, kind]),
		).toEqual([
			[
				"handball.shf.youth-policy",
				"Svensk barn- och ungdomshandboll",
				"recommendation",
			],
			["handball.shf.mini-background", "Minihandboll för barn", "background"],
			[
				"handball.dk.coach-guidance",
				"Dansk vägledning för barn och unga",
				"recommendation",
			],
			[
				"handball.no.child-guidance",
				"Norsk barnhandboll, 6–12 år",
				"recommendation",
			],
			[
				"handball.bentzen.retention.2021",
				"Norska handbollsspelare i övergången till gymnasiet (15–16 år)",
				"research",
			],
		]);
		expect(view.general[0]?.editionLabel).toBe(
			"Utgåva ej angiven · Publicerad 2022-11-23",
		);
		expect(view.general[4]?.editionLabel).toBe("Utgåva ej angiven");
		for (const item of view.general) {
			expect(item.source.url).toMatch(/^https:\/\//);
			expect(item.limitations).not.toBe("");
		}
	});
	it("distinguishes candidate and confirmed profile versions without borrowing rule facts", () => {
		const view = handballPolicyGuidance(u15, u11);
		expect(
			view.profiles.map(({ profile, status }) => [profile.id, status]),
		).toEqual([
			[u15, "Vald matchprofil (ej bekräftad)"],
			[u11, "Bekräftad matchprofil"],
		]);
		expect(view.profiles[0]?.sources.map(({ id }) => id)).toEqual([
			"hf-syd-series-2026-27",
			"shf-tbbu-2026-27",
			"shf-playing-rules-2025-dec",
		]);
		for (const profile of view.profiles) {
			const known = profile.sources.map(({ id }) => id);
			for (const entry of [...profile.rules, profile.recommendation]) {
				expect(entry.sourceIds.length).toBeGreaterThan(0);
				expect(entry.sourceIds.every((id) => known.includes(id))).toBe(true);
			}
		}

		expect(view.profiles[0]?.rules.map(({ text }) => text).join(" ")).toContain(
			"Byte kräver inte eget bollinnehav",
		);
		expect(view.profiles[1]?.rules.map(({ text }) => text).join(" ")).toContain(
			"Byt vid eget bollinnehav",
		);
		expect(view.profiles[0]?.recommendation.text).toContain(
			"minst två i både anfall och försvar",
		);
		expect(
			handballPolicyGuidance(u16, u16).profiles[0]?.recommendation.text,
		).toContain("individuella utvecklingsmål");
	});
	it("rejects malformed, unsupported and stale identities instead of falling back", () => {
		for (const id of [
			null,
			"",
			"bad",
			"handball.hf-syd-u16-2026-27.v2",
			{ id: u16 },
		]) {
			expect(() => handballPolicyGuidance(id, undefined)).toThrow(
				"Unknown handball profile",
			);
			expect(() => handballPolicyGuidance(undefined, id)).toThrow(
				"Unknown handball profile",
			);
		}
	});
});

it.each(["17", "19"] as const)(
	"shows U%s timeout constraints as scoped references, not observations",
	(age) => {
		const id = `handball.hf-syd-u${age}-2026-27.v1`;
		const view = handballPolicyGuidance(id, u16);
		const proposed = view.profiles[0];
		const confirmed = view.profiles[1];
		if (!proposed || !confirmed) throw new Error("Missing profiles");
		const rules = proposed.rules.map(({ text }) => text).join(" ");
		expect(proposed.title).toContain(`HF Syd U${age}`);
		expect(proposed.title.includes("tvåårig klass")).toBe(age === "19");
		expect(rules).toContain("2 × 30 minuter");
		expect(rules).toContain(
			"högst 3 per lag och match, 2 per halvlek, 1 minut vid eget bollinnehav",
		);
		expect(rules).toContain("högst 1 under de sista 5 minuterna");
		expect(rules).toContain(
			"motståndarlaget måste ha haft bollen mellan två lagtimeouter",
		);
		expect(rules).toContain("Ingen lagtimeout i förlängning");
		expect(rules).toContain("Lagtimeout mäts inte i appen");
		expect(rules).toContain("Ingen utbildningstimeout");
		expect(proposed.recommendation.text).toContain(
			"individuella utvecklingsmål",
		);
		expect(confirmed.rules.map(({ text }) => text).join(" ")).toContain(
			"högst 2 per lag och match, 1 per halvlek",
		);
		expect(handballPolicyGuidance(undefined, undefined).profiles).toEqual([]);
	},
);

it("keeps timeout sources precise for child and older profiles", () => {
	const child = handballPolicyGuidance(u11, u11).profiles[0];
	const older = handballPolicyGuidance(u16, u16).profiles[0];
	expect(
		child?.rules.find(({ text }) => text.startsWith("Utbildningstimeout"))
			?.sourceIds,
	).toEqual(["hf-syd-series-2026-27", "shf-tbbu-2026-27"]);
	expect(
		older?.rules.find(({ text }) => text.startsWith("Ingen utbildningstimeout"))
			?.sourceIds,
	).toEqual([
		"hf-syd-series-2026-27",
		"shf-tbbu-2026-27",
		"shf-playing-rules-2025-dec",
	]);
});

it.each(["15", "16", "17", "19"] as const)(
	"separates U%s empty-goal play from unassessed youth kickoff applicability",
	(age) => {
		const id = `handball.hf-syd-u${age}-2026-27.v1`;
		const view = handballPolicyGuidance(id, id).profiles[0];
		const guidance = view?.rules.find(({ text }) => text.includes("tomt mål"));
		expect(guidance?.text).toContain("under spel");
		expect(guidance?.text).toContain("matchstart utan målvakt är ej bedömd");
		expect(guidance?.text).toContain("domaren");
		expect(guidance?.text).toContain("tävlingens bestämmelser");
		expect(guidance?.sourceIds).toEqual([
			"shf-playing-rules-2025-dec",
			"shf-tbbu-2026-27",
		]);
	},
);

it("distinguishes HF Syd child hall and registration rules from national publication rules", () => {
	const u12 = "handball.hf-syd-u12-2026-27.v1";
	const child = handballPolicyGuidance(u11, u11).profiles[0];
	const youth = handballPolicyGuidance(u12, u12).profiles[0];
	const results = child?.rules.find(({ text }) => text.includes("Resultat"));
	expect(results?.text).toContain("registreras inte");
	expect(results?.text).toContain("visas inte i hallen");
	expect(results?.text).toContain("webbplatser eller i skrivna dokument");
	expect(results?.sourceIds).toEqual(["shf-tbbu-2026-27", "hf-syd-results"]);
	expect(
		child?.sources.find(({ id }) => id === "hf-syd-results"),
	).toMatchObject({
		url: "https://svenskhandboll.se/hf-syd/tavling/bestammelser/matchprotokoll-och-resultatrapportering-spelad-match",
		section: "Barn U10-U11",
	});
	expect(youth?.sources.some(({ id }) => id === "hf-syd-results")).toBe(false);
	expect(
		youth?.rules.find(({ text }) => text.includes("Resultat"))?.text,
	).toContain("appen publicerar inga resultat");
});

it("presents the duration of a referee-led education timeout as guidance only", () => {
	const child = handballPolicyGuidance(u11, u11).profiles[0];
	expect(
		child?.rules.find(({ text }) => text.startsWith("Utbildningstimeout"))
			?.text,
	).toContain("1–2 minuter");
});
