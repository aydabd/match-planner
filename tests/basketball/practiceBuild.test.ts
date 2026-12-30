import { expect, it } from "vitest";
import { previewPracticeMount } from "../../vite.basketball.config.js";

it("only compiles practice for an exact trusted preview mount", () => {
	const mount = `/match-planner/pulls/42/commits/sha-${"a".repeat(40)}/basketball/`;
	expect(previewPracticeMount(mount)).toBe(mount);
	for (const invalid of [
		undefined,
		"/",
		"/match-planner/basketball/",
		`${mount}?practice=1`,
		mount.replace("/42/", "/042/"),
		mount.replace("/42/", "/9007199254740992/"),
		`${mount}\n`,
	])
		expect(previewPracticeMount(invalid)).toBe("");
});
