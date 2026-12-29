import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import handballConfig, {
	previewPracticeMount,
} from "../../vite.handball.config.js";

it("only compiles practice for an exact trusted preview mount", () => {
	const mount = `/match-planner/pulls/42/commits/sha-${"a".repeat(40)}/handball/`;
	expect(previewPracticeMount(mount)).toBe(mount);
	for (const invalid of [
		undefined,
		"/",
		"/match-planner/handball/",
		`${mount}?practice=1`,
		mount.replace("/42/", "/042/"),
		mount.replace("/42/", "/9007199254740992/"),
		`${mount}\n`,
	])
		expect(previewPracticeMount(invalid)).toBe("");
});

it("embeds the owning sport version at build time", () => {
	expect(handballConfig.define?.__HANDBALL_VERSION__).toBe(
		JSON.stringify(
			readFileSync(
				new URL("../../src/sports/handball/version.txt", import.meta.url),
				"utf8",
			).trim(),
		),
	);
});
