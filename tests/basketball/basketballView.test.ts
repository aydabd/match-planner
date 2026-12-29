import { describe, expect, it } from "vitest";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import {
	basketballProfileView,
	basketballView,
	rotationListView,
} from "../../src/sports/basketball/matchView.js";
import { basketballProfile } from "../../src/sports/basketball/policy.js";
import {
	projectRotation,
	suggestRotation,
} from "../../src/sports/basketball/rotationSuggestion.js";

describe("basketball profile presentation", () => {
	it.each([
		[
			"basketball.easy-basket-blue-u8-u9.v1",
			"Easy Basket Blå U8–U9",
			"3 mot 3 · 6 × 4 minuter",
			"transverse",
			"Plan på tvären.",
			"Nationell standard, säsong 2026–27.",
		],
		[
			"basketball.easy-basket-blue-u10.v1",
			"Easy Basket Blå U10",
			"4 mot 4 · 6 × 4 minuter",
			"transverse",
			"Plan på tvären.",
			"Nationell standard, säsong 2026–27. Skånes U10 Cup anger 3 mot 3 och stöds inte här.",
		],
		[
			"basketball.easy-basket-orange-u11.v1",
			"Easy Basket Orange U11",
			"4 mot 4 · 8 × 4 minuter",
			"reduced",
			"Mindre plan (på tvären eller i en mindre hall).",
			"Nationell standard, säsong 2026–27. Skånes översikt anger samma matchformat.",
		],
		[
			"basketball.easy-basket-purple-u12.v1",
			"Easy Basket Lila U12",
			"4 mot 4 · 8 × 4 minuter",
			"full",
			"Fullstor plan.",
			"Nationell standard, säsong 2026–27.",
		],
	])(
		"displays the verified match format and scope for %s",
		(id, title, format, courtFormat, courtLabel, scope) => {
			expect(basketballProfileView(basketballProfile(id))).toEqual({
				title,
				format,
				courtFormat,
				courtLabel,
				scope,
			});
		},
	);
});

describe("basketball match presentation", () => {
	const ready = createBasketballSession(
		[1, 2, 3, 4, 5],
		[1, 2, 3, 4],
		"basketball.easy-basket-orange-u11.v1",
	);
	it("enables setup, edit and start before kickoff", () => {
		expect(basketballView(ready, null)).toMatchObject({
			period: "0 / 8",
			elapsed: "00:00",
			remaining: "04:00",
			status: "Redo",
			canSetup: true,
			canEdit: true,
			canStart: true,
			canStop: false,
			canResume: false,
			canEnd: false,
		});
	});
	it("requires explicit roster confirmation before kickoff", () => {
		for (const size of [6, 3, 21, Number.NaN]) {
			expect(
				basketballView(ready, { rosterSize: size, profileId: ready.profileId }),
			).toMatchObject({
				rosterPending: true,
				canStart: false,
			});
		}
		expect(
			basketballView(ready, { rosterSize: 5, profileId: ready.profileId }),
		).toMatchObject({
			rosterPending: false,
			canStart: true,
		});
	});
	it("requires explicit profile confirmation even with an unchanged roster size", () => {
		for (const profileId of [
			"basketball.easy-basket-purple-u12.v1",
			"",
			"basketball.u13.v1",
		]) {
			expect(basketballView(ready, { rosterSize: 5, profileId })).toMatchObject(
				{
					profilePending: true,
					rosterPending: false,
					canStart: false,
					period: "0 / 8",
				},
			);
		}
		expect(
			basketballView(ready, { rosterSize: 5, profileId: ready.profileId }),
		).toMatchObject({
			profilePending: false,
			rosterPending: false,
			canStart: true,
		});
	});
	it("shows actual playing/rest time and recorded deviations", () => {
		const start = act(ready, { type: "start-period" });
		const advance = act(start, { type: "advance-clock", elapsedSeconds: 10 });
		const swap = act(advance, { type: "set-lineup", lineup: [5, 2, 3, 4] });
		const view = basketballView(
			act(swap, { type: "advance-clock", elapsedSeconds: 20 }),
			null,
		);
		expect(view).toMatchObject({
			period: "1 / 8",
			elapsed: "00:20",
			remaining: "03:40",
			status: "Period pågår",
			canSetup: false,
			canStart: false,
			canStop: true,
			canResume: false,
			canEnd: false,
		});
		expect(view.players).toContainEqual({
			id: 1,
			played: "00:10",
			rest: "00:10",
		});
		expect(view.players).toContainEqual({
			id: 2,
			played: "00:20",
			rest: "00:00",
		});
		expect(view.events).toEqual([
			"00:10 · Period 1 · 1 ut, 5 in · Avvikelse: byte under period",
		]);
		const named = basketballView(
			act(swap, { type: "advance-clock", elapsedSeconds: 20 }),
			null,
			(id) => `Demo (${id})`,
		);
		expect(named.players).toEqual(view.players);
		expect(named.events).toEqual([
			"00:10 · Period 1 · Demo (1) ut, Demo (5) in · Avvikelse: byte under period",
		]);
	});
	it("requires a separate period end, then allows a pause swap and new start", () => {
		const active = act(ready, { type: "start-period" });
		const stopped = act(active, { type: "stop-clock" });
		expect(basketballView(stopped, null)).toMatchObject({
			status: "Klockan är stoppad",
			canStop: false,
			canResume: true,
			canEnd: false,
		});
		const boundary = act(active, {
			type: "advance-clock",
			elapsedSeconds: 240,
		});
		expect(basketballView(boundary, null)).toMatchObject({
			status: "Periodtiden är slut",
			remaining: "00:00",
			canStop: false,
			canResume: false,
			canEnd: true,
			canStart: false,
		});
		const pause = act(boundary, { type: "end-period" });
		expect(
			basketballView(pause, { rosterSize: Number.NaN, profileId: "" }),
		).toMatchObject({
			rosterPending: false,
			profilePending: false,
			canStart: true,
		});
		const swap = act(pause, { type: "set-lineup", lineup: [5, 2, 3, 4] });
		expect(basketballView(swap, null)).toMatchObject({
			status: "Periodpaus",
			canStart: true,
			canEdit: true,
			events: ["04:00 · Period 1 · 1 ut, 5 in · Periodpaus"],
		});
	});
	it("keeps completed results read-only", () => {
		let match = ready;
		for (let i = 1; i <= 8; i++) {
			match = act(match, { type: "start-period" });
			match = act(match, { type: "advance-clock", elapsedSeconds: i * 240 });
			match = act(match, { type: "end-period" });
		}
		expect(basketballView(match, null)).toMatchObject({
			status: "Matchen är avslutad",
			elapsed: "32:00",
			remaining: "00:00",
			canEdit: false,
			canStart: false,
			canStop: false,
			canResume: false,
			canEnd: false,
		});
	});
});

it("projects actual period progress and explicit start actions without changing elapsed match time", () => {
	const ready = createBasketballSession(
		[1, 2, 3, 4],
		[1, 2, 3],
		"basketball.easy-basket-blue-u8-u9.v1",
	);
	expect(basketballView(ready, null).clock).toEqual({
		value: 0,
		max: 240,
		startLabel: "Starta matchen",
	});
	const active = act(ready, { type: "start-period" });
	const observed = act(active, { type: "advance-clock", elapsedSeconds: 180 });
	expect(basketballView(observed, null).clock).toMatchObject({
		value: 180,
		max: 240,
	});
	const stopped = act(observed, { type: "stop-clock" });
	expect(basketballView(stopped, null).clock).toMatchObject({
		value: 180,
		max: 240,
	});
	const resumed = act(stopped, { type: "resume-clock" });
	const atEnd = act(resumed, { type: "advance-clock", elapsedSeconds: 240 });
	expect(basketballView(atEnd, null).clock).toMatchObject({
		value: 240,
		max: 240,
	});
	const pause = act(atEnd, { type: "end-period" });
	expect(basketballView(pause, null).clock).toEqual({
		value: 240,
		max: 240,
		startLabel: "Starta period 2",
	});
	const next = act(pause, { type: "start-period" });
	expect(basketballView(next, null)).toMatchObject({
		elapsed: "04:00",
		remaining: "04:00",
		clock: { value: 0, max: 240 },
	});
});

it("shows only the current legal-stage rotation list with distinct local labels", () => {
	const ready = createBasketballSession(
		[1, 2, 3, 4, 5, 6],
		[1, 2, 3, 4],
		"basketball.easy-basket-orange-u11.v1",
	);
	const active = act(ready, { type: "start-period" });
	const before = act(active, { type: "advance-clock", elapsedSeconds: 181 });
	const projected = projectRotation(before);
	const name = (id: number) => `Demo (${id})`;
	expect(
		rotationListView(before, false, projected, undefined, name),
	).toBeNull();
	expect(rotationListView(before, true, projected, undefined, name)).toEqual({
		kind: "preliminary",
		outgoing: ["Demo (3)", "Demo (4)"],
		incoming: ["Demo (5)", "Demo (6)"],
	});
	const boundary = act(before, { type: "advance-clock", elapsedSeconds: 240 });
	expect(
		rotationListView(
			boundary,
			true,
			projectRotation(boundary),
			undefined,
			name,
		),
	).toBeNull();
	const pause = act(boundary, { type: "end-period" });
	const proposal = suggestRotation(pause);
	if (proposal.kind !== "proposal") throw new Error("Missing proposal");
	expect(
		rotationListView(pause, true, projectRotation(pause), proposal, name),
	).toEqual({
		kind: "confirmable",
		outgoing: ["Demo (3)", "Demo (4)"],
		incoming: ["Demo (5)", "Demo (6)"],
	});
	const manual = act(pause, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	expect(
		rotationListView(manual, true, projectRotation(manual), proposal, name),
	).toBeNull();
});

it("projects confirmed and proposed competition guidance separately", async () => {
	const { basketballProfileGuidance } = await import(
		"../../src/sports/basketball/matchView.js"
	);
	const { STANDARD_SENIOR_SMALAND_BLEKINGE_2026_27: senior } = await import(
		"../../src/sports/basketball/policy.js"
	);
	const easy = basketballProfile("basketball.easy-basket-orange-u11.v1");
	expect(basketballProfileGuidance(undefined, undefined)).toBeUndefined();
	expect(basketballProfileGuidance(undefined, easy)).toMatchObject({
		courtLabel: "Mindre plan (på tvären eller i en mindre hall).",
		equipment: "Bollstorlek 5",
		opening: "Inledande uppkast",
	});
	const blue = basketballProfile("basketball.easy-basket-blue-u8-u9.v1");
	expect(basketballProfileGuidance(undefined, blue)).toMatchObject({
		courtLabel: "Plan på tvären.",
		equipment: "Bollstorlek 4 eller 5",
		opening: "Lottning före matchstart, inget uppkast",
	});
	const purple = basketballProfile("basketball.easy-basket-purple-u12.v1");
	expect(basketballProfileGuidance(undefined, purple)).toMatchObject({
		courtLabel: "Fullstor plan.",
		equipment: "Bollstorlek 5",
		opening: "Inledande uppkast",
	});
	expect(basketballProfileGuidance(undefined, senior)).toMatchObject({
		label: "Vald matchprofil",
		title: senior.title,
		format: "5 mot 5 · 4 × 10 minuter",
		kind: "senior",
	});
	expect(basketballProfileGuidance(easy, senior)).toMatchObject({
		label: "Föreslagen matchprofil",
		activeTitle: "Easy Basket Orange U11",
	});
	expect(basketballProfileGuidance(senior, senior)).toMatchObject({
		label: "Bekräftad matchprofil",
		kind: "senior",
	});
	expect(basketballProfileGuidance(senior, easy)).toMatchObject({
		label: "Föreslagen matchprofil",
		activeTitle: senior.title,
		kind: "easy",
	});
	expect(basketballProfileGuidance(senior, undefined)).toMatchObject({
		label: "Bekräftad matchprofil",
		kind: "senior",
	});
});
