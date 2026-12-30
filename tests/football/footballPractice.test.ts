import { describe, expect, it } from "vitest";
import { parseMatchFile } from "../../src/core/matchFile.js";
import {
	makeMatchFile,
	monthExampleMatches,
	seasonExampleMatches,
} from "../../src/sports/football/exampleFixtures.js";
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
			/Numrerad trupp|Fiktiv trupp med säsongshistorik|Cleo|Öva med fiktiva spelare|Övningsläge|Övningsscenario:|Till periodslut|Till nästa byteskontroll|practice-token|practice\/match\//,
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
