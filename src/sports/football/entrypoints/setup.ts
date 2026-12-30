import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { saveDraft } from "../../../ui/draftStorage.js";
import { keepMatchFiles } from "../../../ui/matchFileStorage.js";
import { initPage, renderTeamSwitcher } from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceUrl,
	selectedPracticeFixture,
	showPracticeInvitation,
} from "../../../ui/practice.js";
import { createReportList } from "../../../ui/report.js";
import { createRosterView } from "../../../ui/roster.js";
import { loadSession } from "../../../ui/sessionStorage.js";
import { activeTeamId, renameTeam } from "../../../ui/teamStorage.js";
import {
	clearPractice,
	readItem,
	STORAGE_KEYS,
	teamScoped,
} from "../appStorage.js";

function setupPage(): void {
	if (!initPage("start")) return;
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceActive();
	if (
		practicing &&
		readItem(teamScoped(STORAGE_KEYS.draft, activeTeamId())) === null
	) {
		const fixture = selectedPracticeFixture(
			new URLSearchParams(location.search).get("scenario"),
		);
		if (!fixture) {
			clearPractice();
			location.replace(practiceUrl("start"));
			return;
		} else {
			if (fixture.teamName !== null) {
				renameTeam(activeTeamId(), fixture.teamName);
				renderTeamSwitcher();
			}
			if (fixture.matches.length > 0) keepMatchFiles(fixture.matches);
			saveDraft(fixture.roster);
		}
	}
	if (import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && !practicing)
		showPracticeInvitation();

	// The list of kept reports; opening one is a real navigation to its own
	// page (see src/sports/football/entrypoints/report.ts), not an in-page overlay.
	const reportList = createReportList({
		onOpen: (stored) => {
			location.href = `${footballPageUrl("report")}?matchId=${encodeURIComponent(stored.matchId)}`;
		},
	});
	reportList.refreshList();

	createRosterView(
		{
			// The squad is already saved as the draft (src/ui/draftStorage.ts) as
			// the coach edits it; /match/ reads it from there to start the match,
			// since only that page has the match screen's DOM.
			onStartMatch: () => {
				location.href = `${footballPageUrl("match")}?start=1`;
			},
		},
		deviceTeamRecords,
	);

	// If a match is already in progress, go straight there instead of showing
	// setup - matches the pre-#93 behavior of resuming automatically.
	if (loadSession()) {
		location.href = footballPageUrl("match");
	}
}

setupPage();
