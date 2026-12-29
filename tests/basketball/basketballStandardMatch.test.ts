import { expect, it } from "vitest";
import {
	basketballProfile,
	STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27 as senior,
} from "../../src/sports/basketball/policy.js";
import {
	encodeStandardBasketballSnapshot,
	parseStandardBasketballSnapshot,
} from "../../src/sports/basketball/recoverySnapshot.js";
import {
	createStandardMatch,
	restoreStandardMatch,
} from "../../src/sports/basketball/standardMatch.js";
import {
	standardDuration,
	standardMatchView,
} from "../../src/sports/basketball/standardMatchView.js";

it("keeps the explicit senior scope outside Easy Basket history and sessions", () => {
	expect(senior).toMatchObject({
		id: "basketball.standard-senior-smaland-blekinge-2026-27.v1",
		season: "2026–27",
		onCourt: 5,
		maxRoster: 12,
		regulationPeriods: 4,
		quarterTicks: 6000,
		overtimeTicks: 3000,
		intervalMinutes: [2, 15, 2],
		overtimeIntervalMinutes: 2,
	});
	expect(() => basketballProfile(senior.id)).toThrow();
});

it("restores only historical observations and requires explicit synchronization", () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	match.dispatch({ type: "start-period" });
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 1200,
		clock: "running",
		coverage: "confirmed-lineup",
	});
	const raw = encodeStandardBasketballSnapshot(match.read(), 1000);
	const decoded = parseStandardBasketballSnapshot(raw);
	if (decoded.kind !== "valid") throw new Error("Expected valid snapshot");
	const restored = restoreStandardMatch(decoded.snapshot.recording);
	expect(restored.read().session.measuredTicks).toBe(1200);
	expect(restored.needsSync()).toBe(true);
	expect(() =>
		restored.dispatch({
			type: "resynchronize",
			period: 2,
			elapsedTicks: 1500,
			clock: "stopped",
			lineup: [1, 2, 3, 4, 5],
		}),
	).toThrow();
	expect(() =>
		restored.dispatch({
			type: "observe-clock",
			elapsedTicks: 1500,
			clock: "stopped",
			coverage: "confirmed-lineup",
		}),
	).toThrow();
	restored.dispatch({
		type: "resynchronize",
		period: 1,
		elapsedTicks: 1500,
		clock: "stopped",
		lineup: [1, 2, 3, 4, 6],
	});
	expect(restored.read().session).toMatchObject({
		measuredTicks: 1200,
		participationQuality: "partial",
		lineup: [1, 2, 3, 4, 6],
	});
	expect(restored.needsSync()).toBe(false);
	expect(
		parseStandardBasketballSnapshot(raw.replace(senior.id, "unsupported")),
	).toEqual({ kind: "unsupported" });
	expect(
		parseStandardBasketballSnapshot(
			raw.replace('"confirmed":true', '"confirmed":true,"name":"private"'),
		),
	).toEqual({ kind: "invalid" });
	expect(parseStandardBasketballSnapshot(`${raw} `)).toEqual({
		kind: "invalid",
	});
});

it("locks historical boundaries until confirmed and allows an incomplete finish", () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	match.dispatch({ type: "start-period" });
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 6000,
		clock: "stopped",
		coverage: "confirmed-lineup",
	});
	match.dispatch({ type: "end-period" });
	const restored = restoreStandardMatch(match.read());
	expect(restored.needsSync()).toBe(true);
	expect(() => restored.dispatch({ type: "start-period" })).toThrow();
	expect(() => restored.confirmBoundary(2, true)).toThrow();
	expect(() => restored.confirmBoundary(1, false)).toThrow();
	expect(() =>
		restored.dispatch({
			type: "resynchronize",
			period: 1,
			elapsedTicks: 6000,
			clock: "stopped",
			lineup: [1, 2, 3, 4, 5],
		}),
	).toThrow();
	expect(restored.needsSync()).toBe(true);
	restored.confirmBoundary(1, true);
	expect(restored.read().session.recoveryGaps).toHaveLength(1);
	expect(restored.read().session.participationQuality).toBe("partial");
	restored.dispatch({ type: "start-period" });
	expect(restored.read().session.period).toBe(2);
	const interrupted = restoreStandardMatch(restored.read());
	interrupted.dispatch({ type: "finish-incomplete" });
	expect(interrupted.read().session).toMatchObject({
		phase: "incomplete",
		participationQuality: "partial",
	});
});

it("projects only confirmed play and rest, including short-handed lineup and uncertain time", () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	match.setStartingLineup([1, 2, 3, 4, 6]);
	expect(match.read().session.lineup).toEqual([1, 2, 3, 4, 6]);
	match.dispatch({ type: "start-period" });
	expect(() => match.setStartingLineup([1, 2, 3, 4, 5])).toThrow();
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 601,
		clock: "stopped",
		coverage: "confirmed-lineup",
	});
	match.dispatch({
		type: "record-lineup",
		at: 601,
		lineup: [1, 2, 3, 4],
		opportunity: "denied",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 800,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 1400,
		clock: "stopped",
		coverage: "confirmed-lineup",
	});
	match.dispatch({
		type: "correct-clock",
		elapsedTicks: 1300,
		clock: "stopped",
	});
	const view = standardMatchView(match.read().session, false, String);
	expect(view).toMatchObject({
		elapsed: "02:00.1",
		unmeasured: "00:19.9",
		denied: 1,
		matched: 0,
		unknown: 0,
		corrections: 1,
		quality: "Ofullständig mätning",
	});
	expect(view.measured).toEqual([
		...[1, 2, 3, 4].map((id) => ({ id, played: "02:00.1", rest: "00:00" })),
		{ id: 5, played: "00:00", rest: "02:00.1" },
		{ id: 6, played: "01:00.1", rest: "01:00" },
	]);
	expect(view.events[0]).toContain("6 ut");
	expect(standardDuration(600)).toBe("01:00");
});

it("measures four quarters and two explicitly confirmed overtimes without interval or wall credit", () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	const read = () =>
		standardMatchView(match.read().session, match.needsSync(), String);
	expect(read()).toMatchObject({
		status: "Redo",
		canStart: true,
		canEnd: false,
		remaining: 6000,
	});
	for (let period = 1; period <= 6; period++) {
		if (period > 4) {
			expect(read().canDecideEnd).toBe(true);
			match.dispatch({ type: "confirm-overtime" });
			expect(read().status).toBe("Periodpaus · 2 min");
		}
		match.dispatch({ type: "start-period" });
		expect(read().status).toContain("Ej observerad");
		const ticks = period <= 4 ? 6000 : 3000;
		match.dispatch({
			type: "observe-clock",
			elapsedTicks: 0,
			clock: "running",
			coverage: "unknown",
		});
		expect(read().status).toContain("går");
		if (period === 1) {
			match.dispatch({
				type: "observe-clock",
				elapsedTicks: 1200,
				clock: "stopped",
				coverage: "confirmed-lineup",
			});
			expect(read().status).toContain("stoppad");
			match.dispatch({
				type: "record-lineup",
				at: 1200,
				lineup: [2, 3, 4, 5, 6],
				opportunity: "confirmed",
			});
			match.dispatch({
				type: "observe-clock",
				elapsedTicks: 1200,
				clock: "running",
				coverage: "unknown",
			});
		}
		match.dispatch({
			type: "observe-clock",
			elapsedTicks: ticks,
			clock: "stopped",
			coverage: "confirmed-lineup",
		});
		expect(read()).toMatchObject({ canEnd: true, remaining: 0 });
		match.dispatch({ type: "end-period" });
		if (period === 2) expect(read().status).toBe("Periodpaus · 15 min");
	}
	expect(read()).toMatchObject({
		elapsed: "50:00",
		canDecideEnd: true,
		matched: 1,
		unknown: 0,
	});
	match.dispatch({ type: "confirm-end" });
	expect(read()).toMatchObject({
		terminal: true,
		status: "Matchen är avslutad",
	});
	expect(read().measured).toEqual([
		{ id: 1, played: "02:00", rest: "48:00" },
		...[2, 3, 4, 5].map((id) => ({ id, played: "50:00", rest: "00:00" })),
		{ id: 6, played: "48:00", rest: "02:00" },
	]);
});

it("rejects a confirmed opportunity at an observed running official clock while retaining explicit unknown time", () => {
	const match = createStandardMatch(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4, 5],
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);
	match.dispatch({ type: "start-period" });
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 0,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 1200,
		clock: "running",
		coverage: "confirmed-lineup",
	});
	const original = match.read();
	const action = {
		type: "record-lineup",
		at: 1200,
		lineup: [1, 2, 3, 4, 6],
		opportunity: "confirmed",
	} as const;
	expect(() => match.dispatch(action)).toThrow();
	expect(match.read()).toBe(original);
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 1200,
		clock: "stopped",
		coverage: "unknown",
	});
	match.dispatch(action);
	expect(match.read().session.substitutions[0]).toMatchObject({
		at: 1200,
		opportunity: "confirmed",
	});
	match.dispatch({
		type: "observe-clock",
		elapsedTicks: 1200,
		clock: "running",
		coverage: "unknown",
	});
	match.dispatch({
		type: "record-lineup",
		at: null,
		lineup: [1, 2, 3, 4, 5],
		opportunity: "confirmed",
	});
	expect(match.read().session.substitutions[1]).toMatchObject({
		at: null,
		opportunity: "confirmed",
	});
	expect(match.read().session.participationQuality).toBe("partial");
});
