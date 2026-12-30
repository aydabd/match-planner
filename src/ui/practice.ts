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
	namedExampleSettings,
	seasonExampleMatches,
} from "../sports/football/exampleFixtures.js";
import {
	DEFAULT_FORMAT,
	isTeamSize,
	TEAM_SIZES,
} from "../sports/football/formations.js";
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
	["named", "Fiktiv trupp Röda"],
	["month", "Fiktiv trupp med 8 exempelmatcher"],
	["season", "Fiktiv trupp med säsongshistorik"],
] as const;

export function practiceScenarioNotice(): HTMLParagraphElement {
	const scenario = document.createElement("p");
	scenario.className = "hint";
	scenario.textContent =
		"Övningsscenario: fiktiva spelare. Starta matchen, gå till nästa byteskontroll och testa ett byte. Gå sedan till periodslut. Se speltid och byten i matchrapporten. Du styr själv och kan testa fritt.";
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
	const format = document.createElement("select");
	format.id = "practice-format";
	if (route) {
		const label = document.createElement("label");
		label.htmlFor = format.id;
		label.textContent = "Spelform (fiktiv trupp)";
		const placeholder = document.createElement("option");
		placeholder.value = "";
		placeholder.textContent = "Välj spelform";
		placeholder.disabled = true;
		placeholder.selected = true;
		format.append(placeholder);
		for (const size of Object.keys(TEAM_SIZES)) {
			const option = document.createElement("option");
			option.value = size;
			option.textContent =
				size === "11v11" ? "11v11 · fiktivt 15-årslag" : size;
			format.append(option);
		}
		label.append(format);
		actions.append(label);
	}
	for (const [choice, label] of route ? scenarios : scenarios.slice(0, 1)) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "btn btn-secondary";
		button.textContent = route ? label : "Öva med fiktiva spelare";
		if (route && choice !== "numbered") {
			button.disabled = true;
			format.addEventListener("change", () => {
				button.disabled = !isTeamSize(format.value);
			});
		}
		button.addEventListener("click", () => {
			if (!route) {
				location.href = practiceUrl("start");
				return;
			}
			if (choice !== "numbered" && !isTeamSize(format.value)) return;
			const params = new URLSearchParams({ scenario: choice });
			if (choice !== "numbered") params.set("size", format.value);
			if (beginPractice())
				location.replace(`${practiceUrl("start")}?${params}`);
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
			"Exempelhistoriken visar fiktiva uppställningar, inte regeluppfyllelse. 7v7 innehåller förkortade exempelmatcher (inte officiella matchtider).";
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

export function selectedPracticeFixture(params: URLSearchParams) {
	if (
		params.getAll("scenario").length !== 1 ||
		params.getAll("size").length > 1
	)
		return null;
	const choice = params.get("scenario");
	const size = params.get("size");
	if (choice === "numbered" && size === null)
		return { roster: practiceRoster(), matches: [], teamName: null };
	if (choice !== "named" && choice !== "month" && choice !== "season")
		return null;
	if (size === null || !isTeamSize(size)) return null;
	const settings = namedExampleSettings(size);
	const roster = newRoster({
		formatId: settings.formatId,
		players: settings.names.map((name, i) => ({
			id: `demo-${i + 1}`,
			name,
			goalkeeper: i === 0,
		})),
		startingKeeperId: "demo-1",
	});
	const matches =
		choice === "month"
			? monthExampleMatches("Röda", 8, 1, settings)
			: choice === "season"
				? seasonExampleMatches(settings)
				: [];
	return {
		roster: parseRosterFile(roster),
		matches: matches.map(parseMatchFile),
		teamName: "Röda (fiktiv)",
	};
}
