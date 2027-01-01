import { createDeviceMatchRecords } from "../adapters/device/matchRecords.js";
import {
	keepCompletedMatchFile,
	loadMatchFiles,
} from "../ui/matchFileStorage.js";
import { loadReports, saveReport } from "../ui/reportStorage.js";

export const deviceMatchRecords = createDeviceMatchRecords({
	keepCompletedMatchFile,
	loadMatchFiles,
	saveReport,
	loadReports,
});
