import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";

import { sportBoundaryViolations as violations } from "./support/sportBoundaries.js";

function sourceTree(dir: string): Record<string, string> {
	return Object.fromEntries(
		readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
			const path = posix.join(dir, entry.name);
			if (entry.isDirectory()) return Object.entries(sourceTree(path));
			if (!entry.isFile()) throw new Error(`Unexpected source entry: ${path}`);
			return [[path, readFileSync(path, "utf8")]];
		}),
	);
}

const football = "src/sports/football/one.ts";
const basketball = "src/sports/basketball/one.ts";
const shared = "src/shared/one.ts";
const legacy = "src/core/one.ts";

describe("sport code ownership", () => {
	it("allows same sport, legacy football and neutral dependencies, including a same-owner cycle", () => {
		expect(
			violations({
				[football]: 'import "../../core/one.js"; import "../../shared/one.js";',
				[legacy]: 'import "../sports/football/one.js";',
				[shared]: "export const x = 1;",
				[basketball]: 'import "../../shared/one.js";',
			}),
		).toEqual([]);
	});

	it.each([
		[football, 'import "../basketball/one.js";', basketball],
		[football, 'import "../basketball/one.ts";', basketball],
		[basketball, 'export * from "../football/one.js";', football],
		[basketball, 'const f = import("../../core/one.js");', legacy],
		[basketball, 'type T = import("../football/one.js").T;', football],
		[basketball, 'import type { T } from "../football/one.js";', football],
		[shared, 'import "../sports/football/one.js";', football],
	])("rejects foreign dependency %s", (from, code, target) => {
		expect(violations({ [from]: code, [target]: "export {};" })).toEqual([
			`${from} -> ${target}: forbidden owner dependency`,
		]);
	});

	it("rejects a shared-module transitive bypass even with a cycle", () => {
		expect(
			violations({
				[basketball]: 'import "../../shared/one.js";',
				[shared]: 'export * from "../sports/football/one.js";',
				[football]: 'import "../../shared/one.js";',
			}),
		).toEqual([`${shared} -> ${football}: forbidden owner dependency`]);
	});

	it.each([
		'const path = "x"; import(path);',
		'import.meta.glob("../football/*.ts");',
		'require("../football/one.js");',
		'import "some-package";',
		'import "./missing.js";',
		'import "../../../other.js";',
		"import {",
	])("fails closed on unverified import syntax: %s", (code) => {
		expect(violations({ [basketball]: code })).not.toEqual([]);
	});

	it("does not mistake a sport named shared for reviewed neutral code", () => {
		const fakeShared = "src/sports/shared/one.ts";
		expect(
			violations({
				[basketball]: 'import "../shared/one.js";',
				[fakeShared]: "export {};",
			}),
		).toEqual([`${basketball} -> ${fakeShared}: forbidden owner dependency`]);
	});

	it("accepts the existing source tree without granting another sport legacy access", () => {
		expect(violations(sourceTree("src"))).toEqual([]);
	});
});
