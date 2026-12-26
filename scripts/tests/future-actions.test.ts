import assert from "node:assert/strict";
import { test } from "node:test";
import { actionPins, forecastAction } from "../future-actions.ts";

const sha = "a".repeat(40),
	next = "b".repeat(40),
	tagObject = "c".repeat(40);
const pin = { tag: "v1.2.3", sha };
const prefix = "https://api.github.com/repos/actions/example/";
const fetch = async (url: string): Promise<unknown> => {
	const data: Record<string, unknown> = {
		"git/ref/tags/v1.2.3": { object: { type: "commit", sha } },
		"git/ref/tags/v2.0.0-beta.2": { object: { type: "tag", sha: tagObject } },
		[`git/tags/${tagObject}`]: { object: { type: "commit", sha: next } },
		"releases?per_page=100&page=1": [
			{ tag_name: "v2.0.0-beta.2", draft: false, prerelease: true },
			{ tag_name: "v1.2.3", draft: false, prerelease: false },
			{ tag_name: "v99.0.0", draft: true, prerelease: false },
			{ tag_name: "v2", draft: false, prerelease: false },
		],
	};
	assert.ok(url.startsWith(prefix), url);
	const key = url.slice(prefix.length);
	assert.ok(Object.hasOwn(data, key), key);
	return data[key];
};
test("canonical pins deduplicated and conflicts rejected", () => {
	assert.deepEqual(
		[
			...actionPins([
				`- uses: actions/example@${sha} # v1.2.3\n    uses: ./.github/workflows/football-e2e-device.yml`,
				`- uses: actions/example@${sha} # v1.2.3`,
			]),
		],
		[["actions/example", pin]],
	);
	for (const line of [
		`uses: actions/example@${sha}`,
		`uses: actions/example@v1`,
		`uses: actions/../example@${sha} # v1.2.3`,
		`uses: actions/example@${sha} # v2.0.0-rc.1`,
		`uses: actions/example@${next} # v1.2.3`,
	]) {
		assert.throws(() =>
			actionPins([`uses: actions/example@${sha} # v1.2.3`, line]),
		);
	}
});
test("official published candidate, peeled annotated tag; draft excluded", async () => {
	const result = await forecastAction("actions/example", pin, fetch);
	assert.equal(result.candidate, "v2.0.0-beta.2");
	assert.equal(result.commit, next);
	assert.equal(result.currentCommit, sha);
	assert.equal(result.status, "forecast-only");
});
test("moved baseline pins, malformed release and unsafe repository fail closed", async () => {
	await assert.rejects(
		forecastAction("actions/example", { ...pin, sha: next }, fetch),
	);
	await assert.rejects(forecastAction("../example", pin, fetch));
	await assert.rejects(
		forecastAction("actions/example", pin, async (url) =>
			url.includes("releases?")
				? [{ tag_name: "v2.0.0-beta.2", draft: false, prerelease: false }]
				: fetch(url),
		),
	);
});
