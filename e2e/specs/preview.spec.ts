import {
	type DrivePayload,
	payloadFileName,
} from "../../src/core/drivePayload.js";
import {
	encryptJson,
	securePackageToJson,
} from "../../src/core/securePackage.js";
import { makeMatchFile } from "../../tests/support/matchFiles.js";
import { expect, test } from "../fixtures.js";

test.skip(
	process.env.VITE_MATCHPLANNER_PREVIEW !== "1",
	"Requires a preview build and its commit-specific base path",
);

test("preview keeps the release storage, other previews and offline data untouched", async ({
	page,
	setup,
	data,
}) => {
	await setup.open();
	await page.evaluate(() => {
		localStorage.setItem("matchplanner:teams:v1", "release sentinel");
		sessionStorage.setItem(
			"preview:/other/:matchplanner:teams:v1",
			"other preview",
		);
	});
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await setup.addPlayers(["Demo 1"]);
	await page.reload();
	await expect(
		page.getByRole("textbox", { name: "Namn, spelare 1" }),
	).toHaveValue("Demo 1");

	await page.getByText("Om appen och sparad data", { exact: true }).click();
	await expect(page.locator("body")).not.toContainText(/Drive|offlinekopia/, {
		useInnerText: true,
	});
	await expect(
		page.getByRole("link", { name: "Hämta in och spara data", exact: true }),
	).toBeVisible();
	await page.goto("statistics/");
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Hämta in och spara data", exact: true }),
	).toBeVisible();
	await page.goto("about/");
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(page.locator("body")).not.toContainText(
		"Sidan fungerar utan nät.",
		{ useInnerText: true },
	);

	await data.goto();
	await expect(page.getByText(/^Förhandsvisning/)).toBeVisible();
	await expect(data.driveConnectButton).toBeHidden();
	await expect(page.locator("body")).not.toContainText("Drive", {
		useInnerText: true,
	});
	const payload: DrivePayload = {
		schemaVersion: 1,
		kind: "match",
		teamId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
		match: makeMatchFile({
			matchId: "demo-preview-match",
			names: Array.from({ length: 9 }, (_, i) => `Demo ${i + 1}`),
		}),
	};
	const password = "fiktiv-testkod";
	await data.chooseFiles([
		{
			name: await payloadFileName(payload),
			contents: securePackageToJson(await encryptJson(password, payload)),
		},
	]);
	await expect(data.importPasswordField).toBeVisible();
	await data.unlock(password);
	await expect(data.importApplyButton).toBeEnabled();
	await data.importApplyButton.click();
	await expect(data.importPlacement).toBeVisible();
	await expect(data.importPlacement).not.toContainText("Drive", {
		useInnerText: true,
	});
	await data
		.placementButton(data.importPlacement, "Slå ihop med det här laget")
		.click();
	await expect(data.importPlacement).not.toContainText("Drive", {
		useInnerText: true,
	});
	await data.placementButton(data.importPlacement, "Slå ihop").click();
	await expect(data.messages).toHaveText(["1 ny match lästes in."]);
	await expect(data.count).toHaveText("1 match över 1 månad.");
	await expect(data.importDriveHint).toBeHidden();
	const storage = await page.evaluate(async () => ({
		release: localStorage.getItem("matchplanner:teams:v1"),
		other: sessionStorage.getItem("preview:/other/:matchplanner:teams:v1"),
		previewKeys: Object.keys(sessionStorage).filter((key) =>
			key.startsWith(`preview:${location.pathname.replace(/data\/$/, "")}:`),
		),
		workers: await navigator.serviceWorker.getRegistrations(),
	}));
	expect(storage.release).toBe("release sentinel");
	expect(storage.other).toBe("other preview");
	expect(storage.previewKeys.length).toBeGreaterThan(0);
	expect(storage.workers).toHaveLength(0);
});
