/** Football owns the legacy root and all existing deep links.
 * Build input and service-worker precache must use this same route inventory. */
const FOOTBALL_PAGE_DIRS = [
	"",
	"match/",
	"report/",
	"statistics/",
	"statistics/sasongsrapport/",
	"statistics/anteckningar/",
	"about/",
	"data/",
] as const;

export const FOOTBALL_BUILD_INPUTS = Object.fromEntries(
	FOOTBALL_PAGE_DIRS.map((dir) => [
		dir === "" ? "main" : dir.replace(/\/$/, ""),
		`${dir}index.html`,
	]),
);

export const FOOTBALL_PRECACHE_PATHS = [
	...FOOTBALL_PAGE_DIRS.flatMap((dir) => [
		dir === "" ? "." : dir,
		`${dir}index.html`,
	]),
	"manifest.webmanifest",
];
