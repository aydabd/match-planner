import { expect, it } from "vitest";
import { createBasketballController } from "../../src/sports/basketball/clockController.js";
import { MAX_BASKETBALL_HISTORY_CHARACTERS } from "../../src/sports/basketball/historyEnvelope.js";
import { createBasketballHistoryFlow } from "../../src/sports/basketball/historyFlow.js";
import { EASY_BASKET_ORANGE_U11 } from "../../src/sports/basketball/policy.js";
import {
	createPracticeClock,
	createPracticeHistory,
	loadPracticeExamples,
} from "../../src/sports/basketball/practice.js";
import { previewLeadSeconds } from "../../src/sports/basketball/rotationSuggestion.js";

it("advances only an observed running period and leaves decisions explicit", () => {
	const clock = createPracticeClock(previewLeadSeconds, () => 0);
	const controller = createBasketballController(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4],
		clock.now,
		EASY_BASKET_ORANGE_U11.id,
	);
	expect(clock.advance(controller.read(), "boundary")).toBe(false);
	expect(clock.advance(controller.read(), "rotation")).toBe(false);
	controller.dispatch({ type: "start-period" });
	expect(clock.advance(controller.read(), 30)).toBe(true);
	expect(controller.read().elapsedSeconds).toBe(30);
	controller.dispatch({ type: "stop-clock" });
	expect(clock.advance(controller.read(), "boundary")).toBe(false);
	expect(clock.advance(controller.read(), "rotation")).toBe(false);
	expect(controller.read().elapsedSeconds).toBe(30);
	controller.dispatch({ type: "resume-clock" });
	expect(clock.advance(controller.read(), "rotation")).toBe(true);
	expect(controller.read()).toMatchObject({
		elapsedSeconds: 180,
		lineup: [1, 2, 3, 4],
		substitutions: [],
	});
	expect(clock.advance(controller.read(), "rotation")).toBe(false);
	expect(clock.advance(controller.read(), "boundary")).toBe(true);
	expect(controller.read()).toMatchObject({
		elapsedSeconds: 240,
		phase: "active-period",
	});
	expect(clock.advance(controller.read(), 30)).toBe(false);
	controller.dispatch({ type: "end-period" });
	expect(controller.read().phase).toBe("period-pause");
	expect(clock.advance(controller.read(), "rotation")).toBe(false);
	for (let period = 2; period < EASY_BASKET_ORANGE_U11.periods; period++) {
		controller.dispatch({ type: "start-period" });
		expect(clock.advance(controller.read(), "boundary")).toBe(true);
		controller.dispatch({ type: "end-period" });
	}
	controller.dispatch({ type: "start-period" });
	expect(clock.advance(controller.read(), "rotation")).toBe(false);
});

it("combines continuous fictional time with jumps, pause and capped period transitions", () => {
	let time = 5000;
	const clock = createPracticeClock(previewLeadSeconds, () => time);
	const controller = createBasketballController(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4],
		clock.now,
		EASY_BASKET_ORANGE_U11.id,
	);
	time += 20000;
	expect(controller.read().elapsedSeconds).toBe(0);
	controller.dispatch({ type: "start-period" });
	time += 10000;
	expect(controller.read().elapsedSeconds).toBe(10);
	expect(clock.advance(controller.read(), 30)).toBe(true);
	expect(controller.read().elapsedSeconds).toBe(40);
	controller.dispatch({ type: "set-lineup", lineup: [5, 2, 3, 4] });
	controller.dispatch({ type: "stop-clock" });
	time += 20000;
	expect(controller.read().elapsedSeconds).toBe(40);
	expect(clock.advance(controller.read(), 30)).toBe(false);
	controller.dispatch({ type: "resume-clock" });
	time += 5000;
	expect(controller.read().elapsedSeconds).toBe(45);
	expect(clock.advance(controller.read(), "rotation")).toBe(true);
	expect(controller.read().elapsedSeconds).toBe(180);
	expect(clock.advance(controller.read(), "boundary")).toBe(true);
	time += 120000;
	expect(controller.read()).toMatchObject({
		phase: "active-period",
		elapsedSeconds: 240,
		players: [
			{ id: 1, playedSeconds: 40 },
			{ id: 2, playedSeconds: 240 },
			{ id: 3, playedSeconds: 240 },
			{ id: 4, playedSeconds: 240 },
			{ id: 5, playedSeconds: 200 },
			{ id: 6, playedSeconds: 0 },
			{ id: 7, playedSeconds: 0 },
			{ id: 8, playedSeconds: 0 },
		],
		substitutions: [{ elapsedSeconds: 40 }],
	});
	controller.dispatch({ type: "end-period" });
	time += 10000;
	expect(controller.read().elapsedSeconds).toBe(240);
	controller.dispatch({ type: "start-period" });
	time += 10000;
	expect(controller.read().elapsedSeconds).toBe(250);
});

it("loads isolated sample records via validated actual match history and preserves coverage", async () => {
	const ids = [
		"00000000-0000-4000-8000-000000000001",
		"00000000-0000-4000-8000-000000000002",
		"00000000-0000-4000-8000-000000000003",
		"00000000-0000-4000-8000-000000000004",
		"00000000-0000-4000-8000-000000000005",
	];
	const memory = createPracticeHistory();
	const flow = createBasketballHistoryFlow({
		open: memory.open,
		uuid: () => ids.shift() ?? null,
	});
	await flow.open();
	const scope = loadPracticeExamples(flow);
	expect(scope).not.toBeNull();
	if (!scope) throw new Error("Missing practice scope");
	const stats = flow.statistics(scope, { from: "", to: "" });
	expect(stats).toMatchObject({ completedMatches: 2, incompleteMatches: 1 });
	expect(stats?.measured?.substitutions.deviation).toBeGreaterThan(0);
	expect(
		flow.statistics(scope, { from: "2026-09-03", to: "2026-09-03" }),
	).toMatchObject({
		completedMatches: 0,
		incompleteMatches: 1,
		measured: null,
	});
	await flow.close();
	const other = createBasketballHistoryFlow({
		open: createPracticeHistory().open,
		uuid: () => null,
	});
	await other.open();
	expect(other.view().archive?.teams).toEqual([]);
});

it("memory lease releases and refuses invalid or oversized writes", async () => {
	const history = createPracticeHistory();
	const lease = await history.open();
	if (lease.kind !== "ready") throw new Error("Missing practice lease");
	expect(await history.open()).toEqual({ kind: "contended" });
	expect(lease.write("")).toEqual({ kind: "invalid" });
	expect(
		lease.write("x".repeat(MAX_BASKETBALL_HISTORY_CHARACTERS + 1)),
	).toEqual({ kind: "oversized" });
	expect(lease.write("example")).toEqual({ kind: "written" });
	expect(lease.read()).toEqual({ kind: "record", raw: "example" });
	await lease.release();
	expect(lease.read()).toEqual({ kind: "released" });
	expect(lease.write("other")).toEqual({ kind: "released" });
	expect(lease.remove()).toEqual({ kind: "released" });
	const reopened = await history.open();
	if (reopened.kind !== "ready") throw new Error("Missing reopened lease");
	expect(reopened.read()).toEqual({ kind: "record", raw: "example" });
	expect(reopened.remove()).toEqual({ kind: "deleted" });
	expect(reopened.read()).toEqual({ kind: "empty" });
});

it("produces the same observations as an ordinary clock and keeps actual manual decisions", () => {
	const virtual = createPracticeClock(previewLeadSeconds, () => 0);
	let time = 0;
	const roster = [1, 2, 3, 4, 5, 6, 7, 8],
		lineup = [1, 2, 3, 4];
	const fast = createBasketballController(
		roster,
		lineup,
		virtual.now,
		EASY_BASKET_ORANGE_U11.id,
	);
	const real = createBasketballController(
		roster,
		lineup,
		() => time,
		EASY_BASKET_ORANGE_U11.id,
	);
	for (const controller of [fast, real])
		controller.dispatch({ type: "start-period" });
	virtual.advance(fast.read(), 30);
	time += 30000;
	for (const controller of [fast, real])
		controller.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 5] });
	virtual.advance(fast.read(), "rotation");
	time += 150000;
	expect(fast.read()).toEqual(real.read());
	virtual.advance(fast.read(), "boundary");
	time += 60000;
	for (const controller of [fast, real])
		controller.dispatch({ type: "end-period" });
	expect(fast.read()).toEqual(real.read());
	expect(fast.read().substitutions).toHaveLength(1);
});
