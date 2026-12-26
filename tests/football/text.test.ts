import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SchedulingProblem } from "../../src/core/scheduler.js";
import type { SquadFileProblem } from "../../src/core/storage.js";
import type { FormationProblem } from "../../src/sports/football/formations.js";
import { TEXT } from "../../src/ui/text.js";

describe("match import placement in Swedish", () => {
	it("describes only the available storage mode", () => {
		expect(TEXT.placement.mergeHint(true)).toBe(
			"Datan slås ihop med det här laget, som får lagid från filerna.",
		);
		expect(TEXT.placement.mergeHint(false)).toBe(
			"Datan slås ihop med det här laget, som får samma lagid så att senare säkerhetskopior hamnar i samma Drive-mapp.",
		);
	});
});

describe("formation problems in Swedish", () => {
	it.each<[FormationProblem, string]>([
		[
			{ code: "notNumbers" },
			"Skriv formationen som siffror med bindestreck, till exempel 2-3-1.",
		],
		[{ code: "lineCount", min: 2, max: 5 }, "En formation har 2 till 5 led."],
		[{ code: "emptyLine" }, "Varje led behöver minst en spelare."],
		[
			{ code: "playerCount", size: "7v7", got: 7, need: 6 },
			"Formationen har 7 utespelare, men 7v7 behöver 6.",
		],
	])("%o", (problem, text) => {
		expect(TEXT.formation.problem(problem)).toBe(text);
	});
});

describe("squad file problems in Swedish", () => {
	it.each<[SquadFileProblem, string]>([
		[
			{ code: "unknownFormat" },
			"Filen har en lagstorlek eller formation som appen inte känner igen.",
		],
		[{ code: "emptySquad" }, "Filen innehåller inga spelare."],
		[{ code: "tooManyPlayers", max: 30 }, "Filen har fler än 30 spelare."],
		[
			{ code: "invalidPlayer", position: 3 },
			"Spelare 3 i filen saknar namn eller id.",
		],
		[{ code: "duplicateId" }, "Filen har samma spelare två gånger."],
		[
			{ code: "rotation" },
			"Filen har ett ogiltigt antal minuter mellan byten.",
		],
		[
			{ code: "periods" },
			"Filen har ett ogiltigt antal perioder eller en ogiltig periodlängd.",
		],
		[
			{ code: "matchDetails" },
			"Filen har ogiltiga matchuppgifter (motståndare, plats, datum eller avsparkstid).",
		],
		[
			{ code: "startingKeeper" },
			"Filen anger en startande målvakt som inte är markerad som målvakt i truppen.",
		],
		[
			{ code: "audit" },
			"Filen har ogiltiga uppgifter om vem som sparade den och när.",
		],
		[
			{ code: "region" },
			"Filen anger ett distrikt som appen inte känner igen.",
		],
		[{ code: "notObject" }, TEXT.squadFile.unreadable],
		[{ code: "schemaVersion" }, TEXT.squadFile.unreadable],
		[{ code: "playersNotList" }, TEXT.squadFile.unreadable],
	])("%o", (problem, text) => {
		expect(TEXT.squadFile.problem(problem)).toBe(text);
	});
});

describe("scheduling problems in Swedish", () => {
	it.each<[SchedulingProblem, string]>([
		[
			{ code: "tooFewPlayers", available: 5, need: 6 },
			"För få tillgängliga spelare (5). Laget behöver minst 6.",
		],
		[
			{ code: "cannotFillLineup" },
			"Kan inte ställa upp laget rättvist just nu - för få spelare kan spela de platser som är kvar utan att byta mellan icke-angränsande zoner. Justera truppen eller gör ett manuellt byte.",
		],
		[{ code: "unknownPlayer" }, TEXT.match.cannotPlanNextSwap],
		[{ code: "unknownZone" }, TEXT.match.cannotPlanNextSwap],
	])("%o", (problem, text) => {
		expect(TEXT.match.schedulingProblem(problem)).toBe(text);
	});
});

describe("zone names in Swedish", () => {
	it.each([
		["back", "Back"],
		["dmid", "Defensivt mittfält"],
		["mid", "Mittfält"],
		["amid", "Offensivt mittfält"],
		["fwd", "Anfall"],
	])("%s is %s", (id, name) => {
		expect(TEXT.match.zoneName(id)).toBe(name);
	});
});

describe("text lives in the UI", () => {
	it("core modules contain no Swedish user-facing text", () => {
		const offenders = readdirSync(join("src", "core"))
			// policy.ts holds document titles and verbatim quotes: source data,
			// not app text. The app's explanations of them are in TEXT.policy.
			.filter((file) => file.endsWith(".ts") && file !== "policy.ts")
			.flatMap((file) =>
				readFileSync(join("src", "core", file), "utf8")
					.split("\n")
					.filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
					.filter((line) => /["'`][^"'`]*[åäöÅÄÖ][^"'`]*["'`]/.test(line))
					.map((line) => `${file}: ${line.trim()}`),
			);
		expect(offenders).toEqual([]);
	});
});

describe("substitution rules in Swedish", () => {
	const period = { kind: "recentMatches", count: 8 } as const;

	it("names the presets and sums up the rules", () => {
		expect(TEXT.rules.preset("ersattare")).toBe(
			"Ersättare (5 inbytta, 3 tillfällen)",
		);
		expect(TEXT.rules.summary({ kind: "free" })).toBe("Fria byten.");
		expect(
			TEXT.rules.summary({
				kind: "limited",
				substitutesIn: 5,
				occasions: 1,
				reEntry: true,
			}),
		).toBe(
			"Högst 5 inbytta, högst 1 tillfälle under spel. En utbytt spelare får komma in igen.",
		);
	});

	it("says why a player sits out over the coach's period", () => {
		expect(TEXT.rules.reason(2040, period)).toBe(
			"+34 min över snittet de senaste 8 matcherna",
		);
		expect(TEXT.rules.reason(-300, { kind: "season", year: 2026 })).toBe(
			"-5 min under snittet säsongen 2026",
		);
		expect(
			TEXT.rules.reason(10, {
				kind: "range",
				from: "2026-04-01",
				to: "2026-06-30",
			}),
		).toBe("lika mycket som snittet 2026-04-01 till 2026-06-30");
		expect(TEXT.rules.period({ kind: "recentMatches", count: 1 })).toBe(
			"den senaste matchen",
		);
	});

	it("says when an occasion is", () => {
		expect(TEXT.rules.occasionWhen(1200, true, 1200)).toBe(
			"I pausen efter period 1",
		);
		expect(TEXT.rules.occasionWhen(2280, false, 1500)).toBe(
			"38:00 (period 2, 13:00)",
		);
	});

	it("warns when the limits are used up", () => {
		expect(TEXT.rules.warning({ code: "noSubstitutesLeft" })).toBe(
			"Inga byten kvar.",
		);
		expect(TEXT.rules.warning({ code: "shortHanded", onPitch: 10 })).toBe(
			"Laget spelar med 10.",
		);
	});
});
