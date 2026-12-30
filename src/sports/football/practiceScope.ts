import { resolveRecoveryScope } from "../../shared/recoveryScope.ts";

const ORIGIN = "https://aydabd.github.io";
export const PRACTICE_PAGE_DIRS = {
	start: "",
	match: "match/",
	report: "report/",
	statistics: "statistics/",
	seasonReport: "statistics/sasongsrapport/",
	about: "about/",
} as const;
export type PracticePage = keyof typeof PRACTICE_PAGE_DIRS;
export const PRACTICE_PAGES = Object.keys(PRACTICE_PAGE_DIRS) as PracticePage[];
export function practicePageForDirectory(
	path: string,
): PracticePage | undefined {
	return PRACTICE_PAGES.find((page) => PRACTICE_PAGE_DIRS[page] === path);
}

export function practiceMount(base: string): boolean {
	return (
		resolveRecoveryScope({
			origin: ORIGIN,
			pathname: base,
			productionOrigin: ORIGIN,
			mount: "/match-planner",
			sport: "football",
		}).kind === "preview"
	);
}

export function practicePreviewOrigin(origin: string): boolean {
	return origin === ORIGIN || origin === "http://localhost:4173";
}

export function practicePage(
	base: string,
	origin: string,
	path: string,
): PracticePage | null {
	if (!practiceMount(base) || !practicePreviewOrigin(origin)) return null;
	return (
		PRACTICE_PAGES.find(
			(page) =>
				path === `${base}practice/${page}/` ||
				path === `${base}practice/${page}/index.html`,
		) ?? null
	);
}

export function practiceDocument(
	base: string,
	origin: string,
	path: string,
	marker: string | null,
): PracticePage | "ordinary" | "denied" {
	const page = practicePage(base, origin, path);
	if (marker === null && page === null && !path.startsWith(`${base}practice/`))
		return "ordinary";
	return page !== null && marker === page ? page : "denied";
}

export function validPracticeToken(token: string | null): token is string {
	return (
		token !== null &&
		/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(
			token,
		)?.[0] === token
	);
}

export function practiceStorageKey(
	base: string,
	token: string | null,
	current: string | null,
	key: string,
): string | null {
	return token === current && validPracticeToken(token)
		? `preview:${base}:practice:${token}:${key}`
		: null;
}
