import type { StoredReport } from "../../core/report.js";

/** An explicit bookmark selects exactly that match in the active team's
 * reports. Only a route without a selector may open the most recent report. */
export function selectReport(
	reports: readonly StoredReport[],
	params: URLSearchParams,
): StoredReport | null {
	const ids = params.getAll("matchId");
	if (ids.length === 0) return reports[0] ?? null;
	if (ids.length !== 1 || !ids[0]) return null;
	return reports.find((report) => report.matchId === ids[0]) ?? null;
}
