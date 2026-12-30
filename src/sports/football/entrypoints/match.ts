import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { parseSavedDraft } from "../../../ui/draftStorage.js";
import { createMatchView } from "../../../ui/match.js";
import {
	loadMatchSetup,
	parseSavedMatchSetup,
} from "../../../ui/matchSetupStorage.js";
import { initPage } from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceRoute,
	practiceUrl,
} from "../../../ui/practice.js";
import { clearSession, loadSession } from "../../../ui/sessionStorage.js";
import { activeTeamId } from "../../../ui/teamStorage.js";
import {
	consumeMatchStartIntent,
	readMatchStartSnapshot,
} from "../appStorage.js";
import { teamSizeOf } from "../formations.js";

async function matchPage(): Promise<void> {
	if (!initPage("match")) return;
	const emptyState = document.getElementById("matchEmptyState");
	const matchSection = document.getElementById("matchView");
	const start = new URLSearchParams(location.search).get("start");
	const practice =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
		practiceRoute === "match";
	const active = practice && practiceActive();
	const allowed = !practice || active;
	const teamId = allowed ? activeTeamId() : null;
	const snapshot = teamId === null ? null : readMatchStartSnapshot(teamId);
	const draft =
		allowed && start !== null ? parseSavedDraft(snapshot?.draft ?? null) : null;
	const eleven = draft !== null && teamSizeOf(draft.formatId) === "11v11";
	const setup =
		draft === null
			? null
			: eleven
				? parseSavedMatchSetup(snapshot?.setup ?? null)
				: loadMatchSetup();
	const confirmed =
		teamId !== null &&
		(await consumeMatchStartIntent(teamId, start, snapshot)) &&
		activeTeamId() === teamId;
	const hasSession = allowed && loadSession() !== null;
	const startsNewMatch =
		draft !== null && setup !== null && (eleven ? confirmed : start === "1");
	if (start !== null && start !== "1") {
		const url = new URL(location.href);
		url.searchParams.delete("start");
		history.replaceState(history.state, "", url);
	}

	if (hasSession || startsNewMatch) {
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
			if (startsNewMatch) void match.start(draft, setup);
		}
	} else {
		if (matchSection) matchSection.hidden = true;
		if (emptyState && (!practice || active)) {
			emptyState.hidden = false;
			emptyState.querySelector("h1")?.focus();
		}
	}
}

void matchPage();
