import { newRoster } from "../core/storage.js";
import {
	beginPractice,
	clearPractice,
	practiceActive,
	practiceInvitationAvailable,
	practiceRoute as route,
} from "../sports/football/appStorage.js";
import { DEFAULT_FORMAT } from "../sports/football/formations.js";
import {
	PRACTICE_PAGE_DIRS,
	type PracticePage,
} from "../sports/football/practiceScope.js";

export {
	guardPracticePage,
	practiceActive,
	practiceDenied,
	practiceRoute,
} from "../sports/football/appStorage.js";

const base = import.meta.env.BASE_URL;
const practicePlayerCount = 9;

export function practiceScenarioNotice(): HTMLParagraphElement {
	const scenario = document.createElement("p");
	scenario.className = "hint";
	scenario.textContent = `Övningsscenario: ${practicePlayerCount} fiktiva spelare · ${DEFAULT_FORMAT.label}. Starta matchen, gå till nästa byteskontroll och testa ett byte. Gå sedan till periodslut. Se speltid och byten i matchrapporten. Du styr själv och kan testa fritt.`;
	return scenario;
}

export function showPracticeInvitation(): void {
	if (!practiceInvitationAvailable()) return;
	const button = document.createElement("button");
	button.type = "button";
	button.className = "btn btn-secondary";
	button.textContent = "Öva med fiktiva spelare";
	const notice = document.createElement("p");
	notice.className = "hint";
	notice.textContent =
		"Övningsläge använder bara fiktiva spelare och påverkar inte andra matcher.";
	button.addEventListener("click", () => {
		if (!route) {
			location.href = `${base}practice/start/`;
			return;
		}
		if (beginPractice()) location.replace(`${base}practice/start/`);
		else
			notice.textContent =
				"Övningsläget behöver tillgång till sessionens lagring.";
	});
	document
		.getElementById("app")
		?.prepend(notice, practiceScenarioNotice(), button);
}
export function exitPractice(): void {
	if (!practiceActive()) return;
	try {
		clearPractice();
	} finally {
		location.href = base;
	}
}
export function practiceUrl(page: PracticePage): string {
	return `${base}practice/${page}/`;
}
export function footballPageUrl(page: PracticePage): string {
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && route !== null)
		return practiceUrl(page);
	return `${base}${PRACTICE_PAGE_DIRS[page]}`;
}
export function nextPracticeName(names: Iterable<string>): string {
	const used = new Set(names);
	let number = 1;
	while (used.has(`Spelare ${number}`)) number++;
	return `Spelare ${number}`;
}
export function practiceRoster() {
	return newRoster({
		formatId: DEFAULT_FORMAT.id,
		players: Array.from({ length: practicePlayerCount }, (_, index) => ({
			id: `demo-${index + 1}`,
			name: `Spelare ${index + 1}`,
			goalkeeper: index === 0,
		})),
		startingKeeperId: "demo-1",
	});
}
