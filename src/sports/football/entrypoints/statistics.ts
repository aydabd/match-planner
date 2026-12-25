import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import { deviceTeamRecords } from "../../../composition/deviceTeamRecords.js";
import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import { createStatisticsView } from "../../../ui/statisticsView.js";

initPage("statistics", "overview");
createStatisticsView(deviceTeamRecords, deviceMatchRecords).refresh();
