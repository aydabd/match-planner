import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("places the registered review timer immediately after the match progress", () => {
	const html = readFileSync(
		new URL("../../src/sports/handball/index.html", import.meta.url),
		"utf8",
	);
	expect(html).toMatch(
		/id="clock-progress"[^>]*><\/progress>\s*<section id="review-reminder"/,
	);
	expect(html).toContain(
		'role="timer" aria-label="Tid till byteskontroll (registrerad tid)"',
	);
});
