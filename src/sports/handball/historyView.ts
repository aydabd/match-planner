import {
	type HandballMatchRecord,
	measuredSummary,
} from "./handballStatistics.js";
import type { selectHandballHistory } from "./historyEnvelope.js";

type RecordWithCoverage = ReturnType<typeof selectHandballHistory>[number];

function summarize(records: readonly HandballMatchRecord[]) {
	const measured = measuredSummary(records);
	if (!measured) return null;
	return {
		...measured,
		matched: records.reduce(
			(sum, item) => sum + item.substitutionAssessments["rule-matched"],
			0,
		),
		exceptions: records.reduce(
			(sum, item) => sum + item.substitutionAssessments["official-exception"],
			0,
		),
		deviations: records.reduce(
			(sum, item) => sum + item.substitutionAssessments.deviation,
			0,
		),
		unassessed: records.reduce(
			(sum, item) => sum + item.substitutionAssessments.unassessed,
			0,
		),
		educationTimeouts: records.reduce(
			(sum, item) => sum + item.educationTimeouts,
			0,
		),
		educationDepartures: records.reduce(
			(sum, item) => sum + item.educationDepartureEvents,
			0,
		),
	};
}

export function summarizeHandballHistory(
	records: readonly RecordWithCoverage[],
) {
	const observed: HandballMatchRecord[] = [];
	const partial: HandballMatchRecord[] = [];
	let unmeasured = 0;
	for (const { coverage, facts } of records) {
		if (facts.measuredSeconds === 0) unmeasured++;
		else if (coverage === "observed") observed.push(facts);
		else partial.push(facts);
	}
	return {
		observed: summarize(observed),
		partial: summarize(partial),
		unmeasured,
	};
}
