import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import {
	practiceActive,
	practiceRoute,
	practiceUrl,
} from "../../../ui/practice.js";
import { createReportView } from "../../../ui/report.js";
import { loadReports } from "../../../ui/reportStorage.js";
import { TEXT } from "../../../ui/text.js";
import { selectReport } from "../reportSelection.js";

if (initPage("report")) {
	// A shown report's back link goes to the match if that's where the coach
	// came from (the match's own report saves before it links here), otherwise
	// to start. The empty state always goes to start (issue #93): there is no
	// report to return to on the match screen either way.
	const practice =
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
		practiceRoute === "report";
	const active = practice && practiceActive();
	const params = new URLSearchParams(location.search);
	const back = document.getElementById("reportBackBtn");
	if (back instanceof HTMLAnchorElement && active)
		back.href = practiceUrl(params.get("from") === "match" ? "match" : "start");
	else if (
		back instanceof HTMLAnchorElement &&
		params.get("from") === "match"
	) {
		back.href = `${import.meta.env.BASE_URL}match/`;
	}

	const stored =
		practice && !active ? null : selectReport(loadReports(), params);
	const emptyState = document.getElementById("reportEmptyState");
	const reportSection = document.getElementById("reportView");

	if (stored) {
		if (emptyState) emptyState.hidden = true;
		if (reportSection) reportSection.hidden = false;
		createReportView(deviceTeamRecords).show(stored);
		reportSection?.querySelector("h1")?.focus();
	} else {
		if (reportSection) reportSection.hidden = true;
		if (emptyState && (!practice || active)) {
			if (active) {
				const link = emptyState.querySelector("a");
				if (link) link.href = practiceUrl("start");
			}
			const message = document.getElementById("reportEmptyMessage");
			if (message && params.has("matchId")) {
				message.textContent = TEXT.report.selectedUnavailable;
			}
			emptyState.hidden = false;
			emptyState.querySelector("h1")?.focus();
		}
	}
}
