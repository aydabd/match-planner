import { describe, expect, it } from "vitest";
import {
	applyStandardBasketballJournalAction as apply,
	beginStandardBasketballJournal,
	encodeStandardBasketballJournal as encode,
	MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH,
	parseStandardBasketballJournal,
} from "../../src/sports/basketball/standardRecoveryJournal.js";
import {
	MAX_STANDARD_BASKETBALL_TRANSITIONS,
	type StandardBasketballAction,
} from "../../src/sports/basketball/standardSession.js";

const begin = (roster: readonly number[], lineup: readonly number[]) =>
	beginStandardBasketballJournal(
		roster,
		lineup,
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);

const parse = (raw: unknown) =>
	parseStandardBasketballJournal(
		raw,
		"basketball.standard-senior-smaland-blekinge-2026-27.v1",
	);

const roster = [1, 2, 3, 4, 5, 6, 7];
const lineup = [1, 2, 3, 4, 5];
const start = () => begin(roster, lineup);
const observe = (
	elapsedTicks: number,
	clock: "running" | "stopped" | "unknown",
	coverage: "confirmed-lineup" | "unknown",
): StandardBasketballAction => ({
	type: "observe-clock",
	elapsedTicks,
	clock,
	coverage,
});
const actions = [
	{ type: "start-period" },
	observe(0, "running", "unknown"),
	observe(110, "stopped", "confirmed-lineup"),
	{
		type: "record-lineup",
		lineup: [1, 2, 3, 4, 6],
		at: 110,
		opportunity: "denied",
	},
	{ type: "correct-clock", elapsedTicks: 100, clock: "stopped" },
	{
		type: "record-lineup",
		lineup: [1, 2, 3, 4, 7],
		at: null,
		opportunity: "unknown",
	},
	observe(140, "running", "unknown"),
	observe(160, "stopped", "confirmed-lineup"),
	{ type: "finish-incomplete" },
] satisfies StandardBasketballAction[];

describe("standard basketball action journal", () => {
	it("replays only accepted numeric actions and reconstructs measured and partial observations", () => {
		const current = actions.reduce(apply, start());
		const raw = encode(current);
		expect(raw).toBe(JSON.stringify({ version: 1, roster, lineup, actions }));
		expect(parse(raw)).toEqual({ status: "valid", ...current });
		expect(current.session).toMatchObject({
			phase: "incomplete",
			measuredTicks: 130,
			unmeasuredTicks: 40,
			participationQuality: "partial",
			transitionCount: actions.length,
		});
		expect(current.session.clockCorrections).toHaveLength(1);
		expect(current.session.substitutions.map(({ at }) => at)).toEqual([
			110,
			null,
		]);
	});

	it("replays reopened regulation and explicit repeated overtime to completion", () => {
		let current = start();
		for (let i = 1; i <= 6; i++) {
			current = apply(current, { type: "start-period" });
			current = apply(current, observe(0, "running", "unknown"));
			current = apply(
				current,
				observe(i <= 4 ? 6000 : 3000, "stopped", "confirmed-lineup"),
			);
			current = apply(current, { type: "end-period" });
			if (i === 4) {
				current = apply(current, {
					type: "correct-clock",
					elapsedTicks: 5990,
					clock: "stopped",
				});
				current = apply(current, observe(6000, "stopped", "unknown"));
				current = apply(current, { type: "end-period" });
			}
			if (i >= 4 && i < 6)
				current = apply(current, { type: "confirm-overtime" });
		}
		current = apply(current, { type: "confirm-end" });
		expect(parse(encode(current))).toEqual({ status: "valid", ...current });
		expect(current.session).toMatchObject({
			phase: "complete",
			period: 6,
			measuredTicks: 30000,
			unmeasuredTicks: 10,
			participationQuality: "partial",
		});
	});

	it("ignores true no-op actions when recording, but rejects persisted no-op events", () => {
		let current = apply(start(), { type: "start-period" });
		current = apply(current, observe(0, "running", "unknown"));
		expect(apply(current, observe(0, "running", "unknown"))).toBe(current);
		expect(
			apply(current, {
				type: "record-lineup",
				lineup: [5, 4, 3, 2, 1],
				at: 0,
				opportunity: "unknown",
			}),
		).toBe(current);
		expect(
			parse(
				JSON.stringify({
					...current.journal,
					actions: [
						...current.journal.actions,
						observe(0, "running", "unknown"),
					],
				}),
			),
		).toEqual({ status: "invalid" });
	});

	it("detaches mutable input arrays and freezes historical replay facts", () => {
		const r = [...roster];
		const l = [...lineup];
		let current = begin(r, l);
		r[0] = 99;
		l[0] = 99;
		current = apply(current, { type: "start-period" });
		const next = [1, 2, 3, 4, 6];
		current = apply(current, {
			type: "record-lineup",
			lineup: next,
			at: null,
			opportunity: "unknown",
		});
		next[0] = 99;
		expect(current.journal.roster).toEqual(roster);
		expect(current.journal.lineup).toEqual(lineup);
		const result = parse(encode(current));
		expect(result.status).toBe("valid");
		if (result.status !== "valid") throw new Error("Expected valid replay");
		for (const value of [
			result,
			result.journal,
			result.journal.roster,
			result.journal.lineup,
			result.journal.actions,
			result.journal.actions[0],
			result.journal.actions[1],
			result.session,
		])
			expect(Object.isFrozen(value)).toBe(true);
		const event = result.journal.actions[1];
		if (event?.type !== "record-lineup")
			throw new Error("Expected lineup event");
		expect(Object.isFrozen(event.lineup)).toBe(true);
		expect(event.lineup).toEqual([1, 2, 3, 4, 6]);
	});

	it("reserves terminal capacity and rejects extra actions at the domain limit", () => {
		let current = apply(start(), { type: "start-period" });
		for (let i = 1; i < MAX_STANDARD_BASKETBALL_TRANSITIONS - 1; i++) {
			current = apply(
				current,
				observe(0, i % 2 ? "running" : "stopped", "unknown"),
			);
		}
		const before = encode(current);
		expect(current.session.transitionCount).toBe(
			MAX_STANDARD_BASKETBALL_TRANSITIONS - 1,
		);
		const opposite =
			current.session.clock === "running" ? "stopped" : "running";
		expect(() => apply(current, observe(0, opposite, "unknown"))).toThrow();
		expect(encode(current)).toBe(before);
		current = apply(current, { type: "finish-incomplete" });
		expect(current.journal.actions).toHaveLength(
			MAX_STANDARD_BASKETBALL_TRANSITIONS,
		);
		expect(parse(encode(current))).toEqual({ status: "valid", ...current });
		expect(
			parse(
				JSON.stringify({
					...current.journal,
					actions: [...current.journal.actions, { type: "start-period" }],
				}),
			),
		).toEqual({ status: "invalid" });
	});

	it("does not encode a mismatched derived session or forged history", () => {
		const current = apply(start(), { type: "start-period" });
		expect(() => encode({ ...current, session: start().session })).toThrow();
		expect(() =>
			encode({
				...current,
				journal: { ...current.journal, actions: [{ type: "confirm-end" }] },
			}),
		).toThrow();
		expect(() =>
			apply(current, {
				type: "observe-clock",
				elapsedTicks: NaN,
				clock: "running",
				coverage: "unknown",
			}),
		).toThrow();
		expect(current.session.transitionCount).toBe(1);
	});

	it("rejects malformed, oversized, noncanonical and unsupported documents explicitly", () => {
		const raw = encode(start());
		for (const value of [
			null,
			123,
			"",
			"{",
			"[]",
			"null",
			`${raw} `,
			raw.replace('"version":1', '"version":1,"version":1'),
			raw.replace('"roster":[1', '"roster":[1.0'),
			raw.replace('"version":1,', '"version":1,"name":"fictional",'),
			JSON.stringify({ roster, version: 1, lineup, actions: [] }),
			" ".repeat(MAX_STANDARD_BASKETBALL_JOURNAL_LENGTH + 1),
		])
			expect(parse(value)).toEqual({ status: "invalid" });
		expect(parse(raw.replace('"version":1', '"version":2'))).toEqual({
			status: "unsupported",
		});
		expect(parse(raw.replace('"version":1', '"version":"2"'))).toEqual({
			status: "invalid",
		});
		expect(parse(raw.replace('"version":1', '"version":0'))).toEqual({
			status: "invalid",
		});
	});

	it("rejects invalid initial local slots, malformed actions and impossible observations", () => {
		const current = start();
		for (const bad of [
			[2, 3, 4, 5, 6, 7, 8],
			[1, 2, 3, 4, 5, 6, 99],
			[1, 2, 3, 4],
			[1, 2, 3, 4, 5, 5],
		]) {
			expect(() => begin(bad, lineup)).toThrow();
			expect(
				parse(JSON.stringify({ ...current.journal, roster: bad })),
			).toEqual({ status: "invalid" });
		}
		const invalid: unknown[] = [
			null,
			{ type: "unknown" },
			{ type: "start-period", name: "x" },
			{ type: "confirm-end" },
			{
				type: "observe-clock",
				elapsedTicks: 0,
				clock: "go",
				coverage: "unknown",
			},
			{ type: "observe-clock", elapsedTicks: 0, clock: "stopped" },
			{
				type: "observe-clock",
				elapsedTicks: 0.1,
				clock: "stopped",
				coverage: "unknown",
			},
			{
				type: "observe-clock",
				elapsedTicks: 1,
				clock: "running",
				coverage: "confirmed-lineup",
			},
			{ type: "record-lineup", lineup: [99], at: null, opportunity: "unknown" },
			{ type: "record-lineup", lineup: [1], at: null, opportunity: "maybe" },
			{ type: "correct-clock", elapsedTicks: 100, clock: "stopped" },
			{ type: "correct-clock", elapsedTicks: 100, clock: "invalid" },
			{ type: "end-period" },
		];
		for (const action of invalid)
			expect(
				parse(
					JSON.stringify({
						...current.journal,
						actions: [{ type: "start-period" }, action],
					}),
				),
			).toEqual({ status: "invalid" });
		const active = apply(current, { type: "start-period" });
		const raw = JSON.stringify({
			...active.journal,
			actions: [...active.journal.actions, observe(0, "running", "unknown")],
		}).replace('"elapsedTicks":0', '"elapsedTicks":-0');
		expect(parse(raw)).toEqual({ status: "invalid" });
	});
});

it("replays resynchronization gaps without reinterpreting a legacy journal", () => {
	const old = JSON.stringify({
		version: 1,
		roster,
		lineup,
		actions: [{ type: "start-period" }, observe(0, "running", "unknown")],
	});
	const parsed = parse(old);
	expect(parsed.status).toBe("valid");
	if (parsed.status !== "valid")
		throw new Error("expected valid legacy journal");
	expect(encode(parsed)).toBe(old);
	const current = [1, 2, 6];
	const synced = apply(parsed, {
		type: "resynchronize",
		period: 1,
		elapsedTicks: 10,
		clock: "stopped",
		lineup: current,
	});
	current[0] = 7;
	const raw = encode(synced);
	expect(parse(raw)).toMatchObject({
		status: "valid",
		session: synced.session,
		journal: synced.journal,
	});
	expect(synced.session.recoveryGaps[0]).toMatchObject({
		offsetTicks: 10,
		lineup: [1, 2, 6],
	});
	expect(synced.session.measuredTicks).toBe(0);
	expect(synced.session.substitutions).toEqual([]);
	const command = {
		type: "resynchronize",
		period: 1,
		elapsedTicks: 10,
		clock: "stopped",
		lineup: [1, 2, 6],
	};
	for (const invalid of [
		{ ...command, period: 2 },
		{ ...command, clock: "unknown" },
		{ ...command, elapsedTicks: -1 },
		{ ...command, extra: true },
		{ ...command, lineup: [1, "2"] },
	]) {
		expect(
			parse(
				JSON.stringify({
					version: 1,
					roster,
					lineup,
					actions: [{ type: "start-period" }, invalid],
				}),
			),
		).toEqual({ status: "invalid" });
	}
});
