import { deviceMatchRecords } from "../../composition/deviceMatchRecords.js";
import "../style.css";
import { initPage } from "../page.js";
import { createSeasonReportView } from "../seasonReportView.js";

initPage("statistics", "seasonReport");
createSeasonReportView(deviceMatchRecords).refresh();
