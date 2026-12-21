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

	await data.goto();
	await expect(data.driveConnectButton).toBeHidden();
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
