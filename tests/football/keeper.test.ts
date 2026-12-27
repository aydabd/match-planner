import { describe, expect, it } from "vitest";
import { outfieldCount } from "../../src/core/format.js";
import { assignKeeper, changeKeeper } from "../../src/core/match.js";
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

	it.each(["p7", "p1"])(
		"assigns %s to an empty goal without losing an outfield seat",
		(next) => {
			const state = createSchedulerState(FORMAT_7V7, 600, ids(7), null);
			const assignment: MutableAssignment = {
				zones: { back: ["p1", "p2"], mid: ["p3", "p4", "p5"], fwd: ["p6"] },
				bench: ["p7"],
			};
			expect(changeKeeper(state, assignment, next)).toBe(true);
			expect(state.keeperId).toBe(next);
			expect(assignment.bench).toEqual([]);
			expect([...onPitch(assignment), next].sort()).toEqual(ids(7));
		},
	);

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

	it("fills the seat from the bench if the old keeper may not play there", () => {
		const { state, assignment } = match();
		// The old keeper has played back and mid; attack is not adjacent to back.
		state.players.p1?.zonesPlayed.push("back", "mid");

		changeKeeper(state, assignment, "p7");

		expect(state.keeperId).toBe("p7");
		expect(assignment.zones.fwd).toEqual(["p8"]);
		expect(assignment.bench).toEqual(["p9", "p1"]);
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

describe("assignKeeper (at a period break, before the next lineup)", () => {
	it("puts the player in goal and lets the old keeper join the rotation", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");

		expect(assignKeeper(state, "p4")).toBe(true);

		expect(state.keeperId).toBe("p4");
		const next = generateRotation(state);
		expect([...onPitch(next), ...next.bench]).toContain("p1");
		expect([...onPitch(next), ...next.bench]).not.toContain("p4");
	});

	it("refuses a player who is out of the match or unknown", () => {
		const state = createSchedulerState(FORMAT_7V7, 600, ids(9), "p1");
		if (state.players.p4) state.players.p4.unavailable = true;

		expect(assignKeeper(state, "p4")).toBe(false);
		expect(assignKeeper(state, "nobody")).toBe(false);
		expect(state.keeperId).toBe("p1");
	});
});
