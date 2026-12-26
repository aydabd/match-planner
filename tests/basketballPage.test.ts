import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("declares the standalone coach controls and restrictive browser policy", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	for (const id of [
		"roster",
		"elapsed",
		"remaining",
		"period",
		"on-court",
		"bench",
		"participation",
		"substitutions",
		"start",
		"stop",
		"resume",
		"end",
	]) {
		expect(html).toContain(`id="${id}"`);
	}
	expect(html).toContain("connect-src 'none'");
	expect(html).toContain("worker-src 'none'");
	expect(html).toContain('src="./entrypoint.ts"');
});
