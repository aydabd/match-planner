// Build metadata has no dependency on sport-domain composition.
export const FOOTBALL_BUILD_METADATA = {
	sport: "football",
	versionFile: "package.json",
	versionFormat: "json",
	outputDir: "dist",
	defaultBasePath: "/",
} as const;

function relativeSiteMetadata(sport: "basketball" | "handball") {
	const sourceDir = `src/sports/${sport}`;
	return {
		sport,
		sourceDir,
		versionFile: `${sourceDir}/version.txt`,
		versionFormat: "text",
		outputDir: `dist-${sport}`,
	} as const;
}

export const BASKETBALL_BUILD_METADATA = relativeSiteMetadata("basketball");
export const HANDBALL_BUILD_METADATA = relativeSiteMetadata("handball");

export function selectSportBuildMetadata(requested: string | undefined) {
	switch (requested) {
		case "football":
			return FOOTBALL_BUILD_METADATA;
		case "basketball":
			return BASKETBALL_BUILD_METADATA;
		case "handball":
			return HANDBALL_BUILD_METADATA;
		default:
			throw new Error("Unsupported sport build");
	}
}

export function productionMount(
	sport: ReturnType<typeof selectSportBuildMetadata>["sport"],
): string {
	switch (sport) {
		case "football":
			return "/match-planner/";
		case "basketball":
			return "/match-planner/basketball/";
		case "handball":
			return "/match-planner/handball/";
	}
}
