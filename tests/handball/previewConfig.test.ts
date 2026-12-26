import { expect, it } from "vitest";
import { handballPreviewProfile } from "../../e2e/handball/previewProfile.js";

const mount = `/match-planner/pulls/337/commits/sha-${"a".repeat(40)}/handball/`;

it("builds then serves the root in ordinary browser testing", () => {
	expect(handballPreviewProfile(undefined)).toEqual({
		command:
			"npm run build:handball && npm run preview:handball -- --port 4175 --strictPort",
		url: "http://localhost:4175/",
	});
});

it("serves the existing artifact at exactly the selected immutable preview mount", () => {
	const url = `http://localhost:4175${mount}`;
	expect(handballPreviewProfile(mount)).toEqual({
		command: `npm run preview:handball -- --port 4175 --strictPort --base ${mount}`,
		url,
	});
});

it.each([
	"",
	"/",
	mount.slice(0, -1),
	mount.replace("337", "0"),
	mount.replace("337", "0337"),
	mount.replace("a".repeat(40), "a".repeat(39)),
	mount.replace("/match-planner/", "/../"),
	mount.replace("/match-planner/", "/repo./"),
	mount.replace("/handball/", "/team/"),
	`${mount}\n`,
	`${mount};echo unsafe`,
])("rejects an explicit invalid mount %j", (value) => {
	expect(() => handballPreviewProfile(value)).toThrow(
		"Invalid handball preview mount",
	);
});
