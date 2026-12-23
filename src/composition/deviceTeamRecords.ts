import { createDeviceTeamRecords } from "../adapters/device/teamRecords.js";
import { loadMatchFiles, replaceMatchFile } from "../ui/matchFileStorage.js";

/** Current PWA composition: bind the port to existing device files only here.
 * A later API-backed composition can supply the same TeamRecords port. */
export const deviceTeamRecords = createDeviceTeamRecords({
	loadMatchFiles,
	replaceMatchFile,
});
