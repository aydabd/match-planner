import { deviceMatchRecords } from "../../../composition/deviceMatchRecords.js";
import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import { createPlayerNotesView } from "../../../ui/playerNotesView.js";

if (initPage("statistics", "notes"))
	createPlayerNotesView(deviceMatchRecords).refresh();
