import { describe, expect, it } from "vitest";
import {
	bindPlayer,
	createPlayerRef,
	emptyPlayerMapping,
	isOpaqueId,
	resolvePlayer,
} from "../src/application/identity/scopedPlayers.js";

const scope = {
	tenantId: "10000000-0000-4000-8000-000000000001",
	teamId: "10000000-0000-4000-8000-000000000002",
};
const other = { ...scope, teamId: "10000000-0000-4000-8000-000000000003" };
const firstSlot = { matchId: "legacy-match-1", slotId: "p1" };
const secondSlot = { matchId: "legacy-match-1", slotId: "p2" };
const nextMatch = { matchId: "legacy-match-2", slotId: "p2" };

describe("scoped player mapping", () => {
	it("creates random, scoped UUIDv4 references rather than deriving them from names", () => {
		const first = createPlayerRef(scope);
		const second = createPlayerRef(scope);
		expect(isOpaqueId(first.playerId)).toBe(true);
		expect(first.playerId).not.toBe(second.playerId);
		expect(Object.keys(first).sort()).toEqual([
			"playerId",
			"teamId",
			"tenantId",
		]);
		expect(first).toMatchObject(scope);
		expect(isOpaqueId("5f8ba57e-9f88-5ade-8fe1-000000000000")).toBe(false);
	});

	it("keeps two same-name legacy slots separate without using names", () => {
		const a = createPlayerRef(scope);
		const b = createPlayerRef(scope);
		const original = emptyPlayerMapping(scope);
		const one = bindPlayer(original, firstSlot, a);
		const two = bindPlayer(one, secondSlot, b);
		expect(resolvePlayer(original, firstSlot)).toBeUndefined();
		expect(resolvePlayer(two, firstSlot)).toEqual(a);
		expect(resolvePlayer(two, secondSlot)).toEqual(b);
	});

	it("allows an explicit association across matches after a rename", () => {
		const player = createPlayerRef(scope);
		const mapping = bindPlayer(emptyPlayerMapping(scope), firstSlot, player);
		const linked = bindPlayer(mapping, nextMatch, player);
		expect(resolvePlayer(linked, nextMatch)).toEqual(player);
		expect(bindPlayer(linked, nextMatch, player)).toBe(linked);
	});

	it("refuses conflicting associations and references from another scope", () => {
		const player = createPlayerRef(scope);
		const mapping = bindPlayer(emptyPlayerMapping(scope), firstSlot, player);
		expect(() =>
			bindPlayer(mapping, firstSlot, createPlayerRef(scope)),
		).toThrow("conflicting");
		expect(() =>
			bindPlayer(mapping, secondSlot, createPlayerRef(other)),
		).toThrow("scope");
		expect(() => bindPlayer(mapping, secondSlot, player)).toThrow(
			"conflicting",
		);
		expect(resolvePlayer(mapping, secondSlot)).toBeUndefined();
	});

	it("refuses invalid scope, participant references and local slot identifiers", () => {
		expect(() => createPlayerRef({ ...scope, teamId: "name" })).toThrow(
			"scope",
		);
		const mapping = emptyPlayerMapping(scope);
		expect(() =>
			bindPlayer(mapping, firstSlot, { ...scope, playerId: "name" }),
		).toThrow("identity");
		expect(() =>
			bindPlayer(mapping, { ...firstSlot, slotId: "" }, createPlayerRef(scope)),
		).toThrow("slot");
		expect(() =>
			resolvePlayer(mapping, { ...firstSlot, matchId: "\n" }),
		).toThrow("slot");
	});

	it("takes a copy of the input reference and scope rather than retaining mutable input", () => {
		const source = { ...scope };
		const mapping = emptyPlayerMapping(source);
		source.teamId = other.teamId;
		const player = createPlayerRef(scope);
		const linked = bindPlayer(mapping, firstSlot, player);
		expect(resolvePlayer(linked, firstSlot)).toEqual(player);
		expect(linked.scope).toEqual(scope);
	});
});
