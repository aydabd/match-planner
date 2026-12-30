import { expect, it } from "vitest";
import { basketballBrowserTarget } from "../../e2e/basketball/previewProfile.js";

const mount = `/match-planner/pulls/42/commits/sha-${"a".repeat(40)}/basketball/`;

it("normal browser tests still build and serve the root", () => {
	expect(basketballBrowserTarget(undefined)).toEqual({
		command:
			"npm run build:basketball && npm run preview:basketball -- --port 4174 --strictPort",
		url: "http://localhost:4174/",
	});
});

it("serves the existing build at the explicit preview mount", () => {
	expect(basketballBrowserTarget(mount)).toEqual({
		command: `npm run preview:basketball -- --port 4174 --strictPort --base ${mount}`,
		url: `http://localhost:4174${mount}`,
	});
});

it.each([
	"",
	"/",
	mount.replace("/42/", "/0/"),
	mount.replace("/42/", "/042/"),
	mount.replace("sha-aaa", "sha-AAA"),
	mount.replace("sha-aaa", "sha-aa"),
	mount.replace("basketball/", "unsupported/"),
	mount.replace("match-planner", "../match-planner"),
	mount.replace("match-planner", "match-planner."),
	`${mount}?unsafe`,
	`${mount}\n`,
	`${mount}; echo unsafe`,
])("rejects malformed or unsupported preview mount %j", (value) => {
	expect(() => basketballBrowserTarget(value)).toThrow(/preview mount/i);
});

it("injects the published basketball version from its owning version file", async () => {
	const { default: config } = await import("../../vite.basketball.config.js");
	const { readFileSync } = await import("node:fs");
	if (typeof config !== "object" || !("define" in config))
		throw new Error("Missing basketball build definition");
	expect(config.define?.__BASKETBALL_VERSION__).toBe(
		JSON.stringify(
			readFileSync("src/sports/basketball/version.txt", "utf8").trim(),
		),
	);
});
