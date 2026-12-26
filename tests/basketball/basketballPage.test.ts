import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("declares a restrictive browser policy for the local match", () => {
	const html = readFileSync("src/sports/basketball/index.html", "utf8");
	expect(html).toContain("default-src 'none'");
	expect(html).toContain("connect-src 'none'");
	expect(html).toContain("worker-src 'none'");
});
