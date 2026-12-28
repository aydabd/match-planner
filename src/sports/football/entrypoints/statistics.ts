import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import {
	practiceActive,
	practiceRoute,
	practiceUrl,
} from "../../../ui/practice.js";
import { createStatisticsView } from "../../../ui/statisticsView.js";

if (initPage("statistics", "overview")) {
	if (
		import.meta.env.VITE_MATCHPLANNER_PREVIEW === "1" &&
		practiceRoute === "statistics"
	) {
		document.getElementById("historyDataLink")?.remove();
		const lede = document.querySelector("#historyView .lede");
		if (lede)
			lede.textContent =
				"Här visas bara de fiktiva matcher du slutfört i övningsläget.";
		const back = document.getElementById("historyBackBtn");
		if (back instanceof HTMLAnchorElement) back.href = practiceUrl("match");
		if (practiceActive())
			createStatisticsView(deviceTeamRecords, deviceMatchRecords).refresh();
		else document.getElementById("historyView")?.setAttribute("hidden", "");
	} else createStatisticsView(deviceTeamRecords, deviceMatchRecords).refresh();
}
