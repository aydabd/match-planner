import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("has separate rules and product tabs and an inline native Start disclosure", () => {
	const html = readFileSync(
		new URL("../../src/sports/handball/index.html", import.meta.url),
		"utf8",
	);
	expect(html).toMatch(
		/id="data-tab"[^\n]*Match<wbr>arkiv<\/button>\s*<button id="rules-tab"[^\n]*Regler och riktlinjer<\/button>\s*<button id="about-tab"/,
	);
	expect(html).toContain('<details id="profile-guidance"');
	expect(html).toContain('id="rules-panel"');
});
