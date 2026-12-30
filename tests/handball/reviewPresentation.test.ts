import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("places the registered review timer in a separate labeled card after the match clock", () => {
	const html = readFileSync(
		new URL("../../src/sports/handball/index.html", import.meta.url),
		"utf8",
	);
	expect(html).toMatch(
		/class="clock-panel" aria-labelledby="clock-title">[\s\S]*?id="clock-progress"[^>]*><\/progress>[\s\S]*?<\/section>\s*<section id="review-reminder" aria-labelledby="review-title">/,
	);
	expect(html).toContain(
		'role="timer" aria-label="Tid till byteskontroll (registrerad tid)"',
	);
});
