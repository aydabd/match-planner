import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const html = readFileSync(
	new URL("../../src/sports/handball/index.html", import.meta.url),
	"utf8",
);

it("places the registered review timer in a separate labeled card after the match clock", () => {
	expect(html).toMatch(
		/class="clock-panel" aria-labelledby="clock-title">[\s\S]*?id="clock-progress"[^>]*><\/progress>[\s\S]*?<\/section>\s*<section id="review-reminder" aria-labelledby="review-title">/,
	);
	expect(html).toContain(
		'role="timer" aria-label="Tid till byteskontroll (registrerad tid)"',
	);
});

it("places a historical recorded change ahead of the court, separate from a fresh announcement", () => {
	expect(html).toMatch(
		/<div id="last-event" class="notice" hidden>[\s\S]*?<dl id="last-event-pair" class="swap-pair" aria-label="Registrerat byte" hidden>[\s\S]*?<p id="last-event-announcement" role="status" class="visually-hidden"><\/p>[\s\S]*?<div id="court-surface">/,
	);
});
