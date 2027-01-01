import { LIMITS } from "../core/limits.js";
import {
	isStoredReport,
	readReportTactics,
	type StoredReport,
	withReport,
} from "../core/report.js";
import {
	readItem,
	readItemChecked,
	replaceItemChecked,
	STORAGE_KEYS,
	teamScoped,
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
): boolean {
	const key = teamScoped(STORAGE_KEYS.reports, teamId);
	const saved = readItemChecked(key);
	if (saved === null || !isStoredReport(report)) return false;
	try {
		const prior: unknown = saved.value === null ? [] : JSON.parse(saved.value);
		if (
			!Array.isArray(prior) ||
			!prior.every(isStoredReport) ||
			new Set(prior.map((r) => r.matchId)).size !== prior.length
		)
			return false;
		return replaceItemChecked(
			key,
			saved.value,
			JSON.stringify(withReport(prior, report, LIMITS.storedReports)),
		);
	} catch {
		return false;
	}
}
