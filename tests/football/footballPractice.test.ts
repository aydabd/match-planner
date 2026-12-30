import { describe, expect, it } from "vitest";
import { parseMatchFile } from "../../src/core/matchFile.js";
import { secondsPlayed } from "../../src/core/timeline.js";
import {
	makeMatchFile,
	monthExampleMatches,
	namedExampleSettings,
	seasonExampleMatches,
} from "../../src/sports/football/exampleFixtures.js";
import { TEAM_SIZES } from "../../src/sports/football/formations.js";
import {
	practiceDocument,
	practiceMount,
	practicePage,
	practicePageForDirectory,
	practiceStorageKey,
} from "../../src/sports/football/practiceScope.js";

const origin = "https://aydabd.github.io";
const base = `/match-planner/pulls/450/commits/sha-${"a".repeat(40)}/football/`;

describe("football practice routing", () => {
	it("allows only canonical preview mounts and explicit practice pages", () => {
		expect(practiceMount(base)).toBe(true);
		expect(practiceMount(base.replace("450", "9007199254740992"))).toBe(false);
		expect(practiceMount("/match-planner/")).toBe(false);
		expect(practicePage(base, origin, `${base}practice/match/`)).toBe("match");
		expect(
			practiceDocument(base, origin, `${base}practice/match/`, "match"),
		).toBe("match");
		expect(
			practiceDocument(base, origin, `${base}practice/%6datch/`, "match"),
		).toBe("denied");
		expect(practiceDocument(base, origin, `${base}practice/match/`, null)).toBe(
			"denied",
		);
		expect(practiceDocument(base, origin, `${base}match/`, null)).toBe(
			"ordinary",
		);
		expect(
			practicePage(base, origin, `${base}practice/report/index.html`),
		).toBe("report");
		expect(
			practicePage(
				base,
				"http://localhost:4173",
				`${base}practice/statistics/`,
			),
		).toBe("statistics");
		expect(practicePage(base, origin, `${base}practice/start/`)).toBe("start");
		expect(practicePage(base, origin, `${base}practice/about/`)).toBe("about");
		expect(practicePage(base, origin, `${base}practice/seasonReport/`)).toBe(
			"seasonReport",
		);
		expect(practicePage(base, origin, `${base}practice/data/`)).toBeNull();
		expect(
			practicePage(
				base,
				origin,
				`${base.replace("450", "451")}practice/match/`,
			),
		).toBeNull();
		expect(
			practicePage(base, "https://other.invalid", `${base}practice/match/`),
		).toBeNull();
	});
	it("maps ordinary navigation only to supported practice pages", () => {
		expect(practicePageForDirectory("")).toBe("start");
		expect(practicePageForDirectory("match/")).toBe("match");
		expect(practicePageForDirectory("report/")).toBe("report");
		expect(practicePageForDirectory("statistics/")).toBe("statistics");
		expect(practicePageForDirectory("statistics/sasongsrapport/")).toBe(
			"seasonReport",
		);
		expect(practicePageForDirectory("about/")).toBe("about");
		expect(practicePageForDirectory("data/")).toBeUndefined();
		expect(
			practicePageForDirectory("statistics/anteckningar/"),
		).toBeUndefined();
		expect(practicePageForDirectory("match")).toBeUndefined();
		expect(practicePageForDirectory("/match/")).toBeUndefined();
		expect(practicePageForDirectory("practice/match/")).toBeUndefined();
		expect(practiceDocument(base, origin, `${base}practice/data/`, null)).toBe(
			"denied",
		);
	});
	it("isolates tokens and refuses stale or invalid tokens", () => {
		const token = "01234567-89ab-4cde-8fab-0123456789ab";
		expect(
			practiceStorageKey(base, token, token, "matchplanner:teams:v1"),
		).toBe(`preview:${base}:practice:${token}:matchplanner:teams:v1`);
		expect(
			practiceStorageKey(base, token, null, "matchplanner:teams:v1"),
		).toBeNull();
		expect(
			practiceStorageKey(base, token, "other", "matchplanner:teams:v1"),
		).toBeNull();
		expect(
			practiceStorageKey(base, "bad", "bad", "matchplanner:teams:v1"),
		).toBeNull();
	});
});

it("emits the existing built practice views only in a canonical preview", async () => {
	const { build } = await import("vite");
	const { vi } = await import("vitest");
	const buildFiles = async (mount: string, preview: string) => {
		vi.stubEnv("BASE_PATH", mount);
		vi.stubEnv("VITE_MATCHPLANNER_PREVIEW", preview);
		const result = await build({
			configFile: "vite.football.config.ts",
			build: { write: false },
			logLevel: "silent",
		});
		return (Array.isArray(result) ? result : [result]).flatMap((bundle) =>
			"output" in bundle ? bundle.output : [],
		);
	};
	try {
		const preview = await buildFiles(base, "1");
		const routes = preview.filter((file) =>
			file.fileName.startsWith("practice/"),
		);
		expect(routes.map((file) => file.fileName).sort()).toEqual([
			"practice/about/index.html",
			"practice/match/index.html",
			"practice/report/index.html",
			"practice/seasonReport/index.html",
			"practice/start/index.html",
			"practice/statistics/index.html",
		]);
		for (const route of routes) {
			if (route.type !== "asset" || typeof route.source !== "string")
				throw new Error("Expected generated HTML");
			expect(route.source).toContain(`${base}assets/`);
			expect(route.source).toContain(
				`data-practice-page="${route.fileName.split("/")[1]}"`,
			);
			expect(route.source).not.toMatch(/(?:src|href)="\.\.\//);
			expect(route.source).not.toContain('id="testBtn"');
		}
		const previewScripts = preview
			.flatMap((file) => (file.type === "chunk" ? [file.code] : []))
			.join("\n");
		expect(previewScripts).toContain("Övningsscenario:");
		expect(previewScripts).toContain("Till nästa byteskontroll");
		expect(previewScripts).toContain("Fiktiv trupp med säsongshistorik");
		expect(previewScripts).toContain("Cleo");
		expect(previewScripts).toContain("Spelform (fiktiv trupp)");
		expect(previewScripts).toContain("Klara");
		expect(previewScripts).toContain("Numrerad trupp");
		const production = await buildFiles("/match-planner/", "0");
		expect(
			production.some((file) => file.fileName.startsWith("practice/")),
		).toBe(false);
		const matchPage = production.find(
			(file) => file.fileName === "match/index.html",
		);
		if (matchPage?.type !== "asset" || typeof matchPage.source !== "string")
			throw new Error("Expected generated match HTML");
		expect(matchPage.source).not.toContain('id="testBtn"');
		const scripts = production
			.flatMap((file) => (file.type === "chunk" ? [file.code] : []))
			.join("\n");
		expect(scripts).not.toMatch(
			/Spelform \(fiktiv trupp\)|\bKlara\b|Numrerad trupp|Fiktiv trupp med säsongshistorik|Cleo|Öva med fiktiva spelare|Övningsläge|Övningsscenario:|Till periodslut|Till nästa byteskontroll|practice-token|practice\/match\//,
		);
	} finally {
		vi.unstubAllEnvs();
	}
});

it("binds practice storage to a document token and reloads a stale cached page", async () => {
	const { vi } = await import("vitest");
	const { MemoryStorage } = await import("../support/memoryStorage.js");
	const store = new MemoryStorage();
	const token = "01234567-89ab-4cde-8fab-0123456789ab";
	const marker = `preview:${base}:practice-token`;
	const events = new EventTarget();
	const reload = vi.fn();
	store.setItem(marker, token);
	vi.stubEnv("VITE_MATCHPLANNER_PREVIEW", "1");
	vi.stubEnv("BASE_URL", base);
	vi.stubGlobal("window", events);
	vi.stubGlobal("document", {
		documentElement: { getAttribute: () => "match" },
	});
	vi.stubGlobal("location", {
		origin,
		pathname: `${base}practice/match/`,
		reload,
	});
	vi.stubGlobal("sessionStorage", store);
	try {
		vi.resetModules();
		const practice = await import("../../src/sports/football/appStorage.js");
		const adapter = await import("../../src/sports/football/appStorage.js");
		const normal = `preview:${base}:team`;
		store.setItem(normal, "ordinary");
		adapter.writeItem("team", "fictional");
		expect(adapter.readItem("team")).toBe("fictional");
		expect(store.getItem(normal)).toBe("ordinary");
		expect(practice.practiceActive()).toBe(true);

		practice.guardPracticePage();
		const event = new Event("pageshow");
		Object.defineProperty(event, "persisted", { value: true });
		events.dispatchEvent(event);
		expect(reload).not.toHaveBeenCalled();
		store.removeItem(marker);
		expect(practice.practiceActive()).toBe(false);

		adapter.writeItem("team", "stale");
		adapter.removeItem("team");
		expect(store.getItem(normal)).toBe("ordinary");
		expect(store.getItem(`preview:${base}:practice:${token}:team`)).toBe(
			"fictional",
		);
		events.dispatchEvent(event);
		expect(reload).toHaveBeenCalledOnce();
		vi.stubGlobal("sessionStorage", {
			getItem() {
				throw new Error("Unavailable");
			},
		});
		expect(practice.practiceActive()).toBe(false);
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.resetModules();
	}
});

it("requires explicit practice opt-in and clears only its own token namespace", async () => {
	const { vi } = await import("vitest");
	const { MemoryStorage } = await import("../support/memoryStorage.js");
	const store = new MemoryStorage();
	const ordinary = `preview:${base}:team`;
	store.setItem(ordinary, "ordinary");
	vi.stubEnv("VITE_MATCHPLANNER_PREVIEW", "1");
	vi.stubEnv("BASE_URL", base);
	vi.stubGlobal("window", new EventTarget());
	vi.stubGlobal("document", {
		documentElement: { getAttribute: () => "match" },
	});
	vi.stubGlobal("location", { origin, pathname: `${base}practice/match/` });
	vi.stubGlobal("sessionStorage", store);
	try {
		vi.resetModules();
		const before = await import("../../src/sports/football/appStorage.js");
		expect(before.practiceInvitationAvailable()).toBe(true);
		expect(before.practiceActive()).toBe(false);
		before.writeItem("team", "denied");
		expect(store.getItem(ordinary)).toBe("ordinary");
		expect(before.beginPractice()).toBe(true);
		expect(before.practiceActive()).toBe(false);
		expect(before.beginPractice()).toBe(false);
		vi.resetModules();
		const active = await import("../../src/sports/football/appStorage.js");
		expect(active.practiceActive()).toBe(true);
		active.writeItem("team", "fictional");
		expect(active.readItem("team")).toBe("fictional");
		active.clearPractice();
		expect(active.practiceActive()).toBe(false);
		expect(active.readItem("team")).toBeNull();
		expect(store.length).toBe(1);
		expect(store.getItem(ordinary)).toBe("ordinary");
		vi.stubGlobal("location", { origin, pathname: `${base}practice/%6datch/` });
		vi.resetModules();
		const denied = await import("../../src/sports/football/appStorage.js");
		expect(denied.practiceDenied).toBe(true);
		expect(denied.practiceInvitationAvailable()).toBe(false);
		expect(denied.readItem("team")).toBeNull();
		denied.writeItem("team", "denied");
		denied.removeItem("team");
		expect(store.getItem(ordinary)).toBe("ordinary");
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.resetModules();
	}
});

it("generates reusable valid named fictional matches for month and season history", () => {
	const month = monthExampleMatches("Röda", 8);
	const season = seasonExampleMatches();
	expect(month.map((file) => file.audit.matchId)).toEqual(
		Array.from({ length: 8 }, (_, i) => `Röda-${i + 1}`),
	);
	expect(season.map((file) => file.match.date)).toEqual([
		"2026-03-14",
		"2026-04-14",
		"2026-05-14",
		"2026-06-14",
		"2026-07-14",
		"2026-08-14",
	]);
	for (const file of [...month, ...season]) {
		expect(
			parseMatchFile(file).squad.players.map((player) => player.name),
		).toEqual([
			"Alva",
			"Bo",
			"Cleo",
			"Dino",
			"Ebba",
			"Filip",
			"Greta",
			"Hugo",
			"Ines",
		]);
	}
});

it("retains the original fixture defaults and explicit match settings", () => {
	const standard = parseMatchFile(makeMatchFile());
	expect(standard.audit.matchId).toBe("match-1");
	expect(standard.endedAt).toBe(1200);
	const custom = parseMatchFile(
		makeMatchFile({
			seed: 2,
			periods: 1,
			periodMinutes: 5,
			createdAt: "2026-09-06T12:00:00.000Z",
		}),
	);
	expect(custom.audit.matchId).toBe("match-2");
	expect(custom.audit.createdAt).toBe("2026-09-06T12:00:00.000Z");
	expect(custom.endedAt).toBe(300);
});

it("generates valid format-specific fictional histories without changing legacy 7v7", () => {
	const cases = [
		["5v5", 7, 360, 270],
		["9v9", 11, 600, 450],
		["11v11", 13, 640, 480],
	] as const;
	for (const [size, players, monthMinutes, seasonMinutes] of cases) {
		const settings = namedExampleSettings(size);
		const month = monthExampleMatches("Röda", 8, 1, settings).map(
			parseMatchFile,
		);
		const season = seasonExampleMatches(settings).map(parseMatchFile);
		for (const [history, minutes] of [
			[month, monthMinutes],
			[season, seasonMinutes],
		] as const) {
			expect(
				history.reduce(
					(total, match) =>
						total +
						(secondsPlayed(match.timeline, match.endedAt)[
							match.squad.players[0]?.id ?? ""
						]?.total ?? 0),
					0,
				) / 60,
			).toBe(minutes);
			for (const match of history) {
				expect(match.setup.formatId.startsWith(`${size}:`)).toBe(true);
				expect(match.setup.periods).toBe(TEAM_SIZES[size].periods);
				expect(match.setup.periodSeconds).toBe(
					TEAM_SIZES[size].periodMinutes * 60,
				);
				expect(match.setup.rotationSeconds).toBe(
					TEAM_SIZES[size].defaultRotationSeconds,
				);
				expect(match.squad.players).toHaveLength(players);
				expect(
					new Set(match.squad.players.map((player) => player.name)).size,
				).toBe(players);
				expect(
					match.squad.players.filter((player) => player.goalkeeper),
				).toHaveLength(1);
				for (const event of match.timeline) {
					if (event.type !== "lineup") continue;
					expect(event.keeperId).toBe(match.squad.players[0]?.id);
					expect(Object.values(event.zones).flat()).toHaveLength(players - 3);
					expect(new Set(Object.values(event.zones).flat()).size).toBe(
						players - 3,
					);
				}
			}
		}
	}
	expect(
		monthExampleMatches("Röda", 8, 1, namedExampleSettings("7v7")),
	).toEqual(monthExampleMatches("Röda", 8));
	expect(seasonExampleMatches(namedExampleSettings("7v7"))).toEqual(
		seasonExampleMatches(),
	);
});

it("requires an unambiguous supported format for named practice and keeps numbered practice separate", async () => {
	const { selectedPracticeFixture } = await import("../../src/ui/practice.js");
	const select = (query: string) =>
		selectedPracticeFixture(new URLSearchParams(query));
	expect(select("scenario=named")).toBeNull();
	expect(select("scenario=season&size=3v3")).toBeNull();
	expect(select("scenario=month&size=7v7:2-3-1")).toBeNull();
	expect(select("scenario=numbered&size=9v9")).toBeNull();
	expect(select("scenario=unknown&size=5v5")).toBeNull();
	expect(select("scenario=named&scenario=month&size=5v5")).toBeNull();
	expect(select("scenario=season&size=5v5&size=9v9")).toBeNull();
	expect(select("scenario=numbered&scenario=numbered")).toBeNull();
	expect(select("scenario=numbered")?.roster.players).toHaveLength(9);
	expect(select("scenario=named&size=7v7")?.roster.formatId).toBe("7v7:2-3-1");
});
