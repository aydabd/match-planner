import { expect, it } from "vitest";
import { STANDARD_BASKETBALL_PROFILES } from "../../src/sports/basketball/policy.js";
import {
	createStandardMatch,
	restoreStandardMatch,
} from "../../src/sports/basketball/standardMatch.js";
import { createStandardCoachEstimate } from "../../src/sports/basketball/standardMatchView.js";

for (const profile of STANDARD_BASKETBALL_PROFILES) {
	it(`estimates only from explicit observations and never records playing time: ${profile.id}`, () => {
		let now = 1000;
		const estimate = createStandardCoachEstimate(() => now);
		const match = createStandardMatch(
			[1, 2, 3, 4, 5, 6],
			[1, 2, 3, 4, 5],
			profile.id,
		);
		const read = () => match.read().session;
		const remaining = () => estimate.remaining(read(), match.needsSync());
		const observe = (
			elapsedTicks: number,
			clock: "running" | "stopped" | "unknown",
		) => {
			match.dispatch({
				type: "observe-clock",
				elapsedTicks,
				clock,
				coverage: "unknown",
			});
			estimate.observe(read());
		};
		match.dispatch({ type: "start-period" });
		expect(remaining()).toBeUndefined();
		observe(0, "running");
		const recording = match.read();
		now += 60000;
		expect(remaining()).toBe(5400);
		expect(match.read()).toBe(recording);
		match.dispatch({
			type: "record-lineup",
			lineup: [1, 2, 3, 4, 6],
			at: 0,
			opportunity: "unknown",
		});
		expect(remaining()).toBe(5400);
		observe(500, "stopped");
		now += 60000;
		expect(remaining()).toBe(5500);
		expect(read().measuredTicks).toBe(0);
		observe(500, "running");
		now += 900000;
		expect(remaining()).toBe(0);
		expect(read().periodElapsedTicks).toBe(500);
		expect(read().phase).toBe("active");
		estimate.invalidate();
		expect(remaining()).toBeUndefined();
		observe(500, "running");
		expect(remaining()).toBe(5500);
		expect(estimate.remaining(read(), true)).toBeUndefined();
		observe(500, "unknown");
		expect(remaining()).toBeUndefined();
	});

	it(`caps overtime independently and invalidates across boundaries: ${profile.id}`, () => {
		let now = 0;
		const estimate = createStandardCoachEstimate(() => now);
		const match = createStandardMatch(
			[1, 2, 3, 4, 5],
			[1, 2, 3, 4, 5],
			profile.id,
		);
		const read = () => match.read().session;
		for (let period = 1; period <= 4; period++) {
			match.dispatch({ type: "start-period" });
			match.dispatch({
				type: "observe-clock",
				elapsedTicks: 6000,
				clock: "stopped",
				coverage: "unknown",
			});
			estimate.observe(read());
			expect(estimate.remaining(read(), false)).toBe(0);
			match.dispatch({ type: "end-period" });
			expect(estimate.remaining(read(), false)).toBeUndefined();
		}
		match.dispatch({ type: "confirm-overtime" });
		match.dispatch({ type: "start-period" });
		expect(estimate.remaining(read(), false)).toBeUndefined();
		match.dispatch({
			type: "observe-clock",
			elapsedTicks: 0,
			clock: "running",
			coverage: "unknown",
		});
		estimate.observe(read());
		expect(estimate.remaining(read(), false)).toBe(3000);
		now += 310000;
		expect(estimate.remaining(read(), false)).toBe(0);
		expect(read().periodElapsedTicks).toBe(0);
		expect(read().measuredTicks).toBe(0);
	});
}

it("requires a fresh resynchronization and does not infer a recovered gap", () => {
	let now = 0;
	const original = createStandardMatch(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		STANDARD_BASKETBALL_PROFILES[0].id,
	);
	original.dispatch({ type: "start-period" });
	original.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	const restored = restoreStandardMatch(original.read());
	const estimate = createStandardCoachEstimate(() => now);
	expect(
		estimate.remaining(restored.read().session, restored.needsSync()),
	).toBeUndefined();
	now += 60000;
	restored.dispatch({
		type: "resynchronize",
		period: 1,
		elapsedTicks: 500,
		clock: "running",
		lineup: [1, 2, 3, 4, 5],
	});
	estimate.observe(restored.read().session);
	now += 1000;
	expect(
		estimate.remaining(restored.read().session, restored.needsSync()),
	).toBe(5490);
	expect(restored.read().session.measuredTicks).toBe(0);
	restored.dispatch({
		type: "correct-clock",
		elapsedTicks: 400,
		clock: "stopped",
	});
	estimate.observe(restored.read().session);
	now += 60000;
	expect(
		estimate.remaining(restored.read().session, restored.needsSync()),
	).toBe(5600);
	expect(restored.read().session.measuredTicks).toBe(0);
});
