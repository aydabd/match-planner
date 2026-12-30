import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import { createSeasonReportView } from "../../../ui/seasonReportView.js";

if (initPage("statistics", "seasonReport"))
	createSeasonReportView(deviceMatchRecords).refresh();
