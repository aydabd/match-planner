import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { confirmWithSecondTap } from "../../../ui/confirmButton.js";
import { parseSavedDraft } from "../../../ui/draftStorage.js";
import { createMatchView } from "../../../ui/match.js";
import {
	loadMatchSetup,
	parseSavedMatchSetup,
} from "../../../ui/matchSetupStorage.js";
import { initPage, showStorageUnavailable } from "../../../ui/page.js";
import {
	footballPageUrl,
	practiceActive,
	practiceRoute,
	practiceUrl,
} from "../../../ui/practice.js";
import {
	captureSavedSession,
	discardSavedSession,
	isCurrentSavedSession,
	loadSession,
	type SavedSessionSelection,
	SessionStorageError,
} from "../../../ui/sessionStorage.js";
import { activeTeamId } from "../../../ui/teamStorage.js";
import { TEXT } from "../../../ui/text.js";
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
	let selection: SavedSessionSelection | null;
	try {
		selection = allowed ? captureSavedSession() : null;
	} catch (error) {
		if (!(error instanceof SessionStorageError)) throw error;
		showStorageUnavailable(TEXT.sessionStorageUnavailable);
		return;
	}
	const teamId = selection?.teamId ?? null;
	const session = selection ? loadSession(selection) : null;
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
	if (selection && !isCurrentSavedSession(selection)) {
		location.reload();
		return;
	}
	const blockedSession =
		selection !== null && selection.raw !== null && session === null;
	const startsNewMatch =
		selection?.raw === null &&
		draft !== null &&
		setup !== null &&
		(eleven ? confirmed : start === "1");
	if (start !== null && start !== "1") {
		const url = new URL(location.href);
		url.searchParams.delete("start");
		history.replaceState(history.state, "", url);
	}

	if (blockedSession) {
		if (matchSection) matchSection.hidden = true;
		if (emptyState) {
			emptyState.hidden = false;
			const heading = emptyState.querySelector("h1");
			if (heading) heading.textContent = TEXT.match.invalidSavedTitle;
			const copy = emptyState.querySelector(".lede");
			if (copy) copy.textContent = TEXT.match.invalidSavedBody;
			const link = emptyState.querySelector("a");
			if (link) link.hidden = true;
			const discard = document.createElement("button");
			discard.type = "button";
			discard.className = "btn btn-secondary";
			discard.textContent = TEXT.match.deleteInvalidSaved;
			emptyState.append(discard);
			confirmWithSecondTap(discard, {
				confirmLabel: TEXT.match.confirmDeleteInvalidSaved,
				onConfirm: () => {
					if (selection && discardSavedSession(selection))
						location.href = footballPageUrl("start");
					else if (copy) copy.textContent = TEXT.match.invalidSavedChanged;
				},
			});
			heading?.focus();
		}
	} else if (session || startsNewMatch) {
		if (emptyState) emptyState.hidden = true;
		if (matchSection) matchSection.hidden = false;

		const match = createMatchView(
			{
				onExitToSetup: () => {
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
		if (session && selection) {
			if (!match.resume(session, selection)) location.reload();
		} else if (startsNewMatch && selection) {
			if (!(await match.start(draft, setup, selection))) location.reload();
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
