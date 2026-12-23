import { createDeviceMatchRecords } from "../adapters/device/matchRecords.js";
import { keepMatchFiles, loadMatchFiles } from "../ui/matchFileStorage.js";
import { saveReport } from "../ui/reportStorage.js";

export const deviceMatchRecords = createDeviceMatchRecords({
	keepMatchFiles,
	loadMatchFiles,
	saveReport,
});
