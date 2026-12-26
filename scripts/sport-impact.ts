import { FOOTBALL_BUILD_INPUTS } from "../src/sports/football/pages.ts";

type Impact =
	| { affected: false; reason: "unaffected" }
	| { affected: true; reason: "owned-path" | "shared-or-unknown-path" };

export type SportImpact = {
	football: Impact;
	basketball: Impact;
	handball: Impact;
};

// This composition boundary explicitly registers independently owned paths.
// Legacy page and source ownership remains in place until extracted.
const footballDirectories = [
	"src/sports/football/",
	"src/core/",
	"src/ui/",
	"src/application/",
	"src/adapters/",
	"src/composition/",
	"public/",
	"e2e/specs/",
	"e2e/pages/",
	"e2e/support/",
];
const footballFiles = new Set([
	...Object.values(FOOTBALL_BUILD_INPUTS),
	"e2e/fixtures.ts",
	"e2e/README.md",
	"vite.football.config.ts",
	"playwright.football.config.ts",
	"tsconfig.football.json",
	"scripts/check-policy.ts",
	"scripts/football-build.ts",
	"scripts/football-policy-inventory.ts",
	"scripts/tests/football-build.test.ts",
	"scripts/tests/football-policy-inventory.test.ts",
	"tests/footballBuildConfig.test.ts",
	"tests/footballPages.test.ts",
	"tests/footballPolicySources.test.ts",
	"tests/footballReportSelection.test.ts",
	".github/workflows/football-e2e-device.yml",
]);
const basketballDirectories = ["src/sports/basketball/", "e2e/basketball/"];
const basketballFiles = new Set([
	"vite.basketball.config.ts",
	"playwright.basketball.config.ts",
	"tsconfig.basketball.json",
	"scripts/basketball-policy-inventory.ts",
	"scripts/tests/basketball-policy-inventory.test.ts",
	"tests/basketballClockController.test.ts",
	"tests/basketballMatchSession.test.ts",
	"tests/basketballPage.test.ts",
	"tests/basketballPolicy.test.ts",
	"tests/basketballProfiles.test.ts",
	"tests/basketballView.test.ts",
	".github/workflows/basketball-ci.yml",
]);
const handballDirectories = ["src/sports/handball/", "e2e/handball/"];
const handballFiles = new Set([
	"vite.handball.config.ts",
	"playwright.handball.config.ts",
	"tsconfig.handball.json",
	"scripts/handball-policy-inventory.ts",
	"scripts/tests/handball-policy-inventory.test.ts",
	"tests/handballMatchSession.test.ts",
	"tests/handballPolicy.test.ts",
	"tests/handballView.test.ts",
	".github/workflows/handball-ci.yml",
]);

function owns(path: string, directories: string[], files: ReadonlySet<string>) {
	return (
		files.has(path) ||
		directories.some((directory) => path.startsWith(directory))
	);
}

/** Classify a successful exact diff, not filenames supplied by an artifact. */
export function sportImpact(paths: ReadonlySet<string>): SportImpact {
	let football = false;
	let basketball = false;
	let handball = false;
	let shared = false;
	for (const path of paths) {
		if (
			path.includes("\0") ||
			path
				.split("/")
				.some((part) => part === "" || part === "." || part === "..")
		)
			throw new Error("Invalid changed path");
		const footballPath = owns(path, footballDirectories, footballFiles);
		const basketballPath = owns(path, basketballDirectories, basketballFiles);
		const handballPath = owns(path, handballDirectories, handballFiles);
		if (
			(footballPath && (basketballPath || handballPath)) ||
			(basketballPath && handballPath)
		)
			throw new Error("Conflicting changed path ownership");
		football ||= footballPath;
		basketball ||= basketballPath;
		handball ||= handballPath;
		shared ||= !footballPath && !basketballPath && !handballPath;
	}

	function impact(owned: boolean): Impact {
		if (shared) return { affected: true, reason: "shared-or-unknown-path" };
		if (owned) return { affected: true, reason: "owned-path" };
		return { affected: false, reason: "unaffected" };
	}

	return {
		football: impact(football),
		basketball: impact(basketball),
		handball: impact(handball),
	};
}
