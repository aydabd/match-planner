import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import { rosterToJson } from "../../../core/storage.js";
import { teamSizeOf } from "../formations.js";
import "../../../ui/style.css";
import { saveDraft } from "../../../ui/draftStorage.js";
import {
	keepMatchFiles,
	MatchFileStorageError,
} from "../../../ui/matchFileStorage.js";
import { parseSavedMatchSetup } from "../../../ui/matchSetupStorage.js";
import {
	initPage,
	renderTeamSwitcher,
	showStorageUnavailable,
} from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceUrl,
	selectedPracticeFixture,
	showPracticeInvitation,
} from "../../../ui/practice.js";
import { createReportList } from "../../../ui/report.js";
import { createRosterView } from "../../../ui/roster.js";
import {
	hasSavedSession,
	SessionStorageError,
} from "../../../ui/sessionStorage.js";
import { activeTeamId, renameTeam } from "../../../ui/teamStorage.js";
import { TEXT } from "../../../ui/text.js";
import {
	clearMatchStartIntent,
	clearPractice,
	issueMatchStartIntent,
	readItem,
	readMatchStartSnapshot,
	STORAGE_KEYS,
	teamScoped,
} from "../appStorage.js";

function savedSessionState(): boolean | null {
	try {
		return hasSavedSession();
	} catch (error) {
		if (!(error instanceof SessionStorageError)) throw error;
		showStorageUnavailable(TEXT.sessionStorageUnavailable);
		return null;
	}
}

function setupPage(): void {
	if (!initPage("start")) return;
	const teamId = activeTeamId();
	clearMatchStartIntent(teamId);
	const saved = savedSessionState();
	if (saved === null) return;
	if (saved) {
		location.href = footballPageUrl("match");
		return;
	}
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) {
			clearMatchStartIntent(teamId);
			if (savedSessionState() === true)
				location.href = footballPageUrl("match");
		}
	});
	const practicing =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" && practiceActive();
	if (
		practicing &&
		readItem(teamScoped(STORAGE_KEYS.draft, activeTeamId())) === null
	) {
		const fixture = selectedPracticeFixture(
			new URLSearchParams(location.search),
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
			try {
				if (fixture.matches.length > 0) keepMatchFiles(fixture.matches);
			} catch (error) {
				if (!(error instanceof MatchFileStorageError)) throw error;
				const status = document.getElementById("startMatchError");
				if (status) {
					status.textContent = TEXT.matchHistoryStorageBlocked;
					status.hidden = false;
				}
				return;
			}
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
		teamId,
		{
			// The squad is already saved as the draft (src/ui/draftStorage.ts) as
			// the coach edits it; /match/ reads it from there to start the match,
			// since only that page has the match screen's DOM.
			onStartMatch: async (roster, setup) => {
				const saved = savedSessionState();
				if (saved === null) return false;
				if (saved) {
					location.href = footballPageUrl("match");
					return false;
				}
				let start = "1";
				if (teamSizeOf(roster.formatId) === "11v11") {
					if (activeTeamId() !== teamId) return false;
					const snapshot = readMatchStartSnapshot(teamId);
					if (
						snapshot === null ||
						snapshot.draft !== rosterToJson(roster) ||
						JSON.stringify(parseSavedMatchSetup(snapshot.setup)) !==
							JSON.stringify(setup)
					)
						return false;
					const confirmed = await issueMatchStartIntent(teamId, snapshot);
					if (confirmed === null || activeTeamId() !== teamId) {
						clearMatchStartIntent(teamId);
						return false;
					}
					start = confirmed;
				}
				location.href = `${footballPageUrl("match")}?start=${start}`;
				return true;
			},
		},
		deviceTeamRecords,
	);
}

setupPage();
