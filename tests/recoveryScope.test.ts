import { describe, expect, it } from "vitest";
import {
	type RecoveryLocation,
	resolveHistoryScope,
	resolveRecoveryScope,
} from "../src/shared/recoveryScope.js";

const origin = "https://aydabd.github.io";
const mount = "/match-planner";
const sport = "basketball";
const sha = "a".repeat(40);
const preview = `${mount}/pulls/12/commits/sha-${sha}/${sport}/`;
const production = `${mount}/${sport}/`;
const config: RecoveryLocation = {
	origin,
	productionOrigin: origin,
	mount,
	sport,
	pathname: production,
};

describe.each([
	{ purpose: "recovery", resolveScope: resolveRecoveryScope },
	{ purpose: "history", resolveScope: resolveHistoryScope },
])("explicit deployment $purpose scope", ({ purpose, resolveScope }) => {
	const resolve = (overrides: Partial<RecoveryLocation> = {}) =>
		resolveScope({ ...config, ...overrides });
	it("selects persistent storage only on the exact production mount", () => {
		const expected = {
			kind: "production",
			backend: "persistent",
			key: `matchplanner:${purpose}:v1:${origin}:${mount}:${sport}:production`,
		};
		expect(resolve()).toEqual(expected);
		expect(resolve({ pathname: `${production}index.html` })).toEqual(expected);
	});

	it("selects session storage only on a canonical immutable preview", () => {
		const expected = {
			kind: "preview",
			backend: "session",
			key: `matchplanner:${purpose}:v1:${origin}:${mount}:${sport}:preview:12:${sha}`,
		};
		expect(resolve({ pathname: preview })).toEqual(expected);
		expect(resolve({ pathname: `${preview}index.html` })).toEqual(expected);
	});

	it("keeps all declared mount, sport, origin and preview identities distinct", () => {
		const scopes = [
			resolve(),
			resolve({ pathname: preview }),
			resolve({ pathname: preview.replace("/12/", "/13/") }),
			resolve({ pathname: preview.replace(sha, "b".repeat(40)) }),
			resolve({ sport: "handball", pathname: `${mount}/handball/` }),
			resolve({
				mount: "/if-hub/planner",
				pathname: "/if-hub/planner/basketball/",
			}),
			resolve({
				origin: "https://club.example",
				productionOrigin: "https://club.example",
			}),
			resolve({ mount: "/", pathname: "/basketball/" }),
		];
		expect(scopes.every((scope) => scope.kind !== "denied")).toBe(true);
		const keys = scopes.map((scope) => ("key" in scope ? scope.key : null));
		expect(new Set(keys).size).toBe(scopes.length);
	});

	it.each([
		"/",
		"/index.html",
		"/match-planner/",
		"/match-planner/handball/",
		"/match-planner/basketball",
		"/match-planner//basketball/",
		"/match-planner/basketball/../basketball/",
		"/match-planner/%62asketball/",
		"/match-planner/basketball/INDEX.HTML",
		"/match-planner/basketball/index.html/",
		"/match-planner/basketball/extra",
		"/match-planner/basketball/index.html?anything",
		"/match-planner/basketball/\n",
		preview.replace("/12/", "/0/"),
		preview.replace("/12/", "/01/"),
		preview.replace("/12/", "/-1/"),
		preview.replace("/12/", "/1e2/"),
		preview.replace("/12/", "/9007199254740992/"),
		preview.replace("/12/", "/%31%32/"),
		preview.replace("/commits/", "/commit/"),
		preview.replace("sha-", ""),
		preview.replace(sha, "A".repeat(40)),
		preview.replace(sha, "a".repeat(39)),
		preview.replace(sha, "a".repeat(41)),
		preview.replace("/basketball/", "/handball/"),
		`${preview}unexpected.html`,
	])("denies unexpected paths %s", (pathname) => {
		expect(resolve({ pathname })).toEqual({ kind: "denied" });
	});

	it.each([
		" https://aydabd.github.io",
		"http://aydabd.github.io",
		"https://aydabd.github.io/",
		"https://aydabd.github.io.attacker.example",
		"https://AYDABD.github.io",
		"https://user@aydabd.github.io",
		"https://aydabd.github.io:443",
		"null",
		"file://",
	])("denies an undeclared origin %s", (foreignOrigin) => {
		expect(resolve({ origin: foreignOrigin })).toEqual({ kind: "denied" });
	});

	it.each([
		"",
		"match-planner",
		"/match-planner/",
		"/match-planner//other",
		"/match-planner/../other",
		"/match-planner/%2e",
		"/match-planner\n",
	])("denies malformed deployment mounts %s", (badMount) => {
		expect(
			resolve({ mount: badMount, pathname: `${badMount}/${sport}/` }),
		).toEqual({ kind: "denied" });
	});

	it.each([
		"",
		"/",
		"Basketball",
		"ball/other",
		"basketball\n",
		"%62asketball",
	])("denies malformed sport slugs %s", (badSport) => {
		expect(
			resolve({ sport: badSport, pathname: `${mount}/${badSport}/` }),
		).toEqual({ kind: "denied" });
	});

	it.each([
		"",
		"not a URL",
		"http://club.example",
		"https://club.example/path",
		"https://localhost:5173",
		"https://127.0.0.1",
		"https://[::1]",
		"https://127.0.0.2",
		"https://127.255.255.254",
		"https://localhost.",
		"https://foo.localhost",
		"https://foo.localhost.",
		"https://[::ffff:7f00:1]",
		"https://[::ffff:7fff:fffe]",
	])("denies malformed production origins %s", (badOrigin) => {
		expect(resolve({ origin: badOrigin, productionOrigin: badOrigin })).toEqual(
			{ kind: "denied" },
		);
	});

	it("permits an explicitly declared loopback development mount only in session storage", () => {
		const development = { origin: "http://localhost:5173", mount: "/" };
		const dev = { origin: development.origin, development };
		const expected = {
			kind: "development",
			backend: "session",
			key: `matchplanner:${purpose}:v1:${development.origin}:/:basketball:development`,
		};
		expect(resolve({ ...dev, pathname: "/" })).toEqual(expected);
		expect(resolve({ ...dev, pathname: "/index.html" })).toEqual(expected);
		expect(resolve({ ...dev, pathname: production })).toEqual({
			kind: "denied",
		});
		expect(resolve({ origin: development.origin, pathname: "/" })).toEqual({
			kind: "denied",
		});
		expect(
			resolve({
				...dev,
				development: { ...development, mount: "/other" },
				pathname: "/other/",
			}),
		).toMatchObject({ kind: "development", backend: "session" });
		expect(resolve({ development })).toEqual(resolve());
	});

	it.each(["http://127.0.0.1:5173", "https://[::1]:5173"])(
		"allows explicit loopback development origin %s",
		(devOrigin) => {
			expect(
				resolve({
					origin: devOrigin,
					development: { origin: devOrigin, mount: "/" },
					pathname: "/",
				}),
			).toMatchObject({ kind: "development", backend: "session" });
		},
	);

	it.each([
		"http://localhost.evil:5173",
		"http://127.0.0.2:5173",
		"http://localhost.:5173",
		"http://foo.localhost:5173",
		"https://[::ffff:7f00:1]:5173",
		"https://club.example",
		"http://127.1:5173",
		"ftp://localhost:5173",
		"http://localhost:5173/path",
		"not a URL",
	])("rejects undeclared or noncanonical loopback %s", (devOrigin) => {
		expect(
			resolve({
				origin: devOrigin,
				development: { origin: devOrigin, mount: "/" },
				pathname: "/",
			}),
		).toEqual({ kind: "denied" });
	});

	it("does not coerce object-valued input into a declared scope", () => {
		for (const field of [
			"origin",
			"productionOrigin",
			"mount",
			"sport",
			"pathname",
		] as const) {
			const invalid = { ...config, [field]: { toString: () => config[field] } };
			expect(resolveScope(invalid as unknown as RecoveryLocation)).toEqual({
				kind: "denied",
			});
		}
	});
	it("denies malformed declared development mounts", () => {
		expect(
			resolve({
				origin: "http://localhost:5173",
				development: { origin: "http://localhost:5173", mount: "" },
				pathname: "/",
			}),
		).toEqual({ kind: "denied" });
	});
});
