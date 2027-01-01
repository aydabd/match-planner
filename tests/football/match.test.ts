import { describe, expect, it } from "vitest";
import {
	actualAssignmentValid,
	actualChainAssignment,
	canCompleteActualRotation,
	cloneAssignment,
	exchangeAssignmentPlayers,
	formatTime,
	generateRotationSafe,
	lineupChanges,
	prospectiveMatchReset,
	reconcileTempSwaps,
	resetPlayers,
	revertTempSwap,
	swapPitchPositions,
	swapWithBench,
	takeOutForMatch,
	tickTempSwaps,
	undoTempSwaps,
} from "../../src/core/match.js";
import {
	applyElapsed,
	createSchedulerState,
	generateRotation,
	setUnavailable,
} from "../../src/core/scheduler.js";
import type {
	MutableAssignment,
	SchedulerState,
} from "../../src/core/types.js";
import { getFormat } from "../../src/sports/football/formations.js";

const FORMAT_7V7 = getFormat("7v7");

/** A fixed 7v7 lineup so every test reads the same way. */
function lineup(): MutableAssignment {
	return {
		zones: { back: ["b1", "b2"], mid: ["m1", "m2", "m3"], fwd: ["f1"] },
		bench: ["x1", "x2"],
	};
}

function stateFor(assignment: MutableAssignment): SchedulerState {
	const ids = [...Object.values(assignment.zones).flat(), ...assignment.bench];
	return createSchedulerState(FORMAT_7V7, 600, ids);
}

describe("formatTime", () => {
	it.each([
		[0, "00:00"],
		[5, "00:05"],
		[75, "01:15"],
		[600, "10:00"],
		[3599, "59:59"],
		[59.9, "00:59"],
	])("formats %s seconds as %s", (seconds, expected) => {
		expect(formatTime(seconds)).toBe(expected);
	});
});

describe("cloneAssignment", () => {
	it("copies the lineup so edits never leak back into the rotation", () => {
		const rotation = generateRotation(
			createSchedulerState(FORMAT_7V7, 600, ["a", "b", "c", "d", "e", "f"]),
		);
		const copy = cloneAssignment(rotation);
		copy.zones.mid?.push("extra");
		copy.bench.push("extra");
		expect(rotation.zones.mid).not.toContain("extra");
		expect(rotation.bench).not.toContain("extra");
	});
});

describe("generateRotationSafe", () => {
	it("returns the normal rotation when one is possible", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, [
			"a",
			"b",
			"c",
			"d",
			"e",
			"f",
		]);
		expect(generateRotationSafe(state)).toEqual(generateRotation(state));
	});

	it("puts everyone on the bench instead of throwing when the squad is too small", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ["a", "b", "c"]);
		expect(generateRotationSafe(state)).toEqual({
			zones: { back: [], mid: [], fwd: [] },
			bench: ["a", "b", "c"],
		});
	});
});

describe("lineupChanges", () => {
	it("lists who comes on and who goes off", () => {
		const next = lineup();
		next.zones.mid = ["m1", "x1", "m3"];
		next.zones.fwd = ["x2"];
		expect(lineupChanges(lineup(), next)).toEqual({
			comingIn: ["x1", "x2"],
			goingOut: ["m2", "f1"],
		});
	});

	it("ignores players who only change zone", () => {
		const next = lineup();
		next.zones.mid = ["m1", "m2", "f1"];
		next.zones.fwd = ["m3"];
		expect(lineupChanges(lineup(), next)).toEqual({
			comingIn: [],
			goingOut: [],
		});
	});
});

describe("swapPitchPositions", () => {
	it("exchanges two outfield positions while preserving the bench", () => {
		const assignment = lineup();
		expect(
			swapPitchPositions(
				assignment,
				{ zoneId: "back", idx: 1 },
				{ zoneId: "fwd", idx: 0 },
			),
		).toBe(true);
		expect(assignment).toEqual({
			zones: { back: ["b1", "f1"], mid: ["m1", "m2", "m3"], fwd: ["b2"] },
			bench: ["x1", "x2"],
		});
	});

	it("does not mutate the lineup when a position is missing or the same", () => {
		const assignment = lineup();
		const seat = { zoneId: "back", idx: 0 };
		expect(swapPitchPositions(assignment, seat, seat)).toBe(false);
		expect(
			swapPitchPositions(assignment, seat, { zoneId: "fwd", idx: 9 }),
		).toBe(false);
		expect(
			swapPitchPositions(assignment, { zoneId: "absent", idx: 0 }, seat),
		).toBe(false);
		expect(assignment).toEqual(lineup());
	});
});

describe("swapWithBench", () => {
	it("swaps the pitch and bench players in place", () => {
		const assignment = lineup();
		swapWithBench(assignment, "mid", 1, 0, null);
		expect(assignment.zones.mid).toEqual(["m1", "x1", "m3"]);
		expect(assignment.bench).toEqual(["m2", "x2"]);
	});

	it("returns a temporary swap to undo later when given a duration", () => {
		expect(swapWithBench(lineup(), "mid", 1, 0, 120)).toEqual({
			zoneId: "mid",
			idx: 1,
			outId: "m2",
			inId: "x1",
			remainingSeconds: 120,
		});
	});

	it("returns null for a swap that lasts until the next rotation", () => {
		expect(swapWithBench(lineup(), "mid", 1, 0, null)).toBeNull();
	});

	it("does nothing when a slot is empty", () => {
		const assignment = lineup();
		expect(swapWithBench(assignment, "mid", 9, 0, 60)).toBeUndefined();
		expect(swapWithBench(assignment, "mid", 0, 9, 60)).toBeUndefined();
		expect(swapWithBench(assignment, "nope", 0, 0, 60)).toBeUndefined();
		expect(assignment).toEqual(lineup());
	});
});

describe("temporary swaps", () => {
	it("counts down and puts the original player back when time runs out", () => {
		const assignment = lineup();
		const swap = swapWithBench(assignment, "back", 0, 1, 3);
		if (!swap) throw new Error("expected a temporary swap");

		let running = tickTempSwaps(assignment, [swap], 2, stateFor(lineup()));
		expect(running).toHaveLength(1);
		expect(running[0]?.remainingSeconds).toBe(1);
		expect(assignment.zones.back).toEqual(["x2", "b2"]);

		running = tickTempSwaps(assignment, running, 1, stateFor(lineup()));
		expect(running).toEqual([]);
		expect(assignment).toEqual(lineup());
	});

	it("does not overwrite a slot the coach has changed since", () => {
		const assignment = lineup();
		const swap = swapWithBench(assignment, "back", 0, 0, 60);
		if (!swap) throw new Error("expected a temporary swap");
		// Coach puts x2 in for x1 before the temporary swap ends.
		swapWithBench(assignment, "back", 0, 1, null);

		revertTempSwap(assignment, swap, stateFor(lineup()));
		expect(assignment.zones.back).toEqual(["x2", "b2"]);
	});

	it("leaves the lineup alone if the original player is already back on the pitch elsewhere", () => {
		const assignment = lineup();
		const swap = swapWithBench(assignment, "fwd", 0, 0, 60);
		if (!swap) throw new Error("expected a temporary swap");
		// While f1 rests, the coach brings f1 back on in midfield for m1.
		swapWithBench(assignment, "mid", 0, assignment.bench.indexOf("f1"), null);

		revertTempSwap(assignment, swap, stateFor(lineup()));

		expect(assignment.zones.fwd).toEqual(["x1"]);
		expect(assignment.zones.mid).toEqual(["f1", "m2", "m3"]);
		const everyone = [
			...Object.values(assignment.zones).flat(),
			...assignment.bench,
		];
		expect(new Set(everyone).size).toBe(everyone.length);
	});

	it("sends the substitute back to the bench without duplicating anyone", () => {
		// Regression: the revert used to look for the substitute on the bench,
		// so the original player ended up on the bench twice and the
		// substitute vanished from the lineup.
		const assignment = lineup();
		const swap = swapWithBench(assignment, "fwd", 0, 0, 60);
		if (!swap) throw new Error("expected a temporary swap");

		revertTempSwap(assignment, swap, stateFor(lineup()));
		expect(assignment.zones.fwd).toEqual(["f1"]);
		expect(assignment.bench).toEqual(["x1", "x2"]);
	});

	it("does not return an original player who no longer has a bench seat", () => {
		const assignment = lineup();
		const swap = swapWithBench(assignment, "fwd", 0, 0, 60);
		if (!swap) throw new Error("expected a temporary swap");
		assignment.bench = assignment.bench.filter((id) => id !== "f1");

		revertTempSwap(assignment, swap, stateFor(lineup()));
		expect(assignment.zones.fwd).toEqual(["x1"]);
		expect(assignment.bench).toEqual(["x2"]);
	});

	it("returns updated swaps without changing the ones passed in", () => {
		const assignment = lineup();
		const swap = swapWithBench(assignment, "back", 0, 0, 60);
		if (!swap) throw new Error("expected a temporary swap");
		const original = Object.freeze({ ...swap });

		const [running] = tickTempSwaps(
			assignment,
			[original],
			10,
			stateFor(lineup()),
		);

		expect(running?.remainingSeconds).toBe(50);
		expect(original.remainingSeconds).toBe(60);
	});

	it("undoes every running swap at once", () => {
		const assignment = lineup();
		const swaps = [
			swapWithBench(assignment, "back", 0, 0, 60),
			swapWithBench(assignment, "fwd", 0, 1, 300),
		].filter((s) => s != null);

		undoTempSwaps(assignment, swaps, stateFor(lineup()));
		expect(assignment).toEqual(lineup());
	});
});

describe("takeOutForMatch", () => {
	it("marks the player unavailable and brings on the bench player with least playtime", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		// x1 has played more than x2, so x2 should cover.
		applyElapsed(state, { zones: { mid: ["x1"] }, bench: [] }, 300);

		const cover = takeOutForMatch(state, assignment, "fwd", 0);

		expect(cover).toBe("x2");
		expect(state.players.f1?.unavailable).toBe(true);
		expect(assignment.zones.fwd).toEqual(["x2"]);
		expect(assignment.bench).toEqual(["x1"]);
	});

	it("skips bench players who are already out of the match", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		setUnavailable(state, "x1", true);

		expect(takeOutForMatch(state, assignment, "mid", 0)).toBe("x2");
	});

	it("plays one short when nobody is left on the bench", () => {
		const assignment = lineup();
		assignment.bench = [];
		const state = stateFor(assignment);

		expect(takeOutForMatch(state, assignment, "mid", 1)).toBeUndefined();
		expect(assignment.zones.mid).toEqual(["m1", "m3"]);
		expect(state.players.m2?.unavailable).toBe(true);
	});

	it("does nothing for an empty slot", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		expect(takeOutForMatch(state, assignment, "mid", 9)).toBeUndefined();
		expect(assignment).toEqual(lineup());
	});
});

describe("resetPlayers", () => {
	it("clears playtime, zone history and injuries but keeps the squad", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		applyElapsed(state, assignment, 600);
		setUnavailable(state, "x1", true);

		resetPlayers(state);

		expect(state.order).toHaveLength(8);
		for (const id of state.order) {
			expect(state.players[id]).toEqual({
				id,
				totalSeconds: 0,
				zonesPlayed: [],
				loadInARow: 0,
				unavailable: false,
			});
		}
	});
});

describe("prospective match reset", () => {
	function limitedReset() {
		const kickoff = lineup();
		const state = stateFor(kickoff);
		state.order.push("keeper", "sitting");
		for (const id of ["keeper", "sitting"])
			state.players[id] = {
				id,
				totalSeconds: 0,
				zonesPlayed: [],
				loadInARow: 0,
				unavailable: false,
			};
		state.keeperId = "x1";
		return {
			state,
			original: { kickoff, kickoffKeeperId: "keeper", sittingOut: ["sitting"] },
		};
	}

	it("restores the original limited keeper and lineup in a detached new match, including a withdrawn player", () => {
		const { state, original } = limitedReset();
		applyElapsed(
			state,
			{ zones: original.kickoff.zones, bench: ["keeper", "x2"] },
			600,
		);
		setUnavailable(state, "b1", true);
		const before = structuredClone(state);
		const originalBefore = structuredClone(original);
		const reset = prospectiveMatchReset(state, original);
		expect(reset?.state.keeperId).toBe("keeper");
		expect(reset?.assignment).toEqual(original.kickoff);
		expect(reset?.state.players.b1).toEqual({
			id: "b1",
			totalSeconds: 0,
			zonesPlayed: [],
			loadInARow: 0,
			unavailable: false,
		});
		expect(state).toEqual(before);
		if (!reset) throw new Error("expected valid reset");
		reset.assignment.bench.pop();
		expect(original).toEqual(originalBefore);
	});

	it("retains explicit untracked keeper when the original partition contains every player", () => {
		const kickoff = lineup();
		const state = stateFor(kickoff);
		expect(
			prospectiveMatchReset(state, {
				kickoff,
				kickoffKeeperId: null,
				sittingOut: [],
			})?.assignment,
		).toEqual(kickoff);
	});

	it.each([
		"legacy",
		"unknown keeper",
		"duplicate keeper",
		"sitting keeper",
		"missing keeper",
		"late arrival",
		"duplicate sitting",
		"missing sitting",
		"unknown sitting",
		"overlap sitting",
		"invalid zone",
		"missing pitch member",
		"missing full zone with roster intact",
		"short full zone with roster intact",
	] as const)("rejects %s without changing current facts", (reason) => {
		const { state, original } = limitedReset();
		const before = structuredClone(state);
		const proposed: {
			kickoff: MutableAssignment;
			kickoffKeeperId?: string | null;
			sittingOut: string[];
		} = original;
		switch (reason) {
			case "legacy":
				delete proposed.kickoffKeeperId;
				break;
			case "unknown keeper":
				proposed.kickoffKeeperId = "unknown";
				break;
			case "duplicate keeper":
				proposed.kickoffKeeperId = "x1";
				break;
			case "sitting keeper":
				proposed.kickoffKeeperId = "sitting";
				break;
			case "missing keeper":
				proposed.kickoffKeeperId = null;
				break;
			case "late arrival":
				state.order.push("late");
				state.players.late = {
					id: "late",
					totalSeconds: 0,
					zonesPlayed: [],
					loadInARow: 0,
					unavailable: false,
				};
				break;
			case "duplicate sitting":
				proposed.sittingOut.push("sitting");
				break;
			case "missing sitting":
				proposed.sittingOut = [];
				break;
			case "unknown sitting":
				proposed.sittingOut = ["unknown"];
				break;
			case "overlap sitting":
				proposed.sittingOut.push("x2");
				break;
			case "invalid zone":
				proposed.kickoff.zones.unknown = ["b1"];
				break;
			case "missing pitch member":
				proposed.kickoff.zones.back?.pop();
				break;
			case "missing full zone with roster intact":
				proposed.kickoff.bench.push(...(proposed.kickoff.zones.back ?? []));
				delete proposed.kickoff.zones.back;
				break;
			case "short full zone with roster intact": {
				const player = proposed.kickoff.zones.back?.pop();
				if (player === undefined) throw new Error("expected occupied zone");
				proposed.kickoff.bench.push(player);
				break;
			}
		}
		const current = reason === "late arrival" ? structuredClone(state) : before;
		expect(prospectiveMatchReset(state, proposed)).toBeNull();
		expect(state).toEqual(current);
	});

	it("free reset creates a full deterministic assignment without clearing live accounting", () => {
		const state = stateFor(lineup());
		applyElapsed(state, lineup(), 600);
		setUnavailable(state, "x1", true);
		const before = structuredClone(state);
		const candidate = prospectiveMatchReset(state, null);
		expect(candidate?.assignment).toEqual(generateRotation(stateFor(lineup())));
		expect(candidate?.state.players.x1?.unavailable).toBe(false);
		expect(state).toEqual(before);
	});

	it("free reset refuses a squad too small for a full rotation or an unknown keeper", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ["a", "b"]);
		expect(prospectiveMatchReset(state, null)).toBeNull();
		const invalid = stateFor(lineup());
		invalid.keeperId = "unknown";
		expect(prospectiveMatchReset(invalid, null)).toBeNull();
	});
});

describe("exchangeAssignmentPlayers", () => {
	it("exchanges positions or bench seats by player without duplicate players", () => {
		const a = lineup();
		expect(exchangeAssignmentPlayers(a, "x1", "f1")).toBe(true);
		expect(a.zones.fwd).toEqual(["x1"]);
		expect(a.bench).toEqual(["f1", "x2"]);
		expect(exchangeAssignmentPlayers(a, "x1", "b1")).toBe(true);
		expect(a.zones.fwd).toEqual(["b1"]);
		expect(a.zones.back).toEqual(["x1", "b2"]);
	});
	it("rejects unknown, identical and bench-only exchanges", () => {
		const a = lineup();
		expect(exchangeAssignmentPlayers(a, "x1", "x2")).toBe(false);
		expect(exchangeAssignmentPlayers(a, "b1", "b1")).toBe(false);
		expect(exchangeAssignmentPlayers(a, "missing", "b1")).toBe(false);
		expect(a).toEqual(lineup());
	});
});

describe("actual assignment integrity", () => {
	it("accepts sparse assignments and an explicitly untracked keeper", () => {
		const state = stateFor(lineup());
		expect(
			actualAssignmentValid(state, { zones: { mid: ["m1"] }, bench: [] }),
		).toBe(true);
	});

	it("rejects duplicate, unknown, unavailable, sitting-out, keeper and oversized membership", () => {
		const state = stateFor(lineup());
		const invalid = [
			{ zones: { mid: ["m1", "m1"] }, bench: [] },
			{ zones: { mid: ["unknown"] }, bench: [] },
			{ zones: { mid: ["m1"] }, bench: ["m1"] },
			{ zones: { mid: ["m1", "m2", "m3", "b1"] }, bench: [] },
			{ zones: { unknown: ["m1"] }, bench: [] },
		];
		for (const assignment of invalid)
			expect(actualAssignmentValid(state, assignment)).toBe(false);
		expect(actualAssignmentValid(state, lineup(), ["x2"])).toBe(false);
		state.keeperId = "b1";
		expect(actualAssignmentValid(state, lineup())).toBe(false);
		state.keeperId = null;
		setUnavailable(state, "x1", true);
		expect(actualAssignmentValid(state, lineup())).toBe(false);
	});

	it("discards stale and overlapping rests, retaining an unrelated rest exactly", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		const first = swapWithBench(assignment, "back", 0, 0, 60);
		const second = swapWithBench(assignment, "fwd", 0, 1, 120);
		if (!first || !second) throw new Error("Missing rests");
		const conflicting = { ...first, remainingSeconds: 30 };
		expect(
			reconcileTempSwaps(assignment, [first, conflicting, second], state),
		).toEqual([second]);
		expect(
			reconcileTempSwaps(
				assignment,
				[{ ...first, remainingSeconds: -1 }, second],
				state,
			),
		).toEqual([second]);
		expect(
			tickTempSwaps(assignment, [first, conflicting, second], 60, state),
		).toEqual([{ ...second, remainingSeconds: 60 }]);
		expect(assignment.zones.back).toEqual(["x1", "b2"]);
	});

	it("refuses a return when the resting player is now keeper or unavailable", () => {
		const assignment = lineup();
		const state = stateFor(assignment);
		const swap = swapWithBench(assignment, "back", 0, 0, 10);
		if (!swap) throw new Error("Missing rest");
		assignment.bench = assignment.bench.filter((id) => id !== swap.outId);
		state.keeperId = swap.outId;
		const before = structuredClone(assignment);
		expect(revertTempSwap(assignment, swap, state)).toBe(false);
		expect(assignment).toEqual(before);
		state.keeperId = null;
		setUnavailable(state, swap.outId, true);
		expect(undoTempSwaps(assignment, [swap], state)).toBe(false);
		expect(assignment).toEqual(before);
	});

	it("only puts explicitly available nonkeeper players on the setup fallback bench", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ["a", "b", "c"], "a");
		setUnavailable(state, "b", true);
		expect(generateRotationSafe(state)).toEqual({
			zones: { back: [], mid: [], fwd: [] },
			bench: ["c"],
		});
	});
});

describe("actual chain confirmation", () => {
	it("returns a validated candidate without mutating actual membership", () => {
		const actual = lineup();
		const state = stateFor(actual);
		const chain = { zoneId: "back", inId: "x1", outId: "b1", moves: [] };
		const candidate = actualChainAssignment(state, actual, chain);
		expect(candidate?.zones.back).toEqual(["x1", "b2"]);
		expect(actual).toEqual(lineup());
		if (!candidate) throw new Error("Missing valid actual movement");
		expect(canCompleteActualRotation(state, actual, candidate)).toBe(false);
		expect(canCompleteActualRotation(state, candidate, candidate)).toBe(true);
	});

	it("rejects a stale chain or a finish with an unconfirmed entrant", () => {
		const actual = lineup();
		const state = stateFor(actual);
		const stale = { zoneId: "fwd", inId: "x1", outId: "b1", moves: [] };
		expect(actualChainAssignment(state, actual, stale)).toBeNull();
		const next = structuredClone(actual);
		next.zones.fwd = ["x2"];
		next.bench = ["x1", "f1"];
		expect(canCompleteActualRotation(state, actual, next)).toBe(false);
		expect(actual).toEqual(lineup());
	});
});
