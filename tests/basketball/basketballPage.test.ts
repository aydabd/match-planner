import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("declares a restrictive browser policy for the local match", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(html).toContain("default-src 'none'");
	expect(html).toContain("connect-src 'none'");
	expect(html).toContain("worker-src 'none'");
});

it("places separately labelled history tabs between report and rules and about", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(
		html.match(/role="tab"[^>]*>[^<]+/g)?.map((tab) => tab.split(">")[1]),
	).toEqual([
		"Start",
		"Match",
		"Matchrapport",
		"Statistik",
		"Data",
		"Regler och råd",
		"Om",
	]);
	expect(html).toContain('id="history-date" type="date"');
	expect(html).not.toContain('id="history-date" type="date" value=');
});

it("renders an inline native profile disclosure and a separate product-only panel", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(html).toMatch(/<details id="setup-guidance"[^>]*>/);
	expect(html).toContain(
		'id="panel-rules" role="tabpanel" aria-labelledby="tab-rules"',
	);
	expect(html).not.toContain('id="setup-about"');
});

it("exposes independently labelled tactical history and explicit reversal", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(html).toContain('id="tactical-revisions"');
	expect(html).toContain('id="tactical-reverse"');
	expect(html).toContain('id="tactical-restart"');
});

it("keeps availability confirmation in the roster card and live context on the board", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	const roster = html.match(
		/<fieldset id="roster-selection"[\s\S]*?<\/fieldset>/,
	)?.[0];
	expect(roster).toContain('id="easy-availability-confirm"');
	const board = html.slice(
		html.indexOf('id="lineup-card"'),
		html.indexOf('id="last-event"'),
	);
	expect(board).toContain('id="waiting-players"');
	expect(board).toContain('id="availability-context"');
	expect(html).not.toContain('id="easy-live-toggle"');
});
