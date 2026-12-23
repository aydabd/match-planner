import { deviceMatchRecords } from "../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../composition/deviceTeamRecords.js";
import "../style.css";
import { initPage } from "../page.js";
import { createStatisticsView } from "../statisticsView.js";

initPage("statistics", "overview");
createStatisticsView(deviceTeamRecords, deviceMatchRecords).refresh();
