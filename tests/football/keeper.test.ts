import { describe, expect, it } from "vitest";
import { outfieldCount } from "../../src/core/format.js";
import * as actual from "../../src/core/match.js";
import { changeKeeper } from "../../src/core/match.js";
import {
	applyElapsed,
	createSchedulerState,
	fairnessSpread,
	generateRotation,
} from "../../src/core/scheduler.js";
import type { MutableAssignment } from "../../src/core/types.js";
import { FORMATS, getFormat } from "../../src/sports/football/formations.js";

const FORMAT_7V7 = getFormat("7v7:2-3-1");

function ids(n: number): string[] {
	return Array.from({ length: n }, (_, i) => `p${i + 1}`);
}

function onPitch(assignment: { zones: Record<string, readonly string[]> }) {
	return Object.values(assignment.zones).flat();
}

describe("the goalkeeper and the rotation", () => {
	it("keeps the keeper out of the outfield and off the bench", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");
		const assignment = generateRotation(state);

		expect(onPitch(assignment)).not.toContain("p1");
		expect(assignment.bench).not.toContain("p1");
		expect(onPitch(assignment)).toHaveLength(6);
		expect(assignment.bench).toHaveLength(2);
	});

	it("counts the keeper's minutes as playtime, without an outfield zone", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(8), "p1");
		applyElapsed(state, generateRotation(state), 600);

		expect(state.players.p1?.totalSeconds).toBe(600);
		expect(state.players.p1?.zonesPlayed).toEqual([]);
	});

	it("needs enough outfield players besides the keeper", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(6), "p1");
		expect(() => generateRotation(state)).toThrow();
	});

	it.each(Object.keys(FORMATS))(
		"%s: the keeper stays in goal all match and fairness still holds",
		(formatId) => {
			const format = getFormat(formatId);
			const state = createSchedulerState(
				format,
				600,
				ids(outfieldCount(format) + 3),
				"p1",
			);
			for (let r = 0; r < 6; r++) {
				const assignment = generateRotation(state);
				expect(onPitch(assignment)).not.toContain("p1");
				applyElapsed(state, assignment, 600);
			}
			expect(state.players.p1?.totalSeconds).toBe(3600);
			// The keeper plays every minute; outfield players share the rest.
			const outfield = { ...state, order: state.order.slice(1) };
			expect(fairnessSpread(outfield)).toBeLessThanOrEqual(1200);
		},
	);
});

describe("changeKeeper", () => {
	/** p1 in goal; p2-p7 on the pitch; p8, p9 on the bench. */
	function match() {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");
		const assignment: MutableAssignment = {
			zones: { back: ["p2", "p3"], mid: ["p4", "p5", "p6"], fwd: ["p7"] },
			bench: ["p8", "p9"],
		};
		return { state, assignment };
	}

	it("assigns a bench player to an empty goal without losing an outfield seat", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(7), null);
		const assignment: MutableAssignment = {
			zones: { back: ["p1", "p2"], mid: ["p3", "p4", "p5"], fwd: ["p6"] },
			bench: ["p7"],
		};
		expect(changeKeeper(state, assignment, "p7")).toBe(true);
		expect(state.keeperId).toBe("p7");
		expect(assignment.bench).toEqual([]);
		expect([...onPitch(assignment), "p7"].sort()).toEqual(ids(7));
	});
	it("refuses a vacant goal pitch choice rather than guessing a bench cover", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(7), null);
		const assignment: MutableAssignment = {
			zones: { back: ["p1", "p2"], mid: ["p3", "p4", "p5"], fwd: ["p6"] },
			bench: ["p7"],
		};
		const before = structuredClone(assignment);
		expect(changeKeeper(state, assignment, "p1")).toBe(false);
		expect(state.keeperId).toBeNull();
		expect(assignment).toEqual(before);
	});

	it("leaves an empty goal unassigned if no player can cover the outfield seat", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(6), null);
		const assignment: MutableAssignment = {
			zones: { back: ["p1", "p2"], mid: ["p3", "p4", "p5"], fwd: ["p6"] },
			bench: [],
		};
		const before = structuredClone(assignment);
		expect(changeKeeper(state, assignment, "p1")).toBe(false);
		expect(state.keeperId).toBeNull();
		expect(assignment).toEqual(before);
	});

	it("brings a bench player into goal and sends the old keeper to the bench", () => {
		const { state, assignment } = match();

		changeKeeper(state, assignment, "p8");

		expect(state.keeperId).toBe("p8");
		expect(assignment.bench).toEqual(["p9", "p1"]);
		expect(onPitch(assignment)).toEqual(["p2", "p3", "p4", "p5", "p6", "p7"]);
	});

	it("lets the old keeper take the seat of an outfield player who goes in goal", () => {
		const { state, assignment } = match();

		changeKeeper(state, assignment, "p4");

		expect(state.keeperId).toBe("p4");
		expect(assignment.zones.mid).toEqual(["p1", "p5", "p6"]);
		expect(assignment.bench).toEqual(["p8", "p9"]);
	});

	it("refuses the change instead of guessing an eligible bench cover", () => {
		const { state, assignment } = match();
		state.players.p1?.zonesPlayed.push("back", "mid");
		const before = structuredClone(assignment);
		expect(changeKeeper(state, assignment, "p7")).toBe(false);
		expect(state.keeperId).toBe("p1");
		expect(assignment).toEqual(before);
	});

	it("refuses the change when nobody may take the seat, instead of playing one short", () => {
		const { state, assignment } = match();
		// Old keeper and both bench players have played back and mid, so none
		// may play in attack, where p7 would leave a seat.
		for (const id of ["p1", "p8", "p9"]) {
			state.players[id]?.zonesPlayed.push("back", "mid");
		}
		const before = structuredClone(assignment);

		expect(changeKeeper(state, assignment, "p7")).toBe(false);

		expect(state.keeperId).toBe("p1");
		expect(assignment).toEqual(before);
	});

	it("reports a successful change", () => {
		const { state, assignment } = match();
		expect(changeKeeper(state, assignment, "p8")).toBe(true);
	});

	it("does nothing when the chosen player is already in goal", () => {
		const { state, assignment } = match();
		const before = structuredClone(assignment);

		changeKeeper(state, assignment, "p1");

		expect(state.keeperId).toBe("p1");
		expect(assignment).toEqual(before);
	});

	it("never leaves anyone in two places", () => {
		for (const next of ["p4", "p7", "p8"]) {
			const { state, assignment } = match();
			changeKeeper(state, assignment, next);
			const everyone = [
				...onPitch(assignment),
				...assignment.bench,
				state.keeperId,
			];
			expect(new Set(everyone).size).toBe(everyone.length);
			expect(everyone).toHaveLength(9);
		}
	});
});

describe("prospective actual keeper and period assignment", () => {
	function current(keeperId: string | null = "p1") {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), keeperId);
		const assignment = actual.cloneAssignment(generateRotation(state));
		return { state, assignment };
	}
	it("creates an exact free next-period keeper/lineup pair without mutating actual", () => {
		const { state, assignment } = current();
		const before = structuredClone({ state, assignment });
		const candidate = actual.prospectiveFreePeriod(state, assignment, "p4");
		expect(candidate.kind).toBe("ready");
		if (candidate.kind !== "ready") throw new Error("Missing actual pair");
		expect(candidate.keeperId).toBe("p4");
		expect([
			...onPitch(candidate.assignment),
			...candidate.assignment.bench,
		]).toContain("p1");
		expect([
			...onPitch(candidate.assignment),
			...candidate.assignment.bench,
		]).not.toContain("p4");
		expect(
			actual.actualAssignmentValid(
				{ ...state, keeperId: candidate.keeperId },
				candidate.assignment,
			),
		).toBe(true);
		expect({ state, assignment }).toEqual(before);
	});
	it("rejects unknown, omitted, unavailable, sitting-out, invalid current or stale keeper selection", () => {
		const { state, assignment } = current();
		const missing = assignment.bench.pop();
		if (!missing) throw new Error("Missing bench player");
		expect(actual.prospectiveFreePeriod(state, assignment, missing)).toEqual({
			kind: "invalid",
		});
		expect(actual.prospectiveFreePeriod(state, assignment, "nobody")).toEqual({
			kind: "invalid",
		});
		expect(actual.prospectiveFreePeriod(state, assignment, null)).toEqual({
			kind: "invalid",
		});
		expect(
			actual.prospectiveKeeperChange(state, assignment, missing),
		).toBeNull();
		const p4 = state.players.p4;
		if (!p4) throw new Error("Missing player");
		p4.unavailable = true;
		const before = structuredClone({ state, assignment });
		expect(actual.prospectiveFreePeriod(state, assignment, "p4")).toEqual({
			kind: "invalid",
		});
		expect(actual.prospectiveKeeperChange(state, assignment, "p4")).toBeNull();
		expect({ state, assignment }).toEqual(before);
		const valid = current();
		expect(
			actual.prospectiveKeeperChange(valid.state, valid.assignment, "p4", [
				"p4",
			]),
		).toBeNull();
		const old = valid.state.players.p1;
		if (!old) throw new Error("Missing keeper");
		old.unavailable = true;
		expect(changeKeeper(valid.state, valid.assignment, "p8")).toBe(false);
	});
	it("returns an explicit sparse continuation candidate only for unchanged valid keeper after scheduler refusal", () => {
		for (const keeperId of ["p1", null]) {
			const state = createSchedulerState(FORMAT_7V7, 600, ids(5), keeperId);
			const assignment: MutableAssignment = {
				zones: { back: ["p2"], mid: ["p3"], fwd: [] },
				bench: ["p4", "p5", ...(keeperId === null ? ["p1"] : [])],
			};
			const before = structuredClone({ state, assignment });
			expect(actual.prospectiveFreePeriod(state, assignment, keeperId)).toEqual(
				{ kind: "retain-current", keeperId, assignment },
			);
			expect(actual.prospectiveFreePeriod(state, assignment, "p4")).toEqual({
				kind: "invalid",
			});
			expect({ state, assignment }).toEqual(before);
			assignment.bench.push("p2");
			expect(actual.prospectiveFreePeriod(state, assignment, keeperId)).toEqual(
				{ kind: "invalid" },
			);
		}
	});
	it("refuses repeated participants and invalid zones in a simultaneous break group", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");
		const assignment: MutableAssignment = {
			zones: { back: ["p2", "p3"], mid: ["p4", "p5", "p6"], fwd: ["p7"] },
			bench: ["p8", "p9"],
		};
		const first = { outId: "p2", inId: "p8", zoneId: "back" };
		const before = structuredClone({ state, assignment });
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				first,
				{ outId: "p8", inId: "p2", zoneId: "back" },
			]),
		).toBeNull();
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				first,
				{ outId: "p4", inId: "p2", zoneId: "mid" },
			]),
		).toBeNull();
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				{ ...first, zoneId: "__proto__" },
			]),
		).toBeNull();
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				first,
				{ outId: "p4", inId: "p9", zoneId: "mid" },
			]),
		).toEqual({
			zones: { back: ["p8", "p3"], mid: ["p9", "p5", "p6"], fwd: ["p7"] },
			bench: ["p2", "p4"],
		});
		expect({ state, assignment }).toEqual(before);
	});

	it("allows keeper decisions only before completion, and vacant selection only before kickoff in free play", () => {
		for (const phase of ["beforeKickoff", "playing", "periodBreak"] as const)
			expect(actual.keeperSelectionAllowed(phase, "p1", false)).toBe(true);
		expect(actual.keeperSelectionAllowed("finished", "p1", true)).toBe(false);
		expect(actual.keeperSelectionAllowed("finished", null, true)).toBe(false);
		expect(actual.keeperSelectionAllowed("beforeKickoff", null, true)).toBe(
			true,
		);
		expect(actual.keeperSelectionAllowed("beforeKickoff", null, false)).toBe(
			false,
		);
		expect(actual.keeperSelectionAllowed("playing", null, true)).toBe(false);
		expect(actual.keeperSelectionAllowed("periodBreak", null, true)).toBe(
			false,
		);
	});

	it("validates every limited break swap before committing any, preserving detached actual", () => {
		const { state, assignment } = current();
		const out = onPitch(assignment)[0];
		const zone = Object.keys(assignment.zones).find((z) =>
			assignment.zones[z]?.includes(out ?? ""),
		);
		const incoming = assignment.bench[0];
		if (!out || !zone || !incoming) throw new Error("Missing exact pair");
		const first = { outId: out, inId: incoming, zoneId: zone };
		const before = structuredClone({ state, assignment });
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				first,
				{ outId: "missing", inId: out, zoneId: zone },
			]),
		).toBeNull();
		expect({ state, assignment }).toEqual(before);
		expect(
			actual.prospectiveBreakAssignment(state, assignment, [
				first,
				null,
			] as unknown as (typeof first)[]),
		).toBeNull();
		expect({ state, assignment }).toEqual(before);
		const candidate = actual.prospectiveBreakAssignment(state, assignment, [
			first,
		]);
		expect(candidate?.zones[zone]).toContain(incoming);
		expect(candidate?.bench).toContain(out);
		expect({ state, assignment }).toEqual(before);
	});
});

it("retains an unrelated exact temporary rest when a confirmed keeper pairing affects another", () => {
	const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");
	const assignment: MutableAssignment = {
		zones: { back: ["p2", "p3"], mid: ["p4", "p5", "p6"], fwd: ["p7"] },
		bench: ["p8", "p9"],
	};
	const affected = actual.swapWithBench(assignment, "back", 0, 0, 30);
	const unrelated = actual.swapWithBench(assignment, "mid", 0, 1, 45);
	if (!affected || !unrelated) throw new Error("Missing exact rests");
	const before = structuredClone({ state, assignment });
	const candidate = actual.prospectiveKeeperChange(state, assignment, "p8");
	if (!candidate) throw new Error("Missing valid keeper pair");
	expect(
		actual.reconcileTempSwaps(candidate.assignment, [affected, unrelated], {
			...state,
			keeperId: candidate.keeperId,
		}),
	).toEqual([unrelated]);
	expect(unrelated.remainingSeconds).toBe(45);
	expect({ state, assignment }).toEqual(before);
});
