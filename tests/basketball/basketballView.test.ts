import { describe, expect, it } from "vitest";
import { createEasyBasketballController } from "../../src/sports/basketball/clockController.js";
import {
	applyBasketballAction as act,
	createBasketballSession,
} from "../../src/sports/basketball/matchSession.js";
import {
	basketballView,
	easyBasketballView,
	easyRotationListView,
	rotationAnnouncementView,
	rotationListView,
} from "../../src/sports/basketball/matchView.js";
import { basketballProfile } from "../../src/sports/basketball/policy.js";
import { basketballProfileView } from "../../src/sports/basketball/policyGuidance.js";
import {
	projectRotation,
	suggestEasyRotation,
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

it("shows and announces only changed current legal-stage rotation lists with distinct local labels", () => {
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
	const list = rotationListView(
		pause,
		true,
		projectRotation(pause),
		proposal,
		name,
	);
	expect(list).toEqual({
		kind: "confirmable",
		outgoing: ["Demo (3)", "Demo (4)"],
		incoming: ["Demo (5)", "Demo (6)"],
	});
	const boundaryReminder = "Kontrollera byte – bekräfta periodpaus";
	expect(
		rotationAnnouncementView(
			boundaryReminder,
			null,
			undefined,
			undefined,
			true,
		),
	).toEqual({
		proposalKey: undefined,
		message: boundaryReminder,
	});
	const reminder = "Kontrollera bytesförslag i periodpaus";
	const first = rotationAnnouncementView(
		reminder,
		list,
		proposal,
		undefined,
		true,
	);
	expect(first).toEqual({
		proposalKey: "[0,[3,4],[5,6]]",
		message: `${reminder}. Ut: Demo (3), Demo (4). In: Demo (5), Demo (6).`,
	});
	const refreshed = suggestRotation(pause);
	if (refreshed.kind !== "proposal")
		throw new Error("Missing repeated proposal");
	expect(
		rotationAnnouncementView(
			reminder,
			list,
			refreshed,
			first.proposalKey,
			false,
		),
	).toEqual({
		proposalKey: first.proposalKey,
		message: undefined,
	});

	const manual = act(pause, { type: "set-lineup", lineup: [1, 2, 3, 5] });
	expect(
		rotationListView(manual, true, projectRotation(manual), proposal, name),
	).toBeNull();
	const invalidated = rotationAnnouncementView(
		"",
		null,
		undefined,
		first.proposalKey,
		false,
	);
	expect(invalidated).toEqual({
		proposalKey: first.proposalKey,
		message: undefined,
	});
	const revised = suggestRotation(manual);
	if (revised.kind !== "proposal") throw new Error("Missing revised proposal");
	const revisedList = rotationListView(
		manual,
		true,
		projectRotation(manual),
		revised,
		name,
	);
	expect(
		rotationAnnouncementView(
			reminder,
			revisedList,
			revised,
			invalidated.proposalKey,
			false,
		),
	).toEqual({
		proposalKey: "[1,[3],[6]]",
		message: `${reminder}. Ut: Demo (3). In: Demo (6).`,
	});
	const returned = act(manual, { type: "set-lineup", lineup: [1, 2, 3, 4] });
	const returnedProposal = suggestRotation(returned);
	if (returnedProposal.kind !== "proposal")
		throw new Error("Missing renewed proposal");
	const returnedList = rotationListView(
		returned,
		true,
		projectRotation(returned),
		returnedProposal,
		name,
	);
	const renewed = rotationAnnouncementView(
		reminder,
		returnedList,
		returnedProposal,
		invalidated.proposalKey,
		false,
	);
	expect(renewed).toEqual({
		proposalKey: "[2,[3,4],[5,6]]",
		message: first.message,
	});
	const noOp = act(returned, { type: "set-lineup", lineup: [4, 3, 2, 1] });
	expect(noOp).toBe(returned);
	expect(
		rotationAnnouncementView(
			reminder,
			returnedList,
			returnedProposal,
			renewed.proposalKey,
			false,
		),
	).toEqual({
		proposalKey: renewed.proposalKey,
		message: undefined,
	});
});

it("projects general guidance without assuming an age profile", async () => {
	const { basketballPolicyGuidance } = await import(
		"../../src/sports/basketball/policyGuidance.js"
	);
	const guidance = basketballPolicyGuidance({});
	expect(guidance.confirmed).toBeUndefined();
	expect(guidance.selected).toBeUndefined();
	expect(guidance.generalPurpose).toContain("För alla åldrar");
	expect(guidance.observationLimitation).toContain("välmående");
	expect(guidance.general).toHaveLength(5);
	for (const entry of guidance.general) {
		expect(new URL(entry.source.url).protocol).toBe("https:");
		expect(entry.source.id).toMatch(/^basketball\./);
		expect(entry.source.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	}
	expect(
		guidance.general.every(
			(entry) => entry.scope.includes("Barn") || entry.scope.includes("U16"),
		),
	).toBe(true);
	expect(guidance.general.map((entry) => entry.kind)).toContain("research");
	expect(guidance.general.map((entry) => entry.kind)).toContain(
		"recommendation",
	);
});

it("resolves exact profile IDs and separately projects pending and confirmed guidance", async () => {
	const { basketballPolicyGuidance } = await import(
		"../../src/sports/basketball/policyGuidance.js"
	);
	const senior = "basketball.standard-senior-smaland-blekinge-2026-27.v1";
	const easy = "basketball.easy-basket-orange-u11.v1";
	const blue = "basketball.easy-basket-blue-u8-u9.v1";
	const purple = "basketball.easy-basket-purple-u12.v1";
	expect(basketballPolicyGuidance({ selectedId: easy }).selected).toMatchObject(
		{
			label: "Vald matchprofil (inte bekräftad)",
			courtLabel: "Mindre plan (på tvären eller i en mindre hall).",
			equipment: "Bollstorlek 5",
			opening: "Inledande uppkast",
		},
	);
	expect(basketballPolicyGuidance({ selectedId: blue }).selected).toMatchObject(
		{
			courtLabel: "Plan på tvären.",
			equipment: "Bollstorlek 4 eller 5",
			opening: "Lottning före matchstart, inget uppkast",
		},
	);
	expect(
		basketballPolicyGuidance({ selectedId: purple }).selected,
	).toMatchObject({
		courtLabel: "Fullstor plan.",
		equipment: "Bollstorlek 5",
		opening: "Inledande uppkast",
	});
	const different = basketballPolicyGuidance({
		confirmedId: senior,
		selectedId: easy,
	});
	expect(different.confirmed).toMatchObject({
		label: "Bekräftad matchprofil",
		profileId: senior,
		format: "5 mot 5 · 4 × 10 minuter",
		kind: "senior",
	});
	expect(different.selected).toMatchObject({
		label: "Föreslagen matchprofil (inte bekräftad)",
		profileId: easy,
		kind: "easy",
	});
	expect(
		different.confirmed?.entries.every((entry) => entry.kind === "rule"),
	).toBe(true);
	expect(different.selected?.entries.map((entry) => entry.source.id)).toContain(
		"basketball.sbbf.easy-basket-rules.2025-04-11",
	);
	expect(
		basketballPolicyGuidance({ confirmedId: easy, selectedId: senior })
			.confirmed?.profileId,
	).toBe(easy);
	expect(
		basketballPolicyGuidance({ confirmedId: easy, selectedId: easy }).selected,
	).toBeUndefined();
	expect(
		basketballPolicyGuidance({ confirmedId: senior }).confirmed?.profileId,
	).toBe(senior);
	expect(
		basketballPolicyGuidance({
			selectedId: "basketball.easy-basket-blue-u10.v1",
		}).selected?.entries,
	).toHaveLength(5);
});

it.each([
	"basketball.easy-basket-blue-u8-u9.v1",
	"basketball.easy-basket-blue-u10.v1",
])(
	"distinguishes no Blue scorekeeping from internal results: %s",
	async (id) => {
		const { basketballPolicyGuidance } = await import(
			"../../src/sports/basketball/policyGuidance.js"
		);
		const selected = basketballPolicyGuidance({ selectedId: id }).selected;
		expect(selected?.mechanics).toContain("Inga poäng räknas eller visas");
		expect(selected?.mechanics).toContain("Inga tabeller");
		expect(selected?.mechanics).not.toContain("nivåindelning");
	},
);

it.each([
	"basketball.easy-basket-orange-u11.v1",
	"basketball.easy-basket-purple-u12.v1",
])(
	"limits Orange and Purple results to nonpublic balancing: %s",
	async (id) => {
		const { basketballPolicyGuidance } = await import(
			"../../src/sports/basketball/policyGuidance.js"
		);
		const selected = basketballPolicyGuidance({ selectedId: id }).selected;
		expect(selected?.mechanics).toContain("Inga offentliga resultat");
		expect(selected?.mechanics).toContain("endast för nivåindelning");
		expect(selected?.mechanics).toContain("Inga tabeller");
	},
);

it("distinguishes competition obligations, development recommendations and unverified district information", async () => {
	const { basketballPolicyGuidance } = await import(
		"../../src/sports/basketball/policyGuidance.js"
	);
	const guidance = basketballPolicyGuidance({
		selectedId: "basketball.easy-basket-blue-u10.v1",
	});
	const entries = guidance.selected?.entries;
	expect(
		entries?.filter(
			({ source }) =>
				source.id === "basketball.sbbf.easy-basket-provisions.2025-04-11",
		),
	).toMatchObject([
		{
			kind: "rule",
			section: expect.stringContaining("4"),
			summary: expect.stringContaining("slutspel"),
		},
		{
			kind: "recommendation",
			section: expect.stringContaining("5"),
			summary: expect.stringContaining("delta"),
		},
	]);
	expect(
		entries?.find(
			({ source }) =>
				source.id === "basketball.skane.easy-basket-overview.undated",
		),
	).toMatchObject({
		kind: "description",
		summary: expect.stringContaining("Kontrollera arrangören"),
	});
	expect(
		guidance.general.find(
			({ source }) => source.id === "basketball.sbbf.match-development",
		)?.summary,
	).toContain("inga fasta positioner eller roller");
});

it.each([
	"",
	"basketball.easy-basket-orange-u11.v2",
	"basketball.unknown",
	null,
	2,
	{},
])("rejects unsupported selected and confirmed identity %j", async (id) => {
	const { basketballPolicyGuidance } = await import(
		"../../src/sports/basketball/policyGuidance.js"
	);
	expect(() => basketballPolicyGuidance({ selectedId: id })).toThrow(
		"Unsupported basketball profile",
	);
	expect(() => basketballPolicyGuidance({ confirmedId: id })).toThrow(
		"Unsupported basketball profile",
	);
});

function availabilityViewMatch() {
	let now = 0;
	const controller = createEasyBasketballController(
		{
			kind: "fresh",
			profileId: "basketball.easy-basket-orange-u11.v1",
			selected: [1, 3, 7, 9, 12],
			expectedLater: [20],
			observed: {
				1: "available",
				3: "available",
				7: "available",
				9: "unavailable",
				12: "available",
				20: "notArrived",
			},
			lineup: [1, 3, 7],
		},
		() => now,
	);
	return {
		...controller,
		at: (seconds: number) => {
			now = seconds * 1000;
		},
	};
}

it("blocks sparse kickoff and period restart but presents actual observed time categories without inventing bench rest", () => {
	const c = availabilityViewMatch();
	expect(easyBasketballView(c.read(), null)).toMatchObject({
		canStart: false,
		canSetup: true,
		elapsed: "00:00",
	});
	c.at(15);
	expect(c.read().session.elapsedSeconds).toBe(0);
	c.dispatch({ type: "set-lineup", lineup: [1, 3, 7, 12] });
	expect(easyBasketballView(c.read(), null).canStart).toBe(true);
	c.dispatch({ type: "start-period" });
	c.at(25);
	c.dispatch({ type: "observe", id: 3, status: "unavailable" });
	c.at(35);
	const view = easyBasketballView(c.read(), null);
	expect(view).toMatchObject({
		canStart: false,
		elapsed: "00:20",
		report: { participation: { played: "4 av 6", spread: "Ej jämförbart" } },
	});
	expect(view.players.find((player) => player.id === 3)).toEqual({
		id: 3,
		played: "00:10",
		rest: "00:00",
		notArrived: "00:00",
		unavailable: "00:10",
		unknown: "00:00",
	});
	expect(view.players.find((player) => player.id === 20)).toEqual({
		id: 20,
		played: "00:00",
		rest: "00:00",
		notArrived: "00:20",
		unavailable: "00:00",
		unknown: "00:00",
	});
	c.at(255);
	c.dispatch({ type: "end-period" });
	expect(easyBasketballView(c.read(), null)).toMatchObject({
		status: "Periodpaus",
		canStart: false,
	});
});

it("hides stale availability rotation confirmation after a bench-only arrival", () => {
	const c = availabilityViewMatch();
	c.dispatch({ type: "set-lineup", lineup: [1, 3, 7, 12] });
	c.dispatch({ type: "observe", id: 9, status: "available" });
	c.dispatch({ type: "start-period" });
	c.at(180);
	const label = (id: number) => `Demo (${id})`;
	expect(easyRotationListView(c.read(), true, undefined, label)).toMatchObject({
		kind: "preliminary",
		incoming: ["Demo (9)"],
	});
	c.at(240);
	c.dispatch({ type: "end-period" });
	const proposal = suggestEasyRotation(c.read());
	if (proposal.kind !== "proposal") throw Error("missing suggestion");
	const list = easyRotationListView(c.read(), true, proposal, label);
	expect(list?.kind).toBe("confirmable");
	expect(
		easyRotationListView(
			c.read(),
			true,
			{ ...proposal, incoming: [20] },
			label,
		),
	).toBeNull();
	const first = rotationAnnouncementView(
		"Kontrollera bytesförslag",
		list,
		proposal,
		undefined,
		true,
	);
	expect(first.message).toContain("Demo (9)");
	c.dispatch({ type: "observe", id: 20, status: "available" });
	expect(easyRotationListView(c.read(), true, proposal, label)).toBeNull();
	const next = suggestEasyRotation(c.read());
	if (next.kind !== "proposal") throw Error("missing new suggestion");
	const newList = easyRotationListView(c.read(), true, next, label);
	const announced = rotationAnnouncementView(
		"Kontrollera bytesförslag",
		newList,
		next,
		first.proposalKey,
		false,
	);
	expect(announced.proposalKey).not.toBe(first.proposalKey);
	expect(announced.message).toContain("Demo (20)");
});

it("recomputes the preliminary rotation after a bench withdrawal and return", () => {
	const c = availabilityViewMatch();
	c.dispatch({ type: "set-lineup", lineup: [1, 3, 7, 12] });
	c.dispatch({ type: "observe", id: 9, status: "available" });
	c.dispatch({ type: "start-period" });
	c.at(180);
	const label = String;
	expect(easyRotationListView(c.read(), true, undefined, label)).toMatchObject({
		kind: "preliminary",
		incoming: ["9"],
	});
	c.dispatch({ type: "observe", id: 9, status: "unavailable" });
	expect(easyRotationListView(c.read(), true, undefined, label)).toBeNull();
	c.dispatch({ type: "observe", id: 9, status: "available" });
	expect(easyRotationListView(c.read(), true, undefined, label)).toMatchObject({
		kind: "preliminary",
		incoming: ["9"],
	});
});
