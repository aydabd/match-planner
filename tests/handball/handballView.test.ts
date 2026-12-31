import { describe, expect, it } from "vitest";
import {
	applyHandballAction,
	createHandballSession,
	type HandballSession,
} from "../../src/sports/handball/matchSession.js";
import {
	coachClock,
	handballView,
	parseOfficialTime,
	profileRuleSummary,
	teamTimeoutNote,
} from "../../src/sports/handball/matchView.js";
import { HF_SYD_U11_2026_27 } from "../../src/sports/handball/policy.js";
import { handballPolicyGuidance } from "../../src/sports/handball/policyGuidance.js";

const u11 = "handball.hf-syd-u11-2026-27.v1";
const ready = () =>
	createHandballSession(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4, 5, 6, 7],
		1,
		u11,
	);

const currentView = (state: HandballSession) =>
	handballView(state, state.players.length, state.profileId);

describe("official time entry", () => {
	it.each([
		["0:00", 0],
		["09:45", 585],
		["20:00", 1200],
	])("accepts %s", (text, seconds) => {
		expect(parseOfficialTime(text, u11)).toBe(seconds);
	});
	it.each([
		"",
		"1:60",
		"20:01",
		"-1:00",
		"1:2",
		"1:00.5",
		" 1:00",
		"Infinity",
		"01:00\n",
	])("rejects %s", (text) => {
		expect(parseOfficialTime(text, u11)).toBeUndefined();
	});
});

describe("coach-assisted clock", () => {
	it("projects running time without creating measured observations", () => {
		let state = ready();
		expect(coachClock(state, undefined, 0)).toEqual({
			elapsed: "00:00",
			status: "waiting",
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		expect(coachClock(state, undefined, 3400)).toEqual({
			elapsed: "—",
			status: "sync",
		});
		expect(coachClock(state, 1000, 3400)).toEqual({
			elapsed: "00:02",
			status: "running",
		});
		expect(currentView(state).measured).toBe("00:00");
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 30,
		});
		expect(coachClock(state, 5000, 7300)).toEqual({
			elapsed: "00:32",
			status: "running",
		});
		expect(currentView(state).measured).toBe("00:30");
		state = applyHandballAction(state, {
			type: "stop-clock",
			reason: "other",
			elapsedSeconds: 35,
		});
		expect(coachClock(state, 5000, 50000)).toEqual({
			elapsed: "00:35",
			status: "waiting",
		});
		state = applyHandballAction(state, {
			type: "resume-clock",
			elapsedSeconds: 35,
		});
		expect(coachClock(state, 50000, 54000)).toEqual({
			elapsed: "00:39",
			status: "running",
		});
		expect(coachClock(state, 50000, 49000)).toEqual({
			elapsed: "00:35",
			status: "running",
		});
		expect(coachClock(state, 50000, 2000000)).toEqual({
			elapsed: "20:00",
			status: "boundary",
		});
		expect(currentView(state).measured).toBe("00:35");
	});
});

describe("coach view", () => {
	it("presents the relevant clock action without turning estimates into official time", () => {
		let state = ready();
		expect(currentView(state)).toMatchObject({
			primaryClockAction: "start",
			startLabel: "Starta matchen",
			clockProgress: { value: 0, max: 1200 },
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 60,
		});
		expect(currentView(state)).toMatchObject({
			primaryClockAction: "observe",
			clockProgress: { value: 60, max: 1200 },
		});
		state = applyHandballAction(state, {
			type: "stop-clock",
			reason: "other",
			elapsedSeconds: 60,
		});
		expect(currentView(state)).toMatchObject({
			primaryClockAction: "resume",
			clockProgress: { value: 60, max: 1200 },
		});
		state = applyHandballAction(state, {
			type: "resume-clock",
			elapsedSeconds: 60,
		});
		state = applyHandballAction(state, {
			type: "end-half",
			elapsedSeconds: 1200,
		});
		expect(currentView(state)).toMatchObject({
			primaryClockAction: "start",
			startLabel: "Starta nästa halvlek",
			clockProgress: { value: 1200, max: 1200 },
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "end-half",
			elapsedSeconds: 1200,
		});
		expect(currentView(state)).toMatchObject({ primaryClockAction: "report" });
	});
	it("keeps the most recent recorded substitution visible after later clock observations", () => {
		let state = ready();
		expect(currentView(state).latestSubstitution).toBeUndefined();
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "set-lineup",
			lineup: [1, 3, 4, 5, 6, 7, 8],
			goalkeeper: 1,
			elapsedSeconds: 65,
		});
		const event = {
			half: 1,
			elapsed: "01:05",
			outgoing: 2,
			incoming: 8,
			assessment: "Ej bedömt",
			eligibility: "Tillgänglighet ej bedömd vid händelsen",
			deviation: false,
		};
		expect(currentView(state).latestSubstitution).toEqual(event);
		state = applyHandballAction(state, {
			type: "stop-clock",
			reason: "other",
			elapsedSeconds: 100,
		});
		expect(currentView(state).latestSubstitution).toEqual(event);
	});
	it("labels only the recorded goalkeeper state", () => {
		expect(currentView(ready())).toMatchObject({
			goalkeeperLabel: "spelare 1",
		});
		const empty = createHandballSession([1, 2, 3, 4, 5], [], "unknown", u11);
		expect(currentView(empty)).toMatchObject({ goalkeeperLabel: "okänd" });
		const noKeeper = applyHandballAction(ready(), {
			type: "set-lineup",
			lineup: ready().lineup,
			goalkeeper: "empty",
			elapsedSeconds: 0,
		});
		expect(currentView(noKeeper)).toMatchObject({
			goalkeeperLabel: "tomt mål",
		});
	});
	it("requires an explicitly confirmed roster and starting goalkeeper", () => {
		expect(handballView(ready(), 9, u11)).toMatchObject({
			canStart: false,
			rosterPending: true,
		});
		const empty = createHandballSession([1, 2, 3, 4, 5], [], "unknown", u11);
		expect(currentView(empty)).toMatchObject({
			canStart: false,
			canEdit: true,
		});
		expect(currentView(ready())).toMatchObject({
			canStart: true,
			elapsed: "00:00",
			remaining: "20:00",
		});
	});
	it.each(["handball.hf-syd-u12-2026-27.v1", "", "unknown", undefined])(
		"requires confirmation of a changed or invalid proposed match profile (%s)",
		(profileId) => {
			const state = ready();
			expect(
				handballView(state, state.players.length, profileId),
			).toMatchObject({
				canStart: false,
				canEdit: false,
				rosterPending: true,
				remaining: "20:00",
			});
			expect(handballView(state, state.players.length, u11)).toMatchObject({
				canStart: true,
				canEdit: true,
				rosterPending: false,
			});
		},
	);
	it("shows measured intervals and education time advisory without advancing time", () => {
		const active = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		const observed = applyHandballAction(active, {
			type: "advance-clock",
			elapsedSeconds: 600,
		});
		expect(currentView(observed)).toMatchObject({
			elapsed: "10:00",
			remaining: "10:00",
			educationDue: true,
			measured: "10:00",
			canStop: true,
			canResume: false,
			players: expect.arrayContaining([
				{
					id: 1,
					played: "10:00",
					rest: "00:00",
					eligibleBench: "00:00",
					expected: "00:00",
					unavailable: "00:00",
					unknownAvailability: "00:00",
					goalkeeper: "10:00",
				},
				{
					id: 8,
					played: "00:00",
					rest: "10:00",
					eligibleBench: "00:00",
					expected: "00:00",
					unavailable: "00:00",
					unknownAvailability: "10:00",
					goalkeeper: "00:00",
				},
			]),
		});
		const education = applyHandballAction(observed, {
			type: "stop-clock",
			reason: "education",
			elapsedSeconds: 600,
		});
		const replaced = applyHandballAction(education, {
			type: "set-lineup",
			elapsedSeconds: 600,
			lineup: [1, 2, 3, 4, 5, 6, 8],
			goalkeeper: 1,
		});
		expect(currentView(replaced)).toMatchObject({
			educationDue: false,
			canResume: true,
			canStop: false,
		});
		expect(currentView(replaced).events.slice(-1)[0]).toContain(
			"Spelare lämnade planen under utbildningstimeout",
		);
		expect(currentView(replaced).events.slice(-1)[0]).toContain("Ej bedömt");
	});
	it("preserves partial measurement and unknown goalkeeper information after correction", () => {
		let state = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "set-lineup",
			lineup: state.lineup,
			goalkeeper: "unknown",
			elapsedSeconds: 10,
		});
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 20,
		});
		state = applyHandballAction(state, {
			type: "correct-clock",
			elapsedSeconds: 15,
		});
		const view = currentView(state);
		expect(view).toMatchObject({
			elapsed: "00:15",
			measured: "00:20",
			partial: true,
			unknownGoalkeeper: "00:10",
		});
		expect(view.events.slice(-1)[0]).toContain("Korrigerad från 00:20");
	});
	it("shows phase and edit capabilities for a paused or completed match", () => {
		let state = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "end-half",
			elapsedSeconds: 1200,
		});
		expect(currentView(state)).toMatchObject({
			status: "Halvtid",
			canStart: true,
			canEdit: true,
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "end-half",
			elapsedSeconds: 1200,
		});
		expect(currentView(state)).toMatchObject({
			status: "Matchen är avslutad",
			canStart: false,
			canEdit: false,
			partial: false,
		});
	});
	it("labels narrow substitution evidence, actual keeper changes and incomplete matches", () => {
		let state = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "set-lineup",
			elapsedSeconds: 30,
			lineup: [2, 3, 4, 5, 6, 7, 8],
			goalkeeper: "empty",
			observation: {
				possession: "opponent",
				replacedPlayerExited: true,
				officialException: false,
			},
		});
		expect(currentView(state).events.slice(-1)[0]).toContain("Avvikelse");
		expect(currentView(state).events.slice(-1)[0]).toContain(
			"Målvakt: tomt mål",
		);
		state = applyHandballAction(state, { type: "abandon", elapsedSeconds: 30 });
		expect(currentView(state)).toMatchObject({
			status: "Matchen är ofullständig",
			partial: true,
			canEdit: false,
		});
	});
});

describe("selected youth profile clock view", () => {
	const id = "handball.hf-syd-u12-2026-27.v1";
	it("parses official time against selected profile, never a global limit", () => {
		expect(parseOfficialTime("25:00", id)).toBe(1500);
		expect(parseOfficialTime("25:01", id)).toBeUndefined();
		expect(
			parseOfficialTime("20:01", "handball.hf-syd-u11-2026-27.v1"),
		).toBeUndefined();
	});
	it("rejects explicitly undefined and omitted selection", () => {
		expect(() =>
			Reflect.apply(parseOfficialTime, undefined, ["20:00"]),
		).toThrow("Unknown handball profile");
		expect(() => parseOfficialTime("20:00", undefined as never)).toThrow(
			"Unknown handball profile",
		);
	});
	it("shows education prompt only at selected cumulative halfway time, without inventing time", () => {
		let state = createHandballSession(
			[1, 2, 3, 4, 5, 6, 7],
			[1, 2, 3, 4, 5, 6, 7],
			1,
			id,
		);
		expect(currentView(state)).toMatchObject({
			remaining: "25:00",
			half: "0 / 2",
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 749,
		});
		expect(currentView(state)).toMatchObject({
			educationDue: false,
			remaining: "12:31",
		});
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 750,
		});
		expect(currentView(state)).toMatchObject({
			educationDue: true,
			elapsed: "12:30",
			measured: "12:30",
		});
		state = applyHandballAction(state, {
			type: "end-half",
			elapsedSeconds: 1500,
		});
		state = applyHandballAction(state, {
			type: "start-half",
			elapsedSeconds: 0,
		});
		state = applyHandballAction(state, {
			type: "advance-clock",
			elapsedSeconds: 750,
		});
		expect(currentView(state)).toMatchObject({
			educationDue: true,
			elapsed: "12:30",
			measured: "37:30",
		});
	});
});

it("formats explicit measured-report phase, nominal time, no-data spread and observed counts", () => {
	expect(currentView(ready())).toMatchObject({
		reportPhase: "Ej startad",
		reportQuality: "Ingen mätt tid",
		nominalTime: "40:00",
		playersWithTime: "0/8",
		spread: "—",
		substitutionCount: 0,
	});
	const state = applyHandballAction(
		applyHandballAction(ready(), { type: "start-half", elapsedSeconds: 0 }),
		{ type: "advance-clock", elapsedSeconds: 50 },
	);
	expect(currentView(state)).toMatchObject({
		reportPhase: "Pågående match",
		reportQuality: "Mätta intervall",
		measured: "00:50",
		playersWithTime: "7/8",
		spread: "00:50",
	});
});

it("does not imply partial playing-time measurement when a match ends before any interval", () => {
	const state = applyHandballAction(
		applyHandballAction(ready(), { type: "start-half", elapsedSeconds: 0 }),
		{ type: "abandon", elapsedSeconds: 0 },
	);
	expect(currentView(state)).toMatchObject({
		reportPhase: "Ofullständig match",
		reportQuality: "Ingen mätt tid (ofullständig mätning)",
		spread: "—",
	});
});

it("does not display roster or nominal duration until the match profile and roster are confirmed", () => {
	for (const [size, profile] of [
		[Number.NaN, u11],
		[9, u11],
		[8, "handball.hf-syd-u12-2026-27.v1"],
	] as const) {
		expect(handballView(ready(), size, profile)).toMatchObject({
			reportPhase: "Bekräfta matchprofil och trupp",
			nominalTime: "—",
			playersWithTime: "—",
			players: [],
		});
	}
	expect(currentView(ready())).toMatchObject({
		reportPhase: "Ej startad",
		nominalTime: "40:00",
		playersWithTime: "0/8",
		players: expect.arrayContaining([
			{
				id: 1,
				played: "00:00",
				rest: "00:00",
				eligibleBench: "00:00",
				expected: "00:00",
				unavailable: "00:00",
				unknownAvailability: "00:00",
				goalkeeper: "00:00",
			},
		]),
	});
});

it("renders older exit-order only and suppresses educational prompts", () => {
	const ready = createHandballSession(
		[1, 2, 3, 4, 5, 6, 7, 8],
		[1, 2, 3, 4, 5, 6, 7],
		"empty",
		"handball.hf-syd-u16-2026-27.v1",
	);
	expect(currentView(ready).canStart).toBe(true);
	const start = applyHandballAction(ready, {
		type: "start-half",
		elapsedSeconds: 0,
	});
	const swapped = applyHandballAction(start, {
		type: "set-lineup",
		elapsedSeconds: 750,
		lineup: [1, 2, 3, 4, 5, 6, 8],
		goalkeeper: "empty",
		observation: {
			possession: "opponent",
			replacedPlayerExited: true,
			officialException: false,
		},
	});
	expect(currentView(swapped)).toMatchObject({
		canEducation: false,
		educationDue: false,
		latestSubstitution: { assessment: "Observerad utträdesordning stämmer" },
	});
	const second = applyHandballAction(swapped, {
		type: "set-lineup",
		elapsedSeconds: 751,
		lineup: [1, 2, 3, 4, 5, 6, 7],
		goalkeeper: "empty",
		observation: {
			possession: "opponent",
			replacedPlayerExited: false,
			officialException: false,
		},
	});
	expect(currentView(second).latestSubstitution?.assessment).toBe(
		"Avvikelse: observerad utträdesordning",
	);
});

describe("profile guidance", () => {
	it("does not present the dormant initial profile before an explicit choice", () => {
		expect(
			handballPolicyGuidance(undefined, undefined).profiles[0],
		).toBeUndefined();
	});
	it("labels a confirmed child profile and does not invent team timeouts", () => {
		const view = handballPolicyGuidance(u11, u11).profiles[0];
		if (!view) throw new Error("Expected explicit profile guidance");
		expect(view.title).toContain("Bekräftad matchprofil: HF Syd U11");
		expect(view.title).not.toContain("ej bekräftad");
		expect(profileRuleSummary(view.profile)).toBe(
			"Byten vid eget bollinnehav · Utbildningstimeout",
		);
		expect(teamTimeoutNote(HF_SYD_U11_2026_27)).toBe("");
	});
	it("presents the explicit proposed profile before confirmation", () => {
		const view = handballPolicyGuidance(u11, undefined).profiles[0];
		if (!view) throw new Error("Expected explicit profile guidance");
		expect(view.title).toContain("Vald matchprofil (ej bekräftad)");
		expect(view.rules.map(({ text }) => text).join(" ")).toContain(
			"Utbildningstimeout omkring 10:00",
		);
		expect(view.recommendation.text).toContain("lika mycket speltid");
	});
	it("distinguishes U15 and U16 recommendations and senior rules without changing a confirmed profile", () => {
		const state = ready();
		const u15 = handballPolicyGuidance(
			"handball.hf-syd-u15-2026-27.v1",
			state.profileId,
		).profiles[0];
		const u16 = handballPolicyGuidance(
			"handball.hf-syd-u16-2026-27.v1",
			state.profileId,
		).profiles[0];
		if (!u15 || !u16) throw new Error("Expected explicit profile guidance");
		expect(u15.title).toContain("Vald matchprofil (ej bekräftad): HF Syd U15");
		expect(
			handballPolicyGuidance(u15.profile.id, state.profileId).profiles[1]
				?.title,
		).toContain("Bekräftad matchprofil: HF Syd U11");
		expect(u15.rules.map(({ text }) => text).join(" ")).toContain(
			"Ingen utbildningstimeout",
		);
		expect(profileRuleSummary(u15.profile)).toBe(
			"Byten enligt seniorregler · Lagtimeout",
		);
		expect(u15.rules.map(({ text }) => text).join(" ")).toContain(
			"Lagtimeout: högst 2 per lag och match, 1 per halvlek",
		);
		expect(u15.rules.map(({ text }) => text).join(" ")).toContain("tomt mål");
		expect(u15.rules.map(({ text }) => text).join(" ")).toContain(
			"utträde före inträde",
		);
		expect(u15.recommendation.text).toContain("flera olika positioner");
		expect(u16.recommendation.text).toContain("individuella utvecklingsmål");
		expect(state.profileId).toBe(u11);
	});
	it("keeps live guidance bound to the confirmed profile", () => {
		const state = applyHandballAction(ready(), {
			type: "start-half",
			elapsedSeconds: 0,
		});
		const view = handballPolicyGuidance(
			"handball.hf-syd-u16-2026-27.v1",
			state.profileId,
		).profiles[1];
		if (!view) throw new Error("Expected explicit profile guidance");
		expect(view.title).toContain("Bekräftad matchprofil: HF Syd U11");
		expect(view.title).not.toContain("U16");
		expect(view.rules.map(({ text }) => text).join(" ")).toContain(
			"eget bollinnehav",
		);
	});
});
