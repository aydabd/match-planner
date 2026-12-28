import { newRoster } from "../core/storage.js";
import {
	beginPractice,
	clearPractice,
	practiceRoute as page,
	practiceActive,
	practiceInvitationAvailable,
} from "../sports/football/appStorage.js";
import { DEFAULT_FORMAT } from "../sports/football/formations.js";
import type { PracticePage } from "../sports/football/practiceScope.js";

export {
	guardPracticePage,
	practiceActive,
	practiceDenied,
	practiceRoute,
} from "../sports/football/appStorage.js";

const base = import.meta.env.BASE_URL;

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
		if (!page) {
			location.href = `${base}practice/match/`;
			return;
		}
		if (beginPractice()) location.replace(`${base}practice/match/`);
		else
			notice.textContent =
				"Övningsläget behöver tillgång till sessionens lagring.";
	});
	document.getElementById("app")?.prepend(notice, button);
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
export function practiceRoster() {
	return newRoster({
		formatId: DEFAULT_FORMAT.id,
		players: Array.from({ length: 9 }, (_, index) => ({
			id: `demo-${index + 1}`,
			name: `Spelare ${index + 1}`,
			goalkeeper: index === 0,
		})),
		startingKeeperId: "demo-1",
	});
}
