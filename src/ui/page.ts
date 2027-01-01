import { LIMITS } from "../core/limits.js";
import { isPreview } from "../sports/football/appStorage.js";
import headerShot from "../sports/football/header-shot.webp";
import { practicePageForDirectory } from "../sports/football/practiceScope.js";
import {
	exitPractice,
	guardPracticePage,
	practiceActive,
	practiceDenied,
	practiceRoute,
	practiceUrl,
	showPracticeInvitation,
} from "./practice.js";
import {
	activeTeamId,
	createTeam,
	listTeams,
	switchTeam,
	TeamStorageError,
} from "./teamStorage.js";
import { TEXT } from "./text.js";

/**
 * One entry per real URL the app serves. Order in PAGES is nav order.
 */
export type PageId =
	"start" | "match" | "report" | "statistics" | "about" | "data";

/** The three pages that share the "Statistik" entry in the main nav (#119). */
export type StatisticsPageId = "overview" | "seasonReport" | "notes";

const STATISTICS_PAGES: readonly PageDef<StatisticsPageId>[] = [
	{ id: "overview", path: "statistics/", label: TEXT.statisticsNav.overview },
	{
		id: "seasonReport",
		path: "statistics/sasongsrapport/",
		label: TEXT.statisticsNav.seasonReport,
	},
	{
		id: "notes",
		path: "statistics/anteckningar/",
		label: TEXT.statisticsNav.notes,
	},
];

interface PageDef<Id extends string = PageId> {
	id: Id;
	/** Relative to the site root (import.meta.env.BASE_URL); "" is the root page. */
	path: string;
	label: string;
}

const PAGES: readonly PageDef[] = [
	{ id: "start", path: "", label: TEXT.nav.start },
	{ id: "match", path: "match/", label: TEXT.nav.match },
	{ id: "report", path: "report/", label: TEXT.nav.report },
	{ id: "statistics", path: "statistics/", label: TEXT.nav.statistics },
	{ id: "data", path: "data/", label: TEXT.nav.data },
	{ id: "about", path: "about/", label: TEXT.nav.about },
];

function stampVersion(): void {
	for (const el of document.querySelectorAll("[data-app-version]")) {
		el.textContent = __APP_VERSION__;
	}
}

function stampCopyright(): void {
	for (const el of document.querySelectorAll("[data-copyright]")) {
		el.textContent = __COPYRIGHT__;
	}
}

/** One sport banner for every existing page, before the primary navigation. */
function renderSportBanner(): void {
	const nav = document.getElementById("pageNav");
	const brand = nav?.parentElement?.querySelector(".brand");
	if (!nav || !brand) throw new Error("Missing football page header");

	const banner = document.createElement("div");
	banner.className = "football-intro-banner";
	const copy = document.createElement("div");
	copy.className = "football-intro-copy";
	const title = document.createElement("span");
	title.className = "football-intro-title";
	title.textContent = TEXT.sportTitle;
	copy.append(brand, title);

	const picture = document.createElement("div");
	picture.className = "football-intro-picture";
	picture.setAttribute("aria-hidden", "true");
	const image = document.createElement("img");
	image.src = headerShot;
	image.width = 192;
	image.height = 192;
	image.alt = "";
	picture.append(image);
	banner.append(copy, picture);
	nav.before(banner);
}

/** Renders `pages` as links into the nav element `id`, marking `current`. */
function renderLinks<Id extends string>(
	id: string,
	linkClass: string,
	pages: readonly PageDef<Id>[],
	current: Id,
	practicing = false,
): void {
	const nav = document.getElementById(id);
	if (!nav) return;
	nav.replaceChildren(
		...pages.map((page) => {
			const a = document.createElement("a");
			const destination = practicing
				? practicePageForDirectory(page.path)
				: undefined;
			if (practicing && !destination) {
				a.setAttribute("role", "link");
				a.setAttribute("aria-disabled", "true");
			} else
				a.href = destination
					? practiceUrl(destination)
					: `${import.meta.env.BASE_URL}${page.path}`;
			a.textContent = page.label;
			a.className = linkClass;
			if (page.id === current) a.setAttribute("aria-current", "page");
			return a;
		}),
	);
}

/**
 * The team switcher in the shared header (#118): a <select> of every team
 * plus a "Nytt lag" control, always visible so a coach always knows which
 * team's data they are looking at. Changing the select only enables "Byt" -
 * it does not switch or reload by itself (WCAG 3.2.2 "On Input": a form
 * control must not change context on its own), so a keyboard user stepping
 * through options, or a coach who scrolls the focused select by accident,
 * never loses their place mid-match. Creating a team still reloads right
 * away, since that is a deliberate action on its own button, not a side
 * effect of moving focus through a list.
 */
export function renderTeamSwitcher(): void {
	const container = document.getElementById("teamSwitcher");
	if (!container) return;
	const t = TEXT.teamSwitcher;
	const status = document.createElement("p");
	status.setAttribute("role", "status");
	status.hidden = true;
	function changeTeam(action: () => void): void {
		try {
			action();
			location.reload();
		} catch (error) {
			if (!(error instanceof TeamStorageError)) throw error;
			status.textContent = TEXT.teamStorageBlocked;
			status.hidden = false;
		}
	}

	const select = document.createElement("select");
	select.id = "teamSwitcherSelect";
	select.setAttribute("aria-label", t.label);
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceActive();
	const current = activeTeamId();
	for (const team of listTeams()) {
		const option = document.createElement("option");
		option.value = team.id;
		option.textContent = team.name;
		option.selected = team.id === current;
		select.appendChild(option);
	}

	const switchBtn = document.createElement("button");
	switchBtn.type = "button";
	switchBtn.className = "btn btn-ghost";
	switchBtn.id = "teamSwitcherSwitchBtn";
	switchBtn.textContent = t.switchTeam;
	switchBtn.disabled = true;
	select.addEventListener("change", () => {
		switchBtn.disabled = select.value === current;
	});
	switchBtn.addEventListener("click", () => {
		if (practicing) return;
		changeTeam(() => switchTeam(select.value));
	});

	const newTeamBtn = document.createElement("button");
	newTeamBtn.type = "button";
	newTeamBtn.className = "btn btn-ghost";
	newTeamBtn.id = "teamSwitcherNewBtn";
	newTeamBtn.textContent = t.newTeam;
	newTeamBtn.disabled = practicing;
	select.disabled = practicing;

	const form = document.createElement("form");
	form.className = "team-switcher-new-form";
	form.hidden = true;
	const nameInput = document.createElement("input");
	nameInput.type = "text";
	nameInput.id = "teamSwitcherNameInput";
	nameInput.setAttribute("aria-label", t.newTeamNameLabel);
	nameInput.maxLength = LIMITS.teamNameLength;
	const createBtn = document.createElement("button");
	createBtn.type = "submit";
	createBtn.className = "btn btn-primary";
	createBtn.textContent = t.create;
	const cancelBtn = document.createElement("button");
	cancelBtn.type = "button";
	cancelBtn.className = "btn btn-ghost";
	cancelBtn.textContent = t.cancel;
	form.append(nameInput, createBtn, cancelBtn);

	newTeamBtn.addEventListener("click", () => {
		newTeamBtn.hidden = true;
		form.hidden = false;
		nameInput.focus();
	});
	cancelBtn.addEventListener("click", () => {
		form.hidden = true;
		newTeamBtn.hidden = false;
	});
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		if (practicing) return;
		const name = nameInput.value.trim();
		if (name === "") return;
		changeTeam(() => createTeam(name));
	});

	container.replaceChildren(select, switchBtn, newTeamBtn, form, status);
}

function registerServiceWorker(): void {
	if (isPreview() || !("serviceWorker" in navigator)) return;
	window.addEventListener("load", () => {
		navigator.serviceWorker
			.register(`${import.meta.env.BASE_URL}sw.js`)
			.catch(() => {
				// offline support is a nice-to-have, not required for the app to work
			});
	});
}

export function showStorageUnavailable(message: string): void {
	const notice = document.createElement("p");
	notice.textContent = message;
	notice.setAttribute("role", "alert");
	document.getElementById("app")?.replaceChildren(notice);
}

/**
 * Wires what every page needs regardless of which view it owns: the version
 * and copyright footer, the shared nav, and the service worker. Call once
 * per page entry. No module-level mutable state: everything here runs
 * inside this function, reading the current DOM each time.
 */
export function initPage(
	current: PageId,
	statisticsPage?: StatisticsPageId,
): boolean {
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceDenied) {
		const notice = document.createElement("p");
		notice.textContent =
			"Övningssidan är inte tillgänglig på den här adressen.";
		notice.setAttribute("role", "alert");
		document.getElementById("app")?.replaceChildren(notice);
		return false;
	}
	stampVersion();
	stampCopyright();
	if (isPreview()) {
		for (const el of document.querySelectorAll("[data-release-only]"))
			el.remove();
		for (const el of document.querySelectorAll<HTMLElement>(
			"[data-preview-only]",
		))
			el.hidden = false;
		const notice = document.createElement("p");
		notice.className = "hint";
		notice.textContent = TEXT.previewNotice;
		if (!(import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceRoute))
			document.getElementById("app")?.prepend(notice);
	} else {
		for (const el of document.querySelectorAll("[data-preview-only]"))
			el.remove();
	}
	renderSportBanner();
	if (
		!(
			import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
			practiceRoute &&
			!practiceActive()
		)
	) {
		try {
			activeTeamId();
		} catch (error) {
			if (!(error instanceof TeamStorageError)) throw error;
			showStorageUnavailable(TEXT.teamRegistryUnavailable);
			return false;
		}
	}
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceRoute) {
		guardPracticePage();
		const nav = document.getElementById("pageNav");
		if (practiceActive()) {
			renderLinks("pageNav", "page-nav-link", PAGES, current, true);
			if (statisticsPage)
				renderLinks(
					"statisticsSubNav",
					"page-subnav-link",
					STATISTICS_PAGES,
					statisticsPage,
					true,
				);
			renderTeamSwitcher();
			const exit = document.createElement("button");
			exit.type = "button";
			exit.className = "btn btn-secondary";
			exit.textContent = "Avsluta övningsläge";
			exit.addEventListener("click", exitPractice);

			const notice = document.createElement("p");
			notice.className = "hint";
			notice.textContent = "Övningsläge – fiktiva spelare";
			const limitations = document.createElement("p");
			limitations.className = "hint";
			limitations.textContent =
				"Personuppgifter, filer och lagbyte är avstängda.";
			const controls = document.createElement("div");
			controls.className = "row-buttons";
			controls.append(notice, exit, limitations);
			nav?.parentElement?.append(controls);
			for (const id of ["dataOpenBtn", "historyDataLink"]) {
				const link = document.getElementById(id);
				link?.removeAttribute("href");
				link?.setAttribute("role", "link");
				link?.setAttribute("aria-disabled", "true");
			}
		} else {
			nav?.replaceChildren();
			document.getElementById("app")?.replaceChildren();
			showPracticeInvitation();
			return false;
		}
		return true;
	}
	renderLinks("pageNav", "page-nav-link", PAGES, current);
	// The secondary strip exists only in the three statistics pages' HTML (#119).
	if (statisticsPage) {
		renderLinks(
			"statisticsSubNav",
			"page-subnav-link",
			STATISTICS_PAGES,
			statisticsPage,
		);
	}
	renderTeamSwitcher();
	registerServiceWorker();
	return true;
}
