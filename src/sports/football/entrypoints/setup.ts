import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { saveDraft } from "../../../ui/draftStorage.js";
import { initPage } from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceRoster,
	showPracticeInvitation,
} from "../../../ui/practice.js";
import { createReportList } from "../../../ui/report.js";
import { createRosterView } from "../../../ui/roster.js";
import { loadSession } from "../../../ui/sessionStorage.js";
import { activeTeamId } from "../../../ui/teamStorage.js";
import { readItem, STORAGE_KEYS, teamScoped } from "../appStorage.js";

if (initPage("start")) {
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceActive();
	if (
		practicing &&
		readItem(teamScoped(STORAGE_KEYS.draft, activeTeamId())) === null
	)
		saveDraft(practiceRoster());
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
