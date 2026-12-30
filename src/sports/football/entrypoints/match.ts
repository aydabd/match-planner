import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { loadDraft } from "../../../ui/draftStorage.js";
import { createMatchView } from "../../../ui/match.js";
import { loadMatchSetup } from "../../../ui/matchSetupStorage.js";
import { initPage } from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceRoute,
	practiceUrl,
} from "../../../ui/practice.js";
import { clearSession, loadSession } from "../../../ui/sessionStorage.js";

if (initPage("match")) {
	const emptyState = document.getElementById("matchEmptyState");
	const matchSection = document.getElementById("matchView");
	const startsNewMatch =
		new URLSearchParams(location.search).get("start") === "1";
	const practice =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
		practiceRoute === "match";
	const active = practice && practiceActive();
	const hasSession = (!practice || active) && loadSession() !== null;

	if (hasSession || ((!practice || active) && startsNewMatch)) {
		if (emptyState) emptyState.hidden = true;
		if (matchSection) matchSection.hidden = false;

		const match = createMatchView(
			{
				onExitToSetup: () => {
					clearSession();
					location.href = footballPageUrl("start");
				},
				onShowReport: (stored) => {
					// Already saved by createMatchView before this callback fires.
					location.href = `${active ? practiceUrl("report") : `${import.meta.env.BASE_URL}report/`}?matchId=${encodeURIComponent(stored.matchId)}&from=match`;
				},
			},
			deviceTeamRecords,
			deviceMatchRecords,
		);
		// The squad was just saved as the draft on Start (see src/sports/football/entrypoints/setup.ts); a
		// resumed session (if one exists) always wins over starting fresh, so
		// reloading /match/?start=1 never restarts an in-progress match.
		if (!match.resume()) {
			if (startsNewMatch) void match.start(loadDraft(), loadMatchSetup());
		}
	} else {
		if (matchSection) matchSection.hidden = true;
		if (emptyState && (!practice || active)) {
			emptyState.hidden = false;
			emptyState.querySelector("h1")?.focus();
		}
	}
}
