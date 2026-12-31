import { LIMITS } from "../core/limits.js";
import {
	isStoredReport,
	readReportTactics,
	type StoredReport,
	withReport,
} from "../core/report.js";
import {
	readItem,
	STORAGE_KEYS,
	teamScoped,
	writeItem,
} from "../sports/football/appStorage.js";
import { activeTeamId } from "./teamStorage.js";

/** The kept reports, newest first. Damaged entries are left out. */
export function loadReports(teamId = activeTeamId()): StoredReport[] {
	const raw = readItem(teamScoped(STORAGE_KEYS.reports, teamId));
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter(isStoredReport).map((stored) => {
					const tactics = readReportTactics(stored, stored.tactics);
					return tactics === undefined ? stored : { ...stored, tactics };
				})
			: [];
	} catch {
		return [];
	}
}

/** Keep a report on this device (the last LIMITS.storedReports matches). */
export function saveReport(
	report: StoredReport,
	teamId = activeTeamId(),
): void {
	writeItem(
		teamScoped(STORAGE_KEYS.reports, teamId),
		JSON.stringify(
			withReport(loadReports(teamId), report, LIMITS.storedReports),
		),
	);
}
