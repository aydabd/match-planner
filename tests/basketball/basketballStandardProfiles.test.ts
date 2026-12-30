import { expect, it } from "vitest";
import {
	STANDARD_BASKETBALL_PROFILES,
	type StandardBasketballProfileId,
	standardBasketballProfile,
} from "../../src/sports/basketball/policy.js";
import { basketballPolicyGuidance } from "../../src/sports/basketball/policyGuidance.js";
import {
	encodeStandardBasketballSnapshot,
	parseStandardBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	createStandardMatch,
	restoreStandardMatch,
} from "../../src/sports/basketball/standardMatch.js";
import {
	encodeStandardBasketballJournal,
	parseStandardBasketballJournal,
} from "../../src/sports/basketball/standardRecoveryJournal.js";

const district = "basketball.standard-senior-smaland-blekinge-2026-27.v1";
const fiba = "basketball.standard-senior-fiba-2026-v1-1.v1";
const roster = [1, 2, 3, 4, 5, 6];
const lineup = [1, 2, 3, 4, 5];
const journal =
	'{"version":1,"roster":[1,2,3,4,5,6],"lineup":[1,2,3,4,5],"actions":[]}';
const oldSnapshot = JSON.stringify({
	schemaVersion: 3,
	confirmed: true,
	profileId: district,
	savedWallMs: 1000,
	journal,
});
it("registers only the two explicit standard formats", () => {
	expect(STANDARD_BASKETBALL_PROFILES.map((p) => p.id)).toEqual([
		district,
		fiba,
	]);
	expect(standardBasketballProfile(fiba)).toMatchObject({
		onCourt: 5,
		maxRoster: 12,
		regulationPeriods: 4,
		quarterTicks: 6000,
		overtimeTicks: 3000,
		intervalMinutes: [2, 15, 2],
		overtimeIntervalMinutes: 2,
	});
	expect(() => standardBasketballProfile(undefined)).toThrow();
});
it.each([district, fiba] as const)(
	"keeps identity through journal, setup and recovery: %s",
	(id) => {
		const match = createStandardMatch(roster, lineup, id);
		expect(match.read().session.profileId).toBe(id);
		expect(encodeStandardBasketballJournal(match.read())).toBe(journal);
		expect(parseStandardBasketballJournal(journal, id)).toEqual({
			status: "valid",
			...match.read(),
		});
		const raw = encodeStandardBasketballSnapshot(match.read(), 1000);
		if (id === district) expect(raw).toBe(oldSnapshot);
		const parsed = parseStandardBasketballSnapshot(raw);
		if (parsed.kind !== "valid") throw new Error("Expected valid snapshot");
		expect(parsed.snapshot.profileId).toBe(id);
		const restored = restoreStandardMatch(parsed.snapshot.recording);
		restored.setStartingLineup([1, 2, 3, 4, 6]);
		expect(restored.read().session.profileId).toBe(id);
		expect(() =>
			restoreStandardMatch(
				parsed.snapshot.recording,
				id === district ? fiba : district,
			),
		).toThrow();
	},
);
it("separates selected general and confirmed local guidance", () => {
	const guidance = basketballPolicyGuidance({
		selectedId: fiba,
		confirmedId: district,
	});
	expect(guidance.confirmed?.profileId).toBe(district);
	expect(guidance.selected?.profileId).toBe(fiba);
	expect(guidance.selected?.entries.map((e) => e.source.id)).toEqual([
		"basketball.fiba.official-rules.2026-v1-1",
		"basketball.sbbf.competition-rules.2026-27.260923",
	]);
	expect(guidance.selected?.scope).toContain("Bekräfta");
});

it.each([district, fiba] as const)(
	"explains that a stopped senior clock is not sufficient for a legal substitution: %s",
	(id) => {
		const entries = basketballPolicyGuidance({ selectedId: id }).selected
			?.entries;
		expect(
			entries?.find(
				({ source }) =>
					source.id === "basketball.fiba.official-rules.2026-v1-1",
			),
		).toMatchObject({
			kind: "rule",
			summary: expect.stringContaining("En stoppad klocka räcker inte"),
		});
	},
);

it("rejects unknown runtime identities and unsupported envelope identity", () => {
	const invalid = "unsupported" as StandardBasketballProfileId;
	expect(() => createStandardMatch(roster, lineup, invalid)).toThrow();
	expect(parseStandardBasketballJournal(journal, invalid)).toEqual({
		status: "invalid",
	});
	const current = createStandardMatch(roster, lineup, district).read();
	const contradictory = {
		...current,
		session: { ...current.session, profileId: invalid },
	};
	expect(() => restoreStandardMatch(contradictory)).toThrow();
	expect(() => encodeStandardBasketballSnapshot(contradictory, 1000)).toThrow();
	expect(
		parseStandardBasketballSnapshot(oldSnapshot.replace(district, invalid)),
	).toEqual({ kind: "unsupported" });
});

it.each([district, fiba] as const)(
	"replays original observation bytes and repeated overtime for %s",
	(id) => {
		const match = createStandardMatch(roster, lineup, id);
		for (let period = 1; period <= 6; period++) {
			match.dispatch({ type: "start-period" });
			match.dispatch({
				type: "observe-clock",
				elapsedTicks: 0,
				clock: "running",
				coverage: "unknown",
			});
			match.dispatch({
				type: "observe-clock",
				elapsedTicks: period <= 4 ? 6000 : 3000,
				clock: "stopped",
				coverage: "confirmed-lineup",
			});
			match.dispatch({ type: "end-period" });
			if (period >= 4 && period < 6)
				match.dispatch({ type: "confirm-overtime" });
		}
		match.dispatch({ type: "confirm-end" });
		const raw = encodeStandardBasketballSnapshot(match.read(), 1000);
		const decoded = parseStandardBasketballSnapshot(raw);
		if (decoded.kind !== "valid") throw new Error("Expected valid snapshot");
		expect(decoded.snapshot.recording.session).toMatchObject({
			profileId: id,
			phase: "complete",
			measuredTicks: 30000,
		});
		expect(decoded.snapshot.recording.session).toEqual(match.read().session);
		expect(
			encodeStandardBasketballSnapshot(decoded.snapshot.recording, 1000),
		).toBe(raw);
	},
);

it("decodes an exact historical active district v3 fixture without changing its journal", () => {
	const activeJournal =
		'{"version":1,"roster":[1,2,3,4,5,6],"lineup":[1,2,3,4,5],"actions":[{"type":"start-period"},{"type":"observe-clock","elapsedTicks":0,"clock":"running","coverage":"unknown"},{"type":"observe-clock","elapsedTicks":1200,"clock":"stopped","coverage":"confirmed-lineup"}]}';
	const raw = JSON.stringify({
		schemaVersion: 3,
		confirmed: true,
		profileId: district,
		savedWallMs: 1000,
		journal: activeJournal,
	});
	const decoded = parseStandardBasketballSnapshot(raw);
	if (decoded.kind !== "valid") throw new Error("Expected valid snapshot");
	expect(decoded.snapshot.recording.session).toMatchObject({
		profileId: district,
		phase: "active",
		measuredTicks: 1200,
	});
	expect(encodeStandardBasketballJournal(decoded.snapshot.recording)).toBe(
		activeJournal,
	);
	expect(
		encodeStandardBasketballSnapshot(decoded.snapshot.recording, 1000),
	).toBe(raw);
	const edited = parseStandardBasketballSnapshot(raw.replace(district, fiba));
	if (edited.kind !== "valid")
		throw new Error("Expected equivalent supported format");
	expect(edited.snapshot.recording.session.profileId).toBe(fiba);
});
