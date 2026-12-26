import { describe, expect, it } from "vitest";
import { createBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import { basketballView } from "../../src/sports/basketball/matchView.js";
import {
	assessBasketballSubstitution,
	BASKETBALL_PROFILES,
	type BasketballProfileId,
	basketballProfile,
} from "../../src/sports/basketball/policy.js";

const cases = [
	["basketball.easy-basket-blue-u8-u9.v1", 3, 6],
	["basketball.easy-basket-blue-u10.v1", 4, 6],
	["basketball.easy-basket-orange-u11.v1", 4, 8],
	["basketball.easy-basket-purple-u12.v1", 4, 8],
] as const;
const roster = [1, 2, 3, 4, 5, 6, 7, 8, 9];
// Simulate an untyped caller passing a value that the static contract rejects.
const explicitUndefined = undefined as unknown as BasketballProfileId;

describe("basketball selected age profile", () => {
	it("catalogues only verified national Easy Basket defaults", () => {
		expect(BASKETBALL_PROFILES.map(({ id }) => id)).toEqual(
			cases.map(([id]) => id),
		);
		expect(Object.isFrozen(BASKETBALL_PROFILES)).toBe(true);
	});

	it("keeps the conflicting Skåne U10 Cup distinct from the national U10 default", () => {
		const profile = BASKETBALL_PROFILES[1];
		expect(profile.scope).toContain("Skåne Cup states 3 against 3");
		expect(profile.sources.skaneEasyBasket).toMatchObject({
			url: "https://www.basket.se/skanes/vad-ar-easy-basket/",
			checkedAt: "2026-12-26",
			quotation: "3 mot 3",
		});
	});

	it.each(cases)(
		"uses independently verified %s rules",
		(id, onCourt, periods) => {
			const profile = basketballProfile(id);
			expect(profile).toMatchObject({
				id,
				season: "2026–27",
				onCourt,
				periods,
				periodSeconds: 240,
				clock: "running",
				substitutions: "period-pause",
				teamTimeouts: 0,
				publicResults: false,
			});
			expect(Object.isFrozen(profile)).toBe(true);
			expect(Object.isFrozen(profile.sources)).toBe(true);
			expect(Object.values(profile.sources).every(Object.isFrozen)).toBe(true);
			const first = roster.slice(0, onCourt);
			const second = roster.slice(onCourt, onCourt * 2);
			const ready = createBasketballSession(roster, first, id);
			expect(ready.profileId).toBe(id);
			expect(basketballView(ready, null).period).toBe(`0 / ${periods}`);
			expect(() =>
				createBasketballSession(roster, roster.slice(0, onCourt + 1), id),
			).toThrow();
			expect(() =>
				createBasketballSession(roster, first.slice(1), id),
			).toThrow();
			let state = ready;
			for (let period = 1; period <= periods; period++) {
				if (period > 1)
					state = act(state, {
						type: "set-lineup",
						lineup: period % 2 === 0 ? second : first,
					});
				state = act(state, { type: "start-period" });
				expect(() =>
					act(state, {
						type: "advance-clock",
						elapsedSeconds: period * 240 + 1,
					}),
				).toThrow();
				state = act(state, {
					type: "advance-clock",
					elapsedSeconds: period * 240,
				});
				state = act(state, { type: "end-period" });
			}
			expect(state).toMatchObject({
				profileId: id,
				phase: "complete",
				period: periods,
				elapsedSeconds: periods * 240,
			});
			expect(state.players.map(({ playedSeconds }) => playedSeconds)).toEqual(
				roster.map((_, i) => (i < onCourt * 2 ? periods * 120 : 0)),
			);
			expect(state.substitutions.map(({ assessment }) => assessment)).toEqual(
				Array(periods - 1).fill("rule-matched"),
			);
			expect(basketballView(state, null)).toMatchObject({
				period: `${periods} / ${periods}`,
				elapsed: periods === 6 ? "24:00" : "32:00",
				canStart: false,
			});
			expect(() => act(state, { type: "start-period" })).toThrow();
		},
	);

	it("records deviations during Blue periods and observes the six-period finish", () => {
		let now = 0;
		const controller = createBasketballController(
			roster,
			[1, 2, 3],
			() => now,
			"basketball.easy-basket-blue-u8-u9.v1",
		);
		controller.dispatch({ type: "start-period" });
		now = 35000;
		const changed = controller.dispatch({
			type: "set-lineup",
			lineup: [1, 2, 4],
		});
		expect(changed.substitutions).toMatchObject([
			{ elapsedSeconds: 35, assessment: "deviation" },
		]);
		expect(() =>
			controller.dispatch({ type: "set-lineup", lineup: [1, 2, 3, 4] }),
		).toThrow();
		for (let period = 1; period <= 6; period++) {
			now = period * 300000;
			expect(controller.read().elapsedSeconds).toBe(period * 240);
			controller.dispatch({ type: "end-period" });
			if (period < 6) controller.dispatch({ type: "start-period" });
		}
		expect(controller.read()).toMatchObject({
			phase: "complete",
			profileId: "basketball.easy-basket-blue-u8-u9.v1",
			elapsedSeconds: 1440,
		});
		expect(
			controller.read().players.map(({ playedSeconds }) => playedSeconds),
		).toEqual([1440, 1440, 35, 1405, 0, 0, 0, 0, 0]);
	});

	it("keeps the selected profile immutable across session and action snapshots", () => {
		const ready = createBasketballSession(
			roster,
			[1, 2, 3],
			"basketball.easy-basket-blue-u8-u9.v1",
		);
		expect(
			Reflect.set(ready, "profileId", "basketball.easy-basket-orange-u11.v1"),
		).toBe(false);
		const active = act(ready, { type: "start-period" });
		expect(
			Reflect.set(active, "profileId", "basketball.easy-basket-orange-u11.v1"),
		).toBe(false);
		expect(active.profileId).toBe("basketball.easy-basket-blue-u8-u9.v1");
	});

	it("does not expose a mutable selected profile through controller read or dispatch", () => {
		let now = 0;
		const controller = createBasketballController(
			roster,
			[1, 2, 3],
			() => now,
			"basketball.easy-basket-blue-u8-u9.v1",
		);
		expect(
			Reflect.set(
				controller.read(),
				"profileId",
				"basketball.easy-basket-orange-u11.v1",
			),
		).toBe(false);
		const active = controller.dispatch({ type: "start-period" });
		expect(
			Reflect.set(active, "profileId", "basketball.easy-basket-orange-u11.v1"),
		).toBe(false);
		now = 300000;
		const observed = controller.read();
		expect(basketballView(observed, null)).toMatchObject({
			period: "1 / 6",
			elapsed: "04:00",
			canEnd: true,
		});
		expect(
			Reflect.set(
				observed,
				"profileId",
				"basketball.easy-basket-orange-u11.v1",
			),
		).toBe(false);
		expect(controller.dispatch({ type: "end-period" })).toMatchObject({
			profileId: "basketball.easy-basket-blue-u8-u9.v1",
			phase: "period-pause",
		});
	});

	it.each([
		[
			"session",
			() =>
				Reflect.apply(createBasketballSession, undefined, [
					roster,
					[1, 2, 3, 4],
				]),
		],
		[
			"controller",
			() =>
				Reflect.apply(createBasketballController, undefined, [
					roster,
					[1, 2, 3, 4],
					() => 0,
				]),
		],
		[
			"assessment",
			() =>
				Reflect.apply(assessBasketballSubstitution, undefined, [
					"period-pause",
				]),
		],
	] as const)("rejects missing profile in %s without fallback", (_, select) => {
		expect(select).toThrow("Unsupported basketball profile");
	});

	it.each([
		[
			"session",
			() => createBasketballSession(roster, [1, 2, 3, 4], explicitUndefined),
		],
		[
			"controller",
			() =>
				createBasketballController(
					roster,
					[1, 2, 3, 4],
					() => 0,
					explicitUndefined,
				),
		],
		[
			"assessment",
			() => assessBasketballSubstitution("period-pause", explicitUndefined),
		],
	] as const)(
		"rejects explicit undefined in %s without fallback",
		(_, select) => {
			expect(select).toThrow("Unsupported basketball profile");
		},
	);

	it.each([
		"",
		"__proto__",
		"constructor",
		"basketball.easy-basket-blue-u10.v2",
		"basketball.u13.v1",
		null,
		{},
		2,
	])("rejects unknown runtime profile %j", (id) => {
		expect(() => basketballProfile(id)).toThrow();
		// @ts-expect-error Unsupported profile ID supplied by an untyped caller.
		expect(() => createBasketballSession(roster, [1, 2, 3, 4], id)).toThrow();
	});
});
