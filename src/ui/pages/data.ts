import { deviceMatchRecords } from "../../composition/deviceMatchRecords.js";
import "../style.css";
import { createDataView } from "../dataView.js";
import { initPage } from "../page.js";

initPage("data");
createDataView(deviceMatchRecords);
