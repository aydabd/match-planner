import { parseMatchFile } from "../core/matchFile.js";
import { newRoster, parseRosterFile } from "../core/storage.js";
import {
	beginPractice,
	clearPractice,
	practiceActive,
	practiceInvitationAvailable,
	practiceRoute as route,
} from "../sports/football/appStorage.js";
import {
	monthExampleMatches,
	NAMED_SQUAD,
	seasonExampleMatches,
} from "../sports/football/exampleFixtures.js";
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
const scenarios = [
	["numbered", "Numrerad trupp"],
	["named", "Fiktiv trupp Röda (7 mot 7)"],
	["month", "Fiktiv trupp med 8 exempelmatcher"],
	["season", "Fiktiv trupp med säsongshistorik"],
] as const;

export function practiceScenarioNotice(): HTMLParagraphElement {
	const scenario = document.createElement("p");
	scenario.className = "hint";
	scenario.textContent = `Övningsscenario: ${practicePlayerCount} fiktiva spelare · ${DEFAULT_FORMAT.label}. Starta matchen, gå till nästa byteskontroll och testa ett byte. Gå sedan till periodslut. Se speltid och byten i matchrapporten. Du styr själv och kan testa fritt.`;
	return scenario;
}

export function showPracticeInvitation(): void {
	if (!practiceInvitationAvailable()) return;
	const notice = document.createElement("p");
	notice.className = "hint";
	notice.textContent =
		"Övningsläge använder bara fiktiva spelare och påverkar inte andra matcher.";
	const actions = document.createElement("div");
	actions.className = "row-buttons";
	for (const [choice, label] of route ? scenarios : scenarios.slice(0, 1)) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "btn btn-secondary";
		button.textContent = route ? label : "Öva med fiktiva spelare";
		button.addEventListener("click", () => {
			if (!route) {
				location.href = practiceUrl("start");
				return;
			}
			if (beginPractice())
				location.replace(`${practiceUrl("start")}?scenario=${choice}`);
			else
				notice.textContent =
					"Övningsläget behöver tillgång till sessionens lagring.";
		});
		actions.append(button);
	}
	const app = document.getElementById("app");
	app?.prepend(notice, practiceScenarioNotice(), actions);
	if (route) {
		const historyNotice = document.createElement("p");
		historyNotice.className = "hint";
		historyNotice.textContent =
			"Exempelhistoriken innehåller förkortade fiktiva matcher (inte officiella matchtider).";
		actions.after(historyNotice);
	}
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

export function selectedPracticeFixture(choice: string | null) {
	if (choice === "numbered")
		return { roster: practiceRoster(), matches: [], teamName: null };
	if (choice !== "named" && choice !== "month" && choice !== "season")
		return null;
	const roster = newRoster({
		formatId: "7v7",
		players: NAMED_SQUAD.map((name, i) => ({
			id: `demo-${i + 1}`,
			name,
			goalkeeper: i === 0,
		})),
		startingKeeperId: "demo-1",
	});
	const matches =
		choice === "month"
			? monthExampleMatches("Röda", 8)
			: choice === "season"
				? seasonExampleMatches()
				: [];
	return {
		roster: parseRosterFile(roster),
		matches: matches.map(parseMatchFile),
		teamName: "Röda (fiktiv)",
	};
}
