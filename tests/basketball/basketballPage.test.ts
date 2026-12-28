import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("declares a restrictive browser policy for the local match", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(html).toContain("default-src 'none'");
	expect(html).toContain("connect-src 'none'");
	expect(html).toContain("worker-src 'none'");
});

it("places separately labelled history tabs between report and about", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(
		html.match(/role="tab"[^>]*>[^<]+/g)?.map((tab) => tab.split(">")[1]),
	).toEqual(["Start", "Match", "Matchrapport", "Statistik", "Data", "Om"]);
	expect(html).toContain('id="history-date" type="date"');
	expect(html).not.toContain('id="history-date" type="date" value=');
});
