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
