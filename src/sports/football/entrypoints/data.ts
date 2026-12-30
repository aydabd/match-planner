import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import "../../../ui/style.css";
import { createDataView } from "../../../ui/dataView.js";
import { initPage } from "../../../ui/page.js";

if (initPage("data")) createDataView(deviceMatchRecords);
